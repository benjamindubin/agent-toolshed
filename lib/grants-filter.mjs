import { isAbsolute, join } from "node:path";
import { parseJson, readBytes } from "./io.mjs";
import { messages } from "./messages.mjs";

/**
 * @typedef {import("./schema.mjs").Entry} Entry
 * @typedef {{ command: string[], options: string[], required: string[] }} CommandRule
 * @typedef {{
 *   accountRole: string,
 *   packages: Set<string>,
 *   effectivePiTools: Set<string> | null,
 *   cliCommands: Map<string, Map<string, CommandRule[]>>,
 * }} RunGrants
 */

const NATIVE_ID = /^[A-Za-z][A-Za-z0-9_]*$/u;
const ELIGIBLE_PACKAGE_STATUSES = new Set(["granted", "package-ready"]);

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string} */
function isNonblank(value) {
  return typeof value === "string" && value.trim() !== "";
}

/** @param {unknown} value @returns {string[]} */
function stringList(value) {
  if (!Array.isArray(value)) throw new Error(messages.grantsInvalid);
  /** @type {string[]} */
  const out = [];
  for (const item of value) {
    if (!isNonblank(item)) throw new Error(messages.grantsInvalid);
    out.push(item.trim());
  }
  return out;
}

/** @param {unknown} raw @returns {CommandRule} */
function parseCommandRule(raw) {
  if (!isRecord(raw)) throw new Error(messages.grantsInvalid);
  // An empty list grants the program itself, for programs without subcommands.
  const command = stringList(raw.command);
  const options = raw.options === undefined ? [] : stringList(raw.options);
  const required = raw.required === undefined ? [] : stringList(raw.required);
  for (const opt of [...options, ...required]) {
    if (!opt.startsWith("-") || opt.includes("=")) {
      throw new Error(messages.grantsInvalid);
    }
  }
  return { command, options, required };
}

/**
 * @param {unknown} raw
 * @returns {Map<string, Map<string, CommandRule[]>>}
 */
function parseCliCommands(raw) {
  /** @type {Map<string, Map<string, CommandRule[]>>} */
  const mirrors = new Map();
  if (raw === undefined || raw === null) return mirrors;
  if (!isRecord(raw)) throw new Error(messages.grantsInvalid);
  for (const [mirror, programsRaw] of Object.entries(raw)) {
    if (!isNonblank(mirror) || !isRecord(programsRaw)) {
      throw new Error(messages.grantsInvalid);
    }
    /** @type {Map<string, CommandRule[]>} */
    const programs = new Map();
    for (const [program, rulesRaw] of Object.entries(programsRaw)) {
      if (
        !isNonblank(program) ||
        !Array.isArray(rulesRaw) ||
        rulesRaw.length === 0
      ) {
        throw new Error(messages.grantsInvalid);
      }
      programs.set(program.trim(), rulesRaw.map(parseCommandRule));
    }
    mirrors.set(mirror.trim(), programs);
  }
  return mirrors;
}

/**
 * Resolve the active grants file path from `--grants` or `PI_DELEGATED_RUN_FOLDER`.
 * Returns `null` when neither is supplied. Throws when `PI_DELEGATED_RUN_FOLDER` is set
 * to a blank or relative path so delegated runs always fail closed.
 *
 * @param {string | undefined} explicit
 * @param {Record<string, string | undefined>} [env]
 * @returns {string | null}
 */
export function resolveGrantsPath(explicit, env = process.env) {
  if (explicit !== undefined) return explicit;
  if (
    !Object.hasOwn(env, "PI_DELEGATED_RUN_FOLDER") ||
    env.PI_DELEGATED_RUN_FOLDER === undefined
  ) {
    return null;
  }
  const folder = env.PI_DELEGATED_RUN_FOLDER;
  if (!isNonblank(folder) || !isAbsolute(folder)) {
    throw new Error(messages.grantsRunFolderInvalid);
  }
  return join(folder, "grants.json");
}

/**
 * Parse and validate a run grants JSON object.
 *
 * @param {unknown} raw
 * @returns {RunGrants}
 */
export function parseGrants(raw) {
  if (!isRecord(raw)) throw new Error(messages.grantsInvalid);
  if (!Array.isArray(raw.packages)) throw new Error(messages.grantsInvalid);
  /** @type {Set<string>} */
  const packages = new Set();
  for (const item of raw.packages) {
    if (isNonblank(item)) {
      packages.add(item.trim());
    } else if (isRecord(item) && isNonblank(item.name)) {
      packages.add(item.name.trim());
    } else {
      throw new Error(messages.grantsInvalid);
    }
  }

  let accountRole = "agent";
  if (raw.account !== undefined && raw.account !== null) {
    if (!isRecord(raw.account)) throw new Error(messages.grantsInvalid);
    if (raw.account.role !== undefined && raw.account.role !== null) {
      if (!isNonblank(raw.account.role)) {
        throw new Error(messages.grantsInvalid);
      }
      accountRole = raw.account.role.trim();
    }
  }

  /** @type {Set<string> | null} */
  let effectivePiTools = null;
  if (raw.tools !== undefined && raw.tools !== null) {
    if (!isRecord(raw.tools)) throw new Error(messages.grantsInvalid);
    /** @type {Set<string> | null} */
    let basePiTools = null;
    if (raw.tools.pi !== undefined && raw.tools.pi !== null) {
      basePiTools = new Set(stringList(raw.tools.pi));
    }
    /** @type {Set<string> | null} */
    let rewrittenTools = null;
    if (
      raw.tools.rewritten_lists !== undefined &&
      raw.tools.rewritten_lists !== null
    ) {
      if (!Array.isArray(raw.tools.rewritten_lists)) {
        throw new Error(messages.grantsInvalid);
      }
      /** @type {string[][]} */
      const rewrittenLists = raw.tools.rewritten_lists.map(stringList);
      const lastList = rewrittenLists.at(-1);
      if (lastList !== undefined) {
        rewrittenTools = new Set(lastList);
      }
    }
    if (basePiTools !== null && rewrittenTools !== null) {
      effectivePiTools = new Set(
        [...basePiTools].filter((tool) => rewrittenTools.has(tool)),
      );
    } else {
      effectivePiTools = rewrittenTools ?? basePiTools;
    }
  }

  /** @type {Map<string, Map<string, CommandRule[]>>} */
  let cliCommands = new Map();
  if (raw.resources !== undefined && raw.resources !== null) {
    if (!isRecord(raw.resources)) throw new Error(messages.grantsInvalid);
    if (
      raw.resources.selected !== undefined &&
      raw.resources.selected !== null
    ) {
      if (!isRecord(raw.resources.selected)) {
        throw new Error(messages.grantsInvalid);
      }
      cliCommands = parseCliCommands(raw.resources.selected.cli_commands);
    }
  }

  return { accountRole, packages, effectivePiTools, cliCommands };
}

/**
 * Read and validate a run grants file. Fails closed on read or parse errors.
 *
 * @param {string} file
 * @returns {Promise<RunGrants>}
 */
export async function readGrants(file) {
  let bytes;
  try {
    bytes = await readBytes(file, "grants file");
  } catch {
    throw new Error(messages.grantsUnreadable);
  }
  let value;
  try {
    value = parseJson(bytes, "grants file");
  } catch {
    throw new Error(messages.grantsInvalid);
  }
  return parseGrants(value);
}

/**
 * Extract concrete native Pi tool identifiers declared in an entry's interface string.
 * Returns `null` when the entry does not declare concrete Pi tool names (for example, a model API).
 *
 * @param {string | null} iface
 * @returns {string[] | null}
 */
export function extractNativePiTools(iface) {
  if (!iface) return null;
  const trimmed = iface.trim();
  if (NATIVE_ID.test(trimmed)) return [trimmed];
  const piMatch = /^Pi:\s*([^;.]+)/u.exec(trimmed);
  if (!piMatch) return null;
  const rawClause = (piMatch[1] ?? "")
    .replace(/,\s*with\b.*$/iu, "")
    .replace(/\btools?\b.*$/iu, "")
    .trim();
  const tokens = rawClause
    .split(/(?:,\s*and\s+|\s+and\s+|,\s*)/iu)
    .map((part) => part.trim())
    .filter(Boolean);
  if (tokens.length > 0 && tokens.every((token) => NATIVE_ID.test(token))) {
    return tokens;
  }
  return null;
}

/** @param {string} ch */
function isTokenChar(ch) {
  return (
    (ch >= "a" && ch <= "z") ||
    (ch >= "A" && ch <= "Z") ||
    (ch >= "0" && ch <= "9") ||
    ch === "_" ||
    ch === "-"
  );
}

/** @param {string} text @param {string} token */
function hasStandaloneToken(text, token) {
  if (!token) return false;
  let from = 0;
  while (from <= text.length - token.length) {
    const idx = text.indexOf(token, from);
    if (idx === -1) return false;
    const before = idx === 0 ? "" : (text[idx - 1] ?? "");
    const after = text[idx + token.length] ?? "";
    if (
      (before === "" || !isTokenChar(before)) &&
      (after === "" || !isTokenChar(after))
    ) {
      return true;
    }
    from = idx + 1;
  }
  return false;
}

/**
 * Extract leading CLI program tokens from a Toolshed `interface` declaration
 * (for example, `"Shell: prog-a sub | prog-b sub"` -> `Set{"prog-a", "prog-b"}`).
 *
 * @param {string | null} iface
 * @returns {Set<string>}
 */
export function interfaceProgramNames(iface) {
  /** @type {Set<string>} */
  const names = new Set();
  if (!iface) return names;
  const segments = iface.split(/[|;]/u);
  for (const segment of segments) {
    const cleaned = segment
      .trim()
      .replace(/^(?:Shell|Pi:\s*bash\s+running):\s*/iu, "")
      .replace(/^Pi:\s*bash\s+running\s+/iu, "")
      .trim();
    const first = /^([A-Za-z0-9._/-]+)/u.exec(cleaned)?.[1];
    if (!first) continue;
    const base = first.includes("/") ? (first.split("/").at(-1) ?? "") : first;
    if (base && /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(base)) {
      names.add(base);
    }
  }
  return names;
}

/**
 * Find applicable `cli_commands` rules for a CLI entry.
 * Returns `null` when no `cli_commands` narrowing applies to the entry,
 * `[]` when the entry's mirror is narrowed and omits the entry's program,
 * or the matched rule list when narrowed.
 *
 * @param {Entry} entry
 * @param {Map<string, Map<string, CommandRule[]>>} cliCommands
 * @returns {CommandRule[] | null}
 */
function matchedCliRules(entry, cliCommands) {
  if (entry.kind !== "cli" || cliCommands.size === 0) return null;
  const owner = entry.owner?.trim() ?? "";
  const leadingPrograms = interfaceProgramNames(entry.interface);

  const matchProgramInMirror = (
    /** @type {Map<string, CommandRule[]>} */ programs,
  ) => {
    /** @type {CommandRule[]} */
    const rules = [];
    for (const [program, list] of programs) {
      const matched =
        leadingPrograms.size > 0
          ? leadingPrograms.has(program)
          : entry.name === program || entry.id === program;
      if (matched) rules.push(...list);
    }
    return rules;
  };

  if (owner && cliCommands.has(owner)) {
    const programs = cliCommands.get(owner);
    return programs ? matchProgramInMirror(programs) : [];
  }

  /** @type {CommandRule[]} */
  const crossMirrorRules = [];
  for (const programs of cliCommands.values()) {
    for (const [program, list] of programs) {
      if (
        leadingPrograms.has(program) ||
        entry.name === program ||
        entry.id === program
      ) {
        crossMirrorRules.push(...list);
      }
    }
  }
  return crossMirrorRules.length > 0 ? crossMirrorRules : null;
}

/** @param {CommandRule} rule */
function formatRule(rule) {
  return [...rule.command, ...rule.required].join(" ") || "all";
}

/** @param {string[]} ops @param {CommandRule[]} rules @returns {string[]} */
function narrowCliOperations(ops, rules) {
  if (rules.length === 0) return [];
  /** @type {string[]} */
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();
  const add = (/** @type {string} */ value) => {
    if (!seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  };

  if (ops.includes("all")) {
    for (const rule of rules) add(formatRule(rule));
    return out;
  }

  for (const op of ops) {
    for (const rule of rules) {
      const cmd = rule.command.join(" ");
      if (cmd === op || cmd.startsWith(`${op} `)) {
        add(formatRule(rule));
      } else if (cmd === "" || op.startsWith(`${cmd} `)) {
        const allowedFlags = new Set([...rule.options, ...rule.required]);
        const extraTokens = op
          .slice(cmd.length)
          .trim()
          .split(/\s+/u)
          .filter(Boolean);
        const disallowed = extraTokens.some((token) => {
          if (!token.startsWith("-")) return false;
          const flagName = token.includes("=")
            ? (token.split("=", 1)[0] ?? token)
            : token;
          return !allowedFlags.has(flagName);
        });
        if (disallowed) continue;
        const missingReq = rule.required.filter(
          (flag) => !hasStandaloneToken(op, flag),
        );
        add(missingReq.length ? `${op} ${missingReq.join(" ")}` : op);
      }
    }
  }
  return out;
}

/**
 * The entry as the run may use it. A run holds all of it with a part whose operations are "all", or with every part.
 * It then keeps the entry's own call, unless each of those parts has a call of its own. Otherwise each held part gives
 * its call, or its operations when it has none or is itself cut down, also as the interface. Nothing names the parts
 * the run lacks.
 *
 * @param {Entry} entry
 * @param {Array<{ item: Entry["sandbox_reach"][number], operations: string[] }>} parts
 * @returns {Entry}
 */
function heldEntry(entry, parts) {
  const whole = (/** @type {typeof parts[number]} */ { item, operations }) =>
    item.operations.every((op) => operations.includes(op));
  const full = parts.filter(({ operations }) => operations.includes("all"));
  const every = parts.length === entry.sandbox_reach.length;
  const all = full.length > 0 || (every && parts.every(whole));
  // Beside a part that gives everything, the others add no call.
  const used = full.length > 0 ? full : parts;
  const calls = used.map((part) => (whole(part) && part.item.call) || null);
  const call = [
    ...new Set(
      calls.map(
        (own, i) => own ?? messages.heldOperations(used[i]?.operations ?? []),
      ),
    ),
  ].join("; ");
  return {
    ...entry,
    ...(all && calls.includes(null)
      ? {}
      : { call, interface: all && every ? entry.interface : call }),
    sandbox_reach: parts.map((part) => ({
      ...part.item,
      operations: part.operations,
      ...(whole(part) ? {} : { call: null }),
    })),
  };
}

/**
 * Filter catalog entries to those reachable under a run's resolved grants, each cut down to the parts the run holds.
 *
 * @param {Entry[]} entries
 * @param {RunGrants} grants
 * @returns {Array<{ entry: Entry, operations: string[] }>}
 */
export function filterByGrants(entries, grants) {
  /** @type {Array<{ entry: Entry, operations: string[] }>} */
  const reachable = [];
  for (const entry of entries) {
    if (entry.lifecycle === "retired" || entry.lifecycle === "disabled") {
      continue;
    }
    const items = entry.sandbox_reach;
    if (!items || items.length === 0) continue;

    const nativeTools =
      entry.kind === "native" ? extractNativePiTools(entry.interface) : null;
    const cliRules = matchedCliRules(entry, grants.cliCommands);

    let hasAll = false;
    /** @type {string[]} */
    const ops = [];
    /** @type {Set<string>} */
    const seenOps = new Set();
    /** @type {Parameters<typeof heldEntry>[1]} */
    const parts = [];

    for (const item of items) {
      const packageHeld = item.packages.some((pkg) => grants.packages.has(pkg));
      let eligible = false;
      if (ELIGIBLE_PACKAGE_STATUSES.has(item.status)) {
        eligible = item.packages.length > 0 && packageHeld;
      } else if (item.status === "owner-account-only") {
        eligible =
          grants.accountRole === "owner" &&
          (item.packages.length === 0 || packageHeld);
      }
      if (!eligible) continue;

      let itemOps = [...item.operations];
      if (
        entry.kind === "native" &&
        nativeTools &&
        nativeTools.length > 0 &&
        grants.effectivePiTools !== null
      ) {
        if (itemOps.includes("all")) {
          const allowedTools = nativeTools.filter((tool) =>
            grants.effectivePiTools?.has(tool),
          );
          if (allowedTools.length === 0) {
            itemOps = [];
          } else if (allowedTools.length === nativeTools.length) {
            itemOps = ["all"];
          } else {
            itemOps = allowedTools;
          }
        } else {
          itemOps = itemOps.filter((op) => grants.effectivePiTools?.has(op));
        }
      }

      if (cliRules !== null) {
        itemOps = narrowCliOperations(itemOps, cliRules);
      }

      if (itemOps.length === 0) continue;
      parts.push({ item, operations: itemOps });
      if (itemOps.includes("all")) {
        hasAll = true;
      } else {
        for (const op of itemOps) {
          if (!seenOps.has(op)) {
            seenOps.add(op);
            ops.push(op);
          }
        }
      }
    }

    if (hasAll) {
      reachable.push({
        entry: heldEntry(entry, parts),
        operations: ["all"],
      });
    } else if (ops.length > 0) {
      reachable.push({ entry: heldEntry(entry, parts), operations: ops });
    }
  }
  return reachable;
}
