// What the finder says and does where the real Pi is hard to steer: servers that still connect, whole servers in an entry,
// a broken catalog and a reload. A small stand-in plays Pi.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { compile } from "../../lib/catalog.mjs";
import findTool, { settings, short } from "../../pi/find-tool.mjs";
import { keepEnv, tempDir } from "../helpers/temp.mjs";

/** @param {string} name */
const tool = (name, description = `Does ${name}.`) => ({
  name,
  description,
  exposure: "codemode",
  parameters: {
    type: "object",
    properties: { room: { enum: ["hall", "attic"] } },
    required: [],
  },
});

/** Loads the finder into a stand-in for Pi.
 * @param {import("node:test").TestContext} t
 * @param {{tools?: any[], pending?: string[], settings?: object, branch?: object[]}} options */
async function load(
  t,
  { tools = [], pending = [], settings = {}, branch = [] },
) {
  const dir = await tempDir(t);
  keepEnv(t);
  process.env.XDG_CONFIG_HOME = dir;
  // The computer's own package entries must not reach a test.
  process.env.XDG_DATA_HOME = dir;
  delete process.env.PI_DELEGATED_RUN;
  delete process.env.PI_DELEGATED_RUN_FOLDER;
  mkdirSync(join(dir, "toolshed"));
  writeFileSync(join(dir, "toolshed/pi.json"), '{"hideTools":true}');
  writeFileSync(join(dir, "toolshed/settings.json"), JSON.stringify(settings));
  /** @type {Record<string, (event: object, ctx?: object) => unknown>} */
  const on = {};
  /** @type {any} */
  let finder;
  let gone = false;
  /** @type {string[]} */
  const notices = [];
  let prepared = 0;
  /** What Pi's objects do after a reload. @template T @param {T} value @returns {T} */
  const live = (value) => {
    assert.equal(gone, false, "the old session was touched");
    return value;
  };
  let begun = false;
  /** Loads the finder as Pi does, once, before a session starts. */
  const begin = () => {
    if (begun) return;
    begun = true;
    findTool(pi);
  };
  const pi = {
    registerTool: (/** @type {any} */ one) => {
      finder = one;
    },
    on: (/** @type {string} */ name, /** @type {any} */ handler) => {
      on[name] = handler;
    },
    appendEntry: () => live(undefined),
    events: { emit: () => live(undefined) },
    getSettings: () => live({}),
    getActiveTools: () => live(["codemode", "find_tool"]),
    getAllTools: () => live(tools),
    setActiveTools: () => {
      prepared += live(1);
    },
    getPendingNamespaces: () =>
      live(pending.map((name) => ({ namespace: { name } }))),
  };
  const notify = (/** @type {string} */ text) => notices.push(live(text));
  const start = () => {
    begin();
    return on.session_start?.(
      {},
      {
        model: null,
        ui: { notify },
        sessionManager: { getBranch: () => branch },
      },
    );
  };
  const send = () => on.before_agent_start?.({});
  return {
    dir,
    begin,
    notices,
    prepared: () => prepared,
    added: () => Boolean(finder),
    /** Whether Pi is to decide by itself if the finder is on. */
    left: () => finder.defaultActive === false,
    start,
    end: () => {
      on.session_shutdown?.({});
      gone = true;
    },
    /** Sends a message. */
    send,
    /** Starts a session and sends its first message. */
    first: async () => {
      await start();
      await send();
    },
    /** What the start of a session says about the finder. @returns {Promise<string[]>} */
    rules: async () => {
      /** @type {any} */
      const options = { toolGuidelines: {} };
      const all = [{ name: "codemode" }, ...tools];
      finder.prepareLoadout({ declared: all, callable: all });
      await on.before_agent_start?.({ systemPromptOptions: options });
      return options.toolGuidelines.find_tool ?? [];
    },
    ask: async (/** @type {string} */ job) => {
      if (!finder) await start();
      return (await finder.execute("1", { job })).content[0].text;
    },
  };
}

test("servers that still connect are named, and the search goes on without them", async (t) => {
  const pi = await load(t, {
    tools: [tool("lamp_on", "Turn on a lamp.")],
    pending: ["mcp__garden"],
  });
  const said = await pi.ask("turn on a lamp");
  assert.match(
    said,
    /^lamp_on: in codemode, return await tools\.lamp_on\(\{room\?: hall\|attic\}\)\n {2}Turn on a lamp\./,
  );
  assert.match(said, /Still connecting, so not searched: mcp__garden\./);
  assert.match(await pi.ask("fly to the moon"), /^No tool fits\./);
});

test("a broken catalog is said once, and every tool stays in view", async (t) => {
  const pi = await load(t, { settings: { catalog: "/nowhere/catalog.json" } });
  await pi.first();
  assert.equal(pi.notices.length, 1);
  assert.match(
    pi.notices[0] ?? "",
    /^Toolshed cannot search, so every tool stays in view\. .*catalog/,
  );
  // Once to hide the tools, and once to bring them back before the first request.
  assert.equal(pi.prepared(), 2);
});

test("beside another find_tool, the finder adds and hides nothing, and says once whose tool is there", async (t) => {
  const other = {
    ...tool("find_tool"),
    exposure: "direct",
    sourceInfo: { path: "/opt/theirs/finder.ts" },
  };
  const pi = await load(t, { tools: [other] });
  await pi.start();
  assert.deepEqual([pi.added(), pi.prepared()], [false, 0]);
  assert.equal(pi.notices.length, 1);
  assert.match(
    pi.notices[0] ?? "",
    /already has a find_tool, from \/opt\/theirs\/finder\.ts\./,
  );
});

test("a finder that works says nothing", async (t) => {
  const pi = await load(t, {});
  await pi.first();
  assert.deepEqual([pi.notices.length, pi.prepared()], [0, 1]);
});

test("a reload during the first check or a search touches nothing of the old session", async (t) => {
  // A catalog that cannot be read, because only then the check has something to say when it ends.
  const starting = await load(t, {
    settings: { catalog: "/nowhere/catalog.json" },
  });
  const first = starting.first();
  starting.end();
  await first;
  assert.deepEqual(starting.notices, []);
  const asking = await load(t, { tools: [tool("lamp_on", "Turn on a lamp.")] });
  await asking.start();
  const answer = asking.ask("turn on a lamp");
  asking.end();
  assert.match(await answer, /^lamp_on: /);
});

/** Gives a session a catalog with these entries. @param {string} dir @param {object[]} entries */
async function catalogOf(dir, entries) {
  const sources = [{ id: "own", adapter: "declarations", file: "own.json" }];
  writeFileSync(
    join(dir, "own.json"),
    JSON.stringify({ schema: "toolshed.declarations.v1", entries }),
  );
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({ schema: "toolshed.config.v1", sources }),
  );
  const { catalog } = await compile(join(dir, "config.json"));
  writeFileSync(join(dir, "catalog.json"), JSON.stringify(catalog));
  writeFileSync(
    join(dir, "toolshed/settings.json"),
    JSON.stringify({ catalog: join(dir, "catalog.json") }),
  );
}

test("nothing runs while Pi loads, a session starts without waiting for the first check, and its first message waits", async (t) => {
  const pi = await load(t, { settings: { catalog: "/nowhere/catalog.json" } });
  const before = process.getActiveResourcesInfo();
  pi.begin();
  assert.deepEqual(process.getActiveResourcesInfo(), before);
  await pi.start();
  assert.deepEqual([pi.notices.length, pi.prepared()], [0, 1]);
  await pi.send();
  assert.equal(pi.notices.length, 1);
});

test("an entry for whole servers leads to their tools, also when a server's name has a hyphen", async (t) => {
  const many = Array.from({ length: 7 }, (_, i) => tool(`mcp__big_one__t${i}`));
  const pi = await load(t, { tools: [tool("mcp__my_desk__dust"), ...many] });
  await catalogOf(pi.dir, [
    {
      id: "house",
      kind: "mcp",
      name: "Look after the house",
      interface: "mcp__my-desk__* and mcp__big-one__* and mcp__off__*",
    },
  ]);
  const said = await pi.ask("look after the house");
  assert.match(said, /return await tools\.mcp__my_desk__dust\(/);
  assert.match(
    said,
    /MCP server big-one, 7 tools\. In codemode, find the right ones first: return await api\(\{ query: "look after the house", namespace: "mcp__big_one" \}\)/,
  );
  assert.match(said, /The MCP server off is not connected in this session\./);
});

test("the start of a session shows a program that the settings name by its entry, and no other entry", async (t) => {
  const settings = ["ticket-list", "lamp_on", "nursery", "gone", "scan-page"];
  const pi = await load(t, { tools: [tool("lamp_on"), tool("fan_on")] });
  writeFileSync(
    join(pi.dir, "toolshed/pi.json"),
    JSON.stringify({ hideTools: true, named: settings }),
  );
  await catalogOf(pi.dir, [
    { id: "ticket-list", kind: "cli", name: "List tickets", call: "tix list" },
    { id: "ticket-new", kind: "cli", name: "New ticket", call: "tix new" },
    {
      id: "nursery",
      kind: "native",
      name: "Move plants",
      interface: "fan_on",
      call: "fan_on after dusk",
    },
    {
      id: "scan-page",
      kind: "cli",
      name: "Scan a page",
      call: "only in a run with a scanner",
    },
  ]);
  await pi.start();
  const rules = await pi.rules();
  assert.match(rules[1] ?? "", /tools\.lamp_on\(/);
  assert.deepEqual(rules.slice(2), ["In a shell: tix list"]);
});

test("an entry with the ID of a tool keeps its own call and details, beside the call that works now", async (t) => {
  const pi = await load(t, { tools: [tool("lamp-on", "Turn on a lamp.")] });
  await catalogOf(pi.dir, [
    {
      id: "lamp-on",
      kind: "native",
      name: "Turn on a lamp in a room",
      interface: "lamp-on",
      call: "lamp-on after a look at the fuse",
      requirements: ["A working fuse"],
    },
  ]);
  assert.match(
    await pi.ask("turn on a lamp"),
    /^lamp-on: lamp-on after a look at the fuse\n {2}in codemode, return await tools\["lamp-on"\]\(/,
  );
  const details = await pi.ask("lamp-on");
  assert.match(
    details,
    /return await tools\["lamp-on"\]\([\s\S]*Turn on a lamp\./,
  );
  assert.match(details, /lamp-on after a look at the fuse/);
  assert.match(details, /Requires: A working fuse/);
});

test("IDs and names with a colon keep their calls", async (t) => {
  const pi = await load(t, {
    tools: [tool("lamp_on", "Turn on a lamp."), tool("ns:water", "Water it.")],
  });
  await catalogOf(pi.dir, [
    {
      id: "ns:lamp",
      kind: "native",
      name: "Turn on a lamp",
      interface: "lamp_on",
      call: "lamp_on",
    },
  ]);
  assert.match(
    await pi.ask("turn on a lamp"),
    /^ns:lamp: lamp_on\n {2}in codemode, return await tools\.lamp_on\(/,
  );
  assert.match(
    await pi.ask("water"),
    /^ns:water: in codemode, return await tools\["ns:water"\]\(/,
  );
});

test("each answer belongs to its own entry, whatever the IDs, names and calls look like", async (t) => {
  const pi = await load(t, {
    tools: [
      tool("send_mail", "Send a letter."),
      tool("ns:lamp", "Light a lamp."),
      tool("пол.мыть", "Wash it."),
      tool("two", "Do two things."),
    ],
  });
  await catalogOf(pi.dir, [
    {
      id: "mail",
      kind: "native",
      name: "Check the mailbox",
      interface: "two",
      call: "mail check",
    },
    {
      id: "mail: send",
      kind: "native",
      name: "Dispatch a letter",
      interface: "send_mail",
      call: "dispatch\n a letter",
    },
    {
      id: "room",
      kind: "native",
      name: "Illuminate a room",
      interface: "ns:lamp",
      call: "only in a dark room",
    },
    {
      id: "floor",
      kind: "native",
      name: "Clean the floor",
      interface: "пол.мыть",
      call: "the floor tool",
    },
    {
      id: "blank",
      kind: "native",
      name: "Double work",
      interface: "two",
      call: " ",
    },
  ]);
  for (const [job, call] of [
    ["dispatch a letter", "tools.send_mail("],
    ["illuminate a room", 'tools["ns:lamp"]('],
    ["clean the floor", 'tools["пол.мыть"]('],
    ["double work", "tools.two("],
  ]) {
    const said = await pi.ask(job ?? "");
    assert.ok(said.includes(`in codemode, return await ${call}`), said);
  }
  assert.doesNotMatch(await pi.ask("dispatch a letter"), /tools\.two/);
  assert.match(await pi.ask("blank"), /blank: two(\n|$)/);
});

test("an entry that reads like a tool hides neither that tool nor the one it covers", async (t) => {
  const pi = await load(t, {
    tools: [
      tool("read", "Read a file."),
      tool("vault_read", "Open the safe."),
      tool("ns:lamp", "Light a lamp."),
      tool("lamp", "Check the warning light of a car."),
    ],
  });
  await catalogOf(pi.dir, [
    {
      id: "read",
      kind: "native",
      name: "Read the notes of the vault",
      interface: "vault_read",
      call: "read",
    },
    {
      id: "room",
      kind: "native",
      name: "Illuminate a room",
      interface: "ns:lamp",
      call: "light a room",
    },
  ]);
  const vault = await pi.ask("notes of the vault");
  assert.match(vault, /return await tools\.vault_read\(/);
  assert.match(vault, /return await tools\.read\(/);
  assert.match(
    await pi.ask("warning light of a car"),
    /^lamp: in codemode, return await tools\.lamp\(/,
  );
  const room = await pi.ask("illuminate a room");
  assert.match(room, /tools\["ns:lamp"\]\(/);
  assert.doesNotMatch(room, /tools\.lamp\(/);
  // By its ID, an entry leads to the same calls.
  assert.match(
    await pi.ask("room"),
    /^room: light a room\nns:lamp\n {2}in codemode, return await tools\["ns:lamp"\]\(/,
  );
});

test("a search waits 15 seconds for a classifier, unless the settings say otherwise", async (t) => {
  const pi = await load(t, {});
  assert.equal(settings().waitSeconds, 15);
  for (const [text, wait] of /** @type {const} */ ([
    ["2.5", 2.5],
    ["0", 0],
    ["-1", 15],
  ])) {
    writeFileSync(join(pi.dir, "toolshed/pi.json"), `{"waitSeconds":${text}}`);
    assert.equal(settings().waitSeconds, wait);
  }
});

test("settings of the wrong kind count as absent", async (t) => {
  const pi = await load(t, { tools: [tool("lamp_on", "Turn on a lamp.")] });
  writeFileSync(
    join(pi.dir, "toolshed/pi.json"),
    '{"hideTools":true,"waitSeconds":1e309}',
  );
  assert.match(await pi.ask("turn on a lamp"), /^lamp_on: /);
  assert.deepEqual(
    short(
      { properties: { 0: { description: "Kept?" } } },
      /** @type {any} */ ("bad"),
    ),
    { properties: { 0: {} } },
  );
});

test("a form in the settings stands for a whole field, also inside a list", () => {
  const form = {
    type: "object",
    properties: {
      rows: {
        type: "array",
        items: {
          type: "object",
          properties: { cell: { anyOf: [{ type: "string" }] } },
        },
      },
    },
  };
  const cell = { type: "string", description: "Text" };
  assert.deepEqual(
    short(form, { "rows.cell": cell }).properties.rows.items.properties.cell,
    cell,
  );
});

test("a shorter text changes no more of a tool's form than its descriptions", () => {
  const form = {
    type: "object",
    properties: {
      size: {
        type: "array",
        description: "Long.",
        items: [
          { type: "number", description: "Width." },
          { type: "number", description: "Height." },
        ],
      },
      rows: {
        type: "array",
        items: {
          type: "object",
          properties: { name: { type: "string", description: "Long." } },
        },
      },
    },
  };
  assert.deepEqual(short(form, { size: "Short.", "rows.name": "Name." }), {
    type: "object",
    properties: {
      size: {
        type: "array",
        description: "Short.",
        items: [{ type: "number" }, { type: "number" }],
      },
      rows: {
        type: "array",
        items: {
          type: "object",
          properties: { name: { type: "string", description: "Name." } },
        },
      },
    },
  });
});

/** Puts a package's entry file where installed packages put it. @param {string} dir @param {string} name @param {string} text */
function install(dir, name, text) {
  mkdirSync(join(dir, "toolshed/entries"), { recursive: true });
  writeFileSync(join(dir, `toolshed/entries/${name}.json`), text);
}

/** @param {...object} entries */
const offered = (...entries) =>
  JSON.stringify({ schema: "toolshed.declarations.v1", entries });

const sprinkler = {
  id: "sprinkler",
  kind: "cli",
  name: "Water the plants",
  call: "sprinkler run BED",
  requirements: ["A full tank"],
};

test("a package's program is found without a catalog, and its ID gives the details", async (t) => {
  const pi = await load(t, {});
  install(pi.dir, "sprinkler", offered(sprinkler));
  await pi.first();
  assert.deepEqual([pi.notices, pi.prepared()], [[], 1]);
  assert.match(
    await pi.ask("water the plants"),
    /^sprinkler: sprinkler run BED/,
  );
  assert.match(
    await pi.ask("sprinkler"),
    /^sprinkler: sprinkler run BED\nRequires: A full tank/,
  );
});

test("a package's entry for a tool of the session leads to the call of that tool", async (t) => {
  const pi = await load(t, { tools: [tool("garden_water", "Pour.")] });
  install(
    pi.dir,
    "garden",
    offered({
      id: "beds",
      kind: "native",
      name: "Water the plants",
      interface: "garden_water",
    }),
  );
  assert.match(
    await pi.ask("water the plants"),
    /^beds: garden_water\n {2}in codemode, return await tools\.garden_water\(/,
  );
});

test("a package file that cannot be used is named, and the finder goes on", async (t) => {
  const pi = await load(t, {});
  install(pi.dir, "sprinkler", offered(sprinkler));
  install(pi.dir, "broken", "{");
  const notice = /toolshed: Skipped package entry file .*broken\.json/;
  await pi.first();
  assert.equal(pi.notices.length, 1);
  assert.match(pi.notices[0] ?? "", notice);
  assert.equal(pi.prepared(), 1);
  for (const job of ["water the plants", "sprinkler"]) {
    const said = await pi.ask(job);
    assert.match(said, /^sprinkler: sprinkler run BED/);
    assert.equal(said.match(new RegExp(notice, "g"))?.length, 1, said);
  }
});

test("beside a catalog, a package file that cannot be used is named at the start", async (t) => {
  const pi = await load(t, {});
  await catalogOf(pi.dir, [
    { id: "lamp", kind: "cli", name: "Light a lamp", call: "lamp on" },
  ]);
  install(pi.dir, "broken", "{");
  await pi.first();
  assert.equal(pi.notices.length, 1);
  assert.match(
    pi.notices[0] ?? "",
    /Skipped package entry file .*broken\.json/,
  );
  assert.equal(pi.prepared(), 1);
});

test("the catalog's entry wins in the finder too, and packageEntries turns the entries off", async (t) => {
  const pi = await load(t, {});
  await catalogOf(pi.dir, [
    {
      id: "mine",
      kind: "cli",
      name: "Water by hand",
      call: "sprinkler hold",
    },
  ]);
  install(pi.dir, "sprinkler", offered(sprinkler));
  assert.equal(
    await pi.ask("water"),
    "mine: sprinkler hold\ntoolshed: Keyword search, so a tool here may not fit.",
  );
  assert.doesNotMatch(await pi.ask("sprinkler"), /full tank/);
  writeFileSync(
    join(pi.dir, "toolshed/settings.json"),
    '{"packageEntries":false}',
  );
  assert.match(await pi.ask("water the plants"), /^No tool fits\./);
  assert.doesNotMatch(await pi.ask("sprinkler"), /full tank/);
});

test("when the classifier is too slow, the finder names the setting that a person of Pi can change", async (t) => {
  const pi = await load(t, { tools: [tool("garden_water", "Water plants.")] });
  const server = createServer(() => {}); // It takes the question and never answers.
  await new Promise((done) => server.listen(0, "127.0.0.1", () => done(null)));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = /** @type {import("node:net").AddressInfo} */ (
    server.address()
  );
  writeFileSync(
    join(pi.dir, "toolshed/settings.json"),
    `{"classifier":{"url":"http://127.0.0.1:${port}","model":"example-model"}}`,
  );
  writeFileSync(join(pi.dir, "toolshed/pi.json"), '{"waitSeconds":0.3}');
  const said = await pi.ask("water the plants");
  assert.match(said, /did not answer within 0\.3 seconds/);
  assert.match(said, /waitSeconds in .*pi\.json/);
  assert.doesNotMatch(said, /--wait/);
});

test("when the classifier gives no answer, the finder says so first and names tools without their calls", async (t) => {
  const pi = await load(t, {
    tools: [
      tool("garden_water", "Water the plants in the garden."),
      /** @type {any} */ ({ ...tool("water_plants"), description: undefined }),
    ],
  });
  install(pi.dir, "sprinkler", offered(sprinkler));
  // Nothing listens on this port.
  writeFileSync(
    join(pi.dir, "toolshed/settings.json"),
    '{"classifier":{"url":"http://127.0.0.1:9","model":"example-model"}}',
  );
  const said = await pi.ask("water the plants");
  const [first = "", ...names] = said.split("\n");
  assert.match(first, /^Classifier search unavailable\. Used keyword search\./);
  assert.match(first, /ask here for its ID/);
  assert.deepEqual(names.sort(), [
    "garden_water: Water the plants in the garden.",
    "sprinkler: Water the plants",
    "water_plants: water_plants",
  ]);
  assert.doesNotMatch(said, /sprinkler run|tools\.garden_water|toolshed show/);
  // The ID leads to the call, so the right tool is one step away.
  assert.match(await pi.ask("sprinkler"), /^sprinkler: sprinkler run BED/);
});

test("the details of an entry escape its control characters and keep its lines", async (t) => {
  const pi = await load(t, {});
  install(
    pi.dir,
    "sprinkler",
    offered({
      ...sprinkler,
      call: "sprinkler run \u001b[2JBED",
      interface: "Shell: sprinkler run BED",
      requirements: ["A full \u001b[31mtank"],
      sideEffects: ["Opens the \u009bwater"],
    }),
  );
  assert.equal(
    await pi.ask("sprinkler"),
    [
      "sprinkler: sprinkler run \\u001b[2JBED",
      "Shell: sprinkler run BED",
      "Requires: A full \\u001b[31mtank",
      "Changes: Opens the \\u009bwater",
    ].join("\n"),
  );
});

test("a session from before the finder gets it, however often it is opened without a request", async (t) => {
  const asked = {
    type: "message",
    message: { role: "system", toolsAdded: [{ name: "read" }] },
  };
  const there = { type: "custom", customType: "toolshed-finder-added" };
  for (const [branch, left] of /** @type {[object[], boolean][]} */ ([
    [[], false],
    [[asked], false],
    [[asked, there], false],
    [[there, asked], true],
  ])) {
    const pi = await load(t, { branch });
    await pi.start();
    assert.equal(pi.left(), left, JSON.stringify(branch));
  }
});
