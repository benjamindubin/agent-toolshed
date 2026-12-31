import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";

const program = join(root, "bin/toolshed");

/**
 * @param {import("node:test").TestContext} t
 * @param {unknown[]} entries
 */
async function setupCatalog(t, entries) {
  const box = await sandbox(t);
  await writeJson(join(box.dir, "entries.json"), {
    schema: "toolshed.declarations.v1",
    entries,
  });
  await writeConfig(box.dir, [
    { id: "workspace", adapter: "declarations", file: "entries.json" },
  ]);
  const built = box.run(program, [
    "build",
    "--config",
    "config.json",
    "--output",
    "catalog.json",
  ]);
  assert.equal(built.status, 0, built.stderr);

  /** @param {string[]} args @param {Record<string, string>} [env] */
  const invoke = (args, env) =>
    new Promise((resolve) => {
      execFile(
        program,
        args,
        { cwd: box.dir, env: { ...box.env, ...env } },
        (error, stdout, stderr) => {
          resolve({ status: error ? Number(error.code) : 0, stdout, stderr });
        },
      );
    });
  return { ...box, invoke };
}

const baseEntries = [
  {
    id: "archive",
    kind: "cli",
    name: "Archive output",
    description:
      "Find text inside saved terminal transcripts from finished commands.",
    aliases: ["saved terminal log", "command transcript"],
    taskQuestions: [
      "Search saved terminal transcripts for a finished command error",
    ],
  },
  {
    id: "live",
    kind: "cli",
    name: "Live stream",
    description: "Watch a running process print new output lines in real time.",
    aliases: ["follow running job", "watch process output"],
    taskQuestions: ["Watch output lines printed by a running process"],
  },
  {
    id: "summary",
    kind: "cli",
    name: "Job summary",
    description: "Inspect exit codes and elapsed wall times of finished runs.",
    aliases: ["exit status report", "elapsed runtime summary"],
    taskQuestions: ["Inspect exit codes and elapsed runtimes of finished runs"],
  },
];

/**
 * A classifier for the one question that find asks. Options that `order` names score highest, in that order.
 * With `scores`, each tool gets the score named for it, or 0.
 * @param {import("node:test").TestContext} t
 * @param {(query: string) => { mode: "rank", order: string[] } | { mode: "score", scores: Record<string, number> } | { mode: "busy" }} responder
 */
async function mockClassifier(t, responder) {
  /** @type {{ raw: string }[]} */
  const calls = [];
  const server = createServer((req, res) => {
    let payload = "";
    req.setEncoding("utf8").on("data", (chunk) => {
      payload += chunk;
    });
    req.on("end", () => {
      const body =
        /** @type {{ state: { request: string }, questions: { route: { criteria: Record<string, string> } } }} */ (
          JSON.parse(payload)
        );
      calls.push({ raw: payload });
      const decision = responder(body.state.request);
      if (decision.mode === "busy") {
        res.writeHead(503).end("busy");
        return;
      }
      const options = Object.entries(body.questions.route.criteria);
      /** @type {Record<string, number>} */
      const probabilities = Object.fromEntries(
        options.map(([key, text]) => {
          const name = String(text).split(/[;:]/u)[0] ?? "";
          if (key === "no_route") return [key, 0];
          if (decision.mode === "score")
            return [key, decision.scores[name] ?? 0];
          const at = decision.order.indexOf(name);
          return [key, at === -1 ? 0 : 0.9 / (at + 1)];
        }),
      );
      const choice = Object.entries(probabilities).reduce((a, b) =>
        b[1] > a[1] ? b : a,
      )[0];
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          answers: { route: { type: "choice", choice, probabilities } },
        }),
      );
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve(undefined))),
      ),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { calls, url: `http://127.0.0.1:${address.port}/v1/systemone` };
}

/**
 * A check of the three base tools in which only the archive tool's question is in doubt. The classifier gives that
 * question `scores`, and ranks each other question's own tool first.
 * @param {import("node:test").TestContext} t @param {string} question @param {Record<string, number>} scores
 */
async function judge(t, question, scores) {
  const box = await setupCatalog(
    t,
    baseEntries.map((entry) =>
      entry.id === "archive" ? { ...entry, taskQuestions: [question] } : entry,
    ),
  );
  const server = await mockClassifier(t, (query) => {
    if (query === question) return { mode: "score", scores };
    const own = baseEntries.find((entry) => entry.taskQuestions[0] === query);
    return { mode: "rank", order: own ? [own.name] : [] };
  });
  /** @param {object} [settings] @param {string[]} options */
  const check = async (settings = {}, ...options) => {
    await writeJson(join(box.dir, "judge.json"), {
      classifier: { url: server.url, model: "example" },
      ...settings,
    });
    return /** @type {{ status: number, stdout: string, stderr: string }} */ (
      await box.invoke([
        "check",
        "--config",
        "config.json",
        "--questions",
        "--settings",
        "judge.json",
        ...options,
      ])
    );
  };
  return { box, server, check };
}

test("check --questions passes offline on config and saved catalog, and fails on drift before ranking", async (t) => {
  const box = await setupCatalog(t, baseEntries);
  assert.deepEqual(
    box.run(program, ["check", "--config", "config.json", "--questions"]),
    { status: 0, stdout: "OK\n", stderr: "" },
  );
  assert.deepEqual(
    box.run(program, [
      "check",
      "--config",
      "config.json",
      "--catalog",
      "catalog.json",
      "--questions",
    ]),
    { status: 0, stdout: "OK\n", stderr: "" },
  );
  assert.deepEqual(
    box.run(program, ["check", "--catalog", "catalog.json", "--questions"]),
    { status: 0, stdout: "OK\n", stderr: "" },
  );

  // Drift must fail before contacting a configured classifier.
  const server = await mockClassifier(t, () => ({ mode: "busy" }));
  await writeJson(join(box.dir, "classifier.json"), {
    classifier: { url: server.url, model: "example" },
  });
  await writeFile(join(box.dir, "catalog.json"), '{"stale":true}\n');
  const driftRes = await box.invoke([
    "check",
    "--config",
    "config.json",
    "--catalog",
    "catalog.json",
    "--questions",
    "--settings",
    "classifier.json",
  ]);
  assert.equal(driftRes.status, 1);
  assert.match(driftRes.stderr, /differs from a fresh build/);
  assert.equal(server.calls.length, 0);
});

test("worked examples in docs/for-package-authors.md pass check --questions at rank bar 1", async (t) => {
  const doc = await readFile(join(root, "docs/for-package-authors.md"), "utf8");
  // A block with a schema is a whole file, not one entry.
  const blocks = [...doc.matchAll(/^```json\n([\s\S]*?)^```$/gm)]
    .map((m) => JSON.parse(m[1] ?? "{}"))
    .filter((block) => !block.schema);
  assert.ok(
    blocks.length >= 2,
    "expected worked JSON examples in author guide",
  );
  const box = await setupCatalog(t, blocks);
  const res = box.run(program, [
    "check",
    "--config",
    "config.json",
    "--questions",
    "--rank-bar",
    "1",
  ]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "OK\n");
});

test("check --questions catches missing questions, name leakage, and displacement regressions", async (t) => {
  // Missing taskQuestions on an active entry fails with exit 1.
  const missingBox = await setupCatalog(t, [
    ...baseEntries,
    {
      id: "untested",
      kind: "cli",
      name: "Untested tool",
      description: "Performs work without task questions.",
    },
  ]);
  const missingRes = missingBox.run(program, [
    "check",
    "--config",
    "config.json",
    "--questions",
  ]);
  assert.equal(missingRes.status, 1);
  assert.equal(missingRes.stdout, "");
  assert.match(missingRes.stderr, /untested.*taskQuestions/i);

  // Name leakage fails with exit 1.
  const leakedBox = await setupCatalog(t, [
    ...baseEntries,
    {
      id: "leaked",
      kind: "cli",
      name: "Packet inspector",
      description: "Capture and decode network frames.",
      taskQuestions: ["Run packet inspector on local interface traffic"],
    },
  ]);
  const leakedRes = leakedBox.run(program, [
    "check",
    "--config",
    "config.json",
    "--questions",
  ]);
  assert.equal(leakedRes.status, 1);
  assert.match(leakedRes.stderr, /leaked.*entry name/i);

  // Displacement: adding a rival that steals rank 1 breaks --rank-bar 1 for archive.
  const displacedBox = await setupCatalog(t, [
    ...baseEntries,
    {
      id: "rival",
      kind: "cli",
      name: "Transcript search",
      description:
        "Search saved terminal transcripts for a finished command error.",
      aliases: ["search saved terminal transcripts", "finished command error"],
      taskQuestions: ["Inspect historical build output across sessions"],
    },
  ]);
  const displacedRes = displacedBox.run(program, [
    "check",
    "--config",
    "config.json",
    "--questions",
    "--rank-bar",
    "1",
  ]);
  assert.equal(displacedRes.status, 1);
  assert.match(displacedRes.stderr, /archive/);
  assert.match(displacedRes.stderr, /rival/);
});

test("check --questions honors settings rankBar, --rank-bar override, and flag validation", async (t) => {
  const entries = [
    ...baseEntries,
    {
      id: "rival",
      kind: "cli",
      name: "Transcript search",
      description:
        "Search saved terminal transcripts for a finished command error.",
      aliases: ["search saved terminal transcripts", "finished command error"],
      taskQuestions: ["Inspect terminal transcripts for build failures"],
    },
  ];
  const box = await setupCatalog(t, entries);

  // With rankBar: 1 in settings, archive is pushed to rank 2 -> fails.
  await writeJson(join(box.dir, "strict.json"), { rankBar: 1 });
  const strictRes = box.run(program, [
    "check",
    "--config",
    "config.json",
    "--questions",
    "--settings",
    "strict.json",
  ]);
  assert.equal(strictRes.status, 1);
  assert.match(strictRes.stderr, /archive/);

  // CLI --rank-bar 2 overrides settings rankBar: 1 -> passes.
  const overriddenRes = box.run(program, [
    "check",
    "--config",
    "config.json",
    "--questions",
    "--settings",
    "strict.json",
    "--rank-bar",
    "2",
  ]);
  assert.equal(overriddenRes.status, 0, overriddenRes.stderr);
  assert.equal(overriddenRes.stdout, "OK\n");

  // Invalid usage flags exit 2.
  for (const args of [
    ["check", "--config", "config.json", "--rank-bar", "1"],
    ["check", "--config", "config.json", "--settings", "strict.json"],
    ["check", "--catalog", "catalog.json", "--format", "json", "--questions"],
    ["check", "--config", "config.json", "--questions", "--rank-bar", "0"],
    ["check", "--config", "config.json", "--questions", "--rank-bar", "-2"],
    ["check", "--config", "config.json", "--questions", "--rank-bar", "abc"],
    ["check", "--config", "config.json", "--questions", "--rank-bar", "1.5"],
  ]) {
    const res = box.run(program, args);
    assert.equal(res.status, 2, JSON.stringify(args));
    assert.match(res.stderr, /^toolshed: /);
  }
});

test("check --questions uses configured classifier, rejects outages, and never leaks taskQuestions", async (t) => {
  const box = await setupCatalog(t, baseEntries);

  // Passing classifier run.
  const okServer = await mockClassifier(t, (query) => {
    if (query.includes("transcripts")) {
      return {
        mode: "rank",
        order: ["Archive output", "Job summary", "Live stream"],
      };
    }
    if (query.includes("running process")) {
      return {
        mode: "rank",
        order: ["Live stream", "Archive output", "Job summary"],
      };
    }
    return {
      mode: "rank",
      order: ["Job summary", "Archive output", "Live stream"],
    };
  });
  await writeJson(join(box.dir, "ok-classifier.json"), {
    classifier: { url: okServer.url, model: "example" },
    rankBar: 1,
  });

  // Plain check (without --questions) must not contact XDG classifier.
  await writeJson(join(box.env.XDG_CONFIG_HOME, "toolshed", "settings.json"), {
    classifier: { url: okServer.url, model: "example" },
  });
  const plainCheck = await box.invoke(["check", "--config", "config.json"]);
  assert.equal(plainCheck.status, 0);
  assert.equal(okServer.calls.length, 0);

  // check --questions contacts classifier once per task question and omits taskQuestions from cards.
  const passRun = await box.invoke([
    "check",
    "--config",
    "config.json",
    "--questions",
    "--settings",
    "ok-classifier.json",
  ]);
  assert.equal(passRun.status, 0, passRun.stderr);
  assert.equal(passRun.stdout, "OK\n");
  assert.equal(okServer.calls.length, 3);
  for (const call of okServer.calls) {
    assert.doesNotMatch(call.raw, /taskQuestions/);
    // The question asked is the state. No other text of a question goes along.
    const { state, questions } = JSON.parse(call.raw);
    const options = JSON.stringify(questions);
    for (const other of okServer.calls)
      assert.ok(!options.includes(JSON.parse(other.raw).state.request));
    assert.ok(state.request);
  }

  // Unavailable configured classifier fails with status 2 (does not silently fall back).
  const busyServer = await mockClassifier(t, () => ({ mode: "busy" }));
  await writeJson(join(box.dir, "busy.json"), {
    classifier: { url: busyServer.url, model: "example" },
  });
  const busyRun = await box.invoke([
    "check",
    "--config",
    "config.json",
    "--questions",
    "--settings",
    "busy.json",
  ]);
  assert.equal(busyRun.status, 2);
  assert.match(busyRun.stderr, /classifier/i);
});

test("check --questions passes on a mixed catalog containing one entry from every adapter kind", async (t) => {
  const box = await sandbox(t);
  await writeJson(join(box.dir, "declarations.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      {
        id: "archive",
        kind: "cli",
        name: "Archive output",
        description: "Find text inside saved terminal transcripts.",
        aliases: ["saved terminal log"],
        taskQuestions: ["Search saved terminal transcripts for an error line"],
      },
    ],
  });
  await writeJson(join(box.dir, "repo.json"), {
    name: "word-box",
    commands: [
      {
        name: "word-tally",
        does: "Count distinct words in plain text files",
        taskQuestions: ["Count distinct words in a plain text file"],
      },
    ],
  });
  await writeJson(join(box.dir, "native.json"), {
    tools: [
      {
        name: "page-fetch",
        description: "Download readable HTML from a public website URL",
        taskQuestions: ["Download readable HTML from a public website link"],
      },
    ],
  });
  await writeJson(join(box.dir, "mcp.json"), {
    tools: [
      {
        name: "meeting-notes",
        description: "Browse recorded audio transcripts and speaker notes",
        taskQuestions: ["Browse recorded audio transcripts from a call"],
      },
    ],
  });
  await writeConfig(box.dir, [
    { id: "decl", adapter: "declarations", file: "declarations.json" },
    { id: "repo", adapter: "repo-commands", file: "repo.json" },
    { id: "native", adapter: "native-tools", file: "native.json" },
    { id: "mcp", adapter: "mcp-tools", file: "mcp.json" },
  ]);

  const checkRes = box.run(program, [
    "check",
    "--config",
    "config.json",
    "--questions",
    "--rank-bar",
    "1",
  ]);
  assert.equal(checkRes.status, 0, checkRes.stderr);
  assert.equal(checkRes.stdout, "OK\n");
});

test("check --questions asks the classifier what find asks for the same words", async (t) => {
  const question = "dig up what a build printed yesterday";
  const { box, server, check } = await judge(t, question, {
    "Archive output": 0.9,
  });
  const result = await check();
  assert.equal(result.status, 0, result.stderr);
  await box.invoke([
    "find",
    "--catalog",
    "catalog.json",
    "--settings",
    "judge.json",
    question,
  ]);
  const asked = server.calls.map(({ raw }) => raw);
  assert.equal(asked.length, 4);
  assert.ok(asked.slice(0, 3).includes(asked[3] ?? ""), asked[3]);
});

test("check --questions passes a tool that the classifier passes over when find adds it as the best keyword match", async (t) => {
  // The words are the archive tool's own, and the classifier scores only another tool.
  const { check } = await judge(t, "saved terminal transcripts", {
    "Live stream": 0.9,
  });
  const usual = await check();
  assert.equal(usual.status, 0, usual.stderr);
  const first = await check({}, "--rank-bar", "1");
  assert.equal(first.status, 1);
  assert.match(first.stderr, /"archive".*ranked #2 .*top results: live\n/);
});

test("check --questions fails a question for which find says that no tool fits, however well the words match", async (t) => {
  const { check } = await judge(t, "saved terminal transcripts", {});
  const result = await check({}, "--rank-bar", "1");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /"archive".*did not appear in the results/);
});

test("check --questions fails a tool that find would not show, whatever its rank", async (t) => {
  const { check } = await judge(t, "dig up what a build printed yesterday", {
    "Live stream": 0.9,
    "Archive output": 0.01,
  });
  const weak = await check();
  assert.equal(weak.status, 1);
  assert.match(weak.stderr, /"archive".*did not appear in the results/);
  assert.equal((await check({ findMinScore: 0, findMinShare: 0 })).status, 0);
  const cut = await check({
    findMinScore: 0,
    findMinShare: 0,
    resultLimit: 1,
  });
  assert.equal(cut.status, 1);
  assert.match(cut.stderr, /"archive".*did not appear in the results/);
});
