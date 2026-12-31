import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeJson } from "../helpers/cli.mjs";

const program = join(root, "bin/toolshed");
const entries = [
  {
    id: "resize",
    kind: "cli",
    name: "Resize a picture",
    aliases: ["shrink a photo", "make an image smaller"],
    interface: "Shell: pic resize FILE | pic help",
    call: "pic resize FILE --out NEW",
    sandbox_reach: [
      {
        operations: ["all"],
        route: "local-program",
        status: "granted",
        packages: ["pictures"],
      },
    ],
  },
  {
    id: "compare",
    kind: "cli",
    name: "Compare two pictures",
    interface: "Shell: pic compare\n  A B | pic help",
  },
  { id: "letter", kind: "native", name: "Send a letter" },
];

/**
 * A catalog of three tools, and a classifier that gives each option the score `scores` names for its text, or 0.
 * @param {import("node:test").TestContext} t
 * @param {Record<string, number>} scores
 * @param {{ status?: number, silent?: boolean, delayMs?: number, classifier?: boolean, settings?: object, call?: string, more?: object[] }} [options]
 */
async function fixture(t, scores, options = {}) {
  /** @type {any[]} */
  const calls = [];
  const server = createServer((req, res) => {
    let payload = "";
    req.setEncoding("utf8").on("data", (chunk) => {
      payload += chunk;
    });
    req.on("end", () => {
      const body = JSON.parse(payload);
      calls.push(body);
      if (options.silent) return;
      if (options.status) {
        res.writeHead(options.status).end("private server detail");
        return;
      }
      const { criteria } = body.questions.route;
      /** @type {Record<string, number>} */
      const probabilities = Object.fromEntries(
        Object.entries(criteria).map(([key, text]) => [
          key,
          scores[String(text).split(/[;:]/u)[0] ?? ""] ?? 0,
        ]),
      );
      probabilities.no_route =
        1 - Object.values(scores).reduce((a, b) => a + b, 0);
      const choice = Object.entries(probabilities).reduce((a, b) =>
        b[1] > a[1] ? b : a,
      )[0];
      const reply = JSON.stringify({
        answers: { route: { type: "choice", choice, probabilities } },
      });
      setTimeout(() => {
        res.writeHead(200, { "content-type": "application/json" }).end(reply);
      }, options.delayMs ?? 0);
    });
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
  await writeJson(join(box.dir, "tools.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      ...(options.call
        ? entries.map((entry) =>
            entry.id === "resize" ? { ...entry, call: options.call } : entry,
          )
        : entries),
      ...(options.more ?? []),
    ],
  });
  await writeJson(join(box.dir, "config.json"), {
    schema: "toolshed.config.v1",
    sources: [{ id: "example", adapter: "declarations", file: "tools.json" }],
  });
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
  /** @param {string[]} args @returns {Promise<{ status: number, stdout: string, stderr: string }>} */
  const invoke = (...args) =>
    new Promise((resolve) => {
      execFile(
        program,
        args,
        { cwd: box.dir, env: box.env },
        (error, stdout, stderr) =>
          resolve({ status: error ? Number(error.code) : 0, stdout, stderr }),
      );
    });
  const built = await invoke(
    "build",
    "--config",
    "config.json",
    "--output",
    "catalog.json",
  );
  assert.equal(built.status, 0, built.stderr);
  const find = (/** @type {string[]} */ ...args) =>
    invoke(
      "find",
      "--catalog",
      "catalog.json",
      "--settings",
      "settings.json",
      ...args,
    );
  /** A grants file for a run that holds these packages. @param {string[]} packages @param {object} [cliCommands] */
  const grant = async (packages, cliCommands) => {
    const file = `${packages.join("-")}-grants.json`;
    await writeJson(join(box.dir, file), {
      schema: "example.run-grants.v1",
      account: { role: "agent", user: "agent-user" },
      packages: packages.map((name) => ({
        name,
        kind: "bundle",
        revision: "rev-1",
      })),
      tools: {
        pi: ["bash"],
        cli: ["pic"],
        connectors: [],
        rewritten_lists: [],
      },
      ...(cliCommands
        ? { resources: { selected: { cli_commands: cliCommands } } }
        : {}),
    });
    return file;
  };
  return { calls, find, grant, invoke };
}

test("find asks one question whose options are the tools' names and phrases, and prints each fitting tool's ID and call, the best first", async (t) => {
  const { calls, find } = await fixture(t, {
    "Resize a picture": 0.2,
    "Compare two pictures": 0.7,
    "Send a letter": 0.009,
  });
  assert.deepEqual(await find("make", "photo.png smaller"), {
    status: 0,
    stdout: "compare: pic compare A B\nresize: pic resize FILE --out NEW\n",
    stderr: "",
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].state, { request: "make photo.png smaller" });
  assert.deepEqual(Object.values(calls[0].questions.route.criteria), [
    "Compare two pictures",
    "Send a letter",
    "Resize a picture; shrink a photo; make an image smaller",
    "No tool here does the job, or the request is only talk.",
  ]);
});

test("find shows at most the configured number of tools, or --limit", async (t) => {
  const scores = {
    "Resize a picture": 0.4,
    "Compare two pictures": 0.3,
    "Send a letter": 0.2,
  };
  const { find } = await fixture(t, scores, { settings: { resultLimit: 2 } });
  assert.equal((await find("job")).stdout.trim().split("\n").length, 2);
  assert.equal(
    (await find("--limit", "1", "job")).stdout,
    "resize: pic resize FILE --out NEW\n",
  );
  assert.match((await find("--limit", "3", "job")).stdout, /letter: Send a/);
});

test("find prints nothing and exits 1 when no tool fits", async (t) => {
  const { find } = await fixture(t, { "Send a letter": 0.019 });
  assert.deepEqual(await find("thank you"), {
    status: 1,
    stdout: "",
    stderr: "toolshed: No tool fits.\n",
  });
});

test("without an answer from the classifier, find names tools by keywords, without their calls, and says why", async (t) => {
  const refused = await fixture(t, {}, { status: 503 });
  const answer = await refused.find("compare two pictures");
  assert.match(answer.stdout, /^compare: Compare two pictures\n/);
  assert.doesNotMatch(answer.stdout, /pic compare/);
  assert.equal(
    answer.stderr,
    "toolshed: The classifier refused the request (HTTP 503). Used keyword search. These may not fit. toolshed show ID gives the call.\n",
  );
  assert.doesNotMatch(answer.stderr, /private server detail/);
  const none = await fixture(t, {}, { classifier: false });
  assert.match((await none.find("shrink a photo")).stdout, /^resize: /);
  assert.equal(none.calls.length, 0);
});

test("find says that the classifier sent a redirect", async (t) => {
  const { find, calls } = await fixture(t, {}, { status: 302 });
  const answer = await find("compare two pictures");
  assert.match(answer.stdout, /^compare: /);
  assert.equal(
    answer.stderr,
    "toolshed: The classifier sent a redirect, which is not followed. Used keyword search. These may not fit. toolshed show ID gives the call.\n",
  );
  assert.equal(calls.length, 1);
});

test("without a classifier, find takes a wait of any length", async (t) => {
  const { find } = await fixture(t, {}, { classifier: false });
  const answer = await find("--wait", "5000000", "shrink a photo");
  assert.equal(answer.status, 0, answer.stderr);
  assert.match(answer.stdout, /^resize: /);
});

// A Node timer fires at once above 2,147,483,647 ms, and AbortSignal.timeout refuses more than 4,294,967,295 ms.
for (const seconds of ["3000000", "5000000"])
  test(`find waits for the classifier with --wait ${seconds}`, async (t) => {
    // The delayed answer lets a timer that fires at once end the wait first.
    const { find } = await fixture(
      t,
      { "Send a letter": 0.9 },
      { delayMs: 200 },
    );
    assert.deepEqual(await find("--wait", seconds, "job"), {
      status: 0,
      stdout: "letter: Send a letter\n",
      stderr: "",
    });
  });

test("by keywords, find prints every match, and --limit shortens the answer", async (t) => {
  const { find } = await fixture(
    t,
    {},
    { classifier: false, settings: { resultLimit: 1 } },
  );
  const lines = (/** @type {string} */ text) => text.trim().split("\n").length;
  assert.equal(lines((await find("compare a picture or a letter")).stdout), 3);
  assert.equal(
    lines((await find("--limit", "2", "compare a picture or a letter")).stdout),
    2,
  );
});

test("a tool far behind the best one is not shown, as the settings say", async (t) => {
  const scores = { "Resize a picture": 0.8, "Compare two pictures": 0.07 };
  const usual = await fixture(t, scores);
  assert.equal(
    (await usual.find("job")).stdout,
    "resize: pic resize FILE --out NEW\n",
  );
  const open = await fixture(t, scores, { settings: { findMinShare: 0 } });
  assert.match((await open.find("job")).stdout, /\ncompare: /);
  const strict = await fixture(t, scores, { settings: { findMinScore: 0.9 } });
  assert.equal((await strict.find("job")).status, 1);
});

test("a tool exactly at the share or the score is shown", async (t) => {
  const scores = { "Resize a picture": 0.8, "Compare two pictures": 0.08 };
  const { find } = await fixture(t, scores);
  assert.match((await find("job")).stdout, /\ncompare: /);
});

test("find needs a job, in any characters", async (t) => {
  const { calls, find } = await fixture(t, { "Send a letter": 0.9 });
  for (const words of [[], [" "]]) {
    const { status, stderr } = await find("--", ...words);
    assert.equal(status, 2);
    assert.match(stderr, /find requires a job/);
  }
  assert.equal(calls.length, 0);
  assert.equal((await find("🖼️")).stdout, "letter: Send a letter\n");
});

test("find offers only the tools that the grants reach, and asks nothing when they reach none", async (t) => {
  const { calls, find, grant } = await fixture(t, {
    "Resize a picture": 0.5,
    "Compare two pictures": 0.4,
  });
  const some = await find("--grants", await grant(["pictures"]), "job");
  assert.equal(some.stdout, "resize: pic resize FILE --out NEW\n");
  assert.deepEqual(Object.keys(calls[0].questions.route.criteria), [
    "t0",
    "no_route",
  ]);
  const none = await find("--grants", await grant(["other"]), "job");
  assert.deepEqual([none.status, none.stdout], [1, ""]);
  assert.match(none.stderr, /No tools in the selected scope/);
  assert.equal(calls.length, 1);
});

/** A tool of which a run that holds `reading` may use only a part. @param {object} [reading] */
const tickets = (reading = { call: "tix list; tix show ID" }) => ({
  id: "tickets",
  kind: "cli",
  name: "Keep tickets",
  interface: "Shell: tix list | tix show ID | tix new TITLE",
  call: "tix list; tix new TITLE",
  sandbox_reach: [
    {
      operations: ["list", "show"],
      route: "local-program",
      status: "granted",
      packages: ["reading"],
      ...reading,
    },
    {
      operations: ["new"],
      route: "local-program",
      status: "granted",
      packages: ["writing"],
      call: "tix new TITLE",
    },
  ],
});

test("a run sees only the calls of the parts that it was granted", async (t) => {
  const { find, grant } = await fixture(
    t,
    { "Keep tickets": 0.9 },
    { more: [tickets()] },
  );
  const answer = async (/** @type {string[]} */ ...packages) =>
    (await find("--grants", await grant(packages), "job")).stdout;
  assert.equal(await answer("reading"), "tickets: tix list; tix show ID\n");
  assert.equal(await answer("writing"), "tickets: tix new TITLE\n");
  assert.equal(
    (await find("job")).stdout,
    "tickets: tix list; tix new TITLE\n",
  );
});

test("a run that holds all of a tool sees its whole call, also beside parts that it lacks", async (t) => {
  const part = { route: "local-program", status: "granted" };
  const { find, grant, invoke } = await fixture(
    t,
    { "Keep notes": 0.9 },
    {
      more: [
        {
          id: "notes",
          kind: "cli",
          name: "Keep notes",
          interface: "Shell: note list | note new TITLE",
          call: "note list; note new TITLE",
          sandbox_reach: [
            { ...part, operations: ["all"], packages: ["keeping"] },
            {
              ...part,
              operations: ["list"],
              packages: ["reading"],
              call: "note list",
            },
            { ...part, operations: ["all"], status: "planned" },
          ],
        },
      ],
    },
  );
  for (const packages of [["keeping"], ["keeping", "reading"]]) {
    const grants = await grant(packages);
    assert.equal(
      (await find("--grants", grants, "job")).stdout,
      "notes: note list; note new TITLE\n",
    );
    const shown = await invoke(
      "show",
      "--catalog",
      "catalog.json",
      "--grants",
      grants,
      "notes",
    );
    assert.match(shown.stdout, /Shell: note list \| note new TITLE/u);
    assert.doesNotMatch(shown.stdout, /planned/u);
  }
  assert.equal(
    (await find("--grants", await grant(["reading"]), "job")).stdout,
    "notes: note list\n",
  );
});

test("a part that the granted commands cut down further names no call that the run lacks", async (t) => {
  const { find, grant, invoke } = await fixture(
    t,
    { "Keep tickets": 0.9 },
    { more: [tickets()] },
  );
  const grants = await grant(["reading"], {
    mirror: { tix: [{ command: ["list"] }] },
  });
  assert.equal(
    (await find("--grants", grants, "job")).stdout,
    "tickets: this run may use: list\n",
  );
  const shown = await invoke(
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    grants,
    "tickets",
  );
  assert.doesNotMatch(shown.stdout, /tix show/u);
});

test("a route that gives all of a tool in its own way hides the routes that the run lacks", async (t) => {
  const { grant, invoke } = await fixture(
    t,
    {},
    {
      classifier: false,
      more: [
        {
          id: "mail",
          kind: "cli",
          name: "Read the mail",
          interface: "Shell: mail list | mail read ID",
          call: "mail list; mail read ID",
          sandbox_reach: [
            {
              operations: ["all"],
              route: "brokered-http",
              status: "granted",
              packages: ["reading"],
              call: "curl $MAIL_URL/list",
            },
            {
              operations: ["all"],
              route: "owner-account-only",
              status: "owner-account-only",
            },
          ],
        },
      ],
    },
  );
  const grants = await grant(["reading"]);
  for (const args of [
    ["find", "read the mail"],
    ["show", "mail"],
  ]) {
    const [command = "", words = ""] = args;
    const { stdout } = await invoke(
      command,
      "--catalog",
      "catalog.json",
      "--grants",
      grants,
      words,
    );
    assert.match(stdout, /curl \$MAIL_URL\/list/u, command);
    assert.doesNotMatch(stdout, /Shell: mail list/u, command);
  }
});

test("a part without a call of its own is named by its operations", async (t) => {
  const { find, grant } = await fixture(
    t,
    { "Keep tickets": 0.9 },
    { more: [tickets({})] },
  );
  assert.equal(
    (await find("--grants", await grant(["reading"]), "job")).stdout,
    "tickets: this run may use: list, show\n",
  );
  assert.equal(
    (await find("--grants", await grant(["reading", "writing"]), "job")).stdout,
    "tickets: tix list; tix new TITLE\n",
  );
});

test("a tool for special runs shows its real call to a run that holds it", async (t) => {
  const { find, grant } = await fixture(
    t,
    { "Read a private page": 0.9 },
    {
      more: [
        {
          id: "private-page",
          kind: "cli",
          name: "Read a private page",
          interface: "Shell: fetch-private URL",
          call: "only in a run that was granted it",
          sandbox_reach: [
            {
              operations: ["all"],
              route: "local-program",
              status: "granted",
              packages: ["private"],
              call: "fetch-private URL",
            },
          ],
        },
      ],
    },
  );
  assert.equal(
    (await find("--grants", await grant(["private"]), "job")).stdout,
    "private-page: fetch-private URL\n",
  );
  assert.equal((await find("--open", "private page")).stdout, "");
});

test("no answer names a part that the run lacks", async (t) => {
  const { find, grant, invoke } = await fixture(
    t,
    {},
    { classifier: false, more: [tickets()] },
  );
  const grants = await grant(["reading"]);
  const scoped = ["--catalog", "catalog.json", "--grants", grants];
  for (const { stdout, stderr } of [
    await find("--grants", grants, "keep tickets"),
    await invoke("show", ...scoped, "tickets"),
  ]) {
    assert.match(stdout, /tix list/u);
    assert.doesNotMatch(stdout + stderr, /tix new|"new"|writing/u);
  }
  const lacking = await invoke("show", ...scoped, "resize");
  const unknown = await invoke("show", ...scoped, "no-such-tool");
  assert.deepEqual(lacking, unknown);
});

test("the best keyword match follows the classifier's tools, once and within the limit", async (t) => {
  const { find } = await fixture(t, { "Send a letter": 0.9 });
  assert.equal(
    (await find("shrink a photo")).stdout,
    "letter: Send a letter\nresize: pic resize FILE --out NEW\n",
  );
  assert.equal(
    (await find("--limit", "1", "shrink a photo")).stdout,
    "letter: Send a letter\n",
  );
  assert.equal(
    (await find("send a letter")).stdout,
    "letter: Send a letter\n",
    "a tool that both found stands there once",
  );
});

test("when the classifier finds no tool, find prints none and names the nearest in its message, without the call", async (t) => {
  const { find } = await fixture(t, { "Send a letter": 0.001 });
  const { status, stdout, stderr } = await find("shrink a photo");
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(
    stderr,
    /^toolshed: No tool fits\. Nearest by words alone, and probably not it: resize \(.+\)\.\n$/,
  );
  assert.doesNotMatch(stderr, /pic resize/);
  const far = await find("water the plants");
  assert.deepEqual(
    [far.status, far.stdout, far.stderr],
    [1, "", "toolshed: No tool fits.\n"],
  );
});

test("one shared word of a longer job is no match", async (t) => {
  const { find } = await fixture(t, {}, { classifier: false });
  const photo = "resize: pic resize FILE --out NEW\n";
  assert.equal((await find("shrink a photo")).stdout, photo);
  assert.equal((await find("photo")).stdout, photo, "a job of one word");
  for (const job of ["frame a photo for grandma", "send flowers to grandma"]) {
    const { status, stdout } = await find(job);
    assert.deepEqual([status, stdout], [1, ""], job);
  }
});

test("with --wait, find stops waiting for the classifier and ranks by keywords", async (t) => {
  const { find } = await fixture(t, {}, { silent: true });
  const began = performance.now();
  const answer = await find("--wait", "0.3", "--limit", "1", "shrink a photo");
  assert.ok(performance.now() - began < 5000);
  assert.equal(answer.stdout, "resize: Resize a picture\n");
  assert.match(
    answer.stderr,
    /did not answer within 0\.3 seconds.*Used keyword search.*--wait/,
  );
  const uneven = await find(
    "--wait",
    "0.2011",
    "--limit",
    "1",
    "shrink a photo",
  );
  assert.equal(uneven.stdout, "resize: Resize a picture\n");
  for (const wait of ["0", "soon"]) {
    const { status, stderr } = await find("--wait", wait, "job");
    assert.equal(status, 2);
    assert.match(stderr, /--wait must be a number of seconds above 0/);
  }
});

test("with --open, find leaves out the tools whose call begins with only, before it asks", async (t) => {
  const { calls, find } = await fixture(
    t,
    { "Resize a picture": 0.6, "Compare two pictures": 0.3 },
    { call: "only in a sealed run" },
  );
  assert.match((await find("shrink a photo")).stdout, /^resize: only in a/);
  assert.equal(
    (await find("--open", "shrink a photo")).stdout,
    "compare: pic compare A B\n",
  );
  assert.equal(Object.keys(calls[1].questions.route.criteria).length, 3);
});

test("--limit takes a positive integer once, or all to lift the configured number", async (t) => {
  const scores = {
    "Resize a picture": 0.4,
    "Compare two pictures": 0.3,
    "Send a letter": 0.2,
  };
  const { calls, find } = await fixture(t, scores, {
    settings: { resultLimit: 1 },
  });
  assert.equal(
    (await find("--limit", "all", "job")).stdout.trim().split("\n").length,
    3,
  );
  const bad = await find("--limit", "0", "job");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--limit must be a positive integer or all/);
  const twice = await find("--limit", "1", "--limit", "2", "job");
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /--limit can only be supplied once/);
  assert.equal(calls.length, 1);
});

test("a refused request names the status without the server's text", async (t) => {
  const { calls, find } = await fixture(t, {}, { status: 422 });
  assert.deepEqual(await find("resize"), {
    status: 0,
    stdout: "resize: Resize a picture\n",
    stderr:
      "toolshed: The classifier refused the request (HTTP 422). Used keyword search. These may not fit. toolshed show ID gives the call.\n",
  });
  assert.equal(calls.length, 1);
});
