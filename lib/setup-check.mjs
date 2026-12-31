// The question about the startup check. A home made from home-repo-template reports at the start of a session what needs
// a look. A yes adds one check to that report: programs that are installed and that no entry of the catalog calls. A no,
// or an uninstall, takes out what setup added.
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { messages } from "./messages.mjs";
import { read, write } from "./setup-finder.mjs";
import { namedCatalog } from "./setup-search.mjs";
import { safeText } from "./validation.mjs";

/** @typedef {{name: string, message: string, command: string[]}} Check */
/** @typedef {{answer?: boolean, file?: string, check?: Check}} Kept The answer, and what setup added where. */

const REPORT = ".pi/extensions/startup-report/checks.json";

/** @param {string} home */
function keptIn(home) {
  const state = process.env.XDG_STATE_HOME;
  return join(
    state && isAbsolute(state) ? state : join(home, ".local/state"),
    "toolshed/setup-check.json",
  );
}

/** The check as the startup report runs it, from the top of the home. Without Toolshed it fails, and the report says so.
 * @param {string} config @returns {Check} */
const checkFor = (config) => ({
  name: messages.startupCheckName,
  message: messages.startupCheckFound,
  command: ["toolshed", "check", "--installed", "--config", config],
});

/** The startup report of the home that the person's catalog is in, and the check for it. Null without one.
 * @param {string} home */
async function reportOf(home) {
  const catalog = await namedCatalog(home);
  if (!catalog) return null;
  const config = join(dirname(catalog), "config.json");
  if (!existsSync(config)) return null;
  for (
    let folder = dirname(catalog);
    folder !== dirname(folder);
    folder = dirname(folder)
  ) {
    const file = join(folder, REPORT);
    if (existsSync(file))
      return { file, check: checkFor(relative(folder, config)) };
  }
  return null;
}

/** The person's own checks in that file. @param {string} file @returns {unknown[]} */
function checksIn(file) {
  const { checks = [] } = read(file) ?? {};
  if (!Array.isArray(checks))
    throw new Error(messages.setupFileInvalid(safeText(file)));
  return checks;
}

/** @param {unknown[]} checks @param {Check} check */
const has = (checks, check) =>
  checks.some((one) => isDeepStrictEqual(one, check));

/** Whether a check is setup's, also after the person changed it. @param {any} one */
const looksOurs = (one) =>
  Array.isArray(one?.command) &&
  one.command.join(" ").includes("toolshed check --installed");

/** Whether the check that setup added is for another catalog than the person's own now. Not one that the person changed.
 * @param {string} kept @param {{file: string, check: Check}} report */
function isStale(kept, report) {
  /** @type {Kept} */
  const { file, check } = read(kept) ?? {};
  if (!file || !check || !existsSync(file)) return false;
  return (
    (file !== report.file || !isDeepStrictEqual(check, report.check)) &&
    has(checksIn(file), check)
  );
}

/** The config that a check names after --config. @param {any} one @returns {string | undefined} */
const configOf = ({ command }) =>
  command.includes("--config")
    ? command[command.indexOf("--config") + 1]
    : undefined;

/** What to say when a check that the person changed names another catalog than theirs now. Setup leaves it as it is.
 * @param {{file: string, check: Check}} report @returns {string | null} */
function looksElsewhere({ file, check }) {
  // The report starts each check from the top of the home.
  const top = file.slice(0, -REPORT.length);
  const now = configOf(check) ?? "";
  const named = checksIn(file)
    .filter(looksOurs)
    .map(configOf)
    .filter((config) => typeof config === "string");
  const other = named[0];
  if (
    other === undefined ||
    named.some((config) => resolve(top, config) === resolve(top, now))
  )
    return null;
  return messages.startupCheckElsewhere(
    safeText(file),
    safeText(other),
    safeText(now),
  );
}

/** Takes out the check that setup added. One that the person changed stays. Says what stays, and why.
 * @param {string} home @returns {string | null} */
function takeOut(home) {
  /** @type {Kept} */
  const { file, check } = read(keptIn(home)) ?? {};
  if (!file || !check || !existsSync(file)) return null;
  const checks = checksIn(file);
  if (has(checks, check)) {
    write(file, {
      ...read(file),
      checks: checks.filter((one) => !isDeepStrictEqual(one, check)),
    });
    return null;
  }
  return checks.some(looksOurs)
    ? messages.startupCheckChanged(safeText(file))
    : null;
}

/** Applies an answer. @param {boolean} wanted @param {string} [home] @returns {Promise<string>} */
export async function setStartupCheck(wanted, home = homedir()) {
  const kept = keptIn(home);
  if (!wanted) {
    const left = takeOut(home);
    write(kept, { answer: false });
    return left ?? messages.startupCheckOff;
  }
  const report = await reportOf(home);
  if (!report) throw new Error(messages.startupCheckNoHome);
  const { file, check } = report;
  // An earlier one goes first when the person now has another catalog.
  if (isStale(kept, report)) takeOut(home);
  const checks = checksIn(file);
  if (!checks.some(looksOurs)) {
    // Written first, so that an interrupted setup can still be taken back.
    write(kept, { answer: true, file, check });
    write(file, { ...read(file), checks: [...checks, check] });
  } else write(kept, { ...read(kept), answer: true });
  return looksElsewhere(report) ?? messages.startupCheckOn(safeText(file));
}

/** Asks, where there is a home to ask about. Without a way to ask, the earlier answer stays.
 * @param {{home?: string, ask?: ((question: string) => Promise<string>) | undefined}} [options]
 * @returns {Promise<string | null>} */
export async function askAboutStartupCheck({ home = homedir(), ask } = {}) {
  if (!(await reportOf(home))) return null;
  const earlier = read(keptIn(home))?.answer;
  if (!ask)
    return typeof earlier === "boolean" ? setStartupCheck(earlier, home) : null;
  for (;;) {
    let said;
    try {
      said = await ask(messages.startupCheckQuestion(earlier === true));
    } catch {
      return messages.startupCheckNoReply; // Ctrl-C or Ctrl-D at the question.
    }
    const reply = said.trim().toLowerCase();
    if (["y", "yes", "n", "no", ""].includes(reply))
      return setStartupCheck(
        reply === "" ? earlier === true : reply[0] === "y",
        home,
      );
  }
}

/** Whether the person said yes to the check. @param {string} [home] */
export const wantsStartupCheck = (home = homedir()) =>
  read(keptIn(home))?.answer === true;

/** Fails when the person wants the check and it is not there. Changes nothing. @param {string} [home] */
export async function checkStartupCheck(home = homedir()) {
  if (!wantsStartupCheck(home)) return null;
  const report = await reportOf(home);
  if (!report || !checksIn(report.file).some(looksOurs))
    throw new Error(messages.startupCheckMissing);
  if (isStale(keptIn(home), report))
    throw new Error(messages.startupCheckStale);
  const elsewhere = looksElsewhere(report);
  if (elsewhere) throw new Error(elsewhere);
  return messages.startupCheckOn(safeText(report.file));
}

/** Takes the check and the answer out. A file that cannot be read stays as it is. Null when there was nothing.
 * @param {string} [home] @returns {{left: string | null} | null} */
export function removeStartupCheck(home = homedir()) {
  const kept = keptIn(home);
  if (!existsSync(kept)) return null;
  let left;
  /** @type {Kept | null} */
  let record = null;
  try {
    record = read(kept);
    left = takeOut(home);
  } catch {
    left = record?.file
      ? messages.startupCheckUnread(safeText(record.file))
      : messages.startupCheckRecordUnread(safeText(kept));
  }
  rmSync(kept);
  return { left };
}
