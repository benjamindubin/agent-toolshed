// Which packages and programs a person chose to install, read from links and the records of the package managers. It
// starts no program. What came along with another package, or with the system, is not looked at.
import {
  accessSync,
  constants,
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";
import { compare, programsOf } from "./catalog.mjs";

const ROOT = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
/** They come with Node, so nobody chose them. */
const WITH_NODE = new Set(["npm", "corepack"]);
/** Where a package manager keeps the package that a path is in. The first group is its name. */
const KEEPS = [
  /\/Caskroom\/([^/]+)\//u,
  /\/lib\/node_modules\/((?:@[^/]+\/)?[^/]+)\//u,
  /\/uv\/tools\/([^/]+)\//u,
  /\/pipx\/venvs\/([^/]+)\//u,
];

/** @param {string} file @returns {any} What a JSON file holds, or null when it cannot be read. */
function read(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Where a link leads in one step, or the path itself. @param {string} path */
function next(path) {
  try {
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return path;
  }
}

/** @param {string} path */
function runs(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The package that a manager installed a path with: its name, null when nobody asked for it, or undefined when no
 * manager did. @param {string} path */
function managed(path) {
  const formula = /^(.*\/Cellar\/([^/]+)\/[^/]+)\//u.exec(path);
  if (formula?.[1])
    return read(join(formula[1], "INSTALL_RECEIPT.json"))
      ?.installed_on_request === true
      ? formula[2]
      : null;
  for (const place of KEEPS) {
    const name = place.exec(path)?.[1];
    if (name) return WITH_NODE.has(name) ? null : name;
  }
  return undefined;
}

/** The name of the package or clone that a program of the person's own folders belongs to, or null when it stands
 * alone. @param {string} path @param {string} home */
function cloneOf(path, home) {
  for (
    let folder = dirname(path);
    folder !== home && folder !== dirname(folder);
    folder = dirname(folder)
  )
    if (
      existsSync(join(folder, "package.json")) ||
      existsSync(join(folder, ".git"))
    ) {
      const name = read(join(folder, "package.json"))?.name;
      return typeof name === "string" && name ? name : basename(folder);
    }
  return null;
}

/** A folder's real place, so that two ways to name it are equal. @param {string} path */
function place(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** @param {string} folder */
function names(folder) {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/**
 * Each package or lone program that the person chose, with the programs it brings.
 * @param {Record<string, string | undefined>} [env] @param {string} [node] The Node that runs Toolshed and Pi. What comes
 * with it is not looked at. @returns {Map<string, string[]>}
 */
export function installedPrograms(env = process.env, node = process.execPath) {
  const nodeFile = realpathSync(node);
  const nodePackage = managed(nodeFile);
  const home = place(env.HOME || homedir());
  const own = new Set([join(home, ".local/bin"), join(home, "bin")].map(place));
  /** @type {Map<string, Set<string>>} */
  const found = new Map();
  /** @param {string} name @param {string} program */
  const add = (name, program) =>
    found.set(name, (found.get(name) ?? new Set()).add(program));

  const folders = (env.PATH ?? "").split(delimiter).filter(isAbsolute);
  for (const folder of new Set(folders.map(place)))
    for (const program of names(folder)) {
      const path = join(folder, program);
      const first = next(path);
      const mine = own.has(folder);
      // Elsewhere, a program that is no link belongs to the system or to an installer that keeps no record.
      if ((first === path && !mine) || !runs(path)) continue;
      const real = realpathSync(path);
      // Toolshed itself.
      if (real.startsWith(join(ROOT, "/")) || real === nodeFile) continue;
      const name = managed(first) ?? managed(real);
      if (name && name !== nodePackage) add(name, program);
      else if (name === undefined && mine)
        add(cloneOf(real, home) ?? program, program);
    }

  const cargo = env.CARGO_HOME || join(home, ".cargo");
  const installs = read(join(cargo, ".crates2.json"))?.installs ?? {};
  for (const [crate, one] of Object.entries(installs))
    for (const program of Array.isArray(one?.bins) ? one.bins : [])
      add(crate.replace(/ .*/u, ""), String(program));
  return new Map(
    [...found]
      .sort(([a], [b]) => compare(a, b))
      .map(([name, programs]) => [name, [...programs].sort(compare)]),
  );
}

/**
 * The installed ones that no entry calls and that are not left out on purpose.
 * @param {import('./schema.mjs').Entry[]} entries @param {Record<string, string>} leftOut @param {Map<string, string[]>} installed
 */
export function notListed(entries, leftOut, installed) {
  // A call that begins with the program counts, in an entry of any kind. A text that only mentions it does not.
  const called = new Set(
    entries.flatMap((entry) => [entry.name, ...programsOf(entry)]),
  );
  /** @param {string} name */
  const known = (name) => Object.hasOwn(leftOut, name) || called.has(name);
  return [...installed].filter(
    ([name, programs]) =>
      !Object.hasOwn(leftOut, name) && !programs.some(known),
  );
}
