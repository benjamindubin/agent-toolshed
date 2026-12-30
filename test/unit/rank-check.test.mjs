import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  checkTaskQuestions,
  DEFAULT_RANK_BAR,
  formatRankFailures,
  questionUsesEntryName,
} from "../../lib/rank-check.mjs";
import { adapters, normalizedCatalog } from "../../lib/schema.mjs";
import { readSettings, toolQuestion } from "../../lib/semantic-search.mjs";
import { search } from "../../lib/view.mjs";
import { tempDir } from "../helpers/temp.mjs";

const source = { id: "fixture", account: null, placement: null };

/**
 * @param {Partial<import("../../lib/schema.mjs").Entry> & { id: string, name: string }} overrides
 * @returns {import("../../lib/schema.mjs").Entry}
 */
function makeEntry(overrides) {
  return {
    source,
    kind: "cli",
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
    declared: true,
    observations: [],
    sandbox_reach: [],
    taskQuestions: [],
    metadata: null,
    ...overrides,
  };
}

test("declarations validate optional taskQuestions and older catalogs normalize omitted taskQuestions to []", () => {
  const parsed = adapters.declarations(
    {
      schema: "toolshed.declarations.v1",
      entries: [
        {
          id: "sample",
          kind: "cli",
          name: "Archive output",
          taskQuestions: ["Recover what a finished command printed earlier"],
        },
      ],
    },
    "fixture",
  );
  assert.deepEqual(parsed.entries[0]?.taskQuestions, [
    "Recover what a finished command printed earlier",
  ]);

  assert.throws(
    () =>
      adapters.declarations(
        {
          schema: "toolshed.declarations.v1",
          entries: [{ name: "bad", kind: "cli", taskQuestions: ["   "] }],
        },
        "fixture",
      ),
    /\.taskQuestions\[0\]: expected a nonblank string/,
  );

  assert.throws(
    () =>
      adapters.declarations(
        {
          schema: "toolshed.declarations.v1",
          entries: [{ name: "bad", kind: "cli", taskQuestions: "not-a-list" }],
        },
        "fixture",
      ),
    /\.taskQuestions: expected an array/,
  );

  const legacy = normalizedCatalog(
    {
      schema: "toolshed.catalog.v1",
      sources: [
        {
          id: "fixture",
          account: null,
          placement: null,
          adapter: "declarations",
          file: "entries.json",
          owner: null,
          reference: null,
          observedAt: null,
          context: null,
          sha256: "a".repeat(64),
          manifestName: null,
          manifestVersion: null,
          nextCursor: null,
        },
      ],
      entries: [
        {
          source,
          id: "legacy",
          kind: "cli",
          name: "Legacy entry",
          description: null,
          aliases: [],
          tags: [],
          category: null,
          owner: null,
          interface: null,
          requirements: [],
          sideEffects: [],
          lifecycle: null,
          runtime: {
            starts_processes: null,
            heavy: null,
            launch: null,
            owner: null,
          },
          declared: true,
          observations: [],
          metadata: null,
        },
      ],
    },
    "catalog",
  );
  assert.deepEqual(legacy.entries[0]?.taskQuestions, []);
});

test("taskQuestions are excluded from keyword indexing and the classifier question", () => {
  const entries = [
    makeEntry({
      id: "archive",
      name: "Archive output",
      description: "Find text in saved command logs.",
      aliases: ["saved shell transcript"],
      taskQuestions: ["quasarflint sentinel phrase"],
    }),
  ];
  assert.deepEqual(search(entries, "quasarflint"), []);
  const question = toolQuestion(entries, "saved logs", 80);
  assert.doesNotMatch(JSON.stringify(question), /quasarflint/);
});

test("questionUsesEntryName catches exact, punctuated, and camelCase entry names without substring false positives", () => {
  assert.equal(
    questionUsesEntryName("Search archive output for errors", "Archive output"),
    true,
  );
  assert.equal(
    questionUsesEntryName("Search archive-output for errors", "Archive output"),
    true,
  );
  assert.equal(
    questionUsesEntryName(
      "Recover archived text from command output",
      "Archive output",
    ),
    false,
  );
  assert.equal(
    questionUsesEntryName("Use WebSearch for release notes", "WebSearch"),
    true,
  );
  assert.equal(
    questionUsesEntryName("Run a web search for release notes", "WebSearch"),
    true,
  );
  assert.equal(
    questionUsesEntryName(
      "Find public articles on the internet about Python",
      "WebSearch",
    ),
    false,
  );
  assert.equal(
    questionUsesEntryName("Inspect digital signatures", "git"),
    false,
  );
  assert.equal(
    questionUsesEntryName("Check git status in this repo", "git"),
    true,
  );
});

test("checkTaskQuestions enforces default rank bar 3, catches missing questions, name leakage, and displacement", async () => {
  assert.equal(DEFAULT_RANK_BAR, 3);
  const baseEntries = [
    makeEntry({
      id: "archive",
      name: "Archive output",
      description: "Find text inside saved terminal transcripts.",
      aliases: ["saved terminal log", "command transcript"],
      taskQuestions: ["Search saved terminal transcripts for an error line"],
    }),
    makeEntry({
      id: "live",
      name: "Live stream",
      description: "Watch running processes print output lines.",
      aliases: ["tail running job", "follow process output"],
      taskQuestions: ["Follow output lines from a running process"],
    }),
    makeEntry({
      id: "retired-old",
      name: "Old reader",
      lifecycle: "retired",
      description: "Retired tool.",
      taskQuestions: [],
    }),
    makeEntry({
      id: "disabled-old",
      name: "Disabled reader",
      lifecycle: "disabled",
      description: "Disabled tool.",
      taskQuestions: [],
    }),
  ];

  const ok = await checkTaskQuestions(baseEntries, {
    rankBar: DEFAULT_RANK_BAR,
  });
  assert.deepEqual(ok.failures, []);

  // Missing taskQuestions, punctuation-only questions, and name leakage are all reported together.
  const combined = await checkTaskQuestions([
    ...baseEntries,
    makeEntry({
      id: "no-questions",
      name: "Missing questions",
      description: "Does something without task questions.",
      taskQuestions: [],
    }),
    makeEntry({
      id: "punct-only",
      name: "Punctuation entry",
      description: "Handles symbols.",
      taskQuestions: ["???"],
    }),
    makeEntry({
      id: "leaked",
      name: "Log reader",
      description: "Read saved logs.",
      taskQuestions: ["Use log reader on recent output"],
    }),
  ]);
  assert.deepEqual(
    combined.failures.map((item) => [item.entryId, item.kind]),
    [
      ["no-questions", "missing-questions"],
      ["punct-only", "no-terms"],
      ["leaked", "uses-entry-name"],
    ],
  );

  // Displacing another entry below rankBar fails and reports the displaced entry.
  const crowded = [
    makeEntry({
      id: "target",
      name: "Widget counter",
      description: "Summarize quarterly widgets.",
      taskQuestions: ["tally quarterly widgets across reports"],
    }),
    makeEntry({
      id: "rival-1",
      name: "Quarterly widgets tally",
      description: "Tally quarterly widgets across reports.",
      aliases: ["tally quarterly widgets"],
      taskQuestions: ["count quarterly shipments in warehouse"],
    }),
    makeEntry({
      id: "rival-2",
      name: "Reports quarterly widgets",
      description: "Tally quarterly widgets across reports.",
      aliases: ["quarterly widgets reports"],
      taskQuestions: ["export quarterly invoices to csv"],
    }),
    makeEntry({
      id: "rival-3",
      name: "Tally widgets reports",
      description: "Tally quarterly widgets across reports.",
      aliases: ["tally widgets across reports"],
      taskQuestions: ["verify inventory labels for audit"],
    }),
  ];
  const displaced = await checkTaskQuestions(crowded, { rankBar: 3 });
  const targetMiss = displaced.failures.find(
    (item) => item.entryId === "target",
  );
  assert.ok(targetMiss, "target should fail when pushed to rank 4");
  assert.equal(targetMiss.kind, "rank-miss");
  assert.equal(targetMiss.rank, 4);
  assert.deepEqual(targetMiss.topIds.length, 3);
});

test("readSettings returns the shipped defaults, takes each setting and rejects invalid values", async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, "settings.json");
  const read = async (/** @type {object} */ value) => {
    await writeFile(file, JSON.stringify(value));
    return readSettings(file);
  };
  const defaults = {
    catalog: undefined,
    classifier: null,
    rankBar: 3,
    resultLimit: 3,
    findMinScore: 0.02,
    findMinShare: 0.1,
    descriptionLength: 80,
    sendDescriptions: true,
    packageEntries: true,
  };
  assert.deepEqual(
    await readSettings(undefined, join(dir, "empty-home")),
    defaults,
  );
  for (const [key, value] of /** @type {const} */ ([
    ["rankBar", 1],
    ["resultLimit", 8],
    ["findMinScore", 0],
    ["findMinShare", 1],
    ["descriptionLength", 0],
    ["sendDescriptions", false],
    ["packageEntries", false],
  ])) {
    assert.deepEqual(await read({ [key]: value }), {
      ...defaults,
      [key]: value,
    });
    assert.deepEqual(await read({ [key]: null }), defaults);
  }
  assert.equal((await read({ resultLimit: "all" })).resultLimit, Infinity);
  // A key that Toolshed does not read is ignored, whatever it holds.
  for (const value of [2, "two"])
    assert.deepEqual(
      await read({ groupLimit: value, minScore: value }),
      defaults,
    );

  const wrong = [-1, "3", true, {}];
  for (const [key, values] of /** @type {const} */ ([
    ["rankBar", [0, 1.5, ...wrong]],
    ["resultLimit", [0, 1.5, ...wrong]],
    ["findMinScore", [1.01, ...wrong]],
    ["findMinShare", [1.01, ...wrong]],
    ["descriptionLength", [1.5, ...wrong]],
    ["sendDescriptions", [0, "false", {}]],
    ["packageEntries", [0, "false", {}]],
  ]))
    for (const value of values)
      await assert.rejects(
        read({ [key]: value }),
        /Invalid Toolshed search settings/,
        `${key}=${JSON.stringify(value)}`,
      );
});

test("repo-commands, native-tools, and mcp-tools adapters accept optional taskQuestions and validate invalid values", () => {
  const repo = adapters["repo-commands"](
    {
      commands: [
        {
          name: "word-list",
          does: "List unique words in a text file",
          taskQuestions: ["Extract every unique word from a document"],
        },
      ],
    },
    "repo",
  );
  assert.deepEqual(repo.commands[0]?.taskQuestions, [
    "Extract every unique word from a document",
  ]);
  assert.throws(
    () =>
      adapters["repo-commands"](
        { commands: [{ name: "bad", does: "Bad", taskQuestions: [" "] }] },
        "repo",
      ),
    /\.taskQuestions\[0\]: expected a nonblank string/,
  );

  const native = adapters["native-tools"](
    [
      {
        name: "page-read",
        description: "Read a public page",
        taskQuestions: ["Download text from a public article URL"],
      },
      { name: "null-q", description: "Allows null", taskQuestions: null },
    ],
    "native",
  );
  assert.deepEqual(native[0]?.taskQuestions, [
    "Download text from a public article URL",
  ]);
  assert.equal(native[1]?.taskQuestions, null);

  const mcp = adapters["mcp-tools"](
    {
      tools: [
        {
          name: "note-find",
          description: "Search recorded notes",
          taskQuestions: ["Locate a recorded meeting transcript"],
        },
        { name: "null-q", description: "Allows null", taskQuestions: null },
      ],
    },
    "mcp",
  );
  assert.deepEqual(mcp.tools[0]?.taskQuestions, [
    "Locate a recorded meeting transcript",
  ]);
  assert.equal(mcp.tools[1]?.taskQuestions, null);
});

test("formatRankFailures distinguishes unranked entries from low-ranked entries and states the required rank", () => {
  const lines = formatRankFailures(
    [
      {
        kind: "rank-miss",
        entryId: "alpha",
        entryName: "Archive output",
        source,
        question: "Find archived output",
        rank: null,
        topIds: [],
      },
      {
        kind: "rank-miss",
        entryId: "beta",
        entryName: "Live stream",
        source,
        question: "Watch live process lines",
        rank: 4,
        topIds: ["a", "b", "c"],
      },
    ],
    3,
  );
  assert.equal(
    lines[0],
    'entry "alpha" (["fixture",null,null]) did not appear in the results (required rank 3 or better) for "Find archived output"',
  );
  assert.equal(
    lines[1],
    'entry "beta" (["fixture",null,null]) ranked #4 (required rank 3 or better) for "Watch live process lines", top results: a, b, c',
  );
});
