import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";

const program = join(root, "bin/toolshed");

/** Two catalogs of one tool each. The user's settings name one of them. @param {import("node:test").TestContext} t */
async function fixture(t) {
  const box = await sandbox(t);
  for (const name of ["usual", "other"]) {
    await writeJson(join(box.dir, "tools.json"), {
      schema: "toolshed.declarations.v1",
      entries: [
        { id: `${name}-lamp`, kind: "cli", name: "Light a lamp", call: "lamp" },
      ],
    });
    await writeConfig(box.dir, [
      { id: name, adapter: "declarations", file: "tools.json" },
    ]);
    const built = box.run(program, [
      "build",
      "--config",
      "config.json",
      "--output",
      `${name}.json`,
    ]);
    assert.equal(built.status, 0, built.stderr);
  }
  /** @param {unknown} catalog */
  const settings = (catalog) =>
    writeJson(join(box.env.XDG_CONFIG_HOME, "toolshed", "settings.json"), {
      catalog,
    });
  await settings(join(box.dir, "usual.json"));
  return {
    box: {
      ...box,
      settingsFile: join(box.env.XDG_CONFIG_HOME, "toolshed", "settings.json"),
    },
    settings,
    run: (/** @type {string[]} */ ...args) => box.run(program, args),
  };
}

test("without --catalog, every query reads the catalog that the settings name", async (t) => {
  const { run } = await fixture(t);
  assert.equal(run("find", "lamp").stdout, "usual-lamp: lamp\n");
  assert.equal(
    JSON.parse(run("show", "usual-lamp").stdout).entry.id,
    "usual-lamp",
  );
  assert.equal(JSON.parse(run("sources").stdout)[0]?.id, "usual");
});

test("--catalog wins over the settings", async (t) => {
  const { run } = await fixture(t);
  assert.equal(
    run("find", "--catalog", "other.json", "lamp").stdout,
    "other-lamp: lamp\n",
  );
});

test("a catalog setting that is not an absolute path is refused", async (t) => {
  const { run, settings } = await fixture(t);
  for (const catalog of ["usual.json", 1, ""]) {
    await settings(catalog);
    const { status, stdout, stderr } = run("find", "lamp");
    assert.deepEqual([status, stdout], [2, ""]);
    assert.match(stderr, /settings/u);
  }
});

test("show and sources need only the catalog of the settings", async (t) => {
  const { run, box } = await fixture(t);
  await writeJson(box.settingsFile, {
    catalog: join(box.dir, "usual.json"),
    classifier: { url: "http://not-loopback.example/", model: "example" },
  });
  assert.equal(run("show", "usual-lamp").status, 0);
  assert.equal(run("sources").status, 0);
  assert.equal(run("find", "lamp").status, 2);
});

test("settings that are no regular file or no UTF-8 are refused at once", async (t) => {
  const { box } = await fixture(t);
  const pipe = join(box.dir, "pipe");
  spawnSync("mkfifo", [pipe]);
  const bytes = join(box.dir, "bytes.json");
  await writeFile(
    bytes,
    Buffer.concat([
      Buffer.from('{"classifier":{"url":"https://example.org/","model":"'),
      Buffer.from([0xff, 0xfe]),
      Buffer.from('"}}'),
    ]),
  );
  for (const file of [pipe, bytes]) {
    const { status, stderr } = spawnSync(
      program,
      ["find", "--catalog", "usual.json", "--settings", file, "lamp"],
      { cwd: box.dir, env: box.env, encoding: "utf8", timeout: 5000 },
    );
    assert.equal(status, 2, file);
    assert.match(stderr, /settings/u);
  }
});
