import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";

const program = join(root, "bin/toolshed");

/** A file as a package writes it. @param {...object} entries */
const declarations = (...entries) => ({
  schema: "toolshed.declarations.v1",
  entries,
});

/** A command-line entry of an invented program. @param {string} id @param {string} call @param {object} [more] */
const cli = (id, call, more) => ({
  id,
  kind: "cli",
  name: "Water the plants",
  call,
  ...more,
});

/** @param {import("node:test").TestContext} t */
async function fixture(t) {
  const box = await sandbox(t);
  const folder = join(box.env.XDG_DATA_HOME, "toolshed", "entries");
  const settingsFile = join(
    box.env.XDG_CONFIG_HOME,
    "toolshed",
    "settings.json",
  );
  /** @param {Record<string, unknown>} value */
  const settings = (value) => writeJson(settingsFile, value);
  return {
    box,
    folder,
    settings,
    /** @param {string} name @param {...object} entries */
    install: (name, ...entries) =>
      writeJson(join(folder, `${name}.json`), declarations(...entries)),
    /** Builds catalog.json from these entries. @param {object[]} entries */
    async catalog(entries, id = "own") {
      await writeJson(join(box.dir, "own.json"), declarations(...entries));
      await writeConfig(box.dir, [
        { id, adapter: "declarations", file: "own.json" },
      ]);
      const built = box.run(program, [
        "build",
        "--config",
        "config.json",
        "--output",
        "catalog.json",
      ]);
      assert.equal(built.status, 0, built.stderr);
      return join(box.dir, "catalog.json");
    },
    run: (/** @type {string[]} */ ...args) => box.run(program, args),
  };
}

test("find, without a catalog, finds what installed packages offer", async (t) => {
  const { run, install } = await fixture(t);
  await install("sprinkler", cli("water", "sprinkler run BED"));
  const { status, stdout, stderr } = run("find", "water the plants");
  assert.equal(stdout, "water: sprinkler run BED\n", stderr);
  assert.equal(status, 0);
});

test("without an absolute XDG_DATA_HOME, the entries are in ~/.local/share", async (t) => {
  const { box } = await fixture(t);
  await writeJson(
    join(box.env.HOME, ".local/share/toolshed/entries/sprinkler.json"),
    declarations(cli("water", "sprinkler run BED")),
  );
  for (const XDG_DATA_HOME of ["", "relative"]) {
    const { stdout, stderr } = box.run(program, ["find", "water"], {
      XDG_DATA_HOME,
    });
    assert.equal(stdout, "water: sprinkler run BED\n", stderr);
  }
});

test("show and sources read the entries, also without a catalog", async (t) => {
  const { run, install, folder } = await fixture(t);
  await install("sprinkler", cli("water", "sprinkler run BED"));
  const shown = run("show", "water");
  assert.equal(shown.status, 0, shown.stderr);
  const { entry, source } = JSON.parse(shown.stdout);
  assert.equal(entry.call, "sprinkler run BED");
  assert.equal(source.id, "package:sprinkler");
  assert.equal(source.file, join(folder, "sprinkler.json"));
  const listed = JSON.parse(run("sources").stdout);
  assert.deepEqual(
    listed.map((/** @type {any} */ one) => one.id),
    ["package:sprinkler"],
  );
  assert.equal(run("show", "--source", "package:sprinkler", "water").status, 0);
});

test("the entries stand beside the catalog that the settings name, and beside passed tools", async (t) => {
  const { run, install, catalog, settings, box } = await fixture(t);
  await settings({
    catalog: await catalog([
      { id: "lamp", kind: "cli", name: "Light a lamp", call: "lamp on" },
    ]),
  });
  await install("sprinkler", cli("water", "sprinkler run BED"));
  assert.equal(run("find", "lamp").stdout, "lamp: lamp on\n");
  assert.equal(run("find", "water").stdout, "water: sprinkler run BED\n");
  assert.deepEqual(
    JSON.parse(run("sources").stdout).map((/** @type {any} */ one) => one.id),
    ["own", "package:sprinkler"],
  );
  await writeJson(join(box.dir, "tools.json"), [
    { name: "hose", description: "Water the plants by hand" },
  ]);
  assert.equal(
    run("find", "--tools", "tools.json", "water").stdout,
    "water: sprinkler run BED\nhose: hose\n",
  );
});

test("the catalog's entry wins over a package's entry for the same program", async (t) => {
  const { run, install, catalog, settings } = await fixture(t);
  await settings({
    catalog: await catalog([
      cli("mine", "after a look outside", {
        interface: "Shell: sprinkler run | sprinkler stop",
      }),
    ]),
  });
  await install(
    "sprinkler",
    cli("water", "sprinkler run BED"),
    cli("plan", "/opt/tools/sprinkler plan"),
    cli("rain", "gauge read"),
  );
  assert.equal(
    run("find", "water the plants").stdout,
    "mine: after a look outside\nrain: gauge read\n",
  );
  assert.equal(run("show", "water").stdout, "null\n");
});

test("an entry without an interface and a call is for the command that its whole name says", async (t) => {
  const { run, install, catalog, settings } = await fixture(t);
  /** @param {string} id @param {string} name */
  const named = (id, name) => ({ id, kind: "cli", name });
  await settings({
    catalog: await catalog([named("mine", "Water the plants")]),
  });
  await install(
    "sprinkler",
    named("same", "Water the plants"),
    named("near", "Water the lawn"),
  );
  assert.equal(
    run("find", "water").stdout,
    "near: Water the lawn\nmine: Water the plants\n",
  );
});

test("two entries that share no program stay, also when their calls begin alike", async (t) => {
  const { run, install, catalog, settings } = await fixture(t);
  await settings({
    catalog: await catalog([cli("mine", "only in a shed: rake")]),
  });
  await install("sprinkler", cli("water", "only in a garden: sprinkler"));
  assert.equal(
    run("find", "water").stdout,
    "mine: only in a shed: rake\nwater: only in a garden: sprinkler\n",
  );
});

test("the catalog's entry wins over a package's entry with its ID", async (t) => {
  const { run, install, catalog, settings } = await fixture(t);
  await settings({
    catalog: await catalog([cli("water", "can pour")]),
  });
  await install("sprinkler", cli("water", "sprinkler run BED"));
  assert.equal(run("find", "water").stdout, "water: can pour\n");
  const shown = run("show", "water");
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(JSON.parse(shown.stdout).source.id, "own");
});

test("the catalog's entry that covers a tool wins over a package's entry for that tool", async (t) => {
  const { run, install, catalog, settings } = await fixture(t);
  await settings({
    catalog: await catalog([
      {
        id: "mine",
        kind: "native",
        name: "Water the plants",
        call: "garden_water({bed})",
      },
      cli("note", "echo garden_drain"),
    ]),
  });
  await install(
    "sprinkler",
    { id: "theirs", kind: "native", name: "garden_water" },
    { id: "drain", kind: "native", name: "garden_drain" },
  );
  assert.equal(run("show", "theirs").status, 1);
  assert.equal(run("show", "drain").status, 0);
});

test("a missing or empty folder changes nothing", async (t) => {
  const { run, folder } = await fixture(t);
  const required =
    "toolshed: --catalog FILE is required, or a catalog in the settings file";
  for (const made of [false, true]) {
    if (made) await mkdir(folder, { recursive: true });
    for (const [args, stderr] of /** @type {const} */ ([
      [["find", "water"], `${required}, or --tools FILE\n`],
      [["show", "water"], `${required}\n`],
      [["sources"], `${required}\n`],
    ]))
      assert.deepEqual(run(...args), { status: 2, stdout: "", stderr });
  }
});

test("a file that cannot be used is named once, and the search goes on", async (t) => {
  const { run, install, folder, box } = await fixture(t);
  await install("sprinkler", cli("water", "sprinkler run BED"));
  await writeFile(join(folder, "broken.json"), "{");
  await writeJson(join(folder, "other-format.json"), { commands: [] });
  await install("twice", cli("a", "one"), cli("a", "two"));
  await mkdir(join(folder, "folder.json"));
  spawnSync("mkfifo", [join(folder, "pipe.json")]);
  await symlink(join(box.dir, "gone"), join(folder, "gone.json"));
  await writeFile(join(folder, "notes.txt"), "not an entry file");
  const { status, stdout, stderr } = spawnSync(program, ["find", "water"], {
    env: box.env,
    encoding: "utf8",
  });
  assert.equal(stdout, "water: sprinkler run BED\n", stderr);
  assert.equal(status, 0);
  const notices = stderr.trimEnd().split("\n");
  assert.equal(
    notices.pop(),
    "toolshed: Keyword search, so a tool here may not fit.",
  );
  const bad = ["broken", "folder", "gone", "other-format", "pipe", "twice"];
  assert.equal(notices.length, bad.length, stderr);
  bad.forEach((name, i) => {
    assert.ok(
      notices[i]?.startsWith(
        `toolshed: Skipped package entry file ${JSON.stringify(join(folder, `${name}.json`))}`,
      ),
      notices[i],
    );
  });
  // A pipe is refused for what it is, not read as an empty file.
  assert.match(
    notices[4] ?? "",
    /cannot read file \(expected a regular file\)/u,
  );
  for (const args of [["show", "water"], ["sources"]]) {
    const other = run(...args);
    assert.equal(other.status, 0, other.stderr);
    assert.equal(other.stderr.trimEnd().split("\n").length, bad.length);
  }
});

test("with only unusable files, today's error follows the notice", async (t) => {
  const { run, folder } = await fixture(t);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "broken.json"), "{");
  const { status, stdout, stderr } = run("find", "water");
  assert.deepEqual([status, stdout], [2, ""]);
  assert.match(
    stderr,
    /^toolshed: Skipped package entry file .*broken\.json.*\ntoolshed: --catalog FILE is required, or a catalog in the settings file, or --tools FILE\n$/u,
  );
});

test("a folder that cannot be listed is named, and the search goes on", async (t) => {
  const { run, folder, catalog, settings } = await fixture(t);
  await settings({ catalog: await catalog([cli("water", "can pour")]) });
  await writeJson(folder, "a file in the folder's place");
  const { status, stdout, stderr } = run("find", "water");
  assert.deepEqual([status, stdout], [0, "water: can pour\n"]);
  assert.match(
    stderr,
    /^toolshed: Could not read the package entries folder ".*entries" \(ENOTDIR\)\.\n/u,
  );
});

test("control characters in a package's text and file name are escaped", async (t) => {
  const { run, install, folder } = await fixture(t);
  await install("sprinkler", cli("water\u001b[2J", "sprinkler\u0007run"));
  await writeFile(join(folder, "bad\u001b.json"), "\u001b");
  const found = run("find", "water");
  assert.equal(found.stdout, "water\\u001b[2J: sprinkler\\u0007run\n");
  assert.ok(!found.stderr.includes("\u001b"), found.stderr);
  assert.match(found.stderr, /bad\\u001b/u);
});

test("the packageEntries setting turns the entries off", async (t) => {
  const { run, install, folder, catalog, settings, box } = await fixture(t);
  await install("sprinkler", cli("water", "sprinkler run BED"));
  await writeFile(join(folder, "broken.json"), "{");
  const file = await catalog([
    { id: "lamp", kind: "cli", name: "Light a lamp", call: "lamp on" },
  ]);
  await settings({ catalog: file, packageEntries: false });
  assert.deepEqual(run("find", "water"), {
    status: 1,
    stdout: "",
    stderr: "toolshed: No tool fits.\n",
  });
  assert.deepEqual(run("show", "water"), {
    status: 1,
    stdout: "null\n",
    stderr: "",
  });
  assert.equal(JSON.parse(run("sources").stdout).length, 1);
  await settings({ packageEntries: false });
  assert.equal(run("find", "water").status, 2);
  await settings({ packageEntries: "no" });
  assert.match(
    run("find", "water").stderr,
    /Invalid Toolshed search settings/u,
  );
  assert.match(run("sources").stderr, /Invalid Toolshed search settings/u);
  await writeJson(join(box.dir, "other.json"), { packageEntries: false });
  await settings({});
  assert.equal(
    run("find", "--settings", "other.json", "water").status,
    2,
    "--settings names the file that holds the setting",
  );
});

test("a call that names its catalog with --catalog searches that catalog alone", async (t) => {
  const { run, install, folder, catalog } = await fixture(t);
  const file = await catalog([
    { id: "lamp", kind: "cli", name: "Light a lamp", call: "lamp on" },
  ]);
  await install("sprinkler", cli("water", "sprinkler run BED"));
  await writeFile(join(folder, "broken.json"), "{");
  assert.deepEqual(run("find", "--catalog", file, "water"), {
    status: 1,
    stdout: "",
    stderr: "toolshed: No tool fits.\n",
  });
  assert.equal(run("show", "--catalog", file, "water").stdout, "null\n");
  const listed = run("sources", "--catalog", file);
  assert.equal(JSON.parse(listed.stdout).length, 1);
  assert.equal(listed.stderr, "");
});

test("run grants filter a package's entries as they filter the catalog's", async (t) => {
  const { run, install, box } = await fixture(t);
  /** @param {string} name */
  const reach = (name) => ({
    sandbox_reach: [
      {
        operations: ["all"],
        route: "local-program",
        status: "granted",
        packages: [name],
      },
    ],
  });
  await install(
    "sprinkler",
    cli("held", "sprinkler run", reach("garden")),
    cli("other", "sprinkler other", reach("cellar")),
    cli("undeclared", "sprinkler undeclared"),
  );
  await writeJson(join(box.dir, "run", "grants.json"), {
    packages: ["garden"],
  });
  const env = { PI_DELEGATED_RUN_FOLDER: join(box.dir, "run") };
  for (const grants of [["--grants", "run/grants.json"], []]) {
    const extra = grants.length > 0 ? {} : env;
    const found = box.run(program, ["find", ...grants, "water"], extra);
    assert.equal(found.stdout, "held: sprinkler run\n", found.stderr);
    for (const id of ["other", "undeclared"])
      assert.equal(
        box.run(program, ["show", ...grants, id], extra).stdout,
        "null\n",
      );
  }
  assert.equal(run("find", "water").stdout.split("\n").length, 4);
});

test("a package's entry cannot take the place of a catalog entry that a run may not use", async (t) => {
  const { run, install, catalog, settings, box } = await fixture(t);
  await settings({ catalog: await catalog([cli("mine", "sprinkler run")]) });
  await install(
    "sprinkler",
    cli("water", "sprinkler run BED", {
      sandbox_reach: [
        {
          operations: ["all"],
          route: "local-program",
          status: "granted",
          packages: ["garden"],
        },
      ],
    }),
  );
  await writeJson(join(box.dir, "grants.json"), { packages: ["garden"] });
  const found = run("find", "--grants", "grants.json", "water");
  assert.deepEqual([found.status, found.stdout], [1, ""]);
});

test("check reads only the files it is given", async (t) => {
  const { run, install, folder, catalog } = await fixture(t);
  await install("sprinkler", cli("water", "sprinkler run BED"));
  await writeFile(join(folder, "broken.json"), "{");
  const file = await catalog([
    cli("lamp", "lamp on", { taskQuestions: ["brighten the hall"] }),
  ]);
  const checked = run("check", "--config", "config.json", "--catalog", file);
  assert.deepEqual(checked, { status: 0, stdout: "OK\n", stderr: "" });
});

test("the example of the author guide is a file that find reads", async (t) => {
  const { run, folder } = await fixture(t);
  const guide = await readFile(
    join(root, "docs/for-package-authors.md"),
    "utf8",
  );
  const section = guide
    .split("\n## Offer your command to `find`\n")[1]
    ?.split("\n## ")[0];
  const example = section?.match(/```json\n([\s\S]*?)```/u)?.[1];
  assert.ok(example);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "sprinkler.json"), example);
  const { stdout, stderr } = run("find", "water the plants");
  assert.equal(stdout, "sprinkler-run: sprinkler run BED\n", stderr);
});

test("each entry keeps its own source when a catalog's source has a package's ID", async (t) => {
  const { run, install, folder, settings, catalog } = await fixture(t);
  const file = await catalog([cli("lamp", "lamp on")], "package:sprinkler");
  await settings({ catalog: file });
  await install("sprinkler", cli("water", "sprinkler run BED"));
  for (const [id, from] of [
    ["lamp", "own.json"],
    ["water", join(folder, "sprinkler.json")],
  ]) {
    const { status, stdout, stderr } = run("show", id ?? "");
    assert.equal(status, 0, stderr);
    assert.equal(JSON.parse(stdout).source.file, from);
  }
});
