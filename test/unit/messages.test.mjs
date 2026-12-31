import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Writable } from "node:stream";
import { test } from "node:test";
import { setImmediate } from "node:timers";
import { compile } from "../../lib/catalog.mjs";
import { diagnostic, main as runCli } from "../../lib/cli.mjs";
import { errorMessage } from "../../lib/io.mjs";
import { messages } from "../../lib/messages.mjs";
import { runSetup } from "../../lib/setup.mjs";
import { safeText } from "../../lib/validation.mjs";
import { root, writeConfig, writeJson } from "../helpers/cli.mjs";
import { keepEnv, plainFetch, tempDir } from "../helpers/temp.mjs";

const ALLOWED_KINDS = new Set([
  "info",
  "warning",
  "error",
  "card-title",
  "card-body",
  "status",
  "setup",
  "check",
  "usage",
  "question",
  "log",
]);

const WRITE_ENV = "TOOLSHED_WRITE_CATALOG";

const manifest = /** @type {{ message_catalog?: unknown }} */ (
  JSON.parse(readFileSync(join(root, "repo.json"), "utf8"))
);

/**
 * @param {string[]} args
 * @param {{stdout?: Writable, stderr?: Writable, env?: Record<string, string | undefined>}} [streams]
 */
async function captureCli(args, streams = {}) {
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const err = [];
  const makeSink = (/** @type {string[]} */ target) =>
    new Writable({
      write(chunk, _encoding, callback) {
        target.push(String(chunk));
        callback();
      },
    });
  const { PI_DELEGATED_RUN_FOLDER: _ignored, ...cleanEnv } = process.env;
  const status = await runCli(
    args,
    {
      stdout: streams.stdout ?? makeSink(out),
      stderr: streams.stderr ?? makeSink(err),
    },
    streams.env ?? cleanEnv,
  );
  return { status, stdout: out.join(""), stderr: err.join("") };
}

/** @param {string} value @param {string} base */
function normalizeText(value, base) {
  const jsonEscaped = JSON.stringify(base).slice(1, -1);
  const forms = [
    ...new Set([safeText(jsonEscaped), jsonEscaped, safeText(base), base]),
  ]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  let normalized = value;
  for (const form of forms) {
    normalized = normalized.replaceAll(form, "/example");
  }
  return normalized.trimEnd();
}

/** @param {import("node:test").TestContext} t */
async function buildRows(t) {
  const dir = await tempDir(t);
  // The computer's own package entries must not reach the messages.
  keepEnv(t);
  process.env.XDG_DATA_HOME = dir;
  const previousCwd = process.cwd();
  process.chdir(dir);
  t.after(() => process.chdir(previousCwd));

  /** @type {{ key: string, kind: string, text: string, file: string }[]} */
  const rows = [];
  /** @param {string} key @param {string} kind @param {string} text @param {string} file */
  const record = (key, kind, text, file) => {
    const cleaned = normalizeText(text, dir);
    assert.ok(cleaned.length > 0, `${key}: empty rendered message`);
    rows.push({ key, kind, text: cleaned, file });
  };

  // CLI help and usage messages.
  const globalHelp = await captureCli(["--help"]);
  assert.equal(globalHelp.status, 0);
  record("cli.help", "usage", globalHelp.stdout, "lib/cli.mjs");

  for (const command of ["build", "check", "find", "show", "sources"]) {
    const commandHelp = await captureCli([command, "--help"]);
    assert.equal(commandHelp.status, 0);
    record(`cli.help.${command}`, "usage", commandHelp.stdout, "lib/cli.mjs");
  }

  // Minimal valid fixture set for check, drift, and ambiguous show.
  await writeJson(join(dir, "commands.json"), {
    commands: [{ name: "word-list", does: "List the words in a text file" }],
  });
  await writeConfig(dir, [
    { id: "example", adapter: "repo-commands", file: "commands.json" },
  ]);
  const built = await captureCli([
    "build",
    "--config",
    "config.json",
    "--output",
    "catalog.json",
  ]);
  assert.equal(built.status, 0, built.stderr);

  const checkOk = await captureCli([
    "check",
    "--config",
    "config.json",
    "--catalog",
    "catalog.json",
  ]);
  assert.equal(checkOk.status, 0);
  record("cli.check.ok", "check", checkOk.stdout, "lib/cli.mjs");

  await writeJson(join(dir, "other-commands.json"), {
    commands: [{ name: "word-list", does: "Count words in a text file" }],
  });
  await writeJson(join(dir, "updated-config.json"), {
    schema: "toolshed.config.v1",
    sources: [
      { id: "example", adapter: "repo-commands", file: "other-commands.json" },
    ],
  });
  const checkDrift = await captureCli([
    "check",
    "--config",
    "updated-config.json",
    "--catalog",
    "catalog.json",
  ]);
  assert.equal(checkDrift.status, 1);
  record("cli.check.drift", "error", checkDrift.stderr, "lib/cli.mjs");

  // Task-question rank check diagnostics (explicit offline settings so host XDG classifier is never contacted).
  await writeJson(join(dir, "offline-settings.json"), { classifier: null });
  const checkMissingQ = await captureCli([
    "check",
    "--config",
    "config.json",
    "--questions",
    "--settings",
    "offline-settings.json",
  ]);
  assert.equal(checkMissingQ.status, 1);
  record(
    "cli.check.rank.missing-questions",
    "error",
    checkMissingQ.stderr,
    "lib/rank-check.mjs",
  );

  await writeJson(join(dir, "rank-cases.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      {
        id: "alpha",
        kind: "cli",
        name: "Archive output",
        description: "Find text in saved command logs.",
        taskQuestions: ["???"],
      },
    ],
  });
  await writeJson(join(dir, "rank-config.json"), {
    schema: "toolshed.config.v1",
    sources: [
      { id: "example", adapter: "declarations", file: "rank-cases.json" },
    ],
  });
  const checkNoTerms = await captureCli([
    "check",
    "--config",
    "rank-config.json",
    "--questions",
    "--settings",
    "offline-settings.json",
  ]);
  assert.equal(checkNoTerms.status, 1);
  record(
    "cli.check.rank.no-terms",
    "error",
    checkNoTerms.stderr,
    "lib/rank-check.mjs",
  );

  await writeJson(join(dir, "rank-cases.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      {
        id: "alpha",
        kind: "cli",
        name: "Archive output",
        description: "Find text in saved command logs.",
        taskQuestions: ["Search archive output for errors"],
      },
    ],
  });
  const checkNameLeak = await captureCli([
    "check",
    "--config",
    "rank-config.json",
    "--questions",
    "--settings",
    "offline-settings.json",
  ]);
  assert.equal(checkNameLeak.status, 1);
  record(
    "cli.check.rank.uses-entry-name",
    "error",
    checkNameLeak.stderr,
    "lib/rank-check.mjs",
  );

  await writeJson(join(dir, "rank-cases.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      {
        id: "alpha",
        kind: "cli",
        name: "Archive output",
        description: "Find text in saved command logs.",
        taskQuestions: ["unrelated astronomy telescope question"],
      },
    ],
  });
  const checkRankMiss = await captureCli([
    "check",
    "--config",
    "rank-config.json",
    "--questions",
    "--settings",
    "offline-settings.json",
  ]);
  assert.equal(checkRankMiss.status, 1);
  record(
    "cli.check.rank.miss",
    "error",
    checkRankMiss.stderr,
    "lib/rank-check.mjs",
  );

  await writeJson(join(dir, "rank-classifier-unavailable.json"), {
    classifier: {
      url: "https://classifier.example/v1/systemone",
      model: "example",
      auth: { env: "TOOLSHED_UNSET_TEST_TOKEN" },
    },
  });
  const checkClassifierDown = await captureCli([
    "check",
    "--config",
    "rank-config.json",
    "--questions",
    "--settings",
    "rank-classifier-unavailable.json",
  ]);
  assert.equal(checkClassifierDown.status, 2);
  record(
    "cli.check.classifier-unavailable",
    "error",
    checkClassifierDown.stderr,
    "lib/messages.mjs",
  );

  await writeJson(join(dir, "many-tools.json"), {
    schema: "toolshed.declarations.v1",
    entries: Array.from({ length: 255 }, (_, i) => ({
      kind: "native",
      name: `tool-${i}`,
      taskQuestions: ["read a gauge"],
    })),
  });
  await writeJson(join(dir, "many-config.json"), {
    schema: "toolshed.config.v1",
    sources: [{ id: "many", adapter: "declarations", file: "many-tools.json" }],
  });
  const checkTooMany = await captureCli([
    "check",
    "--config",
    "many-config.json",
    "--questions",
    "--settings",
    "rank-classifier-unavailable.json",
  ]);
  assert.equal(checkTooMany.status, 2);
  record(
    "cli.check.too-many-tools",
    "error",
    checkTooMany.stderr,
    "lib/messages.mjs",
  );
  await writeJson(
    join(dir, "passed-tools.json"),
    Array.from({ length: 255 }, (_, i) => ({ name: `tool-${i}` })),
  );
  const passedTools = [
    "find",
    "--settings",
    "rank-classifier-unavailable.json",
    "--tools",
    "passed-tools.json",
  ];
  const findTooMany = await captureCli([...passedTools, "tool"]);
  assert.equal(findTooMany.status, 0);
  record(
    "cli.find.too-many-tools",
    "warning",
    findTooMany.stderr,
    "lib/messages.mjs",
  );
  // CLI argument and stream error diagnostics.
  /** @type {[string, string[]][]} */
  const cliErrors = [
    ["cli.error.unknown-command", ["invalid"]],
    ["cli.error.duplicate-option", ["build", "--config", "a", "--config", "b"]],
    ["cli.error.blank-option", ["build", "--config", "   "]],
    ["cli.error.missing-config", ["build"]],
    [
      "cli.error.invalid-format",
      ["build", "--config", "config.json", "--format", "yaml"],
    ],
    [
      "cli.error.format-needs-catalog",
      ["check", "--config", "config.json", "--format", "markdown"],
    ],
    [
      "cli.error.format-needs-config",
      ["check", "--catalog", "catalog.json", "--format", "json", "--questions"],
    ],
    [
      "cli.error.settings-needs-questions",
      ["check", "--config", "config.json", "--settings", "settings.json"],
    ],
    [
      "cli.error.rank-bar-needs-questions",
      ["check", "--config", "config.json", "--rank-bar", "1"],
    ],
    [
      "cli.error.invalid-rank-bar",
      ["check", "--config", "config.json", "--questions", "--rank-bar", "0"],
    ],
    ["cli.error.missing-catalog", ["find", "words"]],
    ["cli.error.blank-job", ["find", "--catalog", "catalog.json", "   "]],
    [
      "cli.error.invalid-limit",
      ["find", "--catalog", "catalog.json", "--limit", "0", "words"],
    ],
    ["cli.error.invalid-show-id", ["show", "--catalog", "catalog.json"]],
  ];
  for (const [key, args] of cliErrors) {
    const result = await captureCli(args);
    assert.equal(result.status, 2, key);
    record(key, "error", result.stderr, "lib/cli.mjs");
  }

  const configuredFind = ["find", "--catalog", "catalog.json", "--settings"];
  const missingSettings = await captureCli([
    ...configuredFind,
    "missing-settings.json",
    "word-list",
  ]);
  assert.equal(missingSettings.status, 2);
  record(
    "cli.find.settings.unreadable",
    "error",
    missingSettings.stderr,
    "lib/messages.mjs",
  );
  await writeJson(join(dir, "settings.json"), { classifier: {} });
  const invalidSettings = await captureCli([
    ...configuredFind,
    "settings.json",
    "word-list",
  ]);
  assert.equal(invalidSettings.status, 2);
  record(
    "cli.find.settings.invalid",
    "error",
    invalidSettings.stderr,
    "lib/messages.mjs",
  );
  await writeJson(join(dir, "settings.json"), {
    classifier: {
      url: "http://127.0.0.1:1/v1/systemone",
      model: "example",
      auth: { env: "TOOLSHED_MESSAGE_FIXTURE_CREDENTIAL" },
    },
  });
  const fallback = await captureCli([
    ...configuredFind,
    "settings.json",
    "word-list",
  ]);
  assert.equal(fallback.status, 0);
  record("cli.find.fallback", "warning", fallback.stderr, "lib/messages.mjs");

  plainFetch();
  const refused = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("private server detail", { status: 422 }),
  );
  await writeJson(join(dir, "refused-settings.json"), {
    classifier: { url: "http://127.0.0.1:1/v1/systemone", model: "example" },
  });
  const refusedFind = await captureCli([
    ...configuredFind,
    "refused-settings.json",
    "word-list",
  ]);
  refused.mock.restore();
  assert.equal(refusedFind.status, 0);
  record("cli.find.refused", "warning", refusedFind.stderr, "lib/messages.mjs");

  await writeJson(join(dir, "keyword-settings.json"), {});
  const keyword = await captureCli([
    ...configuredFind,
    "keyword-settings.json",
    "word-list",
  ]);
  assert.equal(keyword.status, 0);
  record("cli.find.keyword", "info", keyword.stderr, "lib/messages.mjs");
  await writeJson(join(dir, "settings.json"), {
    classifier: { url: "http://127.0.0.1:1/v1/systemone", model: "example" },
  });
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (/** @type {unknown} */ _, /** @type {{body:string}} */ request) => {
      const { questions } = JSON.parse(request.body);
      const keys = Object.keys(questions.route.criteria);
      const choice = "no_route";
      const probabilities = Object.fromEntries(
        keys.map((key) => [key, Number(key === choice)]),
      );
      return Response.json({
        answers: { route: { type: "choice", choice, probabilities } },
      });
    },
  );
  try {
    await writeJson(join(dir, "empty-grants.json"), { packages: [] });
    for (const [key, args, status] of /** @type {const} */ ([
      ["nearest", ["word-list"], 1],
      ["empty-scope", ["--grants", "empty-grants.json", "word-list"], 1],
    ])) {
      const result = await captureCli([
        ...configuredFind,
        "settings.json",
        ...args,
      ]);
      assert.equal(result.status, status, key);
      record(`cli.find.${key}`, "info", result.stderr, "lib/messages.mjs");
    }
    assert.equal(fetch.mock.callCount(), 1);
  } finally {
    fetch.mock.restore();
  }

  await writeJson(join(dir, "ambiguous-config.json"), {
    schema: "toolshed.config.v1",
    sources: [
      { id: "alpha", adapter: "repo-commands", file: "commands.json" },
      { id: "beta", adapter: "repo-commands", file: "commands.json" },
    ],
  });
  const builtAmbiguous = await captureCli([
    "build",
    "--config",
    "ambiguous-config.json",
    "--output",
    "ambiguous-catalog.json",
  ]);
  assert.equal(builtAmbiguous.status, 0, builtAmbiguous.stderr);
  const ambiguousShow = await captureCli([
    "show",
    "--catalog",
    "ambiguous-catalog.json",
    "word-list",
  ]);
  assert.equal(ambiguousShow.status, 2);
  record(
    "cli.error.ambiguous-entry",
    "error",
    ambiguousShow.stderr,
    "lib/cli.mjs",
  );

  const endedStdout = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  endedStdout.end();
  const unwritable = await captureCli(["--help"], { stdout: endedStdout });
  assert.equal(unwritable.status, 2);
  record(
    "cli.error.unwritable-output",
    "error",
    unwritable.stderr,
    "lib/cli.mjs",
  );

  const closingStdout = new Writable({
    write(_chunk, _encoding, _callback) {
      setImmediate(() => closingStdout.destroy());
    },
  });
  const closed = await captureCli(["--help"], { stdout: closingStdout });
  assert.equal(closed.status, 2);
  record("cli.error.closed-output", "error", closed.stderr, "lib/cli.mjs");

  // Package entry files that cannot be used.
  const packaged = join(dir, "data");
  await mkdir(join(packaged, "toolshed/entries/example.json"), {
    recursive: true,
  });
  await writeJson(join(dir, "unlisted/toolshed/entries"), "not a folder");
  for (const [key, data] of /** @type {const} */ ([
    ["cli.package.file-skipped", packaged],
    ["cli.package.folder-unreadable", join(dir, "unlisted")],
  ])) {
    const result = await captureCli(["sources"], {
      env: { XDG_DATA_HOME: data },
    });
    record(
      key,
      "warning",
      `${result.stderr.split("\n")[0]}\n`,
      "lib/messages.mjs",
    );
  }

  // Catalog identity and integrity errors.
  await writeJson(join(dir, "conflict-source.json"), {
    schema: "toolshed.config.v1",
    sources: [
      { id: "example", adapter: "repo-commands", file: "commands.json" },
      { id: "example", adapter: "repo-commands", file: "other-commands.json" },
    ],
  });
  const conflictSource = await captureCli([
    "check",
    "--config",
    "conflict-source.json",
  ]);
  assert.equal(conflictSource.status, 2);
  record(
    "catalog.error.conflicting-source",
    "error",
    conflictSource.stderr,
    "lib/catalog.mjs",
  );

  await writeJson(join(dir, "conflict-declarations.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      { id: "word-list", kind: "cli", name: "Word list" },
      { id: "word-list", kind: "cli", name: "Word counter" },
    ],
  });
  await writeJson(join(dir, "conflict-entry.json"), {
    schema: "toolshed.config.v1",
    sources: [
      {
        id: "example",
        adapter: "declarations",
        file: "conflict-declarations.json",
      },
    ],
  });
  const conflictEntry = await captureCli([
    "check",
    "--config",
    "conflict-entry.json",
  ]);
  assert.equal(conflictEntry.status, 2);
  record(
    "catalog.error.conflicting-entry",
    "error",
    conflictEntry.stderr,
    "lib/catalog.mjs",
  );

  const baseCatalog = JSON.parse(
    readFileSync(join(dir, "catalog.json"), "utf8"),
  );
  await writeJson(join(dir, "dup-source-catalog.json"), {
    ...baseCatalog,
    sources: [baseCatalog.sources[0], baseCatalog.sources[0]],
  });
  const dupSource = await captureCli([
    "sources",
    "--catalog",
    "dup-source-catalog.json",
  ]);
  assert.equal(dupSource.status, 2);
  record(
    "catalog.error.duplicate-source",
    "error",
    dupSource.stderr,
    "lib/catalog.mjs",
  );

  await writeJson(join(dir, "dup-entry-catalog.json"), {
    ...baseCatalog,
    entries: [baseCatalog.entries[0], baseCatalog.entries[0]],
  });
  const dupEntry = await captureCli([
    "sources",
    "--catalog",
    "dup-entry-catalog.json",
  ]);
  assert.equal(dupEntry.status, 2);
  record(
    "catalog.error.duplicate-entry",
    "error",
    dupEntry.stderr,
    "lib/catalog.mjs",
  );

  await writeJson(join(dir, "missing-source-catalog.json"), {
    ...baseCatalog,
    sources: [],
  });
  const missingSource = await captureCli([
    "sources",
    "--catalog",
    "missing-source-catalog.json",
  ]);
  assert.equal(missingSource.status, 2);
  record(
    "catalog.error.missing-source",
    "error",
    missingSource.stderr,
    "lib/catalog.mjs",
  );

  await assert.rejects(
    () =>
      compile("config.json", {
        lstat: async () => {
          throw Object.assign(new Error("gone"), { code: "ENOENT" });
        },
      }),
    (error) => {
      record(
        "catalog.error.cannot-resolve",
        "error",
        diagnostic(errorMessage(error)),
        "lib/catalog.mjs",
      );
      return true;
    },
  );

  // File I/O and JSON errors.
  const readMissing = await captureCli(["check", "--config", "missing.json"]);
  assert.equal(readMissing.status, 2);
  record("io.error.cannot-read", "error", readMissing.stderr, "lib/io.mjs");

  await mkdir(join(dir, "directory"));
  const readDir = await captureCli(["check", "--config", "directory"]);
  assert.equal(readDir.status, 2);
  record("io.error.not-regular-file", "error", readDir.stderr, "lib/io.mjs");

  await writeFile(join(dir, "huge.json"), '{"value": 1e999}\n');
  const hugeNumber = await captureCli(["check", "--config", "huge.json"]);
  assert.equal(hugeNumber.status, 2);
  record("io.error.nonfinite-number", "error", hugeNumber.stderr, "lib/io.mjs");

  const replaceInput = await captureCli([
    "build",
    "--config",
    "config.json",
    "--output",
    "config.json",
  ]);
  assert.equal(replaceInput.status, 2);
  record("io.error.replace-input", "error", replaceInput.stderr, "lib/io.mjs");

  const writeMissingParent = await captureCli([
    "build",
    "--config",
    "config.json",
    "--output",
    join("missing", "catalog.json"),
  ]);
  assert.equal(writeMissingParent.status, 2);
  record(
    "io.error.output-write",
    "error",
    writeMissingParent.stderr,
    "lib/io.mjs",
  );

  // Schema and validation errors.
  await writeJson(join(dir, "mcp-bad-id.json"), {
    jsonrpc: "2.0",
    id: {},
    result: { tools: [] },
  });
  await writeJson(join(dir, "mcp-bad-id-config.json"), {
    schema: "toolshed.config.v1",
    sources: [{ id: "example", adapter: "mcp-tools", file: "mcp-bad-id.json" }],
  });
  const badRpcId = await captureCli([
    "check",
    "--config",
    "mcp-bad-id-config.json",
  ]);
  assert.equal(badRpcId.status, 2);
  record("schema.error.jsonrpc-id", "error", badRpcId.stderr, "lib/schema.mjs");

  await writeJson(join(dir, "mcp-error.json"), {
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32000, message: "failed" },
  });
  await writeJson(join(dir, "mcp-error-config.json"), {
    schema: "toolshed.config.v1",
    sources: [{ id: "example", adapter: "mcp-tools", file: "mcp-error.json" }],
  });
  const badRpcError = await captureCli([
    "check",
    "--config",
    "mcp-error-config.json",
  ]);
  assert.equal(badRpcError.status, 2);
  record(
    "schema.error.jsonrpc-error",
    "error",
    badRpcError.stderr,
    "lib/schema.mjs",
  );

  await writeJson(join(dir, "bad-sha-catalog.json"), {
    ...baseCatalog,
    sources: [{ ...baseCatalog.sources[0], sha256: "not-a-digest" }],
  });
  const badSha = await captureCli([
    "sources",
    "--catalog",
    "bad-sha-catalog.json",
  ]);
  assert.equal(badSha.status, 2);
  record("schema.error.sha256", "error", badSha.stderr, "lib/schema.mjs");

  await writeJson(join(dir, "not-object.json"), []);
  const notObject = await captureCli(["check", "--config", "not-object.json"]);
  assert.equal(notObject.status, 2);
  record(
    "validation.error.object",
    "error",
    notObject.stderr,
    "lib/validation.mjs",
  );

  await writeJson(join(dir, "unknown-field.json"), {
    schema: "toolshed.config.v1",
    sources: [],
    extra: true,
  });
  const unknownField = await captureCli([
    "check",
    "--config",
    "unknown-field.json",
  ]);
  assert.equal(unknownField.status, 2);
  record(
    "validation.error.unknown-field",
    "error",
    unknownField.stderr,
    "lib/validation.mjs",
  );

  await writeJson(join(dir, "bad-string.json"), {
    schema: "toolshed.config.v1",
    sources: [
      {
        id: "example",
        adapter: "repo-commands",
        file: "commands.json",
        context: 42,
      },
    ],
  });
  const badString = await captureCli(["check", "--config", "bad-string.json"]);
  assert.equal(badString.status, 2);
  record(
    "validation.error.string",
    "error",
    badString.stderr,
    "lib/validation.mjs",
  );

  await writeJson(join(dir, "blank-id.json"), {
    schema: "toolshed.config.v1",
    sources: [{ id: "   ", adapter: "repo-commands", file: "commands.json" }],
  });
  const blankId = await captureCli(["check", "--config", "blank-id.json"]);
  assert.equal(blankId.status, 2);
  record(
    "validation.error.nonblank",
    "error",
    blankId.stderr,
    "lib/validation.mjs",
  );

  await writeJson(join(dir, "bad-bool-decl.json"), {
    schema: "toolshed.declarations.v1",
    entries: [{ kind: "cli", name: "word-list", runtime: { heavy: "yes" } }],
  });
  await writeJson(join(dir, "bad-bool.json"), {
    schema: "toolshed.config.v1",
    sources: [
      { id: "example", adapter: "declarations", file: "bad-bool-decl.json" },
    ],
  });
  const badBool = await captureCli(["check", "--config", "bad-bool.json"]);
  assert.equal(badBool.status, 2);
  record(
    "validation.error.boolean",
    "error",
    badBool.stderr,
    "lib/validation.mjs",
  );

  await writeJson(join(dir, "bad-array.json"), {
    schema: "toolshed.config.v1",
    sources: {},
  });
  const badArray = await captureCli(["check", "--config", "bad-array.json"]);
  assert.equal(badArray.status, 2);
  record(
    "validation.error.array",
    "error",
    badArray.stderr,
    "lib/validation.mjs",
  );

  await writeJson(join(dir, "bad-schema.json"), {
    schema: "toolshed.config.v2",
    sources: [],
  });
  const badSchema = await captureCli(["check", "--config", "bad-schema.json"]);
  assert.equal(badSchema.status, 2);
  record(
    "validation.error.one-of",
    "error",
    badSchema.stderr,
    "lib/validation.mjs",
  );

  // Delegated grants error messages.
  const badRunFolder = await captureCli(
    ["find", "--catalog", "catalog.json", "word"],
    { env: { PI_DELEGATED_RUN_FOLDER: "relative/run" } },
  );
  assert.equal(badRunFolder.status, 2);
  record(
    "grants.error.run-folder-invalid",
    "error",
    badRunFolder.stderr,
    "lib/messages.mjs",
  );

  const unreadableGrants = await captureCli([
    "find",
    "--catalog",
    "catalog.json",
    "--grants",
    "missing-grants.json",
    "word",
  ]);
  assert.equal(unreadableGrants.status, 2);
  record(
    "grants.error.unreadable",
    "error",
    unreadableGrants.stderr,
    "lib/messages.mjs",
  );

  await writeJson(join(dir, "bad-grants.json"), { account: { role: "agent" } });
  const invalidGrants = await captureCli([
    "find",
    "--catalog",
    "catalog.json",
    "--grants",
    "bad-grants.json",
    "word",
  ]);
  assert.equal(invalidGrants.status, 2);
  record(
    "grants.error.invalid",
    "error",
    invalidGrants.stderr,
    "lib/messages.mjs",
  );

  // Shell setup wrapper missing-node message.
  const emptyPath = join(dir, "empty-path");
  await mkdir(emptyPath);
  const missingNode = spawnSync("/bin/sh", [join(root, "script/setup")], {
    cwd: dir,
    env: { PATH: emptyPath, HOME: dir },
    encoding: "utf8",
  });
  assert.equal(missingNode.status, 2);
  record(
    "setup.error.missing-node",
    "error",
    missingNode.stderr,
    "script/setup",
  );

  const setupHome = join(dir, "setup-home");
  const config = join(setupHome, "config", "toolshed");
  const state = join(setupHome, "state", "toolshed");
  for (const key of ["XDG_CONFIG_HOME", "XDG_STATE_HOME"]) {
    const prior = process.env[key];
    t.after(() => {
      if (prior === undefined) delete process.env[key];
      else process.env[key] = prior;
    });
    process.env[key] = join(
      setupHome,
      key === "XDG_CONFIG_HOME" ? "config" : "state",
    );
  }

  // Setup messages from lib/setup.mjs.
  // Setup links the skill into the programs of the home folder it is given. Never the real one.
  const setupEnv = { home: join(dir, "setup-home") };
  for (const name of ["PI_CODING_AGENT_DIR", "CLAUDE_CONFIG_DIR"]) {
    const prior = process.env[name];
    t.after(() => {
      if (prior !== undefined) process.env[name] = prior;
    });
    delete process.env[name];
  }
  const setupHelp = await runSetup(["--help"], setupEnv);
  assert.equal(setupHelp.status, 0);
  record("setup.usage", "usage", setupHelp.stdout ?? "", "lib/setup.mjs");

  const prefix = join(dir, "prefix");
  const setupMissing = await runSetup(
    ["--prefix", prefix, "--check"],
    setupEnv,
  );
  assert.equal(setupMissing.status, 2);
  record(
    "setup.error.missing",
    "error",
    setupMissing.stderr ?? "",
    "lib/setup.mjs",
  );

  const setupInstall = await runSetup(["--prefix", prefix], setupEnv);
  assert.equal(setupInstall.status, 0);
  record(
    "setup.installed",
    "setup",
    setupInstall.stdout ?? "",
    "lib/setup.mjs",
  );

  const setupCheck = await runSetup(["--prefix", prefix, "--check"], setupEnv);
  assert.equal(setupCheck.status, 0);
  record(
    "setup.check.installed",
    "check",
    setupCheck.stdout ?? "",
    "lib/setup.mjs",
  );

  const setupUninstall = await runSetup(
    ["--prefix", prefix, "--uninstall"],
    setupEnv,
  );
  assert.equal(setupUninstall.status, 0);
  record(
    "setup.uninstalled",
    "setup",
    setupUninstall.stdout ?? "",
    "lib/setup.mjs",
  );

  const setupUninstallAbsent = await runSetup(
    ["--prefix", prefix, "--uninstall"],
    setupEnv,
  );
  assert.equal(setupUninstallAbsent.status, 0);
  record(
    "setup.uninstall.absent",
    "setup",
    setupUninstallAbsent.stdout ?? "",
    "lib/setup.mjs",
  );

  await writeFile(join(prefix, "bin", "toolshed"), "other file\n");
  const setupConflict = await runSetup(["--prefix", prefix], setupEnv);
  assert.equal(setupConflict.status, 2);
  record(
    "setup.error.conflict",
    "error",
    setupConflict.stderr ?? "",
    "lib/setup.mjs",
  );

  /** @type {[string, string[], {nodeMajor?: number}?][]} */
  const setupErrors = [
    ["setup.error.duplicate-option", ["--prefix", prefix, "--prefix", prefix]],
    ["setup.error.help-other-options", ["--help", "--check"]],
    ["setup.error.check-and-uninstall", ["--check", "--uninstall"]],
    ["setup.error.blank-prefix", ["--prefix", "   "]],
    ["setup.error.old-node", ["--prefix", prefix], { nodeMajor: 20 }],
  ];
  for (const [key, args, env] of setupErrors) {
    const result = await runSetup(args, { ...setupEnv, ...env });
    assert.equal(result.status, 2, key);
    record(key, "error", result.stderr ?? "", "lib/setup.mjs");
  }

  for (const [key, kind, text] of /** @type {const} */ ([
    ["linked", "setup", messages.setupSkillLinked("Pi")],
    ["off", "setup", messages.setupSkillOff],
    ["missing", "error", messages.setupSkillMissing("Pi")],
    ["still-there", "error", messages.setupSkillStillThere("Pi")],
    ["other", "setup", messages.setupSkillOther("Pi", "/example/SKILL.md")],
    ["twice", "error", messages.setupSkillTwice("Pi", "/example/SKILL.md")],
    ["in-the-way", "setup", messages.setupSkillInTheWay("Pi", "/example")],
    ["no-program", "setup", messages.setupSkillNoProgram],
    ["choice", "error", messages.setupSkillsChoiceInvalid("/example")],
    ["flag", "error", messages.setupSkillsFlag],
  ]))
    record(`setup.skill.${key}`, kind, text, "lib/messages.mjs");

  for (const [key, kind, text] of /** @type {const} */ ([
    ["description", "info", messages.finderDescription],
    ["job", "info", messages.finderJob],
    ["rule", "info", messages.finderRule("")],
    ["rule-covers", "info", messages.finderRule("invoices and scans")],
    ["named", "info", messages.finderNamed("tools.water({room})")],
    ["named-program", "info", messages.finderNamedProgram("tix list")],
    ["in-codemode", "info", messages.finderInCodemode("tools.water({room})")],
    ["direct", "info", messages.finderDirect("water")],
    [
      "live",
      "info",
      messages.finderLive("water", "call water directly", "Water the plants."),
    ],
    ["requires", "info", messages.finderRequires("A watering can")],
    ["changes", "info", messages.finderChanges("The soil gets wet")],
    [
      "not-alone",
      "warning",
      messages.finderNotAlone("/example/other-finder.ts"),
    ],
    ["nothing", "info", messages.finderNothing],
    ["server-absent", "info", messages.finderServerAbsent("garden")],
    [
      "server-large",
      "info",
      messages.finderServerLarge(
        "garden",
        40,
        '"water the plants"',
        "mcp__garden",
      ),
    ],
    ["pending", "info", messages.finderPending("mcp__garden")],
    ["follow-ups", "info", messages.finderFollowUps("tools.dry")],
    ["failed", "error", messages.finderFailed("exit 2")],
    ["aside", "warning", messages.finderAside("Invalid catalog.")],
  ]))
    record(`finder.${key}`, kind, text, "lib/messages.mjs");

  for (const [key, kind, text] of /** @type {const} */ ([
    ["cli.find.too-slow", "warning", messages.classifierTooSlow(3)],
    ["cli.find.redirect", "warning", messages.classifierRedirected],
    ["cli.find.wait", "error", messages.findWaitInvalid],
    ["cli.show.catalog", "error", messages.catalogRequired],
    ["cli.find.held", "info", messages.heldOperations(["read", "search"])],
  ]))
    record(key, kind, text, "lib/messages.mjs");

  const counted = { tools: 26, hides: 21, before: 2848, after: 1394 };
  for (const [key, kind, text] of /** @type {const} */ ([
    ["counting", "setup", messages.setupCounting],
    ["count", "setup", messages.setupCount({ ...counted, silent: ["desk"] })],
    [
      "count-nothing",
      "setup",
      messages.setupCount({ ...counted, before: 785, silent: [] }),
    ],
    ["no-count", "setup", messages.setupNoCount],
    ["classifier", "setup", messages.setupClassifier],
    ["first-catalog", "setup", messages.setupFirstCatalog],
    [
      "catalog-left",
      "setup",
      messages.setupCatalogLeft("/example/catalog.json"),
    ],
    ["question", "setup", messages.setupQuestion(false)],
    ["on", "setup", messages.setupFinderOn("/example/settings.json", true)],
    [
      "on-no-skill",
      "setup",
      messages.setupFinderOn("/example/settings.json", false),
    ],
    [
      "changes",
      "setup",
      messages.setupChanges("/example/settings.json", false),
    ],
    [
      "changes-later",
      "setup",
      messages.setupChanges("/example/settings.json", true),
    ],
    ["no-reply", "setup", messages.setupNoReply],
    ["answer-waits", "setup", messages.setupAnswerWaits],
    [
      "waits",
      "setup",
      messages.setupFinderWaits("/example/other-finder.ts", true),
    ],
    [
      "removed-rest",
      "setup",
      messages.setupRemovedRest("/example/bin/toolshed"),
    ],
    ["off", "setup", messages.setupFinderOff],
    ["off-no-pi", "setup", messages.setupFinderOffNoPi],
    ["absent", "check", messages.setupFinderAbsent],
    [
      "is-on",
      "check",
      messages.setupFinderIsOn(true, "/example/catalog.json", true),
    ],
    ["unasked", "setup", messages.setupFinderUnasked],
    [
      "broken",
      "error",
      messages.setupFinderBroken(
        [messages.setupNeedsPackage, messages.setupNeedsCodemode].join(" and "),
      ),
    ],
    ["no-pi", "error", messages.setupNoPi],
    ["pi-failed", "error", messages.setupPiFailed("disk full")],
    ["file", "error", messages.setupFileInvalid("/example/settings.json")],
    ["flag", "error", messages.setupHideFlag],
  ]))
    record(`setup.finder.${key}`, kind, text, "lib/messages.mjs");

  for (const [key, kind, text] of /** @type {const} */ ([
    ["name", "card-body", messages.startupCheckName],
    ["found", "card-body", messages.startupCheckFound],
    ["question", "question", messages.startupCheckQuestion(false)],
    ["on", "setup", messages.startupCheckOn("/example/checks.json")],
    ["off", "setup", messages.startupCheckOff],
    ["changed", "setup", messages.startupCheckChanged("/example/checks.json")],
    ["unread", "setup", messages.startupCheckUnread("/example/checks.json")],
    [
      "record-unread",
      "setup",
      messages.startupCheckRecordUnread("/example/setup-check.json"),
    ],
    ["no-reply", "setup", messages.startupCheckNoReply],
    ["no-home", "error", messages.startupCheckNoHome],
    ["missing", "error", messages.startupCheckMissing],
    ["stale", "error", messages.startupCheckStale],
    ["not-on-path", "warning", messages.startupCheckNotOnPath("/example/bin")],
    [
      "elsewhere",
      "error",
      messages.startupCheckElsewhere(
        "/example/checks.json",
        "old/config.json",
        "new/config.json",
      ),
    ],
    ["flag", "error", messages.startupCheckFlag],
  ]))
    record(`setup.startup-check.${key}`, kind, text, "lib/messages.mjs");

  for (const [key, kind, text] of /** @type {const} */ ([
    ["needs-config", "error", messages.installedNeedsConfig],
    ["catalog-needs-config", "error", messages.installedCatalogNeedsConfig],
    ["not-listed", "check", messages.installedNotListed("notes", ["a", "b"])],
    ["advice", "check", messages.installedAdvice('"/example/config.json"')],
  ]))
    record(`cli.check.installed.${key}`, kind, text, "lib/messages.mjs");
  record(
    "finder.wait-hint",
    "info",
    messages.finderWaitHint("/example/pi.json"),
    "lib/messages.mjs",
  );
  record(
    "finder.names-hint",
    "info",
    messages.finderNamesHint,
    "lib/messages.mjs",
  );

  const flags = [
    "--classifier-relay",
    join(dir, "relay.json"),
    "--classifier-model",
    "example",
  ];
  /** @param {string} key @param {string[]} args */
  const captureSetupError = async (key, args) => {
    const result = await runSetup(args, { home: setupHome });
    assert.equal(result.status, 2, key);
    record(
      `setup.search.${key}`,
      "error",
      result.stderr ?? "",
      "lib/messages.mjs",
    );
  };
  await captureSetupError("flags", flags.slice(0, 2));
  await captureSetupError("relay-unavailable", flags);
  await writeFile(
    flags[1] ?? "",
    JSON.stringify({ socketPath: join(dir, "missing.sock") }),
    { mode: 0o600 },
  );
  await captureSetupError("relay-socket-unavailable", flags);
  const tokenFile = join(dir, "caller-token");
  await writeFile(tokenFile, "example\n", { mode: 0o600 });
  await writeFile(
    flags[1] ?? "",
    JSON.stringify({ url: "http://127.0.0.1", tokenFile }),
    { mode: 0o600 },
  );
  assert.equal((await runSetup([], { home: setupHome })).status, 0);
  await captureSetupError("missing", [...flags, "--check"]);
  await mkdir(state, { recursive: true });
  const receipt = join(state, "setup-search.json");
  await writeFile(receipt, "not a receipt");
  await captureSetupError("receipt-exists", flags);
  await unlink(receipt);
  const enabled = await runSetup(flags, { home: setupHome });
  assert.equal(enabled.status, 0);
  record(
    "setup.search.configured",
    "setup",
    enabled.stdout ?? "",
    "lib/messages.mjs",
  );
  await writeJson(join(config, "settings.json"), {});
  await captureSetupError("exists", flags);

  return rows;
}

test("repo.json names an existing message catalog matching the code's runtime messages", async (t) => {
  assert.equal(
    typeof manifest.message_catalog,
    "string",
    "repo.json must declare message_catalog",
  );
  const catalogRelative = /** @type {string} */ (manifest.message_catalog);
  assert.ok(
    catalogRelative.length > 0 &&
      !catalogRelative.startsWith("/") &&
      !catalogRelative.split("/").includes(".."),
    "message_catalog must be a repository-relative path",
  );

  const rows = await buildRows(t);
  const seen = new Set();
  for (const row of rows) {
    assert.ok(!seen.has(row.key), `duplicate catalog key ${row.key}`);
    seen.add(row.key);
    assert.ok(
      ALLOWED_KINDS.has(row.kind),
      `${row.key}: invalid kind ${row.kind}`,
    );
    assert.ok(
      existsSync(join(root, row.file)),
      `${row.key}: missing source file ${row.file}`,
    );
  }

  const built = `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
  const catalogPath = join(root, catalogRelative);
  if (process.env[WRITE_ENV] === "1") {
    writeFileSync(catalogPath, built);
  }
  const committed = readFileSync(catalogPath, "utf8");
  assert.equal(
    committed,
    built,
    `${catalogRelative} differs from the runtime messages. Run ${WRITE_ENV}=1 node --test test/unit/messages.test.mjs and inspect the diff.`,
  );
});

test("normalizeText handles raw and JSON-escaped temporary paths", () => {
  const base = '/tmp/toolshed-"quote"\\slash';
  const raw = `Installed: ${base}/prefix/bin/toolshed\n`;
  const escaped = `toolshed: output ${JSON.stringify(`${base}/config.json`)}: cannot write file (output must not replace an input file)\n`;
  assert.equal(
    normalizeText(raw, base),
    "Installed: /example/prefix/bin/toolshed",
  );
  assert.equal(
    normalizeText(escaped, base),
    'toolshed: output "/example/config.json": cannot write file (output must not replace an input file)',
  );
});
