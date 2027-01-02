import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { lstat, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { interfaceProgramNames } from "./grants-filter.mjs";
import {
  errorCode,
  errorMessage,
  fileKey,
  parseJson,
  readBytes,
  readRegularSync,
} from "./io.mjs";
import { messages } from "./messages.mjs";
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
  return { catalog, inputs, leftOut: config.leftOut ?? {} };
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

/** The MCP servers that an entry names as a whole: mcp__SERVER__ without a tool's name behind it. A `cli`
 * entry names none, because its words belong to a shell command. @param {Entry} entry */
export const wholeServers = ({ kind, name, call, interface: usage }) => [
  ...new Set(
    [
      ...(kind === "cli"
        ? ""
        : `${name} ${call ?? ""} ${usage ?? ""}`
      ).matchAll(/(?<![\w-])mcp__([\w-]+?)__(?![\w-])/g),
    ].map((match) => match[1] ?? ""),
  ),
];
/** How the names of a server's tools begin. Pi writes a hyphen in the server's name as an underscore. @param {string} name */
export const namespaceOf = (name) => `mcp__${name.replaceAll("-", "_")}`;
/** How the names of all tools begin that an entry stands for through their server, as Pi writes them and as the entry does.
 * @param {Entry} entry */
const serverPrefixes = (entry) =>
  wholeServers(entry).flatMap((name) => [
    `${namespaceOf(name)}__`,
    `mcp__${name}__`,
  ]);

/** The call of an entry in one line. Without a call of its own, the first form of its interface stands in.
 * @param {Entry} entry */
export function callOf({ call, interface: usage, name }) {
  const first = usage?.split(" | ")[0]?.replace(/^(?:Shell|Pi): /u, "");
  const [line = name] = [call, first, name]
    .map((text) => (text ?? "").replace(/\s+/gu, " ").trim())
    .filter(Boolean);
  return line;
}

/** An entry without its call. @param {Entry} entry */
export const nameLineOf = (entry) => safeText(`${entry.id}: ${entry.name}`);
/** What `find` prints for an entry. The Pi extension finds the entry of a line again with it. @param {Entry} entry */
export const lineOf = (entry) => safeText(`${entry.id}: ${callOf(entry)}`);

/** The entries without those for special runs, whose call begins with "only". One stays for a tool that the caller has, and
 * for a whole server that the caller has when no other entry stands for that server.
 * @param {Entry[]} entries @param {string[]} [names] The caller's tools. */
export const openEntries = (entries, names = []) => {
  /** @param {Entry} entry */
  const special = (entry) => callOf(entry).startsWith("only ");
  const taken = new Set(
    entries.filter((entry) => !special(entry)).flatMap(serverPrefixes),
  );
  return entries.filter((entry) => {
    if (!special(entry)) return true;
    const servers = serverPrefixes(entry).filter((one) => !taken.has(one));
    return names.some(
      (name) =>
        covers(entry, name) || servers.some((one) => name.startsWith(one)),
    );
  });
};

/**
 * The entries of a catalog, and after them the tools that the caller passed in and no entry covers. An entry for a whole
 * server stands for all its tools: one large server would otherwise be more than a classifier takes in one question.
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
  const servers = entries.flatMap(serverPrefixes);
  return [
    ...entries,
    ...rows.filter(
      ({ name }) =>
        !entries.some((entry) => covers(entry, name)) &&
        !servers.some((server) => name.startsWith(server)),
    ),
  ];
}

/** @template T @param {Map<string, {row: T}>} index */
function ordered(index) {
  return [...index].sort(([a], [b]) => compare(a, b)).map(([, { row }]) => row);
}

/** The folder where installed packages put their entry files.
 * @param {Record<string, string | undefined>} [env] */
export function packageEntriesFolder(env = process.env) {
  const xdg = env.XDG_DATA_HOME;
  const dataHome =
    xdg && isAbsolute(xdg)
      ? xdg
      : join(env.HOME || homedir(), ".local", "share");
  return join(dataHome, "toolshed", "entries");
}

/** The record and the entries of one package's file. @param {string} file @param {string} name The package. */
function packageFile(file, name) {
  const label = messages.packageFile(JSON.stringify(file));
  let bytes;
  try {
    bytes = readRegularSync(file);
  } catch (error) {
    throw new Error(messages.packageFileUnreadable(label, errorCode(error)));
  }
  /** @type {Scope} */
  const scope = { id: `package:${name}`, account: null, placement: null };
  /** @type {Source} */
  const source = {
    ...scope,
    adapter: "declarations",
    file,
    owner: null,
    reference: null,
    observedAt: null,
    context: null,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    manifestName: null,
    manifestVersion: null,
    nextCursor: null,
  };
  /** @type {Map<string, {row: Entry, at: string}>} */
  const rows = new Map();
  adapt(source, scope, parseJson(bytes, label), label).forEach((entry, i) => {
    add(rows, entryKey(entry), entry, `${label} row ${i + 1}`);
  });
  return { source, entries: ordered(rows) };
}

/**
 * Reads each `*.json` file of the folder as data. A file that cannot be used is a problem in words, and the others
 * still count.
 * @param {string} folder
 */
export function readPackageEntries(folder) {
  /** @type {Source[]} */
  const sources = [];
  /** @type {Entry[]} */
  const entries = [];
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  let names = [];
  try {
    names = readdirSync(folder);
  } catch (error) {
    if (errorCode(error) !== "ENOENT")
      problems.push(
        messages.packageFolderUnreadable(
          JSON.stringify(folder),
          errorCode(error),
        ),
      );
  }
  for (const name of names.sort(compare)) {
    if (!name.endsWith(".json")) continue;
    try {
      const one = packageFile(join(folder, name), name.slice(0, -5));
      sources.push(one.source);
      entries.push(...one.entries);
    } catch (error) {
      problems.push(messages.packageFileSkipped(errorMessage(error)));
    }
  }
  return { sources, entries, problems };
}

/** The programs that a command-line entry calls: the first word of each form of its interface and call. Without
 * either, its name stands in. The word "only" begins the call of a special run and names no program. @param {Entry} entry */
export function programsOf({ interface: usage, call, name }) {
  const forms = [usage, call].filter(Boolean);
  if (forms.length === 0) return new Set([name]);
  const programs = new Set(
    forms.flatMap((form) => [...interfaceProgramNames(form ?? null)]),
  );
  programs.delete("only");
  return programs;
}

/** Whether an entry of the person's catalog is for the same command or tool as a package's entry.
 * @param {Entry} own @param {Entry} offered */
function standsFor(own, offered) {
  // `show` names an entry by its ID, so the catalog's ID stays its own.
  if (own.id === offered.id) return true;
  if (offered.kind !== "cli") return covers(own, offered.name);
  if (own.kind !== "cli") return false;
  const programs = programsOf(own);
  return [...programsOf(offered)].some((program) => programs.has(program));
}

/** The catalog's entries, and after them the package entries that none of them stands for.
 * @param {Entry[]} own @param {Entry[]} offered */
export const besidePackages = (own, offered) => [
  ...own,
  ...offered.filter((entry) => !own.some((one) => standsFor(one, entry))),
];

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
