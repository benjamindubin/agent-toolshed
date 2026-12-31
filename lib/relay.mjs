import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { createConnection } from "node:net";
import { isAbsolute } from "node:path";
import { messages } from "./messages.mjs";

function invalidRelay() {
  return new Error(messages.relayUnavailable);
}

function invalidSocketRelay() {
  return new Error(messages.relaySocketUnavailable);
}

/** The path of the endpoint below a base path, which may already end in /v1 or name the endpoint.
 * @param {string} path */
export function systemOnePath(path) {
  const base = path.replace(/\/+$/u, "");
  if (base.endsWith("/v1/systemone")) return base;
  return `${base.endsWith("/v1") ? base : `${base}/v1`}/systemone`;
}

/** @param {string} path */
async function openPrivate(path) {
  if (!isAbsolute(path)) throw invalidRelay();
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.mode & 0o077 ||
      (process.getuid && info.uid !== process.getuid())
    )
      throw invalidRelay();
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}

/** @param {string} path */
async function readPrivate(path) {
  const file = await openPrivate(path);
  try {
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

/** @param {string} path */
async function checkRelaySocket(path) {
  if (!isAbsolute(path) || path.includes("\0")) throw invalidRelay();
  await new Promise((resolve, reject) => {
    const socket = createConnection(path);
    socket.once("connect", () => {
      socket.destroy();
      resolve(undefined);
    });
    socket.once("error", () => {
      socket.destroy();
      reject(invalidSocketRelay());
    });
  });
}

/**
 * @param {unknown} raw
 * @param {Headers | null} [reserved]
 * @returns {Headers}
 */
function parseHeaders(raw, reserved = null) {
  const headers = new Headers();
  if (raw === undefined) return headers;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw invalidRelay();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string" || headers.has(key) || reserved?.has(key))
      throw invalidRelay();
    headers.set(key, value);
  }
  return headers;
}

/** @param {string} path */
async function descriptor(path) {
  const record = JSON.parse(await readPrivate(path));
  if (!record || typeof record !== "object" || Array.isArray(record))
    throw invalidRelay();
  if (record.socketPath !== undefined) {
    if (
      typeof record.socketPath !== "string" ||
      record.socketPath === "" ||
      record.socketPath.includes("\0") ||
      !isAbsolute(record.socketPath) ||
      record.url !== undefined ||
      record.tokenFile !== undefined ||
      record.tokenHeader !== undefined ||
      record.encryptedNetwork !== undefined
    )
      throw invalidRelay();
    return {
      kind: /** @type {const} */ ("socket"),
      socketPath: record.socketPath,
      headers: parseHeaders(record.headers),
    };
  }
  if (
    typeof record.url !== "string" ||
    typeof record.tokenFile !== "string" ||
    !isAbsolute(record.tokenFile)
  )
    throw invalidRelay();
  const url = new URL(record.url);
  if (
    url.username ||
    url.password ||
    url.href.includes("?") ||
    url.href.includes("#") ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        (record.encryptedNetwork === true ||
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    )
  )
    throw invalidRelay();
  url.pathname = systemOnePath(url.pathname);
  const tokenHeader = record.tokenHeader ?? "x-broker-token";
  if (typeof tokenHeader !== "string") throw invalidRelay();
  const probe = new Headers({ [tokenHeader]: "example" });
  const headers = parseHeaders(record.headers, probe);
  return {
    kind: /** @type {const} */ ("url"),
    url: url.href,
    tokenFile: record.tokenFile,
    tokenHeader,
    headers,
  };
}

/** @param {string} path */
export async function checkRelay(path) {
  let entry;
  try {
    entry = await descriptor(path);
  } catch {
    throw invalidRelay();
  }
  if (entry.kind === "socket") {
    await checkRelaySocket(entry.socketPath);
    return;
  }
  try {
    const file = await openPrivate(entry.tokenFile);
    await file.close();
  } catch {
    throw invalidRelay();
  }
}

/**
 * @param {string} path
 * @returns {Promise<{ url: string, headers: Headers } | { socketPath: string, headers: Headers }>}
 */
export async function readRelay(path) {
  const entry = await descriptor(path);
  if (entry.kind === "socket") {
    return { socketPath: entry.socketPath, headers: entry.headers };
  }
  const token = (await readPrivate(entry.tokenFile)).trimEnd();
  if (!token) throw invalidRelay();
  // The relay's log names the run, so its owner sees which program asked. With the process number, a key that the relay
  // closes for one run stays open for the next.
  if (!entry.headers.has("x-broker-run"))
    entry.headers.set("x-broker-run", `toolshed:${process.pid}`);
  entry.headers.set(entry.tokenHeader, token);
  return { url: entry.url, headers: entry.headers };
}
