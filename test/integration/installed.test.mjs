// `check --installed` on a computer built in a temporary folder: which programs a person chose, which of them the catalog
// lists, and what the check says about the others.
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedPrograms } from "../../lib/installed.mjs";
import { root, sandbox, writeJson } from "../helpers/cli.mjs";

const toolshed = join(root, "bin/toolshed");

/** @param {string} path @param {string} [text] */
function program(path, text = "#!/bin/sh\ntouch started\n") {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, 0o755);
}

/** @param {string} from @param {string} to */
function link(from, to) {
  mkdirSync(dirname(from), { recursive: true });
  symlinkSync(to, from);
}

/** @param {import("node:test").TestContext} t */
async function computer(t) {
  const box = await sandbox(t);
  const home = box.env.HOME;
  const brew = join(box.dir, "brew");
  const own = join(home, ".local/bin");
  mkdirSync(own, { recursive: true });
  mkdirSync(join(brew, "bin"), { recursive: true });
  const env = { PATH: `${box.env.PATH}:${own}:${join(brew, "bin")}` };
  const config = join(box.dir, "config.json");
  return {
    ...box,
    home,
    brew,
    own,
    config,
    /** @param {string} name @param {boolean} asked */
    async formula(name, asked) {
      const cellar = join(brew, "Cellar", name, "1.0");
      program(join(cellar, "bin", name));
      await writeJson(join(cellar, "INSTALL_RECEIPT.json"), {
        installed_on_request: asked,
      });
      link(join(brew, "bin", name), `../Cellar/${name}/1.0/bin/${name}`);
    },
    /** @param {object[]} entries @param {object} [more] */
    async catalog(entries, more = {}) {
      await writeJson(join(box.dir, "programs.json"), {
        schema: "toolshed.declarations.v1",
        entries,
      });
      await writeJson(config, {
        schema: "toolshed.config.v1",
        sources: [
          { id: "programs", adapter: "declarations", file: "programs.json" },
        ],
        ...more,
      });
    },
    check: () =>
      box.run(toolshed, ["check", "--installed", "--config", config], env),
  };
}

/** @param {string} call */
const entry = (call) => ({
  id: `${call.split(" ")[0]}-entry`,
  kind: "cli",
  name: "Does one thing",
  call,
});

/** What the check names, without the advice. @param {{stderr: string}} result */
const named = ({ stderr }) =>
  stderr
    .split("\n")
    .flatMap(
      (line) => /^toolshed: (.*?) (?:is|are) installed/.exec(line)?.[1] ?? [],
    );

test("a program installed with a package and not listed is named, with what to do", async (t) => {
  const mac = await computer(t);
  const clone = join(mac.home, "code/desk-notes");
  await writeJson(join(clone, "package.json"), { name: "desk-notes" });
  program(join(clone, "bin/notes"));
  program(join(clone, "bin/notes-server"));
  link(join(mac.own, "notes"), join(clone, "bin/notes"));
  link(join(mac.own, "notes-server"), join(clone, "bin/notes-server"));
  await mac.catalog([entry("pic resize FILE")]);
  const missing = mac.check();
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, "");
  assert.deepEqual(named(missing), ["desk-notes (notes, notes-server)"]);
  assert.match(missing.stderr, /Ask your agent to add an entry/);
  assert.match(missing.stderr, /leftOut/);

  await mac.catalog([entry("notes search WORDS")]);
  assert.deepEqual(mac.check(), { status: 0, stdout: "OK\n", stderr: "" });
});

test("an entry that the package brings itself counts", async (t) => {
  const mac = await computer(t);
  program(join(mac.own, "notes"));
  await mac.catalog([]);
  assert.deepEqual(named(mac.check()), ["notes"]);
  await writeJson(join(mac.env.XDG_DATA_HOME, "toolshed/entries/notes.json"), {
    schema: "toolshed.declarations.v1",
    entries: [entry("notes search WORDS")],
  });
  assert.equal(mac.check().status, 0);
});

test("a package's entry does not count when an entry of the person's own hides it from the search", async (t) => {
  const mac = await computer(t);
  program(join(mac.own, "photos"));
  await mac.catalog([{ ...entry("calendar export"), id: "export" }]);
  const file = join(mac.env.XDG_DATA_HOME, "toolshed/entries/photos.json");
  const own = { ...entry("photos export"), id: "export" };
  const schema = "toolshed.declarations.v1";
  await writeJson(file, { schema, entries: [own] });
  assert.deepEqual(named(mac.check()), ["photos"]);
  await writeJson(file, { schema, entries: [{ ...own, id: "photos-export" }] });
  assert.equal(mac.check().status, 0);
});

test("only what the person chose is looked at, and nothing is started", async (t) => {
  const mac = await computer(t);
  await mac.formula("asked-for", true);
  await mac.formula("came-along", false);
  const cask = join(mac.brew, "Caskroom/map-viewer/2.0/Map.app/bin/map");
  program(cask);
  link(join(mac.brew, "bin/map"), cask);
  const modules = join(mac.brew, "lib/node_modules");
  for (const [name, file] of Object.entries({
    npm: "npm",
    corepack: "corepack",
    "@desk/labels": "labels",
  })) {
    program(join(modules, name, "cli.js"));
    link(join(mac.brew, "bin", file), `../lib/node_modules/${name}/cli.js`);
  }
  const uv = join(mac.home, ".local/share/uv/tools/scan-pdf/bin/scan");
  program(uv);
  link(join(mac.own, "scan"), uv);
  const pipx = join(mac.home, ".local/pipx/venvs/tidy/bin/tidy");
  program(pipx);
  link(join(mac.own, "tidy"), pipx);
  program(join(mac.home, ".cargo/bin/count-lines"));
  program(join(mac.home, ".cargo/bin/rustc"));
  await writeJson(join(mac.home, ".cargo/.crates2.json"), {
    installs: {
      "line-counter 1.2.0 (registry+https://example.com)": {
        bins: ["count-lines"],
      },
    },
  });
  program(join(mac.brew, "bin/not-a-package"));
  writeFileSync(join(mac.own, "notes.txt"), "no program");
  link(join(mac.own, "gone"), "/nowhere/gone");
  link(join(mac.own, "toolshed"), toolshed);
  await mac.catalog([]);
  const result = mac.check();
  assert.deepEqual(named(result), [
    "@desk/labels (labels)",
    "asked-for",
    "line-counter (count-lines)",
    "map-viewer (map)",
    "scan-pdf (scan)",
    "tidy",
  ]);
  assert.equal(existsSync(join(mac.dir, "started")), false);
});

test("a program is one of its own when the home folder is a link and holds a Git folder", async (t) => {
  const mac = await computer(t);
  program(join(mac.own, "notes"));
  mkdirSync(join(mac.home, ".git"));
  const alias = join(mac.dir, "alias");
  symlinkSync(mac.home, alias);
  for (const HOME of [alias, `${mac.home}/`])
    for (const PATH of [mac.own, join(HOME, ".local/bin")])
      assert.deepEqual(
        [...installedPrograms({ HOME, PATH })],
        [["notes", ["notes"]]],
        `${HOME} ${PATH}`,
      );
});

test("another tool that only mentions a program's name does not list it", async (t) => {
  const mac = await computer(t);
  program(join(mac.own, "notes"));
  const other = {
    id: "calendar",
    kind: "native",
    name: "calendar",
    call: "calendar, which also shows notes",
  };
  await mac.catalog([other]);
  assert.deepEqual(named(mac.check()), ["notes"]);
  await mac.catalog([{ ...other, name: "notes" }]);
  assert.equal(mac.check().status, 0);
  await mac.catalog([{ ...other, call: "the calendar tool; notes week" }]);
  assert.equal(mac.check().status, 0);
});

test("--installed needs a config", async (t) => {
  const mac = await computer(t);
  const args = ["check", "--installed", "--questions", "--catalog", "x.json"];
  const { status, stderr } = mac.run(toolshed, args);
  assert.equal(status, 2);
  assert.match(stderr, /--installed with --catalog requires --config/);
  const bare = mac.run(toolshed, ["check", "--installed"]);
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /requires --config, or a catalog in/);
});

test("without --config, --installed takes the config beside the catalog of the settings", async (t) => {
  const it = await computer(t);
  await it.formula("gifsicle", true);
  await it.catalog([], { leftOut: { gifsicle: "Only my scripts use it" } });
  const settings = join(it.env.XDG_CONFIG_HOME, "toolshed/settings.json");
  mkdirSync(dirname(settings), { recursive: true });
  const env = { PATH: `${it.env.PATH}:${join(it.brew, "bin")}` };
  const check = (/** @type {string[]} */ ...more) =>
    it.run(toolshed, ["check", "--installed", ...more], env);
  await writeJson(settings, { catalog: join(it.dir, "catalog.json") });
  assert.equal(check().status, 0, check().stderr);
  await it.catalog([]);
  const found = check();
  assert.equal(found.status, 1);
  assert.match(found.stderr, /gifsicle is installed/);
  assert.ok(found.stderr.includes(it.config));
  // A catalog on the command line has nothing to do with the one in the settings.
  const named = check("--catalog", join(it.dir, "catalog.json"));
  assert.equal(named.status, 2);
  assert.match(named.stderr, /--installed with --catalog requires --config/);
  // Not as if all was listed.
  await writeJson(settings, { catalog: join(it.dir, "gone/catalog.json") });
  const gone = check();
  assert.equal(gone.status, 2);
  assert.match(gone.stderr, /gone\/config\.json/);
});

test("what the config leaves out on purpose is not named, by its package or its program", async (t) => {
  const mac = await computer(t);
  await mac.formula("asked-for", true);
  const uv = join(mac.home, ".local/share/uv/tools/scan-pdf/bin/scan");
  program(uv);
  link(join(mac.own, "scan"), uv);
  program(join(mac.own, "helper"));
  const leftOut = {
    "asked-for": "Every agent knows it",
    scan: "Only I use it",
  };
  await mac.catalog([], { leftOut });
  assert.deepEqual(named(mac.check()), ["helper"]);
  await mac.catalog([], { leftOut: { ...leftOut, helper: "Part of notes" } });
  assert.equal(mac.check().status, 0);
  // The reason is there to be read later, so it cannot be empty.
  await mac.catalog([], { leftOut: { helper: " " } });
  const blank = mac.check();
  assert.equal(blank.status, 2);
  assert.match(blank.stderr, /leftOut/);
});

test("a package with many programs is one short item", async (t) => {
  const mac = await computer(t);
  for (const name of ["a", "b", "c", "d", "e"]) {
    const file = join(mac.home, ".local/share/uv/tools/suite/bin", name);
    program(file);
    link(join(mac.own, name), file);
  }
  await mac.catalog([]);
  assert.deepEqual(named(mac.check()), ["suite (a, b, c and 2 more)"]);
});

test("records and folders that cannot be read, and no PATH, stop nothing", async (t) => {
  const mac = await computer(t);
  await mac.formula("asked-for", true);
  writeFileSync(
    join(mac.brew, "Cellar/asked-for/1.0/INSTALL_RECEIPT.json"),
    "not JSON",
  );
  mkdirSync(join(mac.home, ".cargo"), { recursive: true });
  writeFileSync(join(mac.home, ".cargo/.crates2.json"), "not JSON");
  await mac.catalog([]);
  assert.equal(mac.check().status, 0);
  rmSync(mac.brew, { recursive: true });
  assert.equal(mac.check().status, 0);
  program(join(mac.own, "notes"));
  assert.equal(installedPrograms({ HOME: mac.home }).size, 0);
  assert.equal(installedPrograms({ HOME: mac.home, PATH: "" }).size, 0);
});

test("what comes with the Node that runs Toolshed is no item", async (t) => {
  const mac = await computer(t);
  await mac.formula("node", true);
  program(join(mac.brew, "Cellar/node/1.0/bin/npx"));
  link(join(mac.brew, "bin/npx"), "../Cellar/node/1.0/bin/npx");
  await mac.formula("asked-for", true);
  const env = { HOME: mac.home, PATH: join(mac.brew, "bin") };
  const node = join(mac.brew, "Cellar/node/1.0/bin/node");
  assert.deepEqual([...installedPrograms(env, node).keys()], ["asked-for"]);
});

test("exit code 1 means a finding, so a fault of Toolshed itself ends with 2", async (t) => {
  const mac = await computer(t);
  await mac.catalog([]);
  const copy = join(mac.dir, "copy");
  for (const part of ["bin", "lib", "package.json"])
    cpSync(join(root, part), join(copy, part), { recursive: true });
  const args = ["check", "--installed", "--config", mac.config];
  assert.equal(mac.run(join(copy, "bin/toolshed"), args).status, 0);
  rmSync(join(copy, "lib/installed.mjs"));
  const broken = mac.run(join(copy, "bin/toolshed"), args);
  assert.equal(broken.status, 2);
  assert.match(broken.stderr, /^toolshed: .*installed\.mjs/);
  const none = mac.run(toolshed, [...args.slice(0, 3), "/nowhere.json"]);
  assert.equal(none.status, 2);
});

test("without --installed, check says nothing about programs", async (t) => {
  const mac = await computer(t);
  program(join(mac.own, "notes"));
  await mac.catalog([], { leftOut: { other: "Not for agents" } });
  const plain = mac.run(toolshed, ["check", "--config", mac.config], {});
  assert.deepEqual(plain, { status: 0, stdout: "OK\n", stderr: "" });
});
