import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { lstat, open, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

/** @param {unknown} error */
export function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/** @param {unknown} error */
export function errorCode(error) {
  return error && typeof error === "object" && "code" in error
    ? String(error.code)
    : errorMessage(error);
}

/** The bytes of a regular file. A pipe is refused rather than waited for. @param {string} file */
export async function readRegular(file) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile())
      throw new Error("expected a regular file");
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** `readRegular` for a caller that must not wait. @param {string} file */
export function readRegularSync(file) {
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(descriptor).isFile())
      throw new Error("expected a regular file");
    return readFileSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

/** @param {string} file @param {string} label */
export async function readBytes(file, label) {
  try {
    return await readRegular(file);
  } catch (error) {
    throw new Error(`${label}: cannot read file (${errorCode(error)})`);
  }
}

/** @param {string} label */
export async function readStdin(label) {
  try {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  } catch (error) {
    throw new Error(`${label}: cannot read (${errorCode(error)})`);
  }
}

/** @param {Buffer} bytes @param {string} label */
export function parseJson(bytes, label) {
  try {
    const contents = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const value = /** @type {unknown} */ (JSON.parse(contents));
    // Check numbers without a recursive reviver, even in metadata we keep opaque.
    const pending = [value];
    while (pending.length) {
      const next = pending.pop();
      if (typeof next === "number" && !Number.isFinite(next))
        throw new Error("number outside the finite JavaScript range");
      if (next && typeof next === "object") {
        for (const member of Object.values(next)) pending.push(member);
      }
    }
    return value;
  } catch (error) {
    throw new Error(`${label}: invalid UTF-8 JSON (${errorMessage(error)})`);
  }
}

/** @param {{dev: bigint, ino: bigint}} info */
export function fileKey(info) {
  return `${info.dev}:${info.ino}`;
}

/** @param {string} file @param {string} contents @param {Set<string>} inputs */
export async function replaceOutput(file, contents, inputs) {
  try {
    const existing = await lstat(file, { bigint: true }).catch((error) => {
      if (errorCode(error) !== "ENOENT") throw error;
      return undefined;
    });
    if (existing && inputs.has(fileKey(existing)))
      throw new Error("output must not replace an input file");
    const staged = join(dirname(file), `.toolshed-${randomUUID()}`);
    const handle = await open(staged, "wx", 0o600);
    try {
      try {
        await handle.writeFile(contents);
      } finally {
        await handle.close();
      }
      await rename(staged, file);
    } catch (error) {
      await unlink(staged);
      throw error;
    }
  } catch (error) {
    throw new Error(
      `output ${JSON.stringify(file)}: cannot write file (${errorCode(error)})`,
    );
  }
}
