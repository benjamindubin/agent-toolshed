import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { withTools } from "../../lib/catalog.mjs";
import { matchTools } from "../../lib/semantic-search.mjs";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";
import { plainFetch } from "../helpers/temp.mjs";

const program = join(root, "bin/toolshed");
const noRoute = "No tool here does the job, or the request is only talk.";

/** Two tools as an agent's host lists them. Nobody wrote aliases for them. */
const tools = [
  { name: "page_shot", description: "Take a picture of an open web page." },
  { name: "clock-read", description: "Tell the time in any city." },
];

/**
 * A folder with a catalog of `entries`, if any, and a classifier. `answer` gives the score of an option by its text,
 * and may return a status to refuse the request with instead.
 * @param {import("node:test").TestContext} t
 * @param {{ entries?: object[], settings?: object, classifier?: boolean, answer?: (text: string, asked: number) => number | { status: number } | { silent: true } }} [options]
 */
async function fixture(t, options = {}) {
  /** @type {string[]} */
  const bodies = [];
  let connections = 0;
  const server = createServer((req, res) => {
    let payload = "";
    req.setEncoding("utf8").on("data", (chunk) => {
      payload += chunk;
    });
    req.on("end", () => {
      bodies.push(payload);
      const { criteria } = JSON.parse(payload).questions.route;
      /** @type {Record<string, number>} */
      const probabilities = {};
      for (const [key, text] of Object.entries(criteria)) {
        const score =
          key === "no_route"
            ? 0
            : (options.answer?.(String(text), bodies.length) ?? 0);
        if (typeof score === "object") {
          if ("status" in score)
            res.writeHead(score.status).end("private server detail");
          // Otherwise no answer ever comes, and only the deadline of the caller ends the request.
          return;
        }
        probabilities[key] = score;
      }
      const choice = Object.entries(probabilities).reduce((a, b) =>
        b[1] > a[1] ? b : a,
      )[0];
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          answers: { route: { type: "choice", choice, probabilities } },
        }),
      );
    });
  });
  server.on("connection", () => {
    connections += 1;
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const box = await sandbox(t);
  await writeJson(join(box.dir, "settings.json"), {
    ...(options.classifier === false
      ? {}
      : {
          classifier: {
            url: `http://127.0.0.1:${address.port}/v1/systemone`,
            model: "example",
          },
        }),
    ...options.settings,
  });
  await writeJson(join(box.dir, "tools.json"), tools);
  if (options.entries) {
    await writeJson(join(box.dir, "entries.json"), {
      schema: "toolshed.declarations.v1",
      entries: options.entries,
    });
    await writeConfig(box.dir, [
      { id: "example", adapter: "declarations", file: "entries.json" },
    ]);
    const built = box.run(program, [
      "build",
      "--config",
      "config.json",
      "--output",
      "catalog.json",
    ]);
    assert.equal(built.status, 0, built.stderr);
  }
  /**
   * @param {string[]} args @param {{ input?: string, env?: Record<string, string> }} [io]
   * @returns {Promise<{ status: number | null, stdout: string, stderr: string }>}
   */
  const invoke = async (args, { input = "", env } = {}) => {
    const child = spawn(program, args, {
      cwd: box.dir,
      env: { ...box.env, ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    // A command that refuses its arguments exits without reading its input.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    const [status] = await once(child, "close");
    return { status, stdout, stderr };
  };
  return {
    dir: box.dir,
    bodies,
    connections: () => connections,
    invoke,
    find: (/** @type {string[]} */ ...args) =>
      invoke(["find", "--settings", "settings.json", ...args]),
    /** The text of each option in a request, without no_route. @param {number} [index] */
    options: (index = 0) => {
      const { criteria } = JSON.parse(bodies[index] ?? "{}").questions.route;
      assert.equal(criteria.no_route, noRoute);
      return Object.values(criteria).slice(0, -1);
    },
  };
}

test("a catalog whose entries all have aliases is asked about in the same bytes as before descriptions were sent", async (t) => {
  const { bodies, find } = await fixture(t, {
    entries: [
      {
        id: "resize",
        kind: "cli",
        name: "Resize a picture",
        description: "Write a smaller copy of a picture.",
        aliases: ["shrink a photo", 'make an "image" smaller'],
      },
      {
        id: "menu",
        kind: "native",
        name: "Lire la carte du café 🍰",
        description: "Read the menu of a café.",
        aliases: ["what is for lunch"],
      },
    ],
  });
  await find("--catalog", "catalog.json", "make", "photo.png smaller");
  assert.deepEqual(bodies, [
    await readFile(join(root, "test/fixtures/classifier-request.txt"), "utf8"),
  ]);
});

for (const from of ["a file", "standard input"])
  test(`tools passed from ${from} are found by a plain request, without a catalog`, async (t) => {
    const io = { input: JSON.stringify({ tools }) };
    const args = ["--tools", from === "a file" ? "tools.json" : "-"];

    const words = await fixture(t, { classifier: false });
    const byWords = (/** @type {string} */ job) =>
      words.invoke(["find", "--settings", "settings.json", ...args, job], io);
    const label = "toolshed: Keyword search, so a tool here may not fit.\n";
    assert.deepEqual(await byWords("take a picture of a web page"), {
      status: 0,
      stdout: "page_shot: page_shot\n",
      stderr: label,
    });
    assert.deepEqual(await byWords("what time is it in that city"), {
      status: 0,
      stdout: "clock-read: clock-read\n",
      stderr: label,
    });

    const wanted = ["page_shot", "clock-read"];
    const asked = await fixture(t, {
      answer: (text, times) =>
        text.startsWith(wanted[times - 1] ?? "none") ? 0.9 : 0,
    });
    for (const [index, name] of wanted.entries()) {
      const job = "something nobody wrote down";
      assert.deepEqual(
        await asked.invoke(
          ["find", "--settings", "settings.json", ...args, job],
          io,
        ),
        { status: 0, stdout: `${name}: ${name}\n`, stderr: "" },
      );
      assert.equal(asked.options(index).length, 2);
    }
  });

/** Every tool fits, so the answer shows whatever took part. */
const all = {
  answer: () => 0.2,
  settings: { resultLimit: "all" },
};

/** @param {{ stdout: string }} answer */
const lines = ({ stdout }) => stdout.trim().split("\n").sort();

test("a tool that catalog entries cover is not listed again, and all the entries that cover it stay", async (t) => {
  const { dir, find } = await fixture(t, {
    ...all,
    entries: [
      {
        id: "picture",
        kind: "native",
        name: "Picture of a page",
        interface: "page_shot(url)",
      },
      {
        id: "crop",
        kind: "workflow",
        name: "Cropped picture",
        call: "page_shot, then crop",
      },
      {
        id: "watch",
        kind: "cli",
        name: "clock-read",
        interface: "Shell: watch clock-read",
        call: "watch clock-read",
      },
    ],
  });
  await writeJson(join(dir, "tools.json"), [
    ...tools,
    // Parts of the word page_shot, and the same word in capitals.
    { name: "shot" },
    { name: "page" },
    { name: "Page_Shot" },
  ]);
  assert.deepEqual(
    lines(
      await find("--catalog", "catalog.json", "--tools", "tools.json", "x"),
    ),
    [
      "Page_Shot: Page_Shot",
      "clock-read: clock-read",
      "crop: page_shot, then crop",
      "page: page",
      "picture: page_shot(url)",
      "shot: shot",
      "watch: watch clock-read",
    ],
  );
});

test("with --open, an entry for special runs stays for a tool that the caller has, and leaves otherwise", async (t) => {
  const { dir, find } = await fixture(t, {
    ...all,
    entries: [
      {
        id: "picture",
        kind: "native",
        name: "Picture of a page",
        interface: "page_shot(url)",
        call: "only in a sealed run",
      },
    ],
  });
  const args = ["--catalog", "catalog.json", "--tools", "tools.json", "x"];
  // The caller has the tool, so the entry's warning comes with it.
  assert.deepEqual(lines(await find("--open", ...args)), [
    "clock-read: clock-read",
    "picture: only in a sealed run",
  ]);
  await writeJson(join(dir, "tools.json"), [{ name: "clock-read" }]);
  assert.deepEqual(lines(await find("--open", ...args)), [
    "clock-read: clock-read",
  ]);
});

test("a tool that the catalog holds from a snapshot appears once when it is passed in too", async (t) => {
  const { dir, find, invoke } = await fixture(t, all);
  await writeJson(join(dir, "snapshot.json"), tools.slice(0, 1));
  await writeConfig(dir, [
    { id: "host", adapter: "native-tools", file: "snapshot.json" },
  ]);
  const catalog = ["--output", "catalog.json"];
  await invoke(["build", "--config", "config.json", ...catalog]);
  assert.deepEqual(
    lines(
      await find("--catalog", "catalog.json", "--tools", "tools.json", "x"),
    ),
    ["clock-read: clock-read", "page_shot: page_shot"],
  );
});

test("passed tools are searched together with the catalog that the settings name", async (t) => {
  const { dir, find } = await fixture(t, {
    ...all,
    entries: [{ id: "letter", kind: "native", name: "Send a letter" }],
  });
  const settings = JSON.parse(
    await readFile(join(dir, "settings.json"), "utf8"),
  );
  await writeJson(join(dir, "settings.json"), {
    ...settings,
    catalog: join(dir, "catalog.json"),
  });
  assert.deepEqual(lines(await find("--tools", "tools.json", "x")), [
    "clock-read: clock-read",
    "letter: Send a letter",
    "page_shot: page_shot",
  ]);
});

test("run grants limit the catalog, and the passed tools stay", async (t) => {
  /** @param {string} id @param {string} name */
  const entry = (id, name) => ({
    id,
    name,
    kind: "cli",
    interface: id,
    sandbox_reach: [
      {
        operations: ["all"],
        route: "local-program",
        status: "granted",
        packages: [id],
      },
    ],
  });
  const { dir, invoke } = await fixture(t, {
    classifier: false,
    entries: [
      entry("held", "Print a web page"),
      entry("kept-back", "Print every web page"),
    ],
  });
  await writeJson(join(dir, "grants.json"), {
    schema: "example.run-grants.v1",
    account: { role: "agent", user: "agent-user" },
    packages: [{ name: "held", kind: "bundle", revision: "1" }],
    tools: { pi: [], connectors: [], rewritten_lists: [] },
  });
  const args = [
    ...["find", "--settings", "settings.json", "--tools", "tools.json"],
    ...["--catalog", "catalog.json"],
  ];
  /** @type {[string[], object][]} */
  const ways = [
    [["--grants", "grants.json"], {}],
    [[], { env: { PI_DELEGATED_RUN_FOLDER: dir } }],
  ];
  for (const [more, options] of ways) {
    const answer = await invoke([...args, ...more, "web page"], options);
    assert.equal(answer.status, 0, answer.stderr);
    assert.deepEqual(answer.stdout.trim().split("\n").sort(), [
      "held: held",
      "page_shot: page_shot",
    ]);
  }
});

test("without a classifier, a search of passed tools connects to nothing", async (t) => {
  const { connections, invoke } = await fixture(t, { classifier: false });
  const probe = join(root, "test/fixtures/offline-probe.mjs");
  const answer = await invoke(
    [
      "find",
      "--settings",
      "settings.json",
      "--tools",
      "tools.json",
      "web page",
    ],
    { env: { NODE_OPTIONS: `--import=${probe}` } },
  );
  assert.equal(answer.stdout, "page_shot: page_shot\n");
  assert.equal(connections(), 0);
});

test("a name is printed as it stands, and a blank call gives way to the next", async (t) => {
  const box = await sandbox(t);
  await writeJson(join(box.dir, "tools.json"), [{ name: "Pi: helper" }]);
  assert.equal(
    box.run(program, ["find", "--tools", "tools.json", "helper"]).stdout,
    "Pi: helper: Pi: helper\n",
  );
  await writeJson(join(box.dir, "own.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      { id: "a", kind: "cli", name: "Lamp a", call: " ", interface: "lamp a" },
      { id: "b", kind: "cli", name: "Lamp b", call: "", interface: "" },
      { id: "c", kind: "cli", name: "Lamp c", interface: "Shell: lamp c | x" },
    ],
  });
  await writeConfig(box.dir, [
    { id: "own", adapter: "declarations", file: "own.json" },
  ]);
  box.run(program, [
    ...["build", "--config", "config.json", "--output", "catalog.json"],
  ]);
  const { stdout } = box.run(program, [
    ...["find", "--catalog", "catalog.json", "lamp"],
  ]);
  assert.deepEqual(stdout.trim().split("\n").sort(), [
    "a: lamp a",
    "b: Lamp b",
    "c: lamp c",
  ]);
});

test("passed tools go through the checks of the native-tools adapter", async (t) => {
  const { dir, connections, find, invoke } = await fixture(t, all);
  const [shot] = tools;
  for (const [input, problem] of /** @type {const} */ ([
    ["not JSON", /tools on standard input: invalid UTF-8 JSON/],
    ['{"tools":[{"name":" "}]}', /\[0\]\.name: expected a nonblank string/],
    [
      JSON.stringify([shot, { ...shot, description: "Another tool." }]),
      /standard input row 2: conflicting identity/,
    ],
  ])) {
    const answer = await invoke(
      ["find", "--settings", "settings.json", "--tools", "-", "x"],
      { input },
    );
    assert.equal(answer.status, 2);
    assert.match(answer.stderr, problem);
  }
  const missing = await find("--tools", "missing.json", "x");
  assert.match(missing.stderr, /tools "missing.json": cannot read file/);
  assert.equal(connections(), 0);

  await writeJson(join(dir, "tools.json"), [shot, shot]);
  assert.equal(
    (await find("--tools", "tools.json", "x")).stdout,
    "page_shot: page_shot\n",
    "the same tool twice counts once",
  );
});

test("a name with a line break cannot print a line of its own", async (t) => {
  const { dir, find } = await fixture(t, all);
  await writeJson(join(dir, "tools.json"), [{ name: "a\nrm: rm" }]);
  assert.equal(
    (await find("--tools", "tools.json", "x")).stdout,
    "a\\u000arm: rm: a rm: rm\n",
  );
});

/** Descriptions whose 80th and 81st characters are an emoji, which takes two UTF-16 units. */
const long = [
  {
    name: "last-in",
    description: `  Reads\n\n\t the ${"x".repeat(69)}🍰 and the rest`,
  },
  { name: "first-out", description: `${"y".repeat(80)}🍰` },
];
const longText = [
  `last-in: Reads the ${"x".repeat(69)}🍰`,
  `first-out: ${"y".repeat(80)}`,
];

test("the classifier reads the name and the start of the description of a tool without aliases", async (t) => {
  const { dir, find, options } = await fixture(t, {
    ...all,
    entries: [
      {
        id: "a",
        kind: "cli",
        name: "Send a letter",
        description: "Post it\nabroad.",
      },
      {
        id: "b",
        kind: "cli",
        name: "Resize a picture",
        description: "Write a smaller copy.",
        aliases: ["shrink a photo"],
      },
      { id: "c", kind: "cli", name: "Count words" },
    ],
  });
  await writeJson(join(dir, "tools.json"), [
    ...long,
    { name: "bare" },
    { name: "blank", description: " \n" },
  ]);
  await find("--catalog", "catalog.json", "--tools", "tools.json", "x");
  assert.deepEqual(options(), [
    "Send a letter: Post it abroad.",
    "Resize a picture; shrink a photo",
    "Count words",
    ...longText,
    "bare",
    "blank",
  ]);
});

for (const [settings, expected] of /** @type {const} */ ([
  [{ descriptionLength: 5 }, ["page_shot: Take ", "clock-read: Tell "]],
  [{ descriptionLength: 0 }, ["page_shot", "clock-read"]],
  [{ sendDescriptions: false }, ["page_shot", "clock-read"]],
]))
  test(`with ${JSON.stringify(settings)}, the classifier reads ${expected[0]}`, async (t) => {
    const { find, options } = await fixture(t, { ...all, settings });
    await find("--tools", "tools.json", "x");
    assert.deepEqual(options(), expected);
  });

for (const status of [413, 422])
  test(`a question with descriptions that is refused with ${status} is asked once more with names and aliases`, async (t) => {
    const { bodies, find, options } = await fixture(t, {
      entries: [
        {
          id: "letter",
          kind: "cli",
          name: "Send a letter",
          aliases: ["post a note"],
        },
      ],
      answer: (text) =>
        text.includes(": ") ? { status } : text === "clock-read" ? 0.9 : 0,
    });
    assert.deepEqual(
      await find("--catalog", "catalog.json", "--tools", "tools.json", "x"),
      { status: 0, stdout: "clock-read: clock-read\n", stderr: "" },
    );
    assert.equal(bodies.length, 2);
    assert.deepEqual(options(1), [
      "Send a letter; post a note",
      "page_shot",
      "clock-read",
    ]);
  });

test("when the second question is refused too, find searches by words and says why", async (t) => {
  const { bodies, find } = await fixture(t, {
    answer: () => ({ status: 422 }),
  });
  assert.deepEqual(await find("--tools", "tools.json", "web page"), {
    status: 0,
    stdout: "page_shot: page_shot\n",
    stderr:
      "toolshed: The classifier refused the request (HTTP 422). Used keyword search. These may not fit. toolshed show ID gives the call.\n",
  });
  assert.equal(bodies.length, 2);
});

test("a question without descriptions, or refused for another reason, is not asked again", async (t) => {
  const plain = await fixture(t, {
    answer: () => ({ status: 422 }),
    settings: { sendDescriptions: false },
  });
  await plain.find("--tools", "tools.json", "x");
  assert.equal(plain.bodies.length, 1);
  const other = await fixture(t, { answer: () => ({ status: 400 }) });
  await other.find("--tools", "tools.json", "x");
  assert.equal(other.bodies.length, 1);
});

test("when the second question gets no answer in time, find searches by words and names the wait", async (t) => {
  const { bodies, find } = await fixture(t, {
    answer: (_, asked) => (asked === 1 ? { status: 422 } : { silent: true }),
  });
  const answer = await find("--wait", "1", "--tools", "tools.json", "web page");
  assert.equal(answer.stdout, "page_shot: page_shot\n");
  assert.match(answer.stderr, /did not answer within 1 seconds/);
  assert.equal(bodies.length, 2);
});

test("both questions end with the same deadline", async (t) => {
  /** @type {unknown[]} */
  const signals = [];
  plainFetch();
  t.mock.method(
    globalThis,
    "fetch",
    async (/** @type {string} */ _url, /** @type {RequestInit} */ request) => {
      signals.push(request.signal);
      return new Response(null, { status: 422 });
    },
  );
  const { signal } = new AbortController();
  const entries = withTools(
    [],
    Buffer.from(JSON.stringify(tools)),
    "tools",
    false,
  );
  assert.deepEqual(
    await matchTools(
      entries,
      "x",
      { url: "http://127.0.0.1/", headers: new Headers(), model: "example" },
      {
        findMinScore: 0,
        findMinShare: 0,
        descriptionLength: 80,
        sendDescriptions: true,
        limit: 3,
        signal,
      },
    ),
    { refused: 422, kind: "status" },
  );
  assert.deepEqual(signals, [signal, signal]);
  assert.ok(signals.every((one) => one === signal));
});

/** @param {number} count */
const many = (count) =>
  Array.from({ length: count }, (_, i) => ({
    name: `tool-${i}`,
    description: "Reads a gauge.",
  }));

test("the classifier is asked about 254 tools, and 255 are searched by words", async (t) => {
  const { dir, connections, find, options } = await fixture(t, {
    answer: (text) => (text.startsWith("tool-253:") ? 0.9 : 0),
  });
  await writeJson(join(dir, "tools.json"), many(254));
  assert.deepEqual(await find("--tools", "tools.json", "x"), {
    status: 0,
    stdout: "tool-253: tool-253\n",
    stderr: "",
  });
  assert.equal(options().length, 254);
  const before = connections();

  await writeJson(join(dir, "tools.json"), many(255));
  const answer = await find("--tools", "tools.json", "gauge");
  assert.equal(new Set(lines(answer)).size, 255);
  assert.equal(
    answer.stderr,
    "toolshed: The classifier takes at most 254 tools at once, and this search has 255. Used keyword search.\n",
  );
  assert.equal(connections(), before);
});

test("an answer that turns every score around changes the order and nothing else", async (t) => {
  let turned = false;
  const { find } = await fixture(t, {
    answer: (text) => (text.startsWith("page_shot") !== turned ? 0.6 : 0.4),
  });
  const ask = () => find("--tools", "tools.json", "x");
  assert.equal(
    (await ask()).stdout,
    "page_shot: page_shot\nclock-read: clock-read\n",
  );
  turned = true;
  assert.equal(
    (await ask()).stdout,
    "clock-read: clock-read\npage_shot: page_shot\n",
  );
});

/** @param {object[]} entries */
const withQuestions = (entries) =>
  entries.map((entry) => ({
    kind: "native",
    taskQuestions: ["what does it look like"],
    ...entry,
  }));
const check = [
  "check",
  "--catalog",
  "catalog.json",
  "--questions",
  "--settings",
  "settings.json",
];

test("check --questions asks what find asks, and asks again without descriptions", async (t) => {
  const { bodies, find, invoke, options } = await fixture(t, {
    entries: withQuestions(long),
    settings: { descriptionLength: 7 },
    answer: (text, asked) =>
      asked === 1 ? 0.5 : text.includes(": ") ? { status: 422 } : 0.5,
  });
  await find("--catalog", "catalog.json", "what does it look like");
  assert.deepEqual(options(), ["first-out: yyyyyyy", "last-in: Reads t"]);
  const answer = await invoke(check);
  assert.deepEqual([answer.status, answer.stdout], [0, "OK\n"], answer.stderr);
  assert.equal(bodies.length, 5);
  assert.equal(bodies[1], bodies[0]);
  assert.deepEqual(options(2), ["first-out", "last-in"]);
});

test("check --questions exits with 2 when the catalog holds more tools than the classifier takes", async (t) => {
  const { connections, invoke } = await fixture(t, {
    entries: withQuestions(many(255)),
  });
  assert.deepEqual(await invoke(check), {
    status: 2,
    stdout: "",
    stderr:
      "toolshed: The classifier takes at most 254 tools at once, and this catalog has 255. Could not verify task-question rankings.\n",
  });
  assert.equal(connections(), 0);
});

test("an entry for a whole server stands for all its tools, so a large server does not turn the search into one by words", async (t) => {
  const house = { id: "house", kind: "mcp", name: "Look after the house" };
  const { dir, find, options } = await fixture(t, {
    answer: (text) => (text.startsWith("Look after") ? 0.9 : 0),
    entries: [
      { ...house, interface: "mcp__my-house__* (an MCP server)" },
      // It names one tool of its server, and a shell command stands for none.
      {
        id: "garden",
        kind: "mcp",
        name: "Water it",
        call: "mcp__garden__water",
      },
      { id: "shed", kind: "cli", name: "Tidy up", call: "tidy mcp__shed__*" },
    ],
  });
  const server = many(300).map(({ name, description }) => ({
    name: `mcp__my_house__${name}`,
    description,
  }));
  const others = [
    "mcp__my_house_two__lamp",
    "mcp__garden__water",
    "mcp__garden__weed",
    "mcp__shed__open",
  ].map((name) => ({ name }));
  await writeJson(join(dir, "tools.json"), [...server, ...others]);
  const args = ["--catalog", "catalog.json", "--tools", "tools.json", "x"];
  assert.deepEqual(await find(...args), {
    status: 0,
    stdout: "house: mcp__my-house__* (an MCP server)\n",
    stderr: "",
  });
  assert.deepEqual(
    options()
      .map((text) => text.split(/[:;]/)[0])
      .sort(),
    [
      "Look after the house",
      "Tidy up",
      "Water it",
      "mcp__garden__weed",
      "mcp__my_house_two__lamp",
      "mcp__shed__open",
    ],
  );
});

test("an entry for a whole server also stands for tools whose names keep the server's hyphen", async (t) => {
  const { dir, find } = await fixture(t, {
    ...all,
    entries: [
      {
        id: "house",
        kind: "mcp",
        name: "Look after the house",
        interface: "mcp__my-house__*",
      },
    ],
  });
  await writeJson(join(dir, "tools.json"), [
    { name: "mcp__my-house__dust" },
    { name: "mcp__my_house__mop" },
    { name: "mcp__my-house-two__lamp" },
  ]);
  const args = ["--catalog", "catalog.json", "--tools", "tools.json", "x"];
  assert.deepEqual(lines(await find(...args)), [
    "house: mcp__my-house__*",
    "mcp__my-house-two__lamp: mcp__my-house-two__lamp",
  ]);
});

test("with --open, an entry for special runs stays for a whole server that the caller has, and leaves otherwise", async (t) => {
  const { dir, find } = await fixture(t, {
    ...all,
    entries: [
      {
        id: "house",
        kind: "mcp",
        name: "Look after the house",
        interface: "mcp__my-house__*",
        call: "only in a sealed run",
      },
    ],
  });
  const args = ["--catalog", "catalog.json", "--tools", "tools.json", "x"];
  const lamp = { name: "lamp" };
  await writeJson(join(dir, "tools.json"), [
    lamp,
    { name: "mcp__my_house__dust" },
  ]);
  // The entry's warning comes with the server's tools, and they are not listed beside it.
  assert.deepEqual(lines(await find("--open", ...args)), [
    "house: only in a sealed run",
    "lamp: lamp",
  ]);
  await writeJson(join(dir, "tools.json"), [lamp]);
  assert.deepEqual(lines(await find("--open", ...args)), ["lamp: lamp"]);
});

test("with --open, an entry for special runs leaves when another entry stands for the same server", async (t) => {
  const house = { kind: "mcp", interface: "mcp__my-house__*" };
  const { dir, find } = await fixture(t, {
    ...all,
    entries: [
      { ...house, id: "house", name: "Look after the house" },
      {
        ...house,
        id: "house-sealed",
        name: "Look after the house alone",
        call: "only in a sealed run",
      },
    ],
  });
  await writeJson(join(dir, "tools.json"), [{ name: "mcp__my_house__dust" }]);
  const args = ["--catalog", "catalog.json", "--tools", "tools.json", "x"];
  assert.deepEqual(lines(await find("--open", ...args)), [
    "house: mcp__my-house__*",
  ]);
  assert.deepEqual(lines(await find(...args)), [
    "house-sealed: only in a sealed run",
    "house: mcp__my-house__*",
  ]);
});
