// Loaded by script/setup only, in a short start of the person's own Pi. It counts what the tools take at the start of a
// session, answers with the count and changes nothing. No model is asked.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { namespaceOf } from "../lib/catalog.mjs";
import { messages } from "../lib/messages.mjs";
import {
  codemodeAlone,
  NAME,
  PIS_SEARCH,
  settings,
  sourceOf,
  staysInView,
} from "./find-tool.mjs";

export const MARK = "TOOLSHED_COUNT ";
export const COMMAND = "toolshed-count";

/** @typedef {Record<string, any>} Any */

const OURS = realpathSync(
  fileURLToPath(new URL("./find-tool.mjs", import.meta.url)),
);
/** Whether the tool comes from this checkout. @param {Any} tool */
function isOurs(tool) {
  try {
    return realpathSync(tool.sourceInfo.path) === OURS;
  } catch {
    return false; // Not from a file.
  }
}

/** The characters that a tool takes in a request: its declaration and its rules. @param {Any} tool */
const size = ({ name, description, parameters, promptGuidelines = [] }) =>
  JSON.stringify({ name, description, parameters }).length +
  promptGuidelines.join("\n").length;

/**
 * @param {Any[]} all Every tool that Pi knows. @param {string[]} active The names of the active ones.
 * @param {Set<string>} stays The names of those that stay in view.
 * @param {boolean} alone Whether codemode is alone in view. Its list then stays, so hiding takes nothing away.
 */
function count(all, active, stays, alone) {
  const { covers } = settings();
  const before = all.filter(
    (tool) => active.includes(tool.name) && tool.name !== NAME,
  );
  // Only what codemode can call may leave the view, and Pi's own search.
  const leave = before.filter(
    ({ name, exposure = "direct" }) =>
      !alone &&
      (exposure === "direct" || name === PIS_SEARCH) &&
      !stays.has(name),
  );
  const finder = {
    name: NAME,
    description: messages.finderDescription,
    parameters: {
      type: "object",
      properties: { job: { type: "string", description: messages.finderJob } },
      required: ["job"],
    },
    promptGuidelines: [messages.finderRule(covers)],
  };
  const codemode = all.filter(
    (tool) => tool.name === "codemode" && !before.includes(tool),
  );
  const after = [
    ...before.filter((tool) => !leave.includes(tool)),
    ...codemode,
    finder,
  ];
  /** Pi estimates four characters for a token. @param {Any[]} tools */
  const tokens = (tools) =>
    Math.round(tools.reduce((sum, tool) => sum + size(tool), 0) / 4);
  return {
    tools: before.length,
    hides: leave.length,
    before: tokens(before),
    after: tokens(after),
  };
}

/** @param {Any} pi */
export default function countTools(pi) {
  // Text that is no command would go to a model. Nothing here may.
  pi.on("input", () => ({ action: "handled" }));
  // Its argument names the servers that Pi could reach just before.
  pi.registerCommand(COMMAND, {
    description: messages.setupCounting,
    handler: async (/** @type {string} */ reached, /** @type {Any} */ ctx) => {
      /** @type {Any[]} */
      const all = pi.getAllTools();
      const silent = /** @type {string[]} */ (JSON.parse(reached)).filter(
        (server) =>
          // Pi's own name for the tools of a server.
          !all.some(({ namespace }) => namespace?.name === namespaceOf(server)),
      );
      const counted = count(
        all,
        pi.getActiveTools(),
        staysInView(pi),
        codemodeAlone(pi),
      );
      const other = all.find((tool) => tool.name === NAME && !isOurs(tool));
      ctx.ui.notify(
        `${MARK}${JSON.stringify({ ...counted, silent, other: other ? sourceOf(other) : null })}`,
      );
    },
  });
}
