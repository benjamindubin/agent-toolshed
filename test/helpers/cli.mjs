import { spawnSync } from "node:child_process";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp.mjs";

export const root = fileURLToPath(new URL("../../", import.meta.url));

/** @param {string} path @param {unknown} value */
export async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value)}\n`);
}

/** @param {import("node:test").TestContext} test */
export async function sandbox(test) {
  const dir = await tempDir(test);
  const home = join(dir, "home");
  const bin = join(dir, "command-path");
  const env = {
    HOME: home,
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_DATA_HOME: join(home, "data"),
    XDG_STATE_HOME: join(home, "state"),
    XDG_CACHE_HOME: join(home, "cache"),
    PATH: `${bin}:/usr/bin:/bin`,
    TMPDIR: dir,
  };
  await mkdir(bin);
  await mkdir(home);
  await symlink(process.execPath, join(bin, "node"));
  return {
    dir,
    env,
    bin,
    /** @param {string} command @param {string[]} args @param {Record<string,string>} [extra] */
    run(command, args, extra) {
      const result = spawnSync(command, args, {
        cwd: dir,
        env: { ...env, ...extra },
        encoding: "utf8",
      });
      if (result.error) throw result.error;
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    },
  };
}

/** @param {string} dir @param {unknown[]} sources */
export async function writeConfig(dir, sources) {
  await writeJson(join(dir, "config.json"), {
    schema: "toolshed.config.v1",
    sources,
  });
}
