// The finder for Pi. Setup adds this checkout to Pi's packages, whatever the person answers about hiding. For that question
// it counts their tools and says what hiding is expected to save. A yes turns codemode on, and a no takes that back. An
// uninstall takes out all that setup added.
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COMMAND, MARK } from "../pi/count-tools.mjs";
import { messages } from "./messages.mjs";
import { searchSettingsPath } from "./semantic-search.mjs";
import { hasSkill } from "./setup-skills.mjs";
import { safeText } from "./validation.mjs";

/** @typedef {{tools: number, hides: number, before: number, after: number, silent: string[], other: string | null}} Count
 * `other` is the file of another extension's find_tool. */
/** @typedef {{codemode?: string, package?: boolean, answer?: boolean}} Added What setup added: the package and the entry for
 * codemode in Pi's settings, and `hideTools` in Toolshed's settings for Pi. */

const ROOT = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const COUNTER = join(ROOT, "pi/count-tools.mjs");
/** What Pi asks a person with. */
const DIALOGS = new Set(["select", "confirm", "input", "editor"]);

/** @param {string} home */
function places(home) {
  const state = process.env.XDG_STATE_HOME;
  const agent = process.env.PI_CODING_AGENT_DIR?.trim();
  return {
    // From the folder where setup runs, as setup starts Pi in other folders.
    pi: agent
      ? resolve(agent.replace(/^~(?=\/|$)/, home))
      : join(home, ".pi", "agent"),
    own: join(dirname(searchSettingsPath(home)), "pi.json"),
    added: join(
      state && isAbsolute(state) ? state : join(home, ".local/state"),
      "toolshed/setup-finder.json",
    ),
  };
}

/** The object in a JSON file, or null when there is no file. @param {string} file @returns {Record<string, any> | null} */
export function read(file) {
  if (!existsSync(file)) return null;
  let value;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    value = null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error(messages.setupFileInvalid(safeText(file)));
  return value;
}

/** The file that a link names, also when that file is not there yet. @param {string} file */
function targetOf(file) {
  if (!lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
    return file;
  return existsSync(file)
    ? realpathSync(file)
    : resolve(dirname(file), readlinkSync(file));
}

/** Replaces the file in one step, and the file that a link names rather than the link.
 * @param {string} file @param {object} value */
export function write(file, value) {
  const target = targetOf(file);
  mkdirSync(dirname(target), { recursive: true });
  const draft = `${target}.${process.pid}.tmp`;
  const mode = statSync(target, { throwIfNoEntry: false })?.mode ?? 0o600;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`, { mode });
  chmodSync(draft, mode);
  renameSync(draft, target);
}

/** @param {string} home */
const piEnv = (home) => ({
  ...process.env,
  HOME: home,
  ...(process.env.PI_CODING_AGENT_DIR?.trim()
    ? { PI_CODING_AGENT_DIR: places(home).pi }
    : {}),
});

/** Runs the person's Pi. @param {string[]} args @param {{home: string, cwd?: string}} options
 * @returns {Promise<{code: number | null, out: string, err: string}>} */
function runPi(args, { home, cwd = home }) {
  return new Promise((resolve) => {
    const env = piEnv(home);
    const child = spawn("pi", args, { cwd, env });
    const said = { out: "", err: "" };
    child.stdout.setEncoding("utf8").on("data", (data) => {
      said.out += data;
    });
    child.stderr.setEncoding("utf8").on("data", (data) => {
      said.err += data;
    });
    child.stdin.on("error", () => {});
    child.stdin.end();
    child.on("error", () => resolve({ code: null, ...said }));
    child.on("close", (code) => resolve({ code, ...said }));
  });
}

/** Changes Pi's packages with Pi's own command. @param {"install" | "remove"} change @param {string} home */
async function changePackages(change, home) {
  const { code, out, err } = await runPi([change, ROOT], { home });
  if (code !== 0)
    throw new Error(messages.setupPiFailed(safeText((err || out).trim())));
}

/** Counts in a start of the person's Pi that answers commands line by line. Pi answers a reconnect when the server is
 * ready or has failed, so Pi decides how long to wait. @param {string[]} reached @param {string[]} args
 * @param {{home: string, cwd: string}} options @returns {Promise<Count | null>} */
function countInPi(reached, args, { home, cwd }) {
  return new Promise((resolve) => {
    const env = piEnv(home);
    const child = spawn("pi", args, { cwd, env });
    /** @type {Count | null} */
    let count = null;
    const rounds = [
      reached.map((server) => `/mcp reconnect ${server}`),
      [`/${COMMAND} ${JSON.stringify(reached)}`],
    ].filter((round) => round.length > 0);
    let waiting = 0;
    const next = () => {
      const round = rounds.shift();
      if (!round) return child.stdin.end();
      waiting = round.length;
      for (const message of round)
        child.stdin.write(`${JSON.stringify({ type: "prompt", message })}\n`);
    };
    /** @param {string} line */
    const hear = (line) => {
      /** @type {Record<string, any>} */
      let said;
      try {
        said = JSON.parse(line);
      } catch {
        return; // An extension wrote to the same place.
      }
      if (said?.type === "response" && said.command === "prompt") {
        waiting -= 1;
        if (waiting === 0) next();
      } else if (said?.type === "extension_ui_request") {
        if (said.method === "notify") {
          if (String(said.message).startsWith(MARK))
            count = JSON.parse(said.message.slice(MARK.length));
        } else if (DIALOGS.has(said.method)) child.kill(); // Nobody is there to answer.
      }
    };
    let rest = "";
    child.stdout.setEncoding("utf8").on("data", (data) => {
      const lines = (rest + data).split("\n");
      rest = lines.pop() ?? "";
      lines.forEach(hear);
    });
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.on("error", () => resolve(null));
    child.on("close", () => resolve(count));
    next();
  });
}

/** @param {string} home */
const piRuns = async (home) =>
  (await runPi(["--version"], { home })).code === 0;

/** Whether the person uses Pi: its folder, which its first start makes, and its command. @param {string} [home] */
export const hasPi = async (home = homedir()) =>
  existsSync(places(home).pi) && (await piRuns(home));

/** Makes Pi's folder when Pi works and was never started, so that setup can add to it. Says whether Pi works. @param {string} [home] */
export async function preparePi(home = homedir()) {
  if (!(await piRuns(home))) return false;
  mkdirSync(places(home).pi, { recursive: true });
  return true;
}

/** The person's MCP servers: those that Pi reaches now and have tools, and those that do not answer. @param {string} home
 * @param {string} cwd @returns {Promise<{reached: string[], silent: string[]}>} */
async function servers(home, cwd) {
  const { out } = await runPi(["mcp", "list", "--json"], { home, cwd });
  /** @type {{name: string, enabled: boolean, state: string, tools: string[]}[]} */
  let list = [];
  try {
    list = JSON.parse(out).servers ?? [];
  } catch {
    // An older Pi, or none configured. The count goes on without them.
  }
  const on = list.filter(({ enabled }) => enabled);
  return {
    reached: on
      .filter(({ state, tools }) => state === "connected" && tools.length > 0)
      .map(({ name }) => name),
    silent: on
      .filter(({ state }) => state !== "connected")
      .map(({ name }) => name),
  };
}

/** Counts the person's tools in a start of their Pi, outside any project and without a model.
 * @param {string} home @param {boolean} [wait] Whether to wait for their MCP servers.
 * @returns {Promise<Count | null>} null when Pi did not start or gave no count. */
async function countTools(home, wait = true) {
  const cwd = mkdtempSync(join(tmpdir(), "toolshed-count-"));
  try {
    const { reached, silent } = wait
      ? await servers(home, cwd)
      : { reached: [], silent: [] };
    const count = await countInPi(
      reached,
      [
        ...["--mode", "rpc", "--no-session", "--no-approve", "-e", COUNTER],
        // Without what setup added earlier. A server of the person's own can still turn it on.
        ...(read(places(home).added)?.codemode ? ["--tools", "-codemode"] : []),
      ],
      { home, cwd },
    );
    return count && { ...count, silent: [...silent, ...count.silent] };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** Pi's settings file, as a person reads it. @param {string} home */
const settingsOf = (home) => safeText(join(places(home).pi, "settings.json"));

/** The earlier answer about hiding, or null when there is none. Up to version 1.1 it was called `enabled`.
 * @param {string} home @returns {boolean | null} */
const answered = (home) => {
  const { hideTools, enabled } = read(places(home).own) ?? {};
  return [hideTools, enabled].find((one) => typeof one === "boolean") ?? null;
};

/** Whether Pi loads the finder from this checkout. @param {string} home */
function packaged(home) {
  const { pi } = places(home);
  const { packages } = read(join(pi, "settings.json")) ?? {};
  return (Array.isArray(packages) ? packages : []).some((one) => {
    const source = typeof one === "string" ? one : one?.source;
    if (typeof source !== "string") return false;
    try {
      const path = source.replace(/^~(?=\/|$)/, home);
      return realpathSync(isAbsolute(path) ? path : join(pi, path)) === ROOT;
    } catch {
      return false;
    }
  });
}

/** Whether Pi's settings turn codemode on. The last entry that names it counts. @param {string} home */
function codemodeOn(home) {
  const { defaultTools } = read(join(places(home).pi, "settings.json")) ?? {};
  const last = (Array.isArray(defaultTools) ? defaultTools : [])
    .filter((one) => typeof one === "string" && /^[+-]?codemode$/.test(one))
    .at(-1);
  return last !== undefined && last !== "-codemode";
}

/** Writes the answer, and notes when setup was the first to write one. @param {string} home @param {boolean} hideTools */
function keepAnswer(home, hideTools) {
  const { own, added } = places(home);
  if (answered(home) === null)
    write(added, { ...(read(added) ?? {}), answer: true });
  const { enabled: _, ...rest } = read(own) ?? {};
  write(own, { ...rest, hideTools });
}

/** Adds the finder to Pi. @param {string} home */
async function addFinder(home) {
  if (packaged(home)) return;
  const { added } = places(home);
  // Written first, so that an interrupted setup can still be taken back.
  write(added, { ...(read(added) ?? {}), package: true });
  await changePackages("install", home);
}

/** @param {string} home */
function addCodemode(home) {
  if (codemodeOn(home)) return;
  const { pi, added } = places(home);
  const settings = join(pi, "settings.json");
  const now = read(settings) ?? {};
  const list = Array.isArray(now.defaultTools) ? now.defaultTools : null;
  // Pi reads a list of plain names, also an empty one, as the whole choice. The other kind changes its defaults.
  const plain = list?.every((one) => !/^[+-]/.test(one));
  const entry = plain ? "codemode" : "+codemode";
  write(added, { ...(read(added) ?? {}), codemode: entry });
  write(settings, { ...now, defaultTools: [...(list ?? []), entry] });
}

/** Takes codemode out again when setup added it. @param {string} home */
function removeCodemode(home) {
  const { pi, added } = places(home);
  const { codemode, ...receipt } = /** @type {Added} */ (read(added) ?? {});
  if (!codemode) return;
  const settings = join(pi, "settings.json");
  const now = read(settings);
  if (now && Array.isArray(now.defaultTools)) {
    const at = now.defaultTools.lastIndexOf(codemode);
    if (at !== -1) {
      const { defaultTools, ...rest } = now;
      const left = defaultTools.filter(
        (/** @type {unknown} */ _, /** @type {number} */ i) => i !== at,
      );
      // An empty list means no tools to Pi, so it stays only where the person had one.
      const keep = left.length > 0 || defaultTools[at] === "codemode";
      write(settings, keep ? { ...rest, defaultTools: left } : rest);
    }
  }
  write(added, receipt);
}

/** Takes out all that setup added to Pi, with the answer, and nothing else. Says whether there was any.
 * @param {string} [home] */
export async function removeFinder(home = homedir()) {
  const { own, added } = places(home);
  /** @type {Added | null} */
  const receipt = read(added);
  if (receipt === null) return false;
  if (receipt.package && packaged(home)) await changePackages("remove", home);
  removeCodemode(home);
  if (receipt.answer) {
    const { hideTools: _, enabled: __, ...rest } = read(own) ?? {};
    if (Object.keys(rest).length > 0) write(own, rest);
    else rmSync(own, { force: true });
  }
  rmSync(added);
  return true;
}

/** Removes the folders of Toolshed's settings and records when nothing is left in them. @param {string} [home] */
export function removeEmptyFolders(home = homedir()) {
  const { own, added } = places(home);
  for (const folder of [dirname(own), dirname(added)])
    try {
      rmdirSync(folder);
    } catch {
      // It holds something, or was never made.
    }
}

/** The file of another extension's find_tool in the person's Pi, or null. @param {string} home */
const otherFinder = async (home) =>
  (await countTools(home, false))?.other ?? null;

/** Applies an answer. @param {boolean} hide @param {string} home
 * @param {string | null} [asked] What setup found before it asked: another find_tool, or null for none.
 * @returns {Promise<string>} */
export async function setFinder(hide, home = homedir(), asked) {
  const runs = await piRuns(home);
  if (hide && !runs) throw new Error(messages.setupNoPi);
  const other = asked === undefined && runs ? await otherFinder(home) : asked;
  // After the question, the person already knows about the other one.
  const waits = other
    ? `${asked ? "" : `${messages.finderNotAlone(other)} `}${messages.setupAnswerWaits}`
    : null;
  if (hide) {
    await addFinder(home);
    addCodemode(home);
    keepAnswer(home, true);
    return waits ?? messages.setupFinderOn(settingsOf(home), hasSkill(home));
  }
  // The tools are back in view first, also when Pi then cannot add the finder.
  removeCodemode(home);
  keepAnswer(home, false);
  if (!runs) return messages.setupFinderOffNoPi;
  await addFinder(home);
  return waits ?? messages.setupFinderOff;
}

/**
 * Counts, says what the finder saves, and asks. Without a way to ask, the earlier answer stays.
 * @param {{home?: string, ask?: ((question: string) => Promise<string>) | undefined, say?: (text: string) => void}} [options]
 * @returns {Promise<string>}
 */
export async function askAboutFinder({
  home = homedir(),
  ask,
  say = () => {},
} = {}) {
  const earlier = answered(home);
  // Without a person to ask, the earlier answer is applied again. Without one, nothing is hidden.
  if (!ask) {
    if (earlier !== null) return setFinder(earlier, home);
    const other = await otherFinder(home);
    await addFinder(home);
    return other ? messages.finderNotAlone(other) : messages.setupFinderUnasked;
  }
  say(messages.setupCounting);
  const count = await countTools(home);
  if (count?.other) say(messages.finderNotAlone(count.other));
  say(count ? messages.setupCount(count) : messages.setupNoCount);
  say(messages.setupChanges(settingsOf(home), Boolean(count?.other)));
  for (;;) {
    let said;
    try {
      said = await ask(messages.setupQuestion(earlier ?? false));
    } catch {
      return messages.setupNoReply; // Ctrl-C or Ctrl-D at the question.
    }
    const reply = said.trim().toLowerCase();
    if (["y", "yes", "n", "no", ""].includes(reply))
      return setFinder(
        reply === "" ? (earlier ?? false) : reply[0] === "y",
        home,
        count?.other ?? null,
      );
  }
}

/** Says whether the finder is on, and what it needs. Changes nothing. @param {string} [home] */
export async function checkFinder(home = homedir()) {
  const hides = answered(home) === true;
  if (!hides && !packaged(home)) return messages.setupFinderAbsent;
  const missing = [
    ...(packaged(home) ? [] : [messages.setupNeedsPackage]),
    ...(hides && !codemodeOn(home) ? [messages.setupNeedsCodemode] : []),
  ];
  if (missing.length > 0)
    throw new Error(messages.setupFinderBroken(missing.join(" and ")));
  const other = await otherFinder(home);
  if (other) return messages.setupFinderWaits(other, hides);
  const { catalog, classifier } = read(searchSettingsPath(home)) ?? {};
  return messages.setupFinderIsOn(
    hides,
    typeof catalog === "string" ? safeText(catalog) : null,
    Boolean(classifier),
  );
}
