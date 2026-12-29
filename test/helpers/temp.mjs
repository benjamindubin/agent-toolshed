import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** @param {import("node:test").TestContext} test */
export async function tempDir(test) {
  const directory = await mkdtemp(join(tmpdir(), "toolshed-test-"));
  test.after(() => rm(directory, { recursive: true, force: true }));
  return realpath(directory);
}

/** The environment before the first test of a file. */
const before = { ...process.env };

/** Puts the environment back after the test. The object stays the same, because Node may start programs with the first one.
 * @param {import("node:test").TestContext} test */
export function keepEnv(test) {
  test.after(() => {
    for (const name of Object.keys(process.env))
      if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });
}

/** Lets a test replace `fetch`. The first versions of Node 22 have a getter there. */
export function plainFetch() {
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    value: globalThis.fetch,
    writable: true,
  });
}
