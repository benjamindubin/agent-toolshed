import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  besidePackages,
  compile,
  entryKey,
  lineOf,
  nameLineOf,
  openEntries,
  packageEntriesFolder,
  readCatalog,
  readPackageEntries,
  sourceKey,
  withTools,
} from "./catalog.mjs";
import {
  filterByGrants,
  readGrants,
  resolveGrantsPath,
} from "./grants-filter.mjs";
import { installedPrograms, notListed } from "./installed.mjs";
import {
  errorCode,
  errorMessage,
  readBytes,
  readStdin,
  replaceOutput,
} from "./io.mjs";
import { messages } from "./messages.mjs";
import { checkTaskQuestions, formatRankFailures } from "./rank-check.mjs";
import {
  failureMessage,
  MAX_TOOLS,
  matchTools,
  readCatalogSettings,
  readSettings,
} from "./semantic-search.mjs";
import { json, safeText } from "./validation.mjs";
import { markdown, searchJob, searchText } from "./view.mjs";

const config = { type: /** @type {const} */ ("string") };
const flag = { type: /** @type {const} */ ("boolean") };
const catalog = config;
const output = config;
const format = config;
const filters = { source: config, account: config, placement: config };

export const globalOptions = /** @type {const} */ (["--help", "--version"]);

export const commands = {
  build: {
    usage: "--config FILE [--format json|markdown] [--output FILE]",
    does: "Compile a catalog from supplied files",
    options: { config, format, output },
    positionals: false,
  },
  check: {
    usage:
      "--config FILE [--catalog FILE [--format json|markdown]] [--installed] [--questions [--settings FILE] [--rank-bar N]]\n       toolshed check --catalog FILE --questions [--settings FILE] [--rank-bar N]\n       toolshed check --installed",
    does: "Validate inputs, compare a generated file, name installed programs without an entry, or check task-question rankings",
    options: {
      config,
      catalog,
      format,
      installed: flag,
      questions: flag,
      settings: config,
      "rank-bar": config,
    },
    positionals: false,
  },
  find: {
    usage:
      "[--catalog FILE] [--tools FILE|-] [--limit N|all] [--wait SECONDS] [--open] [--grants FILE] [--settings FILE] [--] JOB...",
    does: "Print the tools that fit a job, each with its ID and its call. `toolshed show ID` explains a catalog entry",
    options: {
      catalog,
      grants: config,
      limit: config,
      open: flag,
      settings: config,
      tools: config,
      wait: config,
    },
    positionals: true,
  },
  show: {
    usage:
      "[--catalog FILE] [--grants FILE] [--source ID] [--account LABEL] [--placement LABEL] [--] ID",
    does: "Show one exact entry and its source, optionally filtered by grants",
    options: { catalog, grants: config, ...filters },
    positionals: true,
  },
  sources: {
    usage:
      "[--catalog FILE] [--source ID] [--account LABEL] [--placement LABEL]",
    does: "Inspect source provenance and hashes",
    options: { catalog, ...filters },
    positionals: false,
  },
};

const version = /** @type {{version: string}} */ (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
).version;

/** @param {keyof typeof commands} [command] */
function help(command) {
  const names = /** @type {(keyof typeof commands)[]} */ (
    Object.keys(commands)
  );
  const lines = command
    ? [
        `Usage: toolshed ${command} ${commands[command].usage}`,
        "",
        `${commands[command].does}.`,
      ]
    : [
        "Usage: toolshed <command> [options]",
        "",
        ...names.map((name) => `  ${name.padEnd(8)}${commands[name].does}`),
        "",
        "Run toolshed <command> --help for its arguments.",
        `Global options: ${globalOptions.join(", ")}.`,
      ];
  if (command && Object.hasOwn(commands[command].options, "account")) {
    lines.push(
      "Use --account= or --placement= to match an omitted scope label.",
    );
  }
  return `${lines.join("\n")}\n`;
}

/** @param {string} raw @param {string} requirement @returns {number} */
function parsePositiveInteger(raw, requirement) {
  const trimmed = raw.trim();
  const value = Number(trimmed);
  if (!/^[1-9]\d*$/u.test(trimmed) || !Number.isSafeInteger(value))
    throw new Error(requirement);
  return value;
}

/** @param {string} raw @returns {number} */
function parseLimitOption(raw) {
  return raw.trim() === "all"
    ? Infinity
    : parsePositiveInteger(raw, "--limit must be a positive integer or all");
}

/** @param {string} raw */
function parseWaitOption(raw) {
  const seconds = Number(raw);
  if (raw.trim() === "" || !(seconds > 0) || !Number.isFinite(seconds))
    throw new Error(messages.findWaitInvalid);
  return seconds;
}

/** @param {unknown} value @returns {string | undefined} */
function stringOption(value) {
  return typeof value === "string" ? value : undefined;
}

/** @param {string} file A path, or - for standard input. */
async function readTools(file) {
  const label =
    file === "-" ? "tools on standard input" : `tools ${JSON.stringify(file)}`;
  const bytes = await (file === "-"
    ? readStdin(label)
    : readBytes(file, label));
  return { bytes, label };
}

/** @param {import('./schema.mjs').Entry | null} nearest */
const nothingFits = (nearest) =>
  nearest
    ? `${messages.findNothing} ${messages.findNearest(nearest.id, nearest.name)}`
    : messages.findNothing;

/**
 * @param {import('./schema.mjs').Entry[]} candidates @param {string} job
 * @param {import('./semantic-search.mjs').SearchSettings} settings @param {number | null} requestedLimit
 * @param {number | null} wait The most seconds to wait for the classifier.
 */
async function matchJob(candidates, job, settings, requestedLimit, wait) {
  const { classifier, resultLimit } = settings;
  if (candidates.length === 0)
    return { entries: [], label: messages.searchEmptyScope };
  // AbortSignal takes whole milliseconds only.
  const ms = wait === null ? null : Math.max(1, Math.round(wait * 1000));
  // A Node timer fires at once above 2^31 - 1 ms (about 24 days), so a longer wait sets no timer.
  const deadline =
    classifier && ms !== null && ms <= 2_147_483_647
      ? AbortSignal.timeout(ms)
      : undefined;
  const outcome = classifier
    ? await matchTools(candidates, job, classifier, {
        ...settings,
        limit: requestedLimit ?? resultLimit,
        signal: deadline,
      })
    : null;
  if (outcome && "entries" in outcome)
    return {
      entries: outcome.entries,
      label: outcome.entries.length > 0 ? null : nothingFits(outcome.nearest),
    };
  const label = !outcome
    ? messages.keywordSearch
    : "tooMany" in outcome
      ? messages.findTooManyTools(MAX_TOOLS, candidates.length)
      : outcome.kind === "cancelled" && wait !== null
        ? messages.classifierTooSlow(wait)
        : failureMessage(outcome);
  const { entries, nearest } = searchJob(candidates, job);
  if (entries.length === 0) {
    const nothing = nothingFits(nearest);
    return { entries, label: outcome ? `${label} ${nothing}` : nothing };
  }
  // Keyword order can put the right tool far down, so only the caller cuts it short.
  const shown = entries.slice(0, requestedLimit ?? Infinity);
  // The classifier was asked and gave no answer. For most jobs that no tool does, words alone still lead to one, so the
  // calls stay out. Someone without a classifier always searches by words and gets the calls.
  return outcome && !("tooMany" in outcome)
    ? { entries: shown, label: messages.findNamesOnly(label), namesOnly: true }
    : { entries: shown, label };
}

/** The config beside the catalog that the settings name, or undefined without one. */
async function configOfSettings() {
  const { catalog } = await readCatalogSettings();
  return catalog && join(dirname(catalog), "config.json");
}

/**
 * @param {string[]} args
 * @param {Record<string, string | undefined>} env
 * @param {string[]} notices Takes what to say on standard error before the result.
 * @returns {Promise<{status: number, stdout?: string, stderr?: string}>}
 */
async function run(args, env, notices) {
  const [name, ...rest] = args;
  if (!name || (name === globalOptions[0] && rest.length === 0))
    return { status: 0, stdout: help() };
  if (name === globalOptions[1] && rest.length === 0)
    return { status: 0, stdout: `${version}\n` };
  if (!Object.hasOwn(commands, name))
    throw new Error(
      `unknown command ${JSON.stringify(name)}. See toolshed --help.`,
    );
  const command = /** @type {keyof typeof commands} */ (name);
  if (rest.length === 1 && rest[0] === "--help")
    return { status: 0, stdout: help(command) };
  const record = commands[command];
  /** @type {Record<string, {type: 'string' | 'boolean'}>} */
  const allowed = record.options;
  const {
    values: options,
    positionals,
    tokens,
  } = parseArgs({
    args: rest,
    options: allowed,
    allowPositionals: record.positionals,
    tokens: true,
  });
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name))
      throw new Error(`--${token.name} can only be supplied once`);
    seen.add(token.name);
    if (allowed[token.name]?.type === "boolean") continue;
    if (
      token.value === "" &&
      (token.name === "account" || token.name === "placement")
    )
      continue;
    if (!token.value?.trim())
      throw new Error(`--${token.name} requires a nonblank value`);
  }

  const catalogOpt = stringOption(options.catalog);
  const configOpt =
    stringOption(options.config) ??
    (options.installed && !catalogOpt ? await configOfSettings() : undefined);
  const formatOpt = stringOption(options.format);
  const outputOpt = stringOption(options.output);
  const settingsOpt = stringOption(options.settings);
  const grantsOpt = stringOption(options.grants);
  const sourceOpt = stringOption(options.source);
  const accountOpt = stringOption(options.account);
  const placementOpt = stringOption(options.placement);
  const rankBarOpt = stringOption(options["rank-bar"]);
  const limitOpt = stringOption(options.limit);
  const toolsOpt = stringOption(options.tools);
  const questionsOpt = options.questions === true;

  if (command === "build") {
    if (!configOpt) throw new Error("--config FILE is required");
    if (formatOpt && formatOpt !== "json" && formatOpt !== "markdown") {
      throw new Error("--format must be json or markdown");
    }
    const { catalog, inputs } = await compile(configOpt);
    const result = formatOpt === "markdown" ? markdown(catalog) : json(catalog);
    if (outputOpt) {
      await replaceOutput(resolve(outputOpt), result, inputs);
      return { status: 0 };
    }
    return { status: 0, stdout: result };
  }

  if (command === "check") {
    if (settingsOpt !== undefined && !questionsOpt) {
      throw new Error("--settings requires --questions with check");
    }
    if (rankBarOpt !== undefined && !questionsOpt) {
      throw new Error("--rank-bar requires --questions with check");
    }
    const rankBarOverride =
      rankBarOpt !== undefined
        ? parsePositiveInteger(
            rankBarOpt,
            "--rank-bar must be a positive integer",
          )
        : null;
    if (options.installed && !configOpt) {
      throw new Error(
        catalogOpt
          ? messages.installedCatalogNeedsConfig
          : messages.installedNeedsConfig,
      );
    }
    if (!configOpt && !(questionsOpt && catalogOpt)) {
      throw new Error("--config FILE is required");
    }
    if (formatOpt && formatOpt !== "json" && formatOpt !== "markdown") {
      throw new Error("--format must be json or markdown");
    }
    if (formatOpt && !catalogOpt) {
      throw new Error("--format requires --catalog with check");
    }
    if (formatOpt && !configOpt) {
      throw new Error("--format requires --config with check");
    }
    /** @type {import('./schema.mjs').Catalog} */
    let catalogData;
    /** @type {Record<string, string>} */
    let leftOut = {};
    if (configOpt) {
      const { catalog, leftOut: reasons } = await compile(configOpt);
      leftOut = reasons;
      const result =
        formatOpt === "markdown" ? markdown(catalog) : json(catalog);
      if (catalogOpt) {
        const current = await readBytes(
          catalogOpt,
          `catalog ${JSON.stringify(catalogOpt)}`,
        );
        if (!current.equals(Buffer.from(result))) {
          return {
            status: 1,
            stderr: diagnostic(
              `catalog ${JSON.stringify(catalogOpt)} differs from a fresh build. Regenerate it with toolshed build and the same config and format.`,
            ),
          };
        }
      }
      catalogData = catalog;
    } else {
      catalogData = (await readCatalog(/** @type {string} */ (catalogOpt)))
        .catalog;
    }
    if (questionsOpt) {
      const settings = await readSettings(settingsOpt);
      const rankBar = rankBarOverride ?? settings.rankBar;
      const { failures } = await checkTaskQuestions(catalogData.entries, {
        ...settings,
        rankBar,
      });
      if (failures.length > 0) {
        return {
          status: 1,
          stderr: formatRankFailures(failures, rankBar)
            .map(diagnostic)
            .join(""),
        };
      }
    }
    if (options.installed) {
      const packages = (await readCatalogSettings()).packageEntries
        ? readPackageEntries(packageEntriesFolder(env)).entries
        : [];
      const missing = notListed(
        // As find has them: an entry that the search leaves out leads nobody to its program.
        besidePackages(catalogData.entries, packages),
        leftOut,
        installedPrograms(env),
      );
      if (missing.length > 0)
        return {
          status: 1,
          stderr: [
            ...missing.map(([name, programs]) =>
              messages.installedNotListed(name, programs),
            ),
            messages.installedAdvice(
              JSON.stringify(/** @type {string} */ (configOpt)),
            ),
          ]
            .map(diagnostic)
            .join(""),
        };
    }
    return { status: 0, stdout: "OK\n" };
  }

  const settings = command === "find" ? await readSettings(settingsOpt) : null;
  // A call that names its catalog searches that file alone, so that its answer does not depend on what is installed.
  const own =
    catalogOpt === undefined
      ? (settings ?? (await readCatalogSettings()))
      : null;
  const catalogFile = catalogOpt ?? own?.catalog;
  const packages = own?.packageEntries
    ? readPackageEntries(packageEntriesFolder(env))
    : { sources: [], entries: [], problems: [] };
  notices.push(...packages.problems);
  if (!catalogFile && toolsOpt === undefined && packages.entries.length === 0)
    throw new Error(
      command === "find"
        ? messages.catalogOrToolsRequired
        : messages.catalogRequired,
    );
  const requestedLimit =
    limitOpt === undefined ? null : parseLimitOption(limitOpt);
  const query = positionals.join(" ");
  if (command === "find" && !searchText(query))
    throw new Error("find requires a job");
  if (command === "show" && (positionals.length !== 1 || !query.trim()))
    throw new Error("show requires exactly one nonblank entry ID");
  const read = catalogFile
    ? await readCatalog(catalogFile)
    : { catalog: { sources: [], entries: [] }, sources: new Map() };
  const data = {
    sources: [...read.catalog.sources, ...packages.sources],
    entries: besidePackages(read.catalog.entries, packages.entries),
  };
  // A catalog may have a source with a package's ID, so each entry is looked up among the sources of its own side.
  const packageSources = new Map(
    packages.sources.map((source) => [sourceKey(source), source]),
  );
  const offered = new Set(
    data.entries.slice(read.catalog.entries.length).map(entryKey),
  );
  /** @param {import('./schema.mjs').Scope} row */
  const inScope = (row) =>
    (sourceOpt === undefined || row.id === sourceOpt) &&
    (accountOpt === undefined || row.account === (accountOpt || null)) &&
    (placementOpt === undefined || row.placement === (placementOpt || null));
  if (command === "sources") {
    const matches = data.sources.filter(inScope);
    const filtered =
      sourceOpt !== undefined ||
      accountOpt !== undefined ||
      placementOpt !== undefined;
    return {
      status: filtered && matches.length === 0 ? 1 : 0,
      stdout: json(matches),
    };
  }
  let candidates = data.entries.filter((row) => inScope(row.source));
  /** @type {Map<string, string[]> | null} */
  let operationsByKey = null;
  const grantsPath = resolveGrantsPath(grantsOpt, env);
  if (grantsPath !== null) {
    const grants = await readGrants(grantsPath);
    const reachable = filterByGrants(candidates, grants);
    operationsByKey = new Map(
      reachable.map((item) => [entryKey(item.entry), item.operations]),
    );
    candidates = reachable.map((item) => item.entry);
  }
  if (settings) {
    const wait =
      typeof options.wait === "string" ? parseWaitOption(options.wait) : null;
    if (toolsOpt !== undefined) {
      const { bytes, label } = await readTools(toolsOpt);
      candidates = withTools(candidates, bytes, label, options.open === true);
    } else if (options.open) candidates = openEntries(candidates);
    const { entries, label, namesOnly } = await matchJob(
      candidates,
      query,
      settings,
      requestedLimit,
      wait,
    );
    return {
      status: entries.length === 0 ? 1 : 0,
      stdout: entries
        .map((entry) => `${(namesOnly ? nameLineOf : lineOf)(entry)}\n`)
        .join(""),
      ...(label ? { stderr: diagnostic(label) } : {}),
    };
  }
  const matches = candidates.filter((row) => row.id === query);
  const entry = matches[0];
  if (!entry) return { status: 1, stdout: "null\n" };
  if (matches.length > 1) {
    throw new Error(
      `entry ID ${JSON.stringify(query)} is ambiguous. Filter the candidates with --source, --account, or --placement: ${matches.map((row) => sourceKey(row.source)).join(", ")}`,
    );
  }
  const operations = operationsByKey?.get(entryKey(entry));
  return {
    status: 0,
    stdout: json({
      entry,
      source: (offered.has(entryKey(entry))
        ? packageSources
        : read.sources
      ).get(sourceKey(entry.source)),
      ...(operations !== undefined ? { operations } : {}),
    }),
  };
}

/** @param {import('node:stream').Writable} stream @param {string} text */
async function writeOutput(stream, text) {
  if (!stream.writable)
    throw stream.errored ?? new Error("output stream is not writable");

  await new Promise((resolve, reject) => {
    const cleanup = () => {
      stream.off("error", onError);
      stream.off("close", onClose);
    };
    const onError = (/** @type {unknown} */ error) => {
      cleanup();
      reject(error);
    };
    const onClose = () =>
      onError(
        stream.errored ??
          new Error("output stream closed before the write finished"),
      );
    stream.once("error", onError);
    stream.once("close", onClose);
    try {
      stream.write(text, (error) => {
        // On failure, Node calls back before emitting the error.
        // Keep the listener until that event, even during async destroy.
        if (error) return;
        cleanup();
        resolve(undefined);
      });
    } catch (error) {
      onError(error);
    }
  });
}

/** @param {string} message */
export function diagnostic(message) {
  return `toolshed: ${safeText(message)}\n`;
}

/**
 * @param {string[]} args
 * @param {{stdout: import('node:stream').Writable, stderr: import('node:stream').Writable}} [stdio]
 * @param {Record<string, string | undefined>} [env]
 */
export async function main(args, stdio = process, env = process.env) {
  let result;
  /** @type {string[]} */
  const notices = [];
  try {
    result = await run(args, env, notices);
  } catch (error) {
    result = { status: 2, stderr: diagnostic(errorMessage(error)) };
  }
  if (notices.length > 0)
    result.stderr = notices.map(diagnostic).join("") + (result.stderr ?? "");
  if (result.stdout !== undefined) {
    try {
      await writeOutput(stdio.stdout, result.stdout);
    } catch (error) {
      if (errorCode(error) !== "EPIPE") {
        try {
          await writeOutput(stdio.stderr, diagnostic(errorMessage(error)));
        } catch {
          // The diagnostic stream cannot report its own failure.
        }
        return 2;
      }
    }
  }
  if (result.stderr !== undefined) {
    try {
      await writeOutput(stdio.stderr, result.stderr);
    } catch (error) {
      if (errorCode(error) !== "EPIPE") return 2;
    }
  }
  return result.status;
}
