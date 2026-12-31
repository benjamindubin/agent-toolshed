// The question about the startup check: when setup asks it, what an answer changes in the home, and what takes it back.
// Each test has a person's folder of its own, with a home as home-repo-template 1.1 makes it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runSetup } from "../../lib/setup.mjs";
import { root } from "../helpers/cli.mjs";
import { keepEnv, tempDir } from "../helpers/temp.mjs";

const START = { commands: ["git"], folders: [], checks: [] };
const OWN = { name: "Calendar", command: ["my-calendar", "status"] };

/** @param {string} path @param {unknown} value */
function save(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** @param {import("node:test").TestContext} t @param {{report?: boolean, catalog?: boolean, checks?: object}} [options] */
async function person(
  t,
  { report = true, catalog = true, checks = START } = {},
) {
  const home = await tempDir(t);
  keepEnv(t);
  for (const name of [
    "PI_CODING_AGENT_DIR",
    "CLAUDE_CONFIG_DIR",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_STATE_HOME",
  ])
    delete process.env[name];
  const repo = join(home, "my home");
  const file = join(repo, ".pi/extensions/startup-report/checks.json");
  if (report) save(file, checks);
  save(join(repo, "toolshed/config.json"), {
    schema: "toolshed.config.v1",
    sources: [],
  });
  save(join(repo, "toolshed/catalog.json"), {
    schema: "toolshed.catalog.v1",
    sources: [],
    entries: [],
  });
  if (catalog)
    save(join(home, ".config/toolshed/settings.json"), {
      catalog: join(repo, "toolshed/catalog.json"),
    });
  /** @type {string[]} */
  const asked = [];
  return {
    home,
    repo,
    file,
    asked,
    read: () => JSON.parse(readFileSync(file, "utf8")),
    /** @param {string[]} args @param {string} [reply] @param {string} [path] */
    setup: (args, reply, path = "") =>
      runSetup(args, {
        home,
        path,
        say: () => {},
        ...(reply === undefined
          ? {}
          : {
              ask: async (/** @type {string} */ question) => {
                asked.push(question);
                return reply;
              },
            }),
      }),
  };
}

/** Names another catalog in the settings, with its config beside it.
 * @param {{home: string, repo: string}} one @param {string} folder @param {object} [more] */
function move({ home, repo }, folder, more = {}) {
  for (const name of ["config.json", "catalog.json"])
    save(join(repo, folder, name), {
      ...JSON.parse(readFileSync(join(repo, "toolshed", name), "utf8")),
      ...(name === "config.json" ? more : {}),
    });
  save(join(home, ".config/toolshed/settings.json"), {
    catalog: join(repo, folder, "catalog.json"),
  });
}

/** Leaves the check as version 1.2 added it: it names its config.
 * @param {{home: string, file: string, read: () => any}} one @param {string} config */
function asBefore({ home, file, read }, config) {
  const { checks, ...rest } = read();
  const added = checks.at(-1);
  added.command = ["toolshed", "check", "--installed", "--config", config];
  save(file, { ...rest, checks });
  const kept = join(home, ".local/state/toolshed/setup-check.json");
  save(kept, { ...JSON.parse(readFileSync(kept, "utf8")), check: added });
}

/** Runs the check that setup added, as the startup report does. @param {string} repo @param {string[]} command @param {string} home @param {string} PATH */
const runs = (repo, [program = "", ...args], home, PATH) =>
  spawnSync(program, args, {
    cwd: repo,
    env: { HOME: home, PATH },
    encoding: "utf8",
  });

test("a yes adds one check that finds an unlisted program, and is quiet otherwise", async (t) => {
  const one = await person(t, { checks: { ...START, checks: [OWN] } });
  const done = await one.setup([], "y");
  assert.equal(done.status, 0, done.stderr);
  assert.equal(one.asked.length, 1);
  assert.match(String(one.asked[0]), /\[y\/N\]/);
  assert.match(String(done.stdout), /checks\.json/);
  const { checks, ...rest } = one.read();
  assert.deepEqual(rest, { commands: ["git"], folders: [] });
  assert.deepEqual(checks[0], OWN);
  assert.equal(checks.length, 2);
  // The startup report shows this sentence when the check finds something.
  assert.match(checks[1].message, /missing from Toolshed's catalog/);

  const bin = join(one.home, ".local/bin");
  // Node alone, because its own folder can hold the global packages of this computer.
  const node = join(one.home, "node-only");
  mkdirSync(node);
  symlinkSync(process.execPath, join(node, "node"));
  const { command } = checks[1];
  const path = `${bin}:${node}:/usr/bin:/bin`;
  assert.equal(runs(one.repo, command, one.home, path).status, 0);
  writeFileSync(join(bin, "notes"), "#!/bin/sh\n");
  chmodSync(join(bin, "notes"), 0o755);
  const missing = runs(one.repo, command, one.home, path);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /notes is installed/);
  // Without Toolshed it must not look as if nothing was missing.
  assert.notEqual(runs(one.repo, command, one.home, "/usr/bin:/bin").status, 0);
});

test("setup asks only where a catalog leads to a home with the startup report", async (t) => {
  for (const options of [{ report: false }, { catalog: false }]) {
    const one = await person(t, options);
    const done = await one.setup([], "y");
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(one.asked, []);
    assert.doesNotMatch(String(done.stdout), /startup/i);
  }
});

test("Enter means no the first time, and the answer is the next default", async (t) => {
  const one = await person(t);
  const before = readFileSync(one.file, "utf8");
  await one.setup([], "");
  assert.equal(readFileSync(one.file, "utf8"), before);
  await one.setup([]);
  assert.equal(readFileSync(one.file, "utf8"), before);

  await one.setup([], "yes");
  assert.equal(one.read().checks.length, 1);
  await one.setup([], "");
  assert.match(String(one.asked.at(-1)), /\[Y\/n\]/);
  assert.equal(one.read().checks.length, 1);

  await one.setup([], "n");
  assert.deepEqual(one.read(), START);
});

test("without a person to ask, setup says nothing until there is an answer", async (t) => {
  const one = await person(t);
  const done = await one.setup([]);
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(one.read(), START);
});

test("--startup-check on is done for any Toolshed, and warns when the report will not find one", async (t) => {
  const one = await person(t);
  const bin = join(one.home, "tools");
  mkdirSync(bin);
  const link = join(bin, "toolshed");
  const on = () => one.setup(["--startup-check", "on"], undefined, bin);
  const missing = await on();
  assert.equal(missing.status, 0, missing.stderr);
  assert.equal(one.read().checks.length, 1);
  assert.match(String(missing.stdout), /does not find.*PATH/);

  symlinkSync("/usr/bin/true", link);
  assert.match(String((await on()).stdout), /does not find.*PATH/);

  // Another checkout of Toolshed does the work as well.
  const other = join(one.home, "other checkout");
  save(join(other, "package.json"), { name: "agent-toolshed" });
  mkdirSync(join(other, "bin"));
  writeFileSync(join(other, "bin/toolshed"), "#!/bin/sh\n", { mode: 0o755 });
  rmSync(link);
  symlinkSync(join(other, "bin/toolshed"), link);
  assert.doesNotMatch(String((await on()).stdout), /PATH/);
});

test("a first setup gives no false warning about the PATH", async (t) => {
  const one = await person(t);
  const bin = join(one.home, ".local/bin");
  const { status, stdout } = await one.setup([], "y", bin);
  assert.equal(status, 0);
  assert.equal(one.read().checks.length, 1);
  assert.doesNotMatch(String(stdout), /PATH/);
});

test("a check that the person changed is followed over two moves of the catalog", async (t) => {
  const one = await person(t);
  await one.setup([], "y");
  asBefore(one, "toolshed/config.json");
  /** @param {string} config */
  const edit = (config) => {
    const { checks, ...rest } = one.read();
    checks[0].message = "A program is unlisted.";
    checks[0].command = [...checks[0].command.slice(0, -1), config];
    save(one.file, { ...rest, checks });
  };
  move(one, "second");
  edit("second/config.json");
  assert.equal((await one.setup(["--check"])).status, 0);
  // The whole path is the same place.
  edit(join(one.repo, "second/config.json"));
  assert.equal((await one.setup(["--check"])).status, 0);
  // In a shell line of the person's own, setup cannot tell which catalog it is.
  const { checks, ...rest } = one.read();
  const command = ["sh", "-c", "toolshed check --installed --config $MINE"];
  save(one.file, { ...rest, checks: [{ ...checks[0], command }] });
  assert.equal((await one.setup(["--check"])).status, 0);
  save(one.file, { ...rest, checks });
  edit("second/config.json");
  move(one, "third");
  const late = await one.setup(["--check"]);
  assert.equal(late.status, 2);
  assert.match(
    String(late.stderr),
    /second\/config\.json.*third\/config\.json/,
  );
});

test("--startup-check on and off answer without the question", async (t) => {
  const one = await person(t, { checks: { ...START, checks: [OWN] } });
  await one.setup([]);
  assert.equal((await one.setup(["--startup-check", "on"])).status, 0);
  assert.equal(one.read().checks.length, 2);
  assert.equal((await one.setup(["--startup-check", "on"])).status, 0);
  assert.equal(one.read().checks.length, 2);
  assert.equal((await one.setup(["--startup-check", "off"])).status, 0);
  assert.deepEqual(one.read(), { ...START, checks: [OWN] });
  assert.equal((await one.setup(["--startup-check", "maybe"])).status, 2);

  const bare = await person(t, { report: false });
  await bare.setup([]);
  const none = await bare.setup(["--startup-check", "on"]);
  assert.equal(none.status, 2);
  assert.match(String(none.stderr), /home-repo-template/);
});

test("a check that the person changed stays, and setup says so", async (t) => {
  const one = await person(t);
  await one.setup([], "y");
  const changed = one.read();
  changed.checks[0].name = "My programs";
  save(one.file, changed);
  assert.equal((await one.setup(["--startup-check", "on"])).status, 0);
  assert.deepEqual(one.read(), changed);
  const off = await one.setup(["--startup-check", "off"]);
  assert.deepEqual(one.read(), changed);
  assert.match(String(off.stdout), /changed/);
});

test("uninstall takes the check and the answer out, also from a file it cannot read", async (t) => {
  const one = await person(t, { checks: { ...START, checks: [OWN] } });
  await one.setup([], "y");
  const gone = await one.setup(["--uninstall"]);
  assert.equal(gone.status, 0, gone.stderr);
  assert.deepEqual(one.read(), { ...START, checks: [OWN] });
  assert.equal(existsSync(join(one.home, ".local/state/toolshed")), false);

  await one.setup([], "y");
  writeFileSync(one.file, "{ broken");
  const left = await one.setup(["--uninstall"]);
  assert.equal(left.status, 0, left.stderr);
  assert.match(String(left.stdout), /checks\.json/);
  assert.equal(readFileSync(one.file, "utf8"), "{ broken");
});

test("uninstall goes to its end when setup's own record cannot be read", async (t) => {
  const one = await person(t);
  await one.setup([], "y");
  const record = join(one.home, ".local/state/toolshed/setup-check.json");
  writeFileSync(record, "{ broken");
  const gone = await one.setup(["--uninstall"]);
  assert.equal(gone.status, 0, gone.stderr);
  assert.match(String(gone.stdout), /setup-check\.json/);
  assert.equal(existsSync(record), false);
  assert.equal(existsSync(join(one.home, ".local/bin/toolshed")), false);
});

test("the check looks at the catalog of the settings, also in the person's own words and after a move", async (t) => {
  const one = await person(t);
  await one.setup([], "y");
  const own = { ...one.read().checks[0], name: "Mine", message: "Look." };
  save(one.file, { ...START, checks: [own] });
  const bin = join(one.home, ".local/bin");
  writeFileSync(join(bin, "notes"), "#!/bin/sh\n", { mode: 0o755 });
  const node = join(one.home, "node-only");
  mkdirSync(node);
  symlinkSync(process.execPath, join(node, "node"));
  const status = () =>
    runs(one.repo, own.command, one.home, `${bin}:${node}:/usr/bin:/bin`)
      .status;
  assert.equal(status(), 1);
  move(one, "new", { leftOut: { notes: "Only for me" } });
  assert.equal(status(), 0);
  assert.equal((await one.setup(["--check"])).status, 0);
  assert.doesNotMatch(String((await one.setup([])).stdout), /still looks at/);
  assert.deepEqual(one.read().checks, [own]);
});

test("the next setup lets a check of version 1.2 follow the settings too", async (t) => {
  const one = await person(t);
  await one.setup([], "y");
  const now = one.read();
  asBefore(one, "toolshed/config.json");
  await one.setup([]);
  assert.deepEqual(one.read(), now);
  await one.setup(["--uninstall"]);
  assert.deepEqual(one.read(), START);
});

test("a check of version 1.2 is followed to another catalog", async (t) => {
  const one = await person(t, { checks: { ...START, checks: [OWN] } });
  await one.setup([], "y");
  const { checks: added } = one.read();
  asBefore(one, "toolshed/config.json");
  assert.equal((await one.setup(["--check"])).status, 0);
  move(one, "new");
  const stale = await one.setup(["--check"]);
  assert.equal(stale.status, 2);
  assert.match(String(stale.stderr), /another catalog.*--startup-check on/);
  assert.equal((await one.setup(["--startup-check", "on"])).status, 0);
  const { checks } = one.read();
  assert.deepEqual(checks, added);
  assert.equal((await one.setup(["--check"])).status, 0);
  // One that the person changed is theirs.
  asBefore(one, "new/config.json");
  checks[1] = { ...one.read().checks[1], name: "Mine" };
  save(one.file, { ...START, checks });
  save(join(one.home, ".config/toolshed/settings.json"), {
    catalog: join(one.repo, "toolshed/catalog.json"),
  });
  for (const args of [["--startup-check", "on"], ["--check"]]) {
    const { status, stderr } = await one.setup(args);
    assert.equal(status, 2);
    assert.match(String(stderr), /new\/config\.json.*toolshed\/config\.json/);
  }
  assert.deepEqual(one.read().checks, checks);
  // Setup as a whole still goes to its end, and says the same.
  const whole = await one.setup([]);
  assert.equal(whole.status, 0);
  assert.match(String(whole.stdout), /new\/config\.json/);
  await one.setup(["--uninstall"]);
  assert.deepEqual(one.read().checks, checks);
});

test("setup says when the startup report will not find the command", async (t) => {
  const one = await person(t);
  const bin = join(one.home, ".local/bin");
  assert.doesNotMatch(String((await one.setup([], "n")).stdout), /PATH/);
  for (const [args, reply] of /** @type {const} */ ([
    [[], "y"],
    [["--startup-check", "on"], undefined],
    [["--check"], undefined],
  ])) {
    const without = await one.setup([...args], reply);
    assert.equal(without.status, 0, without.stderr);
    assert.match(String(without.stdout), /\.local\/bin.* PATH/);
    const { stdout } = await one.setup([...args], reply, `/usr/bin:${bin}`);
    assert.doesNotMatch(String(stdout), /PATH/);
  }
  // The report runs the first one, so another program before ours counts as not found.
  const other = join(one.home, "other");
  mkdirSync(other);
  symlinkSync("/usr/bin/true", join(other, "toolshed"));
  const path = `${other}:${bin}`;
  const hidden = await one.setup(["--startup-check", "on"], undefined, path);
  assert.match(
    String(hidden.stdout),
    /before any other program called toolshed/,
  );
});

test("setup --check says when a wanted check is missing", async (t) => {
  const one = await person(t);
  await one.setup([], "y");
  assert.equal((await one.setup(["--check"])).status, 0);
  save(one.file, START);
  const missing = await one.setup(["--check"]);
  assert.equal(missing.status, 2);
  assert.match(String(missing.stderr), /--startup-check on/);
});

test("the usage names --startup-check", async () => {
  const usage = spawnSync(join(root, "script/setup"), ["--help"], {
    encoding: "utf8",
  });
  assert.match(usage.stdout, /--startup-check on \| --startup-check off/);
});

test("the warning is about the toolshed that the report would run, not one that cannot run", async (t) => {
  const one = await person(t);
  const bin = join(one.home, ".local/bin");
  const other = join(one.home, "other");
  // A plain file from a Toolshed, and a folder. A shell passes over both.
  save(join(one.home, "package.json"), { name: "agent-toolshed" });
  mkdirSync(other);
  writeFileSync(join(other, "toolshed"), "#!/bin/sh\n");
  const folder = join(one.home, "folder");
  mkdirSync(join(folder, "toolshed"), { recursive: true });
  assert.equal((await one.setup([], "y")).status, 0);
  const said = async (/** @type {string[]} */ ...path) =>
    String((await one.setup(["--check"], undefined, path.join(":"))).stdout);
  assert.doesNotMatch(await said(other, folder, bin), /PATH/);
  assert.match(await said(other), /does not find.*PATH/);
  assert.match(await said(folder), /does not find.*PATH/);
});

test("the warning names the folder that --prefix chose", async (t) => {
  const one = await person(t);
  const prefix = join(one.home, "tools");
  await one.setup(["--prefix", prefix], "n");
  const { stdout } = await one.setup(["--startup-check", "on"]);
  assert.ok(String(stdout).includes(`${join(prefix, "bin")} on your PATH`));
});
