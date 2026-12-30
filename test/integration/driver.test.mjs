import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { root } from "../helpers/cli.mjs";
import { tempDir } from "../helpers/temp.mjs";

/** @param {import('node:test').TestContext} t */
async function fixture(t) {
  const dir = await tempDir(t);
  for (const path of [
    "script",
    "test/unit",
    "test/integration",
    "node_modules/.bin",
    "bin",
    "scratch",
  ]) {
    await mkdir(join(dir, path), { recursive: true });
  }
  for (const name of [
    "check",
    "scan-code",
    "test",
    "test-workers",
    "test-pool.mjs",
    "test-plan.json",
  ]) {
    await copyFile(join(root, "script", name), join(dir, "script", name));
  }
  for (const file of [
    "test/unit/docs.test.mjs",
    "test/unit/example.test.mjs",
    "test/integration/example.test.mjs",
  ]) {
    await writeFile(join(dir, file), "");
  }
  const noop = "#!/bin/sh\nexit 0\n";
  for (const file of [
    "node_modules/.bin/biome",
    "node_modules/.bin/tsc",
    ...[
      "shfmt",
      "shellcheck",
      "gitleaks",
      "semgrep",
      "curl",
      "osv-scanner",
    ].map((name) => `bin/${name}`),
  ]) {
    await writeFile(join(dir, file), noop, { mode: 0o755 });
  }
  // Observe actual Node test parents. Their isolated children run the fixture files.
  await writeFile(
    join(dir, "observe.cjs"),
    `const { appendFileSync, writeFileSync } = require("node:fs");
if (process.execArgv.includes("--test")) {
  const file = process.argv.at(-1);
  appendFileSync(process.env.DRIVER_LOG, file + "\\n");
  appendFileSync(process.env.DRIVER_LOG + ".args", [...process.execArgv, file].join(" ") + "\\n");
  if (file === process.env.LEAK_FILE) writeFileSync(process.env.TMPDIR + "/leaked-entry", "x");
}`,
  );
  return dir;
}

/** @param {string} dir @param {string} script @param {string} [leak] @param {string|null} [cores] @param {string} [required] */
function run(dir, script, leak = "", cores = "3", required = "1") {
  return spawnSync(join(dir, "script", script), [], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${join(dir, "bin")}:${process.env.PATH}`,
      TMPDIR: join(dir, "scratch"),
      NODE_OPTIONS: `--require="${join(dir, "observe.cjs")}"`,
      NODE_TEST_CONTEXT: undefined,
      TEST_FILES_PER_CORE: undefined,
      CHECK_REQUIRE_ALL: required,
      DRIVER_LOG: join(dir, "calls"),
      LEAK_FILE: leak,
      TEST_LEASE_CORES: cores ?? undefined,
    },
  });
}

test("check runs the documentation test", async (t) => {
  const dir = await fixture(t);
  const result = run(dir, "check");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    await readFile(join(dir, "calls"), "utf8"),
    "test/unit/docs.test.mjs\n",
  );
});

test("the full driver runs each test once", async (t) => {
  const dir = await fixture(t);
  const result = run(dir, "test");
  assert.equal(result.status, 0, result.stderr);
  const calls = (await readFile(join(dir, "calls"), "utf8")).trim().split("\n");
  assert.deepEqual(calls.sort(), [
    "test/integration/example.test.mjs",
    "test/unit/docs.test.mjs",
    "test/unit/example.test.mjs",
  ]);
  assert.match(result.stdout, /3 at a time \(3 checker slots\)/);
  const args = (await readFile(join(dir, "calls.args"), "utf8"))
    .trim()
    .split("\n");
  assert.deepEqual(
    args.sort(),
    calls.map(
      (file) =>
        `--test --test-timeout=300000 --test-concurrency=1 --test-reporter=spec ${file}`,
    ),
  );
  assert.deepEqual(await readdir(join(dir, "scratch")), []);
});

test("offline Semgrep is visible on success and fails a required run", async (t) => {
  const dir = await fixture(t);
  await writeFile(
    join(dir, "bin/curl"),
    '#!/bin/sh\necho "curl: (6) Could not resolve host" >&2\nexit 6\n',
  );
  const notice =
    /Semgrep.* its rule packs did not download .*Could not resolve host/;
  const optional = run(dir, "test", "", "3", "0");
  assert.equal(optional.status, 0, optional.stdout + optional.stderr);
  assert.match(optional.stdout + optional.stderr, notice);
  const required = run(dir, "test");
  assert.equal(required.status, 1, required.stdout + required.stderr);
  assert.match(required.stdout + required.stderr, notice);
  assert.deepEqual(await readdir(join(dir, "scratch")), []);
});

test("without a lease the pool uses Node's default file concurrency", async (t) => {
  const dir = await fixture(t);
  const result = run(dir, "test", "", null);
  assert.equal(result.status, 0, result.stderr);
  const workers = Math.max(1, availableParallelism() - 1);
  assert.ok(
    result.stdout.includes(`${workers} at a time (${workers} checker slots)`),
    result.stdout,
  );
  assert.deepEqual(await readdir(join(dir, "scratch")), []);
});

for (const file of ["test/unit/docs.test.mjs", "test/unit/example.test.mjs"]) {
  test(`the full driver attributes and cleans a leak from ${file}`, async (t) => {
    const dir = await fixture(t);
    const result = run(dir, "test", file);
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stdout,
      new RegExp(
        `Temporary files left by ${file.replaceAll(".", "\\.")} .*leaked-entry`,
      ),
    );
    assert.deepEqual(await readdir(join(dir, "scratch")), []);
  });
}
