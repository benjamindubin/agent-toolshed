// Pi extension: `find_tool` finds the tool for a job, and the tools it can find may leave the view of the model.
// - With each search it passes every tool that the session can use to Toolshed, beside the person's own catalog and
//   the entries of installed packages.
// - A hidden tool stays active, and `codemode` calls it. Only its declaration leaves the request (`prepareLoadout`, under
//   Tool Exposure in Pi's docs/extensions.md). What is hidden is always in the list that is searched.
// - Without `codemode`, or when the catalog cannot be read, Pi shows what it would show without this extension.
// - Off until the settings turn it on, and always off in a delegated run, whose grants decide its tools.
// Settings: pi.json beside Toolshed's own settings. docs/settings.md explains each one.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  besidePackages,
  covers,
  lineOf,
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
  "tool_search",
];
/** These answer no job. */
const NO_ANSWER = [NAME, "codemode", "tool_search"];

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

/** The settings of this extension. A value of the wrong kind counts as absent. */
export function settings() {
  const own = readObject(join(dirname(searchSettingsPath()), "pi.json"));
  const followUps = Array.isArray(own.followUps) ? own.followUps : [];
  return {
    enabled: own.enabled === true,
    keepInView: words(own.keepInView),
    named: words(own.named),
    allToolsFor: words(own.allToolsFor),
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
        : 3,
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

/** The same with only what a call must hold. @param {Any} tool */
const needed = (tool) =>
  `${inScript(tool.name)}({${(tool.parameters?.required ?? []).join(", ")}})`;

/** A schema without its texts, except those in `fields`. A path skips the `items` of a list.
 * @param {any} schema @param {Record<string, unknown>} fields @param {string} [path] @returns {any} */
export function short(schema, fields, path = "") {
  if (!schema || typeof schema !== "object") return schema;
  // A list of forms, one for each place.
  if (Array.isArray(schema))
    return schema.map((one) => short(one, fields, path));
  const { description: _text, ...rest } = schema;
  const own = Object(fields) === fields ? fields[path] : null;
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

/** @param {Any} pi */
export default function findTool(pi) {
  if (
    process.env.PI_DELEGATED_RUN ||
    process.env.PI_DELEGATED_RUN_FOLDER ||
    !settings().enabled
  )
    return;
  const inView = new Set([...STAYS_IN_VIEW, NAME, ...settings().keepInView]);
  /** @type {Set<string>} */
  let hidden = new Set();
  // Whether the finder is at work in this session. There may still be nothing to hide.
  let atWork = false;
  // Whether the finder steps aside: until its first check has passed, and for a model on the person's list.
  let aside = true;
  let works = false;

  /** The tools this session can use: the active ones, and those that only codemode reaches. @returns {any[]} */
  const usable = () => {
    const active = new Set(pi.getActiveTools());
    return pi
      .getAllTools()
      .filter(
        (/** @type {Any} */ tool) =>
          !NO_ANSWER.includes(tool.name) &&
          (closed(tool)
            ? active.has("codemode")
            : active.has(tool.name) &&
              !["hidden", "model-only"].includes(tool.exposure)),
      );
  };
  /** @param {Any} tool */
  const unseen = (tool) =>
    hidden.has(tool.name) || closed(tool) || codemodeAlone(pi);
  /** How to call a tool now. @param {Any} tool */
  const how = (tool) =>
    unseen(tool)
      ? messages.finderInCodemode(form(tool))
      : messages.finderDirect(tool.name);

  /** How to go on with a server that an entry names as a whole. @param {string} name @param {any[]} known @param {string} job */
  const server = (name, known, job) => {
    const own = known.filter((tool) =>
      tool.name.startsWith(`${namespaceOf(name)}__`),
    );
    if (own.length === 0) return messages.finderServerAbsent(name);
    if (own.length <= settings().serverForms) return own.map(how).join("\n  ");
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

  pi.registerTool({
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
    prepareLoadout: (/** @type {Any} */ loadout) => {
      /** @type {string[]} */
      const names = loadout.declared.map(
        (/** @type {Any} */ tool) => tool.name,
      );
      atWork = !aside && names.includes("codemode");
      if (!atWork) {
        hidden = new Set();
        return { hiddenDeclarations: [NAME] };
      }
      const callable = new Set(
        loadout.callable.map((/** @type {Any} */ tool) => tool.name),
      );
      hidden = new Set(
        names.filter((name) => !inView.has(name) && callable.has(name)),
      );
      return { hiddenDeclarations: [...hidden] };
    },
    execute: async (
      /** @type {string} */ _id,
      /** @type {{job: string}} */ { job },
      /** @type {AbortSignal | undefined} */ signal,
    ) => {
      const answer = (/** @type {string} */ text) => ({
        content: [{ type: "text", text }],
        details: {},
      });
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
          ...(lines.length > 0 ? lines : [messages.finderNothing]),
          ...(said ? [said] : []),
          ...(pending.length > 0
            ? [messages.finderPending(pending.join(", "))]
            : []),
        ].join("\n"),
      );
    },
  });

  /** Pi prepares the loadout again. */
  const again = () => pi.setActiveTools(pi.getActiveTools());
  /** @param {any} model */
  const follow = (model) => {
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

  // After a reload or at the end of a session, Pi's objects may not be touched.
  const over = new AbortController();
  pi.on("session_shutdown", () => over.abort());
  pi.on(
    "session_start",
    async (/** @type {any} */ _event, /** @type {any} */ ctx) => {
      // Settings or a catalog that cannot be read show themselves here, before a tool leaves the view. No network is used.
      let broken = "";
      // A package file that cannot be used leaves the finder at work.
      let skipped = "";
      try {
        const { catalog } = await readSettings(undefined);
        if (catalog) {
          const { code, said } = await toolshed(["sources"], {
            signal: over.signal,
          });
          if (code !== 0) broken = said || `exit ${code}`;
          else skipped = said;
        } else skipped = entries().notices;
      } catch (error) {
        broken = errorMessage(error);
      }
      if (over.signal.aborted) return;
      works = broken === "";
      if (!works) ctx.ui.notify(messages.finderAside(broken), "warning");
      else if (skipped) ctx.ui.notify(skipped, "warning");
      follow(ctx.model);
    },
  );
  pi.on("model_select", (/** @type {any} */ event) => follow(event.model));

  // Pi leaves out the rules of a tool that is not in view. The finder's own rule also names what needs no search.
  pi.on("before_agent_start", (/** @type {any} */ event) => {
    const options = event.systemPromptOptions;
    const { named, covers } = settings();
    const forms = usable()
      .filter((tool) => named.includes(tool.name) && unseen(tool))
      .map(needed);
    if (!options || !atWork || forms.length === 0) return;
    options.toolGuidelines = {
      ...options.toolGuidelines,
      [NAME]: [
        messages.finderRule(covers),
        messages.finderNamed(forms.join(", ")),
      ],
    };
  });

  pi.on("context_with_system", (/** @type {any} */ event) => {
    if (!atWork) return;
    const { texts } = settings();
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
              return typeof text?.description === "string"
                ? {
                    ...tool,
                    description: text.description,
                    parameters: short(tool.parameters, text.fields ?? {}),
                  }
                : tool;
            },
          );
        // Pi's list of MCP servers. The finder searches their tools. With codemode alone, the list shows all tools and stays.
        if (message.sections?.codemode && !codemodeAlone(pi)) {
          const { codemode: _list, ...sections } = message.sections;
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
      (tool) => names.includes(tool.name) && unseen(tool),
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
