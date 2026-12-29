import { createHash } from "node:crypto";
import { lstat, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { errorCode, fileKey, parseJson, readBytes } from "./io.mjs";
import {
  adapters,
  configFile,
  normalizedCatalog,
  versions,
} from "./schema.mjs";
import { json, safeText } from "./validation.mjs";

/** @typedef {import('./schema.mjs').Catalog} Catalog */
/** @typedef {import('./schema.mjs').Entry} Entry */
/** @typedef {import('./schema.mjs').Scope} Scope */
/** @typedef {import('./schema.mjs').Source} Source */

/** @param {Scope} scope */
export function sourceKey({ id, account, placement }) {
  return JSON.stringify([id, account, placement]);
}

/** @param {Pick<Entry, 'id' | 'source'>} entry */
export function entryKey(entry) {
  return JSON.stringify([
    entry.source.id,
    entry.source.account,
    entry.source.placement,
    entry.id,
  ]);
}

/** @param {string} a @param {string} b */
export function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** @param {Map<string, {row: T, at: string}>} index @param {string} key @param {T} row @param {string} at @template T */
function add(index, key, row, at) {
  const previous = index.get(key);
  if (!previous) index.set(key, { row, at });
  else if (json(previous.row) !== json(row)) {
    throw new Error(
      `${at}: conflicting identity ${key}, first defined at ${previous.at}. Use distinct IDs or scopes.`,
    );
  }
}

/** @param {Scope} source @param {Entry['kind']} kind @param {string} name @returns {Entry} */
function baseEntry(source, kind, name) {
  return {
    source,
    id: name,
    kind,
    name,
    description: null,
    aliases: [],
    tags: [],
    category: null,
    owner: null,
    interface: null,
    call: null,
    requirements: [],
    sideEffects: [],
    lifecycle: null,
    runtime: { starts_processes: null, heavy: null, launch: null, owner: null },
    declared: null,
    observations: [],
    sandbox_reach: [],
    taskQuestions: [],
    metadata: null,
  };
}

/** @param {Scope} source @param {import('./schema.mjs').Declaration} row @returns {Entry} */
function declaration(source, row) {
  return {
    ...baseEntry(source, row.kind, row.name),
    id: row.id ?? row.name,
    description: row.description ?? null,
    aliases: row.aliases ?? [],
    tags: row.tags ?? [],
    category: row.category ?? null,
    owner: row.owner ?? null,
    interface: row.interface ?? null,
    call: row.call ?? null,
    requirements: row.requirements ?? [],
    sideEffects: row.sideEffects ?? [],
    lifecycle: row.lifecycle ?? null,
    runtime: {
      starts_processes: row.runtime?.starts_processes ?? null,
      heavy: row.runtime?.heavy ?? null,
      launch: row.runtime?.launch ?? null,
      owner: row.runtime?.owner ?? null,
    },
    declared: true,
    observations: (row.observations ?? []).map((obs) => ({
      basis: "supplied",
      facet: obs.facet,
      value: obs.value,
      origin: obs.origin,
      reference: obs.reference ?? null,
      observedAt: obs.observedAt ?? null,
      context: obs.context ?? null,
    })),
    sandbox_reach: (row.sandbox_reach ?? []).map((reach) => ({
      operations: reach.operations,
      route: reach.route,
      status: reach.status,
      packages: reach.packages ?? [],
      ticket: reach.ticket ?? null,
      reason: reach.reason ?? null,
      call: reach.call ?? null,
    })),
    taskQuestions: row.taskQuestions ?? [],
  };
}

/** @param {Scope} scope @param {unknown} value @param {string} label */
function nativeEntries(scope, value, label) {
  return adapters["native-tools"](value, label).map(
    /** @returns {Entry} */ (row) => ({
      ...baseEntry(scope, "native", row.name),
      description: row.description ?? null,
      taskQuestions: row.taskQuestions ?? [],
      metadata: {
        origin: "native-snapshot",
        title: row.title ?? null,
        inputSchema: row.inputSchema ?? null,
        outputSchema: row.outputSchema ?? null,
        annotations: null,
      },
    }),
  );
}

/** @param {Source} source @param {Scope} scope @param {unknown} value @param {string} label */
function adapt(source, scope, value, label) {
  switch (source.adapter) {
    case "declarations":
      return adapters
        .declarations(value, label)
        .entries.map((row) => declaration(scope, row));
    case "repo-commands": {
      const manifest = adapters["repo-commands"](value, label);
      source.manifestName = manifest.name ?? null;
      source.manifestVersion = manifest.version ?? null;
      return manifest.commands.map((row) => ({
        ...baseEntry(scope, "cli", row.name),
        description: row.does,
        interface: row.name,
        declared: true,
        taskQuestions: row.taskQuestions ?? [],
      }));
    }
    case "native-tools":
      return nativeEntries(scope, value, label);
    case "mcp-tools": {
      const snapshot = adapters["mcp-tools"](value, label);
      source.nextCursor = snapshot.nextCursor ?? null;
      return snapshot.tools.map(
        /** @returns {Entry} */ (row) => ({
          ...baseEntry(scope, "mcp", row.name),
          description: row.description ?? null,
          taskQuestions: row.taskQuestions ?? [],
          observations: [
            {
              basis: "mcp-tools-list",
              facet: "exposed",
              value: true,
              origin: "MCP tools/list snapshot",
              reference: source.reference,
              observedAt: source.observedAt,
              context: source.context,
            },
          ],
          metadata: {
            origin: "mcp-server",
            title: row.title ?? null,
            inputSchema: row.inputSchema ?? null,
            outputSchema: row.outputSchema ?? null,
            annotations: row.annotations ?? null,
          },
        }),
      );
    }
  }
}

/** @typedef {(path: string, options: {bigint: true}) => Promise<import('node:fs').BigIntStats>} BigIntStat */

/**
 * @param {string} configPath
 * @param {{lstat?: BigIntStat, stat?: BigIntStat}} [io]
 */
export async function compile(configPath, io = {}) {
  const readLinkStat = io.lstat ?? lstat;
  const readTargetStat = io.stat ?? stat;
  const configLabel = `config ${JSON.stringify(configPath)}`;
  const absoluteConfig = resolve(configPath);
  const config = configFile(
    parseJson(await readBytes(absoluteConfig, configLabel), configLabel),
    configLabel,
  );
  /** @type {Set<string>} */
  const inputs = new Set();
  /** @type {Map<string, {row: Source, at: string}>} */
  const sources = new Map();
  /** @type {Map<string, {row: Entry, at: string}>} */
  const entries = new Map();
  /** @type {Map<string, {value: unknown, sha256: string}>} */
  const loaded = new Map();

  /** @param {string} file @param {string} label */
  async function recordInput(file, label) {
    try {
      const named = await readLinkStat(file, { bigint: true });
      inputs.add(fileKey(named));
      if (named.isSymbolicLink())
        inputs.add(fileKey(await readTargetStat(file, { bigint: true })));
    } catch (error) {
      throw new Error(`${label}: cannot resolve file (${errorCode(error)})`);
    }
  }

  await recordInput(absoluteConfig, configLabel);
  for (const [index, item] of config.sources.entries()) {
    const scope = {
      id: item.id,
      account: item.account ?? null,
      placement: item.placement ?? null,
    };
    const at = `${configLabel}.sources[${index}]`;
    const label = `${at} source ${sourceKey(scope)} file ${JSON.stringify(item.file)}`;
    const file = resolve(dirname(absoluteConfig), item.file);
    let data = loaded.get(file);
    if (!data) {
      const bytes = await readBytes(file, label);
      data = {
        value: parseJson(bytes, label),
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
      loaded.set(file, data);
      await recordInput(file, label);
    }
    const source = {
      ...scope,
      adapter: item.adapter,
      file: item.file,
      owner: item.owner ?? null,
      reference: item.reference ?? null,
      observedAt: item.observedAt ?? null,
      context: item.context ?? null,
      sha256: data.sha256,
      manifestName: null,
      manifestVersion: null,
      nextCursor: null,
    };
    const adapted = adapt(source, scope, data.value, label);
    add(sources, sourceKey(scope), source, at);
    adapted.forEach((entry, entryIndex) => {
      add(entries, entryKey(entry), entry, `${label} row ${entryIndex + 1}`);
    });
  }

  /** @type {Catalog} */
  const catalog = {
    schema: versions.catalog,
    sources: ordered(sources),
    entries: ordered(entries),
  };
  return { catalog, inputs };
}

/** Whether the text holds the name as a whole word. A colon inside a word belongs to it, as in `space:tool`. @param {string} text @param {string} name */
function holdsWord(text, name) {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1))
    if (
      !/[\p{L}\p{N}_-]:?$/u.test(text.slice(0, at)) &&
      !/^:?[\p{L}\p{N}_-]/u.test(text.slice(at + name.length))
    )
      return true;
  return false;
}

/**
 * Whether a catalog entry already stands for the tool that a caller names. A command line can mention a tool's name
 * without being that tool, so a cli entry never does.
 * @param {Entry} entry @param {string} name
 */
export function covers(entry, name) {
  return (
    entry.kind !== "cli" &&
    (entry.name === name ||
      holdsWord(entry.interface ?? "", name) ||
      holdsWord(entry.call ?? "", name))
  );
}

/** The call of an entry in one line. Without a call of its own, the first form of its interface stands in.
 * @param {Entry} entry */
export function callOf({ call, interface: usage, name }) {
  const first = usage?.split(" | ")[0]?.replace(/^(?:Shell|Pi): /u, "");
  const [line = name] = [call, first, name]
    .map((text) => (text ?? "").replace(/\s+/gu, " ").trim())
    .filter(Boolean);
  return line;
}

/** What `find` prints for an entry. The Pi extension finds the entry of a line again with it. @param {Entry} entry */
export const lineOf = (entry) => safeText(`${entry.id}: ${callOf(entry)}`);

/** The entries without those for special runs, whose call begins with "only". One stays for a tool that the caller has.
 * @param {Entry[]} entries @param {string[]} [names] The caller's tools. */
export const openEntries = (entries, names = []) =>
  entries.filter(
    (entry) =>
      !callOf(entry).startsWith("only ") ||
      names.some((name) => covers(entry, name)),
  );

/**
 * The entries of a catalog, and after them the tools that the caller passed in and no entry covers.
 * @param {Entry[]} all @param {Buffer} bytes The tools, in the form of the native-tools adapter.
 * @param {string} label @param {boolean} open Whether entries for special runs stay out.
 */
export function withTools(all, bytes, label, open) {
  // A catalog's source ID is never empty, so a passed tool cannot take the identity of an entry.
  const scope = { id: "", account: null, placement: null };
  /** @type {Map<string, {row: Entry, at: string}>} */
  const passed = new Map();
  nativeEntries(scope, parseJson(bytes, label), label).forEach((tool, i) => {
    add(passed, entryKey(tool), tool, `${label} row ${i + 1}`);
  });
  const rows = [...passed.values()].map(({ row }) => row);
  const entries = open
    ? openEntries(
        all,
        rows.map(({ name }) => name),
      )
    : all;
  return [
    ...entries,
    ...rows.filter(({ name }) => !entries.some((entry) => covers(entry, name))),
  ];
}

/** @template T @param {Map<string, {row: T}>} index */
function ordered(index) {
  return [...index].sort(([a], [b]) => compare(a, b)).map(([, { row }]) => row);
}

/** @param {string} path */
export async function readCatalog(path) {
  const label = `catalog ${JSON.stringify(path)}`;
  const catalog = normalizedCatalog(
    parseJson(await readBytes(path, label), label),
    label,
  );
  const sources = new Map();
  const entries = new Set();
  for (const source of catalog.sources) {
    const key = sourceKey(source);
    if (sources.has(key))
      throw new Error(`${label}: duplicate source identity ${key}`);
    sources.set(key, source);
  }
  for (const entry of catalog.entries) {
    const key = entryKey(entry);
    if (entries.has(key))
      throw new Error(`${label}: duplicate entry identity ${key}`);
    entries.add(key);
    if (!sources.has(sourceKey(entry.source)))
      throw new Error(`${label}: entry ${key} references a missing source`);
  }
  return { catalog, sources };
}
