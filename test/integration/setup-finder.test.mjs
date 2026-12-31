// What setup says about hiding tools, what it asks, and what an answer changes. Each test has a home of its own. The tests
// with the installed Pi are skipped by name where there is none, and no test asks a model.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, relative } from "node:path";
import { test } from "node:test";
import { runSetup } from "../../lib/setup.mjs";
import { fakeModel } from "../helpers/fake-model.mjs";
import { keepEnv, tempDir } from "../helpers/temp.mjs";

const skip =
  spawnSync("pi", ["--version"], { encoding: "utf8" }).status === 0
    ? false
    : "Pi is not installed";

const TOOLS = `export default (pi) => { for (let i = 1; i <= 20; i++) pi.registerTool({ name: "lab_" + i, label: "x",
  description: "Polish thing number " + i + " on a shelf, with a cloth, and say how it looks afterwards.",
  parameters: { type: "object", properties: { shelf: { type: "string", description: "Its number" } }, required: ["shelf"] },
  execute: async () => ({ content: [], details: {} }) }); };`;
const ROOT = join(import.meta.dirname, "../..");
/** It takes a moment to answer, as real servers do. */
const SERVER = `import { createInterface } from "node:readline";
const answers = { initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "desk", version: "1" } }),
  "tools/list": () => ({ tools: [{ name: "water", description: "Water the plants.", inputSchema: { type: "object", properties: {} } }] }) };
createInterface({ input: process.stdin }).on("line", (line) => { const { id, method, params } = JSON.parse(line);
  if (id !== undefined) setTimeout(() => console.log(JSON.stringify({ jsonrpc: "2.0", id, result: answers[method]?.(params) ?? {} })), +(process.argv[2] ?? 200)); });`;

/** A home with Pi's folder.
 * @param {import("node:test").TestContext} t
 * @param {{tools?: boolean, servers?: boolean, settings?: object | string, pi?: string}} [options] `pi` is a stand-in for the command. */
async function person(
  t,
  { tools = false, servers = false, settings, pi } = {},
) {
  const home = await tempDir(t);
  const agent = join(home, ".pi/agent");
  mkdirSync(join(agent, "extensions"), { recursive: true });
  if (tools) writeFileSync(join(agent, "extensions/lab.js"), TOOLS);
  if (servers) {
    writeFileSync(join(home, "server.mjs"), SERVER);
    const desk = {
      command: process.execPath,
      args: [join(home, "server.mjs")],
      exposure: "direct",
    };
    writeFileSync(
      join(agent, "mcp.json"),
      JSON.stringify({
        mcpServers: { desk, broken: { command: "/nowhere/server" } },
      }),
    );
  }
  const file = join(agent, "settings.json");
  if (settings !== undefined)
    writeFileSync(
      file,
      typeof settings === "string" ? settings : JSON.stringify(settings),
    );
  keepEnv(t);
  process.env.TMPDIR = home;
  for (const name of [
    "PI_CODING_AGENT_DIR",
    "XDG_CONFIG_HOME",
    "XDG_STATE_HOME",
  ])
    delete process.env[name];
  if (pi) {
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin/pi"), `#!/bin/sh\n${pi}\n`);
    chmodSync(join(home, "bin/pi"), 0o755);
    process.env.PATH = [
      join(home, "bin"),
      dirname(process.execPath),
      "/usr/bin",
      "/bin",
    ].join(delimiter);
  }
  /** @param {string} path */
  const json = (path) =>
    existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  return {
    home,
    file,
    settings: () => json(file),
    answer: () => json(join(home, ".config/toolshed/pi.json")),
    /** Runs setup. With replies, a person sits at the terminal. @param {string[]} args @param {string[]} [replies]
     * @param {{path?: string}} [more] */
    async setup(args = [], replies, { path = "" } = {}) {
      /** @type {string[]} */
      const said = [];
      const result = await runSetup(args, {
        home,
        path,
        say: (text) => said.push(text),
        ...(replies
          ? {
              ask: async (/** @type {string} */ question) => {
                said.push(question);
                if (replies.length === 0)
                  throw Object.assign(new Error("closed"), {
                    name: "AbortError",
                  });
                return replies.shift() ?? "";
              },
            }
          : {}),
      });
      return {
        status: result.status,
        said: [...said, result.stdout ?? result.stderr].join("\n"),
      };
    },
  };
}

test("setup counts, says what hiding saves, asks, and a yes and a no do what they say", {
  skip,
}, async (t) => {
  const me = await person(t, {
    tools: true,
    servers: true,
    settings: { theme: "dark" },
  });
  const yes = await me.setup([], ["maybe", "y"]);
  assert.equal(yes.status, 0, yes.said);
  // Four of Pi's own, twenty of the extension, one of the server and codemode, which the other server turns on.
  const figures = yes.said.match(
    /shows the model 26 tools .* about ([\d,]+) tokens\.\nWith hiding, 21 of them leave its view, and the start takes about ([\d,]+) tokens\.\nThat saves about ([\d,]+) tokens/,
  );
  assert.ok(figures, yes.said);
  const [now = 0, then = 0, saved = 0] = figures
    .slice(1)
    .map((one) => Number(one.replace(",", "")));
  assert.ok(now > then && saved === now - then);
  assert.match(yes.said, /Not counted, because there was no answer: broken\./);
  assert.equal(yes.said.match(/Hide the tools\? \[y\/N\]/g)?.length, 2);
  assert.deepEqual(me.answer(), { hideTools: true });
  assert.equal(me.settings().packages.length, 1);
  assert.deepEqual(
    [me.settings().theme, me.settings().defaultTools],
    ["dark", ["+codemode"]],
  );
  assert.match(
    (await me.setup(["--check"])).said,
    /find_tool in Pi: on\. Hiding tools: on\. Catalog: none\. Search: by words\./,
  );

  // The next session of this Pi starts that way.
  const model = await fakeModel(t, []);
  writeFileSync(
    join(dirname(me.file), "models.json"),
    JSON.stringify(model.models),
  );
  await once(
    spawn(
      "pi",
      [
        ...["-p", "Go.", "--no-session", "--offline"],
        ...["--provider", "example", "--model", "example-model"],
      ],
      {
        cwd: me.home,
        env: { ...process.env, HOME: me.home },
        stdio: "ignore",
        signal: t.signal,
      },
    ),
    "close",
  );
  assert.deepEqual(
    model.requests[0]?.tools?.map((tool) => tool.function.name).sort(),
    ["bash", "codemode", "edit", "find_tool", "read", "write"],
  );

  // The same figures again: what setup added itself is not the person's. The earlier answer is the default.
  const again = await me.setup([], ["n"]);
  assert.ok(again.said.includes(figures[0]), again.said);
  assert.match(again.said, /Hide the tools\? \[Y\/n\]/);
  assert.deepEqual(me.answer(), { hideTools: false });
  // The finder stays. Only what hiding needs goes.
  const { packages, ...rest } = me.settings();
  assert.equal(packages.length, 1);
  assert.deepEqual(rest, { theme: "dark" });
  assert.match(
    (await me.setup(["--check"])).said,
    /find_tool in Pi: on\. Hiding tools: off\..*Search: by words\./,
  );
});

test("setup also asks someone whom hiding saves nothing", {
  skip,
}, async (t) => {
  const me = await person(t);
  const { status, said } = await me.setup([], [""]);
  assert.equal(status, 0, said);
  assert.match(
    said,
    /shows the model 4 tools[\s\S]*With hiding, 0 of them[\s\S]*That saves nothing today: it takes about \d+ tokens more\./,
  );
  // The finder and codemode are part of the cost: a few hundred tokens each.
  assert.ok(Number(said.match(/about (\d+) tokens more/)?.[1]) > 500, said);
  assert.match(said, /Hide the tools\? \[y\/N\]/);
  assert.deepEqual(me.answer(), { hideTools: false });
  assert.equal(me.settings()?.packages.length, 1);
});

for (const [answer, says] of /** @type {const} */ ([
  ["on", /tell your agent there: Choose which of my tools stay in view/],
  ["off", /Hiding is off\./],
]))
  test(`--hide-tools ${answer} as the first setup installs the command and the skill too`, {
    skip,
  }, async (t) => {
    const me = await person(t);
    const first = await me.setup(["--hide-tools", answer], []);
    assert.equal(first.status, 0, first.said);
    assert.match(first.said, says);
    assert.doesNotMatch(first.said, /\[y\/N\]/);
    assert.ok(existsSync(join(me.home, ".local/bin/toolshed")));
    assert.ok(existsSync(join(me.home, ".pi/agent/skills/toolshed-authoring")));
    assert.equal(me.answer().hideTools, answer === "on");
    assert.equal((await me.setup(["--check"])).status, 0);
  });

for (const [before, steps, skill] of /** @type {const} */ ([
  ["a no to the skill", [["--skills", "off"]], false],
  ["a yes to the skill", [["--skills", "on"]], true],
  ["an uninstall", [[], ["--skills", "off"], ["--uninstall"]], false],
]))
  test(`--hide-tools on after only ${before} installs the command too`, {
    skip,
  }, async (t) => {
    const me = await person(t);
    for (const step of steps) await me.setup([...step]);
    const { status, said } = await me.setup(["--hide-tools", "on"]);
    assert.equal(status, 0, said);
    assert.ok(existsSync(join(me.home, ".local/bin/toolshed")));
    const link = join(me.home, ".pi/agent/skills/toolshed-authoring");
    assert.equal(existsSync(link), skill);
    assert.equal((await me.setup(["--check"])).status, 0);
  });

test("--hide-tools on brings Pi the skill when Toolshed was there before Pi", {
  skip,
}, async (t) => {
  const me = await person(t);
  rmSync(join(me.home, ".pi"), { recursive: true });
  await me.setup();
  assert.equal((await me.setup(["--hide-tools", "on"])).status, 0);
  assert.ok(existsSync(join(me.home, ".pi/agent/skills/toolshed-authoring")));
  assert.equal((await me.setup(["--check"])).status, 0);
});

test("--hide-tools leaves another program called toolshed alone, says so, and works with --prefix", {
  skip,
}, async (t) => {
  const me = await person(t);
  const link = join(me.home, ".local/bin/toolshed");
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync("/usr/bin/true", link);
  const { status, said } = await me.setup(["--hide-tools", "on"]);
  assert.equal(status, 2);
  assert.match(said, /belongs to another installation/);
  assert.equal(me.answer(), null);
  assert.equal(me.settings(), null);
  const prefix = ["--prefix", join(me.home, "tools")];
  const own = await me.setup(["--hide-tools", "on", ...prefix]);
  assert.equal(own.status, 0, own.said);
  assert.equal(readlinkSync(link), "/usr/bin/true");
  assert.equal((await me.setup(["--check", ...prefix])).status, 0);
});

test("--hide-tools adds no second command when this one is on the PATH", {
  skip,
}, async (t) => {
  const me = await person(t);
  const prefix = join(me.home, "tools");
  await me.setup(["--prefix", prefix]);
  // As version 1.2.1 left it: only the PATH leads to the command.
  rmSync(join(me.home, ".local/state/toolshed/setup-links.json"));
  const { status } = await me.setup(["--hide-tools", "on"], undefined, {
    path: join(prefix, "bin"),
  });
  assert.equal(status, 0);
  assert.equal(me.answer().hideTools, true);
  assert.ok(!existsSync(join(me.home, ".local/bin/toolshed")));
});

test("--hide-tools finds the command that --prefix put outside the PATH, and an uninstall leaves no link", {
  skip,
}, async (t) => {
  const me = await person(t);
  const prefix = join(me.home, "tools");
  const own = join(prefix, "bin/toolshed");
  const usual = join(me.home, ".local/bin/toolshed");
  const record = join(me.home, ".local/state/toolshed/setup-links.json");
  const there = (/** @type {string} */ file) =>
    lstatSync(file, { throwIfNoEntry: false }) !== undefined;
  for (const uninstall of [
    ["--uninstall"],
    ["--prefix", prefix, "--uninstall"],
  ]) {
    await me.setup(["--prefix", prefix]);
    for (const answer of ["on", "off"]) {
      const { status, said } = await me.setup(["--hide-tools", answer]);
      assert.equal(status, 0, said);
      assert.equal(there(usual), false);
    }
    // Two places, as an earlier setup left them.
    await me.setup();
    assert.ok(there(usual));
    const gone = await me.setup(uninstall);
    assert.equal(gone.status, 0, gone.said);
    assert.ok(gone.said.includes(own) && gone.said.includes(usual), gone.said);
    assert.equal(there(own) || there(usual) || there(record), false);
  }
});

test("a record of links that cannot be read stops nothing, and an uninstall leaves the links of others", async (t) => {
  const me = await person(t, { pi: "exit 1" });
  const prefix = join(me.home, "tools");
  const own = join(prefix, "bin/toolshed");
  const record = join(me.home, ".local/state/toolshed/setup-links.json");
  await me.setup(["--prefix", prefix]);
  writeFileSync(record, "{ broken");
  assert.equal((await me.setup(["--prefix", prefix])).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")).links, [own]);
  writeFileSync(record, "{ broken");
  assert.equal((await me.setup(["--prefix", prefix, "--uninstall"])).status, 0);
  assert.equal(existsSync(record), false);

  // A folder in its place, which cannot be read, written or removed as a file.
  mkdirSync(record, { recursive: true });
  assert.equal((await me.setup(["--prefix", prefix])).status, 0);
  assert.equal((await me.setup(["--prefix", prefix, "--uninstall"])).status, 0);
  assert.equal(existsSync(own), false);
  rmSync(record, { recursive: true });

  // Another checkout's command, which that checkout's own uninstall still has to find.
  const theirs = join(me.home, "theirs/toolshed");
  mkdirSync(dirname(theirs));
  symlinkSync("/usr/bin/true", theirs);
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, JSON.stringify({ links: [theirs] }));
  await me.setup(["--prefix", prefix]);
  await me.setup(["--uninstall"]);
  assert.equal(existsSync(own), false);
  assert.equal(readlinkSync(theirs), "/usr/bin/true");
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")).links, [theirs]);
});

test("a prefix that is another name of the usual place is one link", async (t) => {
  const me = await person(t, { pi: "exit 1" });
  mkdirSync(join(me.home, ".local"));
  symlinkSync(join(me.home, ".local"), join(me.home, "alias"));
  // The second is another name only where upper and lower case are the same.
  for (const name of ["alias", ".LOCAL"]) {
    const prefix = join(me.home, name);
    if (!existsSync(prefix)) continue;
    await me.setup(["--prefix", prefix]);
    await me.setup();
    const gone = await me.setup(["--uninstall"]);
    assert.equal(gone.status, 0, gone.said);
    assert.equal(gone.said.match(/Removed /g)?.length, 1);
    assert.equal(existsSync(join(me.home, ".local/bin/toolshed")), false);
    assert.equal(existsSync(join(me.home, ".local/state/toolshed")), false);
  }
});

test("without the skill, setup does not send the person to it", {
  skip,
}, async (t) => {
  const me = await person(t);
  await me.setup();
  await me.setup(["--skills", "off"]);
  const { said } = await me.setup(["--hide-tools", "on"]);
  assert.match(said, /Hiding is on\./);
  assert.doesNotMatch(said, /Choose which of my tools/);
  assert.match(said, /--skills on/);
});

test("without a terminal, setup adds the finder, hides nothing unasked, and applies an earlier answer again", {
  skip,
}, async (t) => {
  const me = await person(t, { tools: true });
  const first = await me.setup();
  assert.match(
    first.said,
    /Run script\/setup in a terminal to see what that saves/,
  );
  assert.equal(me.answer(), null);
  assert.deepEqual(Object.keys(me.settings()), ["packages"]);
  assert.match((await me.setup(["--check"])).said, /Hiding tools: off\./);
  assert.match((await me.setup(["--hide-tools", "on"])).said, /Hiding is on\./);
  // Pi's settings start afresh, for example on a new computer. The answer stays.
  writeFileSync(me.file, "{}");
  assert.match((await me.setup()).said, /Hiding is on\./);
  assert.equal(me.settings().packages.length, 1);
  assert.match(
    (await me.setup(["--hide-tools", "off"])).said,
    /Hiding is off\./,
  );
  assert.deepEqual(Object.keys(me.settings()), ["packages"]);
  assert.equal(me.settings().packages.length, 1);
});

test("beside another find_tool, setup says so, asks all the same, and the answer counts once ours is alone", {
  skip,
}, async (t) => {
  const me = await person(t, { tools: true });
  const other = join(dirname(me.file), "extensions/other.js");
  writeFileSync(
    other,
    `export default (pi) => pi.registerTool({ name: "find_tool", label: "x", description: "Someone else's finder.",
  parameters: { type: "object", properties: {} }, execute: async () => ({ content: [], details: {} }) });`,
  );
  const named = /already has a find_tool, from .*other\.js\. /g;
  const unasked = await me.setup();
  assert.equal(unasked.status, 0, unasked.said);
  assert.match(unasked.said, named);
  assert.equal(me.answer(), null);
  assert.deepEqual(Object.keys(me.settings()), ["packages"]);

  // Pi has ours by now too, and still starts.
  const { said } = await me.setup([], ["y"]);
  assert.equal(said.match(named)?.length, 1, said);
  assert.ok(said.search(named) < said.indexOf("Hide the tools?"), said);
  assert.match(said, /With hiding, 20 of them leave its view/);
  assert.match(said, /Once the other find_tool is gone, Pi's own tool_search/);
  assert.match(said, /Your answer about hiding is saved/);
  assert.doesNotMatch(said, /Hiding is on\./);
  assert.deepEqual(me.answer(), { hideTools: true });
  assert.equal(me.settings().packages.length, 1);
  assert.match(
    (await me.setup(["--check"])).said,
    /find_tool in Pi: off, because another one is there, from .*other\.js\. Hiding tools: on once that one is gone\./,
  );
  const off = await me.setup(["--hide-tools", "off"]);
  assert.match(off.said, /other\.js\. .*Your answer about hiding is saved/);
  await me.setup(["--hide-tools", "on"]);

  rmSync(other);
  const alone = await me.setup();
  assert.match(alone.said, /Hiding is on\./);
  assert.doesNotMatch(alone.said, /already has/);
  assert.match(
    (await me.setup(["--check"])).said,
    /find_tool in Pi: on\. Hiding tools: on\./,
  );
});

test("an uninstall takes out what setup added and keeps what the person changed since", {
  skip,
}, async (t) => {
  const me = await person(t, { settings: { defaultTools: ["+grep"] } });
  await me.setup();
  await me.setup(["--hide-tools", "on"]);
  const other = join(me.home, "other-package");
  mkdirSync(other);
  const now = me.settings();
  writeFileSync(
    me.file,
    JSON.stringify({
      ...now,
      theme: "light",
      packages: [...now.packages, other],
      defaultTools: [...now.defaultTools, "+ls"],
    }),
  );
  await me.setup(["--uninstall"]);
  assert.deepEqual(me.settings(), {
    theme: "light",
    packages: [other],
    defaultTools: ["+grep", "+ls"],
  });
});

for (const [
  had,
  begin,
] of /** @type {[string, {package?: boolean, codemode?: boolean}][]} */ ([
  ["the package", { package: true }],
  ["codemode", { codemode: true }],
  ["both", { package: true, codemode: true }],
]))
  test(`${had} that the person had stays after a no and an uninstall, in a settings file that is a link`, {
    skip,
  }, async (t) => {
    const me = await person(t, {
      settings: {
        theme: "dark",
        ...(begin.codemode ? { defaultTools: ["-codemode", "+codemode"] } : {}),
      },
    });
    const real = join(me.home, "settings-elsewhere.json");
    renameSync(me.file, real);
    symlinkSync(real, me.file);
    if (begin.package)
      spawnSync("pi", ["install", ROOT], {
        env: { ...process.env, HOME: me.home },
      });
    const before = me.settings();
    await me.setup(["--hide-tools", "on"]);
    assert.equal(me.settings().packages.length, 1);
    assert.equal(me.settings().defaultTools.at(-1), "+codemode");
    await me.setup(["--hide-tools", "off"]);
    assert.equal(me.settings().packages.length, 1);
    assert.deepEqual(me.settings().defaultTools, before.defaultTools);
    await me.setup(["--uninstall"]);
    assert.deepEqual({ packages: [], ...before }, me.settings());
    assert.ok(lstatSync(me.file).isSymbolicLink());
  });

test("setup still asks when the count fails inside Pi", { skip }, async (t) => {
  const me = await person(t);
  const late = join(me.home, "late");
  // Another extension with the same command, so that Pi runs neither of them under this name. It ends a Pi that is left
  // waiting, and says so.
  writeFileSync(
    join(dirname(me.file), "extensions/same.js"),
    `import { writeFileSync } from "node:fs";
    export default (pi) => { pi.registerCommand("toolshed-count", { description: "x", handler: async () => {} });
      pi.on("input", () => ({ action: "handled" }));
      setTimeout(() => { writeFileSync(${JSON.stringify(late)}, ""); process.exit(1); }, 8000).unref(); };`,
  );
  const result = await me.setup([], ["n"]);
  assert.ok(!existsSync(late), "setup waited for a count that never comes");
  assert.match(result.said, /could not be counted[\s\S]*Hide the tools\?/);
  assert.equal(result.status, 0);
});

test("an uninstall also takes back the answer, and keeps settings the person wrote", {
  skip,
}, async (t) => {
  const me = await person(t);
  await me.setup();
  const state = join(me.home, ".local/state/toolshed/setup-finder.json");
  for (const answer of ["on", "off"]) {
    await me.setup(["--hide-tools", answer]);
    await me.setup(["--uninstall"]);
    assert.equal(me.answer(), null);
    assert.equal(existsSync(dirname(state)), false);
    assert.equal(existsSync(join(me.home, ".config/toolshed")), false);
    // Installed again without a terminal, nothing is hidden unasked.
    await me.setup();
    assert.equal(me.settings()?.defaultTools, undefined);
  }
  const own = join(me.home, ".config/toolshed/pi.json");
  mkdirSync(dirname(own), { recursive: true });
  writeFileSync(own, JSON.stringify({ tools: 5 }));
  await me.setup(["--hide-tools", "on"]);
  await me.setup(["--hide-tools", "off"]);
  assert.deepEqual(me.answer(), { tools: 5, hideTools: false });
  await me.setup(["--uninstall"]);
  assert.deepEqual(me.answer(), { tools: 5 });
  await me.setup();
  writeFileSync(own, JSON.stringify({ hideTools: false }));
  await me.setup(["--hide-tools", "off"]);
  await me.setup(["--uninstall"]);
  assert.deepEqual(me.answer(), { hideTools: false });
});

for (const [answer, more] of /** @type {const} */ ([
  ["yes", { packages: 1, defaultTools: ["+codemode"] }],
  ["no", { packages: 1, defaultTools: undefined }],
]))
  test(`the ${answer} of an earlier version is kept, and moves to the new setting`, {
    skip,
  }, async (t) => {
    const me = await person(t);
    const own = join(me.home, ".config/toolshed/pi.json");
    mkdirSync(dirname(own), { recursive: true });
    writeFileSync(own, JSON.stringify({ enabled: answer === "yes", tools: 5 }));
    await me.setup();
    assert.deepEqual(me.answer(), { tools: 5, hideTools: answer === "yes" });
    assert.equal(me.settings().packages.length, more.packages);
    assert.deepEqual(me.settings().defaultTools, more.defaultTools);
  });

test("setup ends with what to tell an agent, until there is a catalog", async (t) => {
  const me = await person(t);
  const ask = "Set up a first Toolshed catalog for me.";
  const last = async (/** @type {string[]} */ args) =>
    (await me.setup(args)).said.split("\n").at(-1) ?? "";
  assert.ok((await last([])).includes(ask));
  assert.ok(!(await last(["--check"])).includes(ask));
  await me.setup(["--skills", "off"]);
  assert.ok(!(await last([])).includes(ask), "no agent has the skill");
  await me.setup(["--skills", "on"]);
  const file = join(me.home, ".config/toolshed/settings.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '{"catalog":"/example/catalog.json"}');
  assert.ok(!(await last([])).includes(ask), "there is a catalog");
});

test("an uninstall says when a catalog is still there, and leaves it alone", async (t) => {
  const me = await person(t);
  const file = join(me.home, ".config/toolshed/settings.json");
  mkdirSync(dirname(file), { recursive: true });
  for (const [text, says] of /** @type {[string, boolean][]} */ ([
    ['{"catalog":"/example/home/toolshed/catalog.json"}', true],
    ["{}", false],
    ["{not json", false],
  ])) {
    await me.setup(["--hide-tools", "off"]);
    // Someone who keeps their settings elsewhere has a link here.
    const real = join(me.home, "settings-elsewhere.json");
    writeFileSync(real, text);
    if (!existsSync(file)) symlinkSync(real, file);
    await me.setup();
    const { status, said } = await me.setup(["--uninstall"]);
    assert.equal(status, 0, said);
    assert.equal(
      said.includes("/example/home/toolshed/catalog.json is still there"),
      says,
      said,
    );
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

test("the count waits for each server by its own name, and nothing on standard error disturbs it", {
  skip,
}, async (t) => {
  const me = await person(t, { servers: true });
  const agent = dirname(me.file);
  /** @param {number} delay */
  const server = (delay) => ({
    command: process.execPath,
    args: [join(me.home, "server.mjs"), String(delay)],
    exposure: "direct",
  });
  writeFileSync(
    join(agent, "mcp.json"),
    JSON.stringify({
      mcpServers: { desk: server(600), "desk-two": server(1) },
    }),
  );
  writeFileSync(
    join(agent, "extensions/loud.js"),
    `console.error("{ a warning"); export default (pi) => { setInterval(() => process.stderr.write("x"), 5).unref(); };`,
  );
  const { said } = await me.setup([], ["n"]);
  assert.match(said, /shows the model 6 tools/);
  assert.doesNotMatch(said, /Not counted/);
});

test("a question that an extension asks at the start does not hold setup up", {
  skip,
}, async (t) => {
  const me = await person(t);
  const late = join(me.home, "late");
  // Its timer keeps Pi alive. It ends a Pi that is left waiting, and says so.
  writeFileSync(
    join(dirname(me.file), "extensions/asks.js"),
    `import { writeFileSync } from "node:fs";
    export default (pi) => { pi.on("session_start", async (_event, ctx) => {
      setTimeout(() => { writeFileSync(${JSON.stringify(late)}, ""); process.exit(1); }, 8000);
      await ctx.ui.confirm("Sure?", "Really?"); }); };`,
  );
  const { said } = await me.setup([], ["n"]);
  assert.ok(!existsSync(late), "setup waited for an answer nobody can give");
  assert.match(said, /could not be counted[\s\S]*Hide the tools\?/);
});

test("while setup counts, no text reaches a model", { skip }, async (t) => {
  const me = await person(t);
  const model = await fakeModel(t, []);
  writeFileSync(
    join(dirname(me.file), "models.json"),
    JSON.stringify(model.models),
  );
  const [code] = await once(
    spawn(
      "pi",
      [
        ...["-e", join(ROOT, "pi/count-tools.mjs"), "-p", "/unknown text"],
        ...["--no-session", "--offline"],
        ...["--provider", "example", "--model", "example-model"],
      ],
      {
        cwd: me.home,
        env: { ...process.env, HOME: me.home },
        stdio: "ignore",
        signal: t.signal,
      },
    ),
    "close",
  );
  assert.equal(code, 0);
  assert.equal(model.requests.length, 0);
});

test("a list of tools by plain names stays one, also when it is empty", {
  skip,
}, async (t) => {
  for (const defaultTools of [[], ["read", "bash"]]) {
    const me = await person(t, { settings: { defaultTools } });
    await me.setup(["--hide-tools", "on"]);
    assert.deepEqual(me.settings().defaultTools, [...defaultTools, "codemode"]);
    assert.match((await me.setup(["--hide-tools", "off"])).said, /is off/);
    assert.deepEqual(me.settings().defaultTools, defaultTools);
  }
});

test("with a Pi that was never started, setup says one thing about it", async (t) => {
  const me = await person(t, { pi: "exit 0" });
  rmSync(join(me.home, ".pi"), { recursive: true });
  const { said } = await me.setup([], []);
  assert.match(
    said,
    /Start Pi or Claude Code once, then run script\/setup again\./,
  );
  assert.doesNotMatch(said, /[Hh]id/);
});

test("--hide-tools on works before Pi was ever started", {
  skip,
}, async (t) => {
  const me = await person(t);
  rmSync(join(me.home, ".pi"), { recursive: true });
  assert.match((await me.setup(["--hide-tools", "on"])).said, /Hiding is on\./);
  assert.deepEqual(me.settings().defaultTools, ["+codemode"]);
  assert.ok(existsSync(join(me.home, ".local/bin/toolshed")));
  assert.ok(existsSync(join(me.home, ".pi/agent/skills/toolshed-authoring")));
});

test("--hide-tools off as the first setup keeps the answer when Pi is not there", async (t) => {
  const me = await person(t, { pi: "exit 1" });
  rmSync(join(me.home, ".pi"), { recursive: true });
  const { status, said } = await me.setup(["--hide-tools", "off"]);
  assert.equal(status, 0, said);
  assert.equal(me.answer()?.hideTools, false);
  assert.ok(existsSync(join(me.home, ".local/bin/toolshed")));
  assert.match(said, /Pi was not found/);
  assert.doesNotMatch(said, /find_tool is in Pi/);
});

test("an uninstall works without the command's link", { skip }, async (t) => {
  const me = await person(t);
  await me.setup(["--hide-tools", "on"]);
  const skill = join(me.home, ".pi/agent/skills/toolshed-authoring");
  assert.ok(lstatSync(skill).isSymbolicLink());
  rmSync(join(me.home, ".local/bin/toolshed"));
  const { status, said } = await me.setup(["--uninstall"]);
  assert.equal(status, 0, said);
  assert.match(said, /what setup added/);
  assert.deepEqual(me.settings(), { packages: [] });
  assert.equal(me.answer(), null);
  assert.equal(lstatSync(skill, { throwIfNoEntry: false }), undefined);
});

test("an uninstall without the link says what it removed, also when that is only the search settings", async (t) => {
  const me = await person(t, { pi: "exit 1" });
  rmSync(join(me.home, ".pi"), { recursive: true });
  const relay = join(me.home, "relay.json");
  const token = join(me.home, "token");
  writeFileSync(token, "example", { mode: 0o600 });
  writeFileSync(
    relay,
    JSON.stringify({ url: "http://127.0.0.1:1", tokenFile: token }),
    { mode: 0o600 },
  );
  await me.setup(["--classifier-relay", relay, "--classifier-model", "m"]);
  rmSync(join(me.home, ".local/bin/toolshed"));
  const { said } = await me.setup(["--uninstall"]);
  assert.match(said, /Removed what setup added/);
  assert.match((await me.setup(["--uninstall"])).said, /Left unchanged/);
});

test("what the person wrote into Pi's settings later stays, and so do the file's rights", {
  skip,
}, async (t) => {
  const me = await person(t, { settings: { theme: "dark" } });
  chmodSync(me.file, 0o644);
  await me.setup(["--hide-tools", "on"]);
  assert.equal(lstatSync(me.file).mode & 0o777, 0o644);
  const mine = ["read", "bash", "codemode"];
  writeFileSync(
    me.file,
    JSON.stringify({ ...me.settings(), defaultTools: mine }),
  );
  await me.setup(["--hide-tools", "off"]);
  assert.deepEqual(me.settings().defaultTools, mine);
  assert.equal(lstatSync(me.file).mode & 0o777, 0o644);
});

test("the question names what each answer changes in Pi, and closing it changes nothing", {
  skip,
}, async (t) => {
  const me = await person(t);
  const names =
    /find_tool[\s\S]*packages[\s\S]*settings\.json[\s\S]*codemode[\s\S]*--hide-tools off[\s\S]*--uninstall/;
  const asked = await me.setup([], ["n"]);
  assert.match(asked.said.split("Hide the tools?")[0] ?? "", names);
  assert.match((await me.setup(["--hide-tools", "on"])).said, names);
  await me.setup(["--hide-tools", "off"]);
  const before = [me.settings(), me.answer()];
  // Ctrl-C or Ctrl-D at the question.
  const { status, said } = await me.setup([], []);
  assert.equal(status, 0, said);
  assert.match(said, /No answer, so nothing changed in Pi\./);
  assert.deepEqual([me.settings(), me.answer()], before);
});

test("a relative folder of Pi is the same for setup and for Pi", {
  skip,
}, async (t) => {
  const me = await person(t);
  const folder = join(me.home, "own-pi");
  mkdirSync(folder);
  process.env.PI_CODING_AGENT_DIR = relative(process.cwd(), folder);
  await me.setup(["--hide-tools", "on"]);
  const { packages, defaultTools } = JSON.parse(
    readFileSync(join(folder, "settings.json"), "utf8"),
  );
  assert.deepEqual([packages.length, defaultTools], [1, ["+codemode"]]);
});

test("a settings link that leads nowhere gets its file", {
  skip,
}, async (t) => {
  const me = await person(t);
  const real = join(me.home, "later/settings.json");
  symlinkSync(real, me.file);
  mkdirSync(dirname(real));
  await me.setup(["--hide-tools", "on"]);
  assert.ok(lstatSync(me.file).isSymbolicLink());
  assert.deepEqual(me.settings().defaultTools, ["+codemode"]);
});

test("a second count leaves out what setup itself turned on", {
  skip,
}, async (t) => {
  const me = await person(t, { tools: true });
  /** @param {string} said */
  const figures = (said) =>
    said.match(/Your Pi shows[\s\S]*?in each session\./)?.[0];
  const first = figures((await me.setup([], ["y"])).said);
  assert.match(first ?? "", /24 tools/);
  assert.equal(figures((await me.setup([], ["y"])).said), first);
});

test("--check names what is missing", { skip }, async (t) => {
  const me = await person(t);
  await me.setup();
  await me.setup(["--hide-tools", "on"]);
  writeFileSync(me.file, "{}");
  const { status, said } = await me.setup(["--check"]);
  assert.equal(status, 2);
  assert.match(
    said,
    /Hiding is on, but Pi does not load this package and codemode is off\. Run script\/setup --hide-tools on to repair it\./,
  );
  await me.setup(["--hide-tools", "on"]);
  assert.equal((await me.setup(["--check"])).status, 0);
});

test("a Pi that cannot start or count does not stop the question", async (t) => {
  const me = await person(t, {
    pi: '[ "$1" = --version ] || [ "$1" = install ]',
  });
  const { status, said } = await me.setup([], ["n"]);
  assert.equal(status, 0, said);
  assert.match(
    said,
    /its tools could not be counted\. You can still choose\.\n.*\nHide the tools\?/,
  );
});

test("an install that fails says why, and a no is kept all the same", async (t) => {
  const me = await person(t, {
    settings: { theme: "dark" },
    pi: 'case "$1" in --version) ;; *) echo "disk full" >&2; exit 1;; esac',
  });
  const failed = await me.setup(["--hide-tools", "on"]);
  assert.deepEqual(failed, {
    status: 2,
    said: "setup: Pi could not change its packages. disk full",
  });
  assert.equal(me.answer(), null);
  assert.deepEqual(await me.setup(["--hide-tools", "off"]), failed);
  assert.deepEqual(me.answer(), { hideTools: false });
  assert.deepEqual(me.settings(), { theme: "dark" });
});

test("settings that cannot be read are never replaced", async (t) => {
  const me = await person(t, { settings: "{ not json", pi: "exit 0" });
  const { status, said } = await me.setup(["--hide-tools", "on"]);
  assert.equal(status, 2);
  assert.match(said, /settings\.json cannot be read as settings\. Correct it/);
  assert.equal(readFileSync(me.file, "utf8"), "{ not json");
});

test("without Pi setup says nothing about hiding, and the flag says what is missing", async (t) => {
  const me = await person(t, { pi: "exit 1" });
  assert.doesNotMatch((await me.setup([], [])).said, /[Hh]id/);
  assert.match(
    (await me.setup(["--hide-tools", "on"])).said,
    /Pi was not found/,
  );
  for (const args of [
    ["--hide-tools", "maybe"],
    ["--hide-tools", "on", "--check"],
  ])
    assert.match(
      (await me.setup(args)).said,
      /--hide-tools takes on or off, and no other option than --prefix/,
    );
});
