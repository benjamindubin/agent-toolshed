import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { commands } from "../../lib/cli.mjs";
import { parseGrants } from "../../lib/grants-filter.mjs";
import {
  adapters,
  catalogEntryFields,
  catalogSourceFields,
  configSourceFields,
  declarationFields,
  observationFields,
} from "../../lib/schema.mjs";
import { probabilitiesOf, toolQuestion } from "../../lib/semantic-search.mjs";
import { root } from "../helpers/cli.mjs";

const readme = await readFile(join(root, "README.md"), "utf8");
const reference = await readFile(join(root, "docs/reference.md"), "utf8");

test("README command rows match the registered commands", () => {
  const rows = new Map(
    [...readme.matchAll(/^\| `toolshed(?: ([^`]+))?` +\| ([^|]+) \|$/gm)].map(
      (match) => [match[1] ?? "", match[2]?.trim()],
    ),
  );
  for (const [name, definition] of Object.entries(commands))
    assert.equal(rows.get(name), definition.does);
  assert.deepEqual(
    [...rows.keys()].sort(),
    [
      "",
      "--help",
      "--version",
      "<command> --help",
      ...Object.keys(commands),
    ].sort(),
  );
});

test("reference tables cover all schema fields and adapters", () => {
  /** @param {string} header */
  function keys(header) {
    const table = reference
      .split("\n\n")
      .find((block) => block.split("|")[1]?.trim() === header);
    assert.ok(table, header);
    return [...table.matchAll(/^\| `([^`]+)` +\| \S.* \|$/gm)].map(
      (match) => match[1],
    );
  }
  assert.deepEqual(
    keys("Source key").sort(),
    Object.keys(configSourceFields).sort(),
  );
  assert.deepEqual(keys("Adapter").sort(), Object.keys(adapters).sort());
  assert.deepEqual(
    keys("Entry key").sort(),
    Object.keys(declarationFields).sort(),
  );
  assert.deepEqual(
    keys("Observation key").sort(),
    Object.keys(observationFields).sort(),
    "Observation key table",
  );
  assert.deepEqual(
    keys("Source record key").sort(),
    Object.keys(catalogSourceFields).sort(),
  );
  assert.deepEqual(
    [...keys("Entry key"), ...keys("Additional entry key")].sort(),
    Object.keys(catalogEntryFields).sort(),
  );
});

/** The JSON examples under a heading of the reference. @param {string} heading @returns {any[]} */
function examples(heading) {
  const section = reference.split(`\n## ${heading}\n`)[1]?.split("\n## ")[0];
  assert.ok(section, heading);
  return [...section.matchAll(/```json\n([\s\S]*?)```/g)].map((match) =>
    JSON.parse(match[1] ?? ""),
  );
}

test("the example of run grants is one that the command reads", () => {
  const [example] = examples("Run grants");
  const grants = parseGrants(example);
  assert.equal(grants.accountRole, "agent");
  assert.deepEqual([...grants.packages], ["example-mail", "example-files"]);
  assert.deepEqual([...(grants.effectivePiTools ?? [])], ["read"]);
  assert.deepEqual(grants.cliCommands.get("example-mail")?.get("mailer"), [
    { command: ["search"], options: ["--limit"], required: [] },
  ]);
});

test("the last rewritten list counts, and only for tools that the run held before", () => {
  const { effectivePiTools } = parseGrants({
    packages: [],
    tools: {
      pi: ["read", "bash"],
      rewritten_lists: [["bash"], ["read", "edit"]],
    },
  });
  assert.deepEqual([...(effectivePiTools ?? [])], ["read"]);
});

test("the classifier's example is what find asks, and an answer it takes", () => {
  const [question, answer] = examples("The classifier");
  const tools = [
    {
      name: "Make a photo or another image smaller",
      aliases: ["resize a picture"],
      description: null,
    },
    {
      name: "page_shot",
      aliases: [],
      description: "Take a picture of a web page",
    },
  ];
  const { state, questions } = toolQuestion(tools, "make a photo smaller", 80);
  assert.deepEqual(question.state, state);
  const { instructions, ...route } = question.questions.route;
  const { instructions: asked, ...real } = questions.route;
  assert.deepEqual(route, real);
  assert.ok(asked.startsWith(instructions.replace(/ \.\.\.$/, "")));
  assert.deepEqual(probabilitiesOf(answer, ["t0", "t1"]), [0.93, 0.05]);
});
