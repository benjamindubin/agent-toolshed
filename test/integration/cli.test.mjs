import assert from "node:assert/strict";
import { join } from "node:path";
import { Writable } from "node:stream";
import { test } from "node:test";
import { setImmediate } from "node:timers";
import { main } from "../../lib/cli.mjs";
import { root, sandbox, writeConfig } from "../helpers/cli.mjs";

const program = join(root, "bin/toolshed");

test("stdout write failure takes precedence over a find no-match status", async (test) => {
  const box = await sandbox(test);
  await writeConfig(box.dir, []);
  const built = box.run(program, [
    "build",
    "--config",
    "config.json",
    "--output",
    "catalog.json",
  ]);
  assert.equal(built.status, 0, built.stderr);
  const preload = join(root, "test/fixtures/fail-output.mjs");
  const result = box.run(process.execPath, [
    "--import",
    preload,
    program,
    "find",
    "--catalog",
    "catalog.json",
    "no-match",
  ]);
  assert.deepEqual(result, {
    status: 2,
    stdout: "",
    stderr: "toolshed: Simulated output failure\n",
  });
  for (const [args, status, stderr] of /** @type {const} */ ([
    [["--help"], 0, ""],
    [
      ["find", "--catalog", "catalog.json", "no-match"],
      1,
      "toolshed: No tools in the selected scope.\n",
    ],
  ])) {
    assert.deepEqual(
      box.run(process.execPath, ["--import", preload, program, ...args], {
        FAIL_CODE: "EPIPE",
      }),
      { status, stdout: "", stderr },
    );
  }
});

test("failure to write a drift diagnostic overrides the drift status", async (test) => {
  const box = await sandbox(test);
  await writeConfig(box.dir, []);
  const preload = join(root, "test/fixtures/fail-output.mjs");
  // A config is a readable file but cannot be the expected catalog.
  assert.deepEqual(
    box.run(
      process.execPath,
      [
        "--import",
        preload,
        program,
        "check",
        "--config",
        "config.json",
        "--catalog",
        "config.json",
      ],
      { FAIL_STREAM: "stderr" },
    ),
    { status: 2, stdout: "", stderr: "" },
  );
});

test("repeated main calls await writes and keep their statuses and listeners separate", async (test) => {
  const box = await sandbox(test);
  await writeConfig(box.dir, []);
  const config = ["--config", join(box.dir, "config.json")];
  const file = join(box.dir, "catalog.json");
  /** @type {string[]} */
  const written = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      setImmediate(() => {
        written.push(String(chunk));
        callback();
      });
    },
  });
  const stdio = { stdout: stream, stderr: stream };
  const callerListener = () => {};
  stream.on("error", callerListener);
  const priorStatus = process.exitCode;
  const cases = /** @type {const} */ ([
    [["build", ...config, "--output", file], 0, undefined],
    [
      ["find", "--catalog", file, "unlisted"],
      1,
      /^toolshed: No tools in the selected scope\.\n$/,
    ],
    [["check", ...config], 0, /^OK\n$/],
    [["build"], 2, /^toolshed: --config FILE is required\n$/],
    [["--version"], 0, /^\d+\.\d+\.\d+\n$/],
  ]);
  for (const [args, status, output] of cases) {
    assert.equal(await main([...args], stdio), status);
    assert.equal(process.exitCode, priorStatus);
    assert.deepEqual(stream.listeners("error"), [callerListener]);
    assert.equal(stream.listenerCount("close"), 0);
    if (output) assert.match(written.join(""), output);
    else assert.deepEqual(written, []);
    written.length = 0;
  }
  const broken = new Writable({
    write(_chunk, _encoding, callback) {
      setImmediate(callback, new Error("failed sink"));
    },
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(await main(["--help"], { ...stdio, stdout: broken }), 2);
    assert.equal(written.pop(), "toolshed: failed sink\n");
    assert.equal(broken.listenerCount("error"), 0);
    assert.equal(broken.listenerCount("close"), 0);
  }
});

test("global help lists the commands and points to command help", async (test) => {
  const box = await sandbox(test);
  for (const args of [[], ["--help"]]) {
    const result = box.run(program, args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /^Usage: toolshed <command> \[options\]$/m);
    for (const command of ["build", "check", "find", "show", "sources"]) {
      assert.match(result.stdout, new RegExp(`^  ${command} +\\S`, "m"));
    }
    assert.match(result.stdout, /toolshed <command> --help/);
  }
});

test("each subcommand shows its own usage and explains empty scope filters where accepted", async (test) => {
  const box = await sandbox(test);
  const hint =
    /Use --account= or --placement= to match an omitted scope label\./;
  const cases = [
    ["build", "--config FILE", "--output FILE"],
    ["check", "--config FILE", "--catalog FILE"],
    ["find", "[--catalog FILE]", "JOB..."],
    ["show", "[--catalog FILE]", " ID"],
    ["sources", "[--catalog FILE]", "--source ID"],
  ];
  for (const [command, required, argument] of cases) {
    assert.ok(command && required && argument);
    const result = box.run(program, [command, "--help"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    const usage = result.stdout.split("\n")[0] ?? "";
    assert.ok(
      usage.startsWith(`Usage: toolshed ${command} ${required}`),
      usage,
    );
    assert.ok(usage.includes(argument), usage);
    if (["show", "sources"].includes(command)) {
      assert.ok(usage.includes("--account LABEL"), usage);
      assert.match(result.stdout, hint);
    } else {
      assert.doesNotMatch(result.stdout, hint);
    }
    if (command === "check") {
      assert.match(
        result.stdout,
        /^ {7}toolshed check --catalog FILE --questions/m,
      );
    }
  }
});

test("find is the one search: there is no search command", async (test) => {
  const box = await sandbox(test);
  const result = box.run(program, ["search", "words"]);
  assert.deepEqual(result, {
    status: 2,
    stdout: "",
    stderr: 'toolshed: unknown command "search". See toolshed --help.\n',
  });
  assert.doesNotMatch(box.run(program, ["--help"]).stdout, /^ {2}search /m);
});
