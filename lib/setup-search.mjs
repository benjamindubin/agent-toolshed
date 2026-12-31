import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { errorCode } from "./io.mjs";
import { messages } from "./messages.mjs";
import { checkRelay } from "./relay.mjs";
import { searchSettingsPath } from "./semantic-search.mjs";

/** @param {string} [home] */
function receiptPath(home = homedir()) {
  const xdg = process.env.XDG_STATE_HOME;
  const stateHome =
    xdg && isAbsolute(xdg) ? xdg : join(home, ".local", "state");
  return join(stateHome, "toolshed", "setup-search.json");
}

/** @param {string} path @returns {Promise<string | false | undefined>} */
async function optionalFile(path) {
  try {
    if (!(await lstat(path)).isFile()) return false;
    return await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

/** @param {string} value */
function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * @param {{link: string, relayFile: string, model: string, check: boolean, home?: string}} options
 * @returns {Promise<boolean>} True when this call created settings.
 */
export async function setupSearch({ link, relayFile, model, check, home }) {
  await checkRelay(relayFile);
  const path = searchSettingsPath(home);
  const content = `${JSON.stringify({ classifier: { model, relayFile } }, null, 2)}\n`;
  const existing = await optionalFile(path);
  if (existing === content) return false;
  if (existing !== undefined) throw new Error(messages.setupSearchExists);
  if (check) throw new Error(messages.setupSearchMissing);
  const receipt = receiptPath(home);
  if ((await optionalFile(receipt)) !== undefined)
    throw new Error(messages.setupSearchReceiptExists);
  await mkdir(dirname(path), { recursive: true });
  await mkdir(dirname(receipt), { recursive: true });
  await writeFile(
    receipt,
    `${JSON.stringify({ link, path, digest: digest(content) })}\n`,
    {
      flag: "wx",
      mode: 0o600,
    },
  );
  try {
    await writeFile(path, content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    await unlink(receipt);
    throw error;
  }
  return true;
}

/** Removes the search settings that setup made, unless someone changed them. Says whether it did.
 * @param {string} link @param {string} [home] */
export async function uninstallSearch(link, home) {
  const receipt = receiptPath(home);
  const text = await optionalFile(receipt);
  if (typeof text !== "string") return false;
  let saved;
  try {
    saved = JSON.parse(text);
  } catch {
    return false;
  }
  const path = searchSettingsPath(home);
  if (saved?.link !== link || saved.path !== path) return false;
  const existing = await optionalFile(path);
  const unchanged =
    typeof existing === "string" && digest(existing) === saved.digest;
  if (unchanged) await unlink(path);
  await unlink(receipt);
  return unchanged;
}

/** Whether the search settings leave open which classifier to use. `null` there says that the person wants none, and settings
 * that cannot be read answer nothing. @param {string} [home] */
export async function classifierOpen(home) {
  try {
    const own = JSON.parse(await readFile(searchSettingsPath(home), "utf8"));
    return own?.classifier === undefined;
  } catch (error) {
    return errorCode(error) === "ENOENT";
  }
}

/** The catalog that the search settings still name, or null. @param {string} [home] @returns {Promise<string | null>} */
export async function namedCatalog(home) {
  try {
    const text = await readFile(searchSettingsPath(home), "utf8");
    const catalog = JSON.parse(text)?.catalog;
    return typeof catalog === "string" ? catalog : null;
  } catch {
    return null;
  }
}
