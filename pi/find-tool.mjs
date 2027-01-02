// Pi extension: `find_tool` finds the tool for a job, and the tools it can find may leave the view of the model.
// - With each search it passes every tool that the session can use to Toolshed, beside the person's own catalog and
//   the entries of installed packages.
// - A hidden tool stays active, and `codemode` calls it. Only its declaration leaves the request (`prepareLoadout`, under
//   Tool Exposure in Pi's docs/extensions.md). What is hidden is always in the list that is searched.
// - Without `codemode`, or when the catalog cannot be read, Pi shows what it would show without this extension.
// - Another extension's `find_tool` stays the only one: this one then adds nothing and hides nothing.
// - Off until the settings turn it on, and always off in a delegated run, whose grants decide its tools.
// Settings: pi.json beside Toolshed's own settings. docs/settings.md explains each one.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  besidePackages,
  callOf,
  covers,
  lineOf,
  openEntries,
  packageEntriesFolder,
  readPackageEntries,
} from "../lib/catalog.mjs";
import { diagnostic } from "../lib/cli.mjs";
import { errorMessage } from "../lib/io.mjs";
import { messages } from "../lib/messages.mjs";
import { readSettings, searchSettingsPath } from "../lib/semantic-search.mjs";
import { safeText } from "../lib/validation.mjs";

/** @typedef {Record<string, any>} Any What Pi passes. Pi's own types are not a dependency. */

export const NAME = "find_tool";
const COMMAND = fileURLToPath(new URL("../bin/toolshed", import.meta.url));
/** Pi's own tools. They stay in view. */
export const STAYS_IN_VIEW = [
  ..."read bash powershell edit write grep find ls".split(" "),
  "codemode",
];
/** Pi's own search for tools. Two searches confuse a model, so this one leaves its view while the finder is at work. The
 * finder reaches all that it does: through codemode, or by loading the tool in the same way. */
export const PIS_SEARCH = "tool_search";
/** These answer no job. */
const NO_ANSWER = [NAME, "codemode", PIS_SEARCH];
/** How Pi's text on codemode offers a search of its own. Another text of a later Pi stays as it is. */
const SEARCH_BY_SCRIPT =
  /, (tools by name \([^)]*\)), or `\{ query: [^`]*\}` to search\./;

/** @param {unknown} value @returns {string[]} */
const words = (value) =>
  Array.isArray(value) ? value.filter((one) => typeof one === "string") : [];
/** @param {unknown} value @param {number} least @param {number} fallback */
const whole = (value, least, fallback) =>
  Number.isSafeInteger(value) && Number(value) >= least
    ? Number(value)
    : fallback;

/** @param {string} path @returns {Any} The object in a JSON file, or an empty one. */
function readObject(path) {
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    return {};
  }
}

const settingsFile = () => join(dirname(searchSettingsPath()), "pi.json");

/** The settings of this extension. A value of the wrong kind counts as absent. */
export function settings() {
  const own = readObject(settingsFile());
  const followUps = Array.isArray(own.followUps) ? own.followUps : [];
  return {
    // Up to version 1.1 this setting was called `enabled`.
    hideTools:
      typeof own.hideTools === "boolean" ? own.hideTools : own.enabled === true,
    keepInView: words(own.keepInView),
    named: words(own.named),
    allToolsFor: words(own.allToolsFor),
    listTools: own.listTools !== false,
    covers: typeof own.covers === "string" ? own.covers.trim() : "",
    /** @type {Any} */
    texts:
      own.texts && typeof own.texts === "object" && !Array.isArray(own.texts)
        ? own.texts
        : {},
    followUps: followUps
      .filter((/** @type {any} */ one) => typeof one?.after === "string")
      .map((/** @type {any} */ one) => ({
        after: one.after,
        contains: typeof one.contains === "string" ? one.contains : "",
        tools: words(one.tools),
      })),
    serverForms: whole(own.serverForms, 0, 6),
    tools: whole(own.tools, 1, 3),
    // 0 waits for the answer.
    waitSeconds:
      Number.isFinite(own.waitSeconds) && own.waitSeconds >= 0
        ? own.waitSeconds
        : 15,
  };
}

/** Runs Toolshed's command. @param {string[]} args @param {{input?: string, signal?: AbortSignal | undefined}} [options]
 * @returns {Promise<{code: number | null, out: string, said: string}>} */
function toolshed(args, { input = "", signal } = {}) {
  return new Promise((resolve) => {
    let out = "";
    let said = "";
    const child = spawn(COMMAND, args, signal ? { signal } : {});
    child.stdout.setEncoding("utf8").on("data", (data) => {
      out += data;
    });
    child.stderr.setEncoding("utf8").on("data", (data) => {
      said += data;
    });
    child.on("error", (error) =>
      resolve({ code: null, out: "", said: error.message }),
    );
    child.on("close", (code) => resolve({ code, out, said: said.trim() }));
    // A command that ends early closes its input.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** The person's catalog, as Toolshed's own settings name it. */
const catalogPath = () => {
  const { catalog } = readObject(searchSettingsPath());
  return typeof catalog === "string" ? catalog : null;
};
/** An entry's text with its control characters escaped and its line breaks kept. @param {string} text */
const shown = (text) => text.split("\n").map(safeText).join("\n");

/** The entries that `find` searches, and what it says about package files it cannot use.
 * @returns {{list: any[], notices: string}} */
function entries() {
  const path = catalogPath();
  const { entries: own } = path ? readObject(path) : {};
  const list = Array.isArray(own) ? own : [];
  if (readObject(searchSettingsPath()).packageEntries === false)
    return { list, notices: "" };
  const offered = readPackageEntries(packageEntriesFolder());
  return {
    list: besidePackages(list, offered.entries),
    notices: offered.problems.map(diagnostic).join("").trim(),
  };
}

/** Whether only another tool, such as codemode, can call this one. @param {Any} tool */
const closed = (tool) => ["codemode", "deferred"].includes(tool.exposure);

/** A tool in a script. A name that is no JavaScript name goes in brackets, because Pi's short form of it may stand for
 * another tool too. @param {string} name */
const inScript = (name) =>
  /^[A-Za-z_$][\w$]*$/.test(name)
    ? `tools.${name}`
    : `tools[${JSON.stringify(name)}]`;

/** How codemode calls a tool, from the tool's own parameters. A choice of a few words is spelled out. @param {Any} tool */
function form(tool) {
  const { properties = {}, required = [] } = tool.parameters ?? {};
  const parts = Object.entries(properties).map(
    ([name, /** @type {any} */ value]) => {
      const choice =
        value?.enum ??
        value?.anyOf
          ?.map((/** @type {any} */ one) => one.const)
          .filter(Boolean);
      const spelled =
        choice?.length && choice.length < 11 ? `: ${choice.join("|")}` : "";
      return `${name}${required.includes(name) ? "" : "?"}${spelled}`;
    },
  );
  return `${inScript(tool.name)}({${parts.join(", ")}})`;
}

/** Whether a request may declare the tool. Providers refuse other names of parameters, and then the whole request.
 * @param {Any} tool */
const declarable = (tool) =>
  Object.keys(tool.parameters?.properties ?? {}).every((name) =>
    /^[\w.-]{1,64}$/.test(name),
  );

/** The same with only what a call must hold. @param {Any} tool */
const needed = (tool) =>
  `${inScript(tool.name)}({${(tool.parameters?.required ?? []).join(", ")}})`;

/** A schema without its texts, except those in `fields`. A path skips the `items` of a list. A form in `fields` stands for
 * the whole field.
 * @param {any} schema @param {Record<string, unknown>} fields @param {string} [path] @returns {any} */
export function short(schema, fields, path = "") {
  if (!schema || typeof schema !== "object") return schema;
  // A list of forms, one for each place.
  if (Array.isArray(schema))
    return schema.map((one) => short(one, fields, path));
  const { description: _text, ...rest } = schema;
  const own = Object(fields) === fields ? fields[path] : null;
  if (own && typeof own === "object" && !Array.isArray(own)) return own;
  if (typeof own === "string") rest.description = own;
  if (rest.items)
    rest.items = short(rest.items, { ...fields, [path]: null }, path);
  if (rest.properties)
    rest.properties = Object.fromEntries(
      Object.entries(rest.properties).map(([name, value]) => [
        name,
        short(value, fields, path ? `${path}.${name}` : name),
      ]),
    );
  return rest;
}

/** The MCP servers that an entry names as a whole: mcp__SERVER__ without a tool's name behind it. A `cli`
 * entry names none, because its words belong to a shell command. @param {Any} entry */
const wholeServers = ({ kind, name, call, interface: usage }) => [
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

/** Whether Pi shows the model codemode alone, with a list of every tool in it. @param {Any} pi */
export const codemodeAlone = (pi) => pi.getSettings().codemode?.mode === "only";

/** The question to every loaded package on Pi's event bus: which of your tools have to stay in view? */
const KEEP_EVENT = "toolshed:keep-in-view";

/** The tools that hiding leaves in view: Pi's own, those that packages ask for, and those that the settings add. A name with
 * a minus in the settings takes back what a package asks for. Ask it when all packages are loaded.
 * @param {Any} pi @returns {Set<string>} */
export function staysInView(pi) {
  /** @type {Set<string>} */
  const asked = new Set();
  pi.events.emit(KEEP_EVENT, (/** @type {unknown} */ name) => {
    if (typeof name === "string") asked.add(name);
  });
  const { keepInView } = settings();
  const [less, more] = [true, false].map((minus) =>
    keepInView.filter((name) => name.startsWith("-") === minus),
  );
  for (const name of less ?? []) asked.delete(name.slice(1));
  return new Set([...STAYS_IN_VIEW, NAME, ...asked, ...(more ?? [])]);
}

/** The file of the extension that a tool comes from. @param {Any} tool */
export const sourceOf = (tool) =>
  safeText(String(tool.sourceInfo?.path ?? "another extension"));

/** The entry that says in a session that the finder was on. Pi names a tool there only with the first request. */
const ADDED = "toolshed-finder-added";

/** Whether Pi itself knows if this session had the finder on. Otherwise Pi turns a late tool on, and so it does when it
 * did not restore the session's tools.
 * @param {Any} pi @param {Any} ctx @param {boolean} reload */
function restored(pi, ctx, reload) {
  let known = false;
  let added = false;
  let asked = false;
  const on = new Set();
  for (const { type, message, customType } of ctx.sessionManager.getBranch()) {
    if (type === "custom" && customType === ADDED) added = true;
    if (type !== "message" || message.role !== "system") continue;
    asked ||= added;
    for (const { name } of message.toolsRemoved ?? []) {
      on.delete(name);
      known ||= name === NAME;
    }
    for (const { name } of message.toolsAdded ?? []) {
      on.add(name);
      known ||= name === NAME;
    }
  }
  // The finder was there, and a later request went out without it: the person had switched it off before.
  if (added && (reload || asked)) known = true;
  if (reload || !known) return known;
  // With --no-builtin-tools, Pi restores nothing.
  if (
    process.argv.some(
      (flag) => flag === "--no-builtin-tools" || flag === "-nbt",
    )
  )
    return false;
  // A program that embeds Pi can ask for the same without the flag. Then no built-in tool of the session is on, and a
  // finder that was on is turned on again, unless --tools takes it away.
  const active = new Set(pi.getActiveTools());
  return (
    !on.has(NAME) ||
    pi
      .getAllTools()
      .some(
        (/** @type {Any} */ tool) =>
          tool.sourceInfo.source === "builtin" &&
          on.has(tool.name) &&
          active.has(tool.name),
      ) ||
    process.argv.some((words) =>
      words
        .split(",")
        .map((word) => word.trim())
        .includes(`-${NAME}`),
    )
  );
}

/** @param {Any} pi */
export default function findTool(pi) {
  if (process.env.PI_DELEGATED_RUN || process.env.PI_DELEGATED_RUN_FOLDER)
    return;
  const { hideTools } = settings();
  /** @type {Set<string>} */
  let inView = new Set();
  /** The tools that the model sees. @type {Set<string>} */
  let declared = new Set();
  // Whether the finder is at work in this session, and whether it hides the other tools.
  let atWork = false;
  let hiding = false;
  // Whether the finder steps aside: until the session starts, when its first check fails, and for a model on the person's list.
  let aside = true;
  let works = false;
  // After a reload or at the end of a session, Pi's objects may not be touched.
  const over = new AbortController();
  /** Whether the settings or the catalog cannot be read, and what is said about a package file that cannot be used, which
   * leaves the finder at work. No network is used. @returns {Promise<{broken: string, skipped: string}>} */
  const check = async () => {
    try {
      const { catalog } = await readSettings(undefined);
      if (!catalog) return { broken: "", skipped: entries().notices };
      const { code, said } = await toolshed(["sources"], {
        signal: over.signal,
      });
      return code === 0
        ? { broken: "", skipped: said }
        : { broken: said || `exit ${code}`, skipped: "" };
    } catch (error) {
      return { broken: errorMessage(error), skipped: "" };
    }
  };
  /** The first check. The session starts without waiting for it, and the first message waits. @type {Promise<void> | undefined} */
  let checked;

  /** Whether this session has codemode. */
  const scripts = () => pi.getActiveTools().includes("codemode");
  // The same as `usable` last saw it, and whether codemode is alone in view. After a search, Pi may not be asked again.
  let scripted = false;
  let alone = false;
  /** The tools this session can use: the active ones, those that codemode reaches, and without it those that the finder can
   * put in view. @returns {any[]} */
  const usable = () => {
    const active = new Set(pi.getActiveTools());
    scripted = active.has("codemode");
    alone = codemodeAlone(pi);
    return pi
      .getAllTools()
      .filter(
        (/** @type {Any} */ tool) =>
          !NO_ANSWER.includes(tool.name) &&
          (closed(tool)
            ? scripted || declarable(tool)
            : active.has(tool.name) &&
              !["hidden", "model-only"].includes(tool.exposure)),
      );
  };
  /** @param {Any} tool */
  const unseen = (tool) =>
    alone || (atWork ? !declared.has(tool.name) : closed(tool));
  /** Tools of an answer that only a load brings into view. @type {Set<string>} */
  const wanted = new Set();
  /** How to call a tool now. @param {Any} tool */
  const how = (tool) => {
    if (!unseen(tool)) return messages.finderDirect(tool.name);
    if (scripted) return messages.finderInCodemode(form(tool));
    wanted.add(tool.name);
    return messages.finderLoaded(tool.name);
  };

  /** How to go on with a server that an entry names as a whole. @param {string} name @param {any[]} known @param {string} job */
  const server = (name, known, job) => {
    const own = known.filter((tool) =>
      tool.name.startsWith(`${namespaceOf(name)}__`),
    );
    if (own.length === 0) return messages.finderServerAbsent(name);
    if (own.length <= settings().serverForms) return own.map(how).join("\n  ");
    if (!scripted)
      return messages.finderServerNames(
        name,
        own.map((tool) => tool.name).join(", "),
      );
    return messages.finderServerLarge(
      name,
      own.length,
      JSON.stringify(job),
      namespaceOf(name),
    );
  };

  /** The calls that work now for what these entries cover. @param {any[]} matches @param {any[]} known @param {string} job
   * @returns {{tools: any[], lines: string[]}} */
  const callsFor = (matches, known, job) => {
    const servers = [...new Set(matches.flatMap(wholeServers))];
    const tools = known.filter(
      (tool) =>
        matches.some((one) => covers(one, tool.name)) &&
        !servers.some((name) => tool.name.startsWith(`${namespaceOf(name)}__`)),
    );
    return {
      tools,
      lines: [
        ...tools.filter(unseen).map(how),
        ...servers.map((name) => server(name, known, job)),
      ],
    };
  };

  const finder = {
    name: NAME,
    label: NAME,
    // Always declared to the model, also when codemode takes every other tool out of its view.
    exposure: "model-only",
    description: messages.finderDescription,
    promptGuidelines: [messages.finderRule(settings().covers)],
    parameters: {
      type: "object",
      properties: {
        job: { type: "string", description: messages.finderJob },
      },
      required: ["job"],
    },
    // Without codemode, a search may put a tool of any server in view, so Pi lets them connect first.
    reachesTools: () => (scripts() ? [] : "all"),
    prepareLoadout: (/** @type {Any} */ loadout) => {
      /** @type {string[]} */
      const names = loadout.declared.map(
        (/** @type {Any} */ tool) => tool.name,
      );
      atWork = !aside;
      // Only what codemode can call may leave the view, and Pi's own search.
      hiding = atWork && hideTools && names.includes("codemode");
      const callable = new Set(
        loadout.callable.map((/** @type {Any} */ tool) => tool.name),
      );
      const hidden = atWork
        ? names.filter(
            (name) =>
              !inView.has(name) &&
              (name === PIS_SEARCH || (hiding && callable.has(name))),
          )
        : [NAME];
      declared = new Set(names.filter((name) => !hidden.includes(name)));
      return { hiddenDeclarations: hidden };
    },
    execute: async (
      /** @type {string} */ _id,
      /** @type {{job: string}} */ { job },
      /** @type {AbortSignal | undefined} */ signal,
    ) => {
      const answer = (/** @type {string} */ text) => {
        if (wanted.size > 0 && !over.signal.aborted)
          pi.setActiveTools([...new Set([...pi.getActiveTools(), ...wanted])]);
        wanted.clear();
        return { content: [{ type: "text", text }], details: {} };
      };
      const asked = job.trim();
      const known = usable();
      const exact = known.find((tool) => tool.name === asked);
      const { list: listed, notices } = entries();
      const entry = listed.find((one) => one.id === asked);
      if (exact || entry)
        return answer(
          [
            ...(exact
              ? [
                  how(exact),
                  exact.description,
                  ...(exact.promptGuidelines ?? []),
                  JSON.stringify(exact.parameters),
                ]
              : []),
            ...(entry
              ? [
                  shown(
                    `${entry.id}: ${[...new Set([entry.call, entry.interface].map((text) => text?.trim()))].filter(Boolean).join("\n") || entry.name}`,
                  ),
                  // The tool of this name is above.
                  ...callsFor(
                    [entry],
                    known.filter((tool) => tool !== exact),
                    asked,
                  ).lines.map((line) => `  ${line}`),
                  ...(entry.requirements ?? [])
                    .map(messages.finderRequires)
                    .map(shown),
                  ...(entry.sideEffects ?? [])
                    .map(messages.finderChanges)
                    .map(shown),
                ]
              : []),
            ...(notices ? [notices] : []),
          ].join("\n"),
        );

      // Read before the search: the answer tells what this search had, and a reload may end the session meanwhile.
      const own = settings();
      const pending = pi
        .getPendingNamespaces()
        .map((/** @type {any} */ one) => one.namespace.name);
      const { code, out, said } = await toolshed(
        [
          ...["find", "--tools", "-", "--open", "--limit", `${own.tools}`],
          ...(own.waitSeconds > 0 ? ["--wait", `${own.waitSeconds}`] : []),
          ...["--", asked],
        ],
        {
          input: JSON.stringify(
            known.map(({ name, description }) => ({ name, description })),
          ),
          signal,
        },
      );
      if (code !== 0 && code !== 1)
        throw new Error(messages.finderFailed(said || `exit ${code}`));
      if (said.includes(messages.findNamesHint)) {
        // The classifier gave no answer, so nothing has judged these. The calls stay out.
        const why = said
          .replace(messages.findNamesHint, messages.finderNamesHint)
          .replace(messages.classifierWaitHint, () =>
            messages.finderWaitHint(safeText(settingsFile())),
          )
          .replace(/^toolshed: /u, "");
        const names = out.split("\n").filter(Boolean);
        return answer(
          [
            why,
            ...names.map((line) => {
              const live = known.find(
                (tool) => line === safeText(`${tool.name}: ${tool.name}`),
              );
              return live
                ? safeText(messages.finderName(live.name, live.description))
                : line;
            }),
            ...(pending.length > 0
              ? [messages.finderPending(pending.join(", "))]
              : []),
          ].join("\n"),
        );
      }
      // An entry and a tool can read the same. The answer then has both.
      const lines = [...new Set(out.split("\n").filter(Boolean))].map(
        (line) => {
          const matches = listed.filter((one) => lineOf(one) === line);
          const calls = callsFor(matches, known, asked);
          // A tool that no entry covers comes back as its name alone.
          const live = known.find(
            (tool) =>
              line === safeText(`${tool.name}: ${tool.name}`) &&
              !calls.tools.includes(tool),
          );
          return [
            // Without an entry or a tool for it, the catalog changed meanwhile, and the line stays as it is.
            ...(matches.length > 0 || !live ? [line] : []),
            ...calls.lines,
            ...(live
              ? [messages.finderLive(live.name, how(live), live.description)]
              : []),
          ].join("\n  ");
        },
      );
      return answer(
        [
          ...(lines.length > 0
            ? [...lines, ...(said ? [said] : [])]
            : [
                messages.finderNothing,
                ...[said.replace(messages.findNothing, "").trim()].filter(
                  (rest) => rest && rest !== "toolshed:",
                ),
              ]),
          ...(pending.length > 0
            ? [messages.finderPending(pending.join(", "))]
            : []),
        ].join("\n"),
      );
    },
  };

  /** Pi prepares the loadout again. */
  const again = () => pi.setActiveTools(pi.getActiveTools());
  /** @type {any} */
  let model;
  /** @param {any} chosen */
  const follow = (chosen) => {
    model = chosen;
    const list = settings().allToolsFor;
    const next =
      !works ||
      (Boolean(model) &&
        (list.includes(model.id) ||
          list.includes(`${model.provider}/${model.id}`)));
    if (next === aside) return;
    aside = next;
    again();
  };

  pi.on("session_shutdown", () => over.abort());
  pi.on("session_start", (/** @type {any} */ event, /** @type {any} */ ctx) => {
    // Not while Pi loads its extensions: Pi does not start when two of them then add a tool of one name.
    const other = pi
      .getAllTools()
      .find((/** @type {Any} */ tool) => tool.name === NAME);
    if (other) {
      ctx.ui.notify(messages.finderNotAlone(sourceOf(other)), "warning");
      return;
    }
    // Pi turns a late tool on, even when the person switched it off in this session. With defaultActive false, a finder
    // that the session knows is turned on only when it was on there.
    pi.registerTool(
      restored(pi, ctx, event.reason === "reload")
        ? { ...finder, defaultActive: false }
        : finder,
    );
    if (
      pi.getActiveTools().includes(NAME) &&
      !ctx.sessionManager
        .getBranch()
        .some(
          (/** @type {any} */ entry) =>
            entry.type === "custom" && entry.customType === ADDED,
        )
    )
      pi.appendEntry(ADDED);
    inView = staysInView(pi);
    works = true;
    follow(ctx.model);
    // Settings or a catalog that cannot be read bring every tool back into view before the first request.
    checked = check().then(({ broken, skipped }) => {
      if (over.signal.aborted) return;
      works = broken === "";
      if (!works) ctx.ui.notify(messages.finderAside(broken), "warning");
      else if (skipped) ctx.ui.notify(skipped, "warning");
      follow(model);
    });
  });
  pi.on("model_select", (/** @type {any} */ event) => follow(event.model));

  /** @type {string[] | undefined} */
  let programs;
  /** What the start says about the programs that the settings name by the ID of their entry. It is read once, so that the
   * start stays the same for the provider's prompt cache. */
  const namedPrograms = () => {
    const { named } = settings();
    if (named.length === 0) return [];
    programs ??= openEntries(entries().list)
      .filter(({ id, kind }) => kind === "cli" && named.includes(id))
      .map((entry) => messages.finderNamedProgram(safeText(callOf(entry))));
    return programs;
  };

  // Pi leaves out the rules of a tool that is not in view. The finder's own rule also names what needs no search.
  pi.on("before_agent_start", async (/** @type {any} */ event) => {
    await checked;
    if (over.signal.aborted) return;
    const options = event.systemPromptOptions;
    const { named, covers, texts, listTools } = settings();
    const forms = usable()
      .filter((tool) => named.includes(tool.name) && unseen(tool) && scripted)
      .map(needed);
    if (!options || !atWork) return;
    const calls = namedPrograms();
    /** @type {Record<string, string[]>} */
    const rules = {};
    // An empty list, because Pi fills in the rules of a tool that is missing here.
    for (const [name, text] of Object.entries(texts))
      if (Array.isArray(text?.rules)) rules[name] = words(text.rules);
    if (forms.length > 0 || calls.length > 0)
      rules[NAME] = [
        ...(rules[NAME] ?? [messages.finderRule(covers)]),
        ...(forms.length > 0 ? [messages.finderNamed(forms.join(", "))] : []),
        ...calls,
      ];
    options.toolGuidelines = { ...options.toolGuidelines, ...rules };
    // A person's own system prompt has no list of tools. A newline leaves the section empty, and Pi ignores an empty text.
    if (
      !listTools &&
      !options.customPrompt &&
      options.forceSystemPrompt === undefined
    )
      options.sections = { ...options.sections, tools: "\n" };
  });

  pi.on("context_with_system", (/** @type {any} */ event) => {
    if (!atWork) return;
    const { texts } = settings();
    // Whether the finder stands in for Pi's own search. The person can keep that one in view.
    const ours = !inView.has(PIS_SEARCH);
    return {
      messages: event.messages.map((/** @type {any} */ message) => {
        if (message.role !== "system") return message;
        const next = { ...message };
        if (message.toolsAdded)
          next.toolsAdded = message.toolsAdded.map(
            (/** @type {any} */ tool) => {
              const text = Object.hasOwn(texts, tool.name)
                ? texts[tool.name]
                : null;
              if (typeof text?.description === "string")
                return {
                  ...tool,
                  description: text.description,
                  parameters: short(tool.parameters, text.fields ?? {}),
                };
              return ours && tool.name === "codemode"
                ? {
                    ...tool,
                    description: tool.description.replace(
                      SEARCH_BY_SCRIPT,
                      ", or $1.",
                    ),
                  }
                : tool;
            },
          );
        // Pi's list of the servers whose tools codemode does not list. It names Pi's search for some.
        const servers = message.sections?.mcp_servers;
        if (typeof servers === "string" && ours)
          next.sections = {
            ...message.sections,
            mcp_servers: servers
              .replaceAll(`\`${PIS_SEARCH}\``, `\`${NAME}\``)
              .replaceAll(` (${PIS_SEARCH})`, ` (${NAME})`),
          };
        // Pi's list of what codemode reaches. The finder searches those tools. With codemode alone, the list shows all tools and stays.
        if (hiding && message.sections?.codemode && !codemodeAlone(pi)) {
          const { codemode: _list, ...sections } = next.sections;
          next.sections = sections;
        }
        return next;
      }),
    };
  });

  // A tool that starts something can name the hidden tools that follow it.
  pi.on("tool_result", (/** @type {any} */ event) => {
    if (!atWork || event.isError) return;
    const text = (event.content ?? [])
      .map((/** @type {any} */ part) => part.text ?? "")
      .join("\n");
    const names = settings()
      .followUps.filter(
        (/** @type {any} */ one) =>
          one.after === event.toolName && text.includes(one.contains),
      )
      .flatMap((/** @type {any} */ one) => one.tools);
    if (names.length === 0) return;
    const named = usable().filter(
      (tool) => names.includes(tool.name) && unseen(tool) && scripted,
    );
    if (named.length === 0) return;
    return {
      // A result that gets new content loses its structured part unless it is given again.
      ...(event.structuredContent === undefined
        ? {}
        : { structuredContent: event.structuredContent }),
      content: [
        ...event.content,
        {
          type: "text",
          text: messages.finderFollowUps(
            named.map(({ name }) => inScript(name)).join(", "),
          ),
        },
      ],
    };
  });
}
