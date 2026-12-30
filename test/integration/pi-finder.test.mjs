// What the finder says and does where the real Pi is hard to steer: servers that still connect, whole servers in an entry,
// a broken catalog and a reload. A small stand-in plays Pi.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { compile } from "../../lib/catalog.mjs";
import findTool, { short } from "../../pi/find-tool.mjs";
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
 * @param {{tools?: any[], pending?: string[], settings?: object}} options */
async function load(t, { tools = [], pending = [], settings = {} }) {
  const dir = await tempDir(t);
  keepEnv(t);
  process.env.XDG_CONFIG_HOME = dir;
  // The computer's own package entries must not reach a test.
  process.env.XDG_DATA_HOME = dir;
  delete process.env.PI_DELEGATED_RUN;
  delete process.env.PI_DELEGATED_RUN_FOLDER;
  mkdirSync(join(dir, "toolshed"));
  writeFileSync(join(dir, "toolshed/pi.json"), '{"enabled":true}');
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
  findTool({
    registerTool: (/** @type {any} */ one) => {
      finder = one;
    },
    on: (/** @type {string} */ name, /** @type {any} */ handler) => {
      on[name] = handler;
    },
    getSettings: () => live({}),
    getActiveTools: () => live(["codemode", "find_tool"]),
    getAllTools: () => live(tools),
    setActiveTools: () => {
      prepared += live(1);
    },
    getPendingNamespaces: () =>
      live(pending.map((name) => ({ namespace: { name } }))),
  });
  const notify = (/** @type {string} */ text) => notices.push(live(text));
  return {
    dir,
    notices,
    prepared: () => prepared,
    start: () => on.session_start?.({}, { model: null, ui: { notify } }),
    end: () => {
      on.session_shutdown?.({});
      gone = true;
    },
    ask: async (/** @type {string} */ job) =>
      (await finder.execute("1", { job })).content[0].text,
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
  await pi.start();
  assert.equal(pi.notices.length, 1);
  assert.match(
    pi.notices[0] ?? "",
    /^Toolshed cannot search, so every tool stays in view\. .*catalog/,
  );
  assert.equal(pi.prepared(), 0);
});

test("a finder that works says nothing", async (t) => {
  const pi = await load(t, {});
  await pi.start();
  assert.deepEqual([pi.notices.length, pi.prepared()], [0, 1]);
});

test("a reload during the first check or a search touches nothing of the old session", async (t) => {
  const starting = await load(t, {});
  const started = starting.start();
  starting.end();
  await started;
  const asking = await load(t, { tools: [tool("lamp_on", "Turn on a lamp.")] });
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

test("settings of the wrong kind count as absent", async (t) => {
  const pi = await load(t, { tools: [tool("lamp_on", "Turn on a lamp.")] });
  writeFileSync(
    join(pi.dir, "toolshed/pi.json"),
    '{"enabled":true,"waitSeconds":1e309}',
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
  await pi.start();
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
  await pi.start();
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
  await pi.start();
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
    "mine: sprinkler hold\ntoolshed: Keyword search.",
  );
  assert.doesNotMatch(await pi.ask("sprinkler"), /full tank/);
  writeFileSync(
    join(pi.dir, "toolshed/settings.json"),
    '{"packageEntries":false}',
  );
  assert.match(await pi.ask("water the plants"), /^No tool fits\./);
  assert.doesNotMatch(await pi.ask("sprinkler"), /full tank/);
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
