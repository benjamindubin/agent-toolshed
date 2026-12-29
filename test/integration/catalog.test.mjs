import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  cp,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";

/** @typedef {import("../../lib/schema.mjs").Catalog} Catalog */
const program = join(root, "bin/toolshed");
const fixtureSources = [
  ...["text-box", "table-box", "image-box"].map((id) => ({
    id,
    adapter: "repo-commands",
    file: `input/repositories/${id}/repo.json`,
  })),
  {
    id: "pages",
    adapter: "native-tools",
    file: "input/native.json",
    owner: "document team",
  },
  {
    id: "line-service",
    adapter: "mcp-tools",
    file: "input/mcp.json",
    account: "reader",
    observedAt: "2025-01-01",
    context: "sample environment",
  },
  {
    id: "line-service",
    adapter: "mcp-tools",
    file: "input/mcp.json",
    account: "editor",
    placement: "sample",
  },
  { id: "reports", adapter: "declarations", file: "input/declarations.json" },
];
const build = ["build", "--config", "config.json"];

/** @param {import("node:test").TestContext} test */
async function fixture(test) {
  const box = await sandbox(test);
  await cp(join(root, "test/fixtures"), join(box.dir, "input"), {
    recursive: true,
  });
  await writeConfig(box.dir, fixtureSources);
  return box;
}

test("three fixture repositories and three other adapters yield deterministic views with full evidence", async (test) => {
  const box = await fixture(test);
  const result = box.run(program, build);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(box.run(program, build), result);
  await writeConfig(
    box.dir,
    [...fixtureSources].reverse().concat(fixtureSources),
  );
  assert.deepEqual(box.run(program, build), result);
  const data = /** @type {Catalog} */ (JSON.parse(result.stdout));
  assert.equal(data.sources.length, 7);
  assert.equal(data.entries.length, 10);
  assert.deepEqual(
    new Set(data.entries.map((entry) => entry.kind)),
    new Set(["mcp", "native", "cli", "workflow", "skill", "agent"]),
  );
  for (const source of data.sources) {
    assert.equal(
      source.sha256,
      createHash("sha256")
        .update(await readFile(join(box.dir, source.file)))
        .digest("hex"),
    );
  }
  const lineTools = data.entries.filter((entry) => entry.name === "line-count");
  assert.deepEqual(
    lineTools.map((entry) => [
      entry.source.id,
      entry.source.account,
      entry.source.placement,
    ]),
    [
      ["line-service", "editor", "sample"],
      ["line-service", "reader", null],
      ["text-box", null, null],
    ],
  );
  const [editor, reader, cli] = lineTools;
  assert.ok(editor && reader && cli);
  assert.equal(editor.declared, null);
  assert.deepEqual(reader.observations, [
    {
      basis: "mcp-tools-list",
      facet: "exposed",
      value: true,
      origin: "MCP tools/list snapshot",
      reference: null,
      observedAt: "2025-01-01",
      context: "sample environment",
    },
  ]);
  assert.equal(reader.metadata?.origin, "mcp-server");
  assert.deepEqual(reader.metadata?.inputSchema, { type: "object" });
  assert.deepEqual(reader.metadata?.outputSchema, { type: "object" });
  assert.deepEqual(reader.metadata?.annotations, {
    readOnlyHint: true,
    extension: "unverified",
  });
  assert.equal(cli.declared, true);
  assert.equal(cli.lifecycle, null);
  assert.deepEqual(cli.observations, []);
  assert.equal(cli.runtime.heavy, null);
  assert.equal(
    data.sources.find((row) => row.id === "text-box")?.manifestVersion,
    "1.0.0",
  );
  assert.equal(
    data.sources.find((row) => row.id === "line-service")?.nextCursor,
    "next-page",
  );
  const workflow = data.entries.find((row) => row.id === "weekly-summary");
  assert.deepEqual(
    workflow?.observations.map((obs) => [obs.facet, obs.value]),
    [
      ["verified", true],
      ["verified", false],
      ["assigned", false],
      ["installed", null],
    ],
  );
  assert.deepEqual(workflow?.runtime, {
    starts_processes: false,
    heavy: false,
    launch: "none",
    owner: "batch team",
  });
  assert.equal(
    data.entries.find((row) => row.kind === "agent")?.runtime.launch,
    false,
  );
  assert.deepEqual(
    new Set(data.entries.map((row) => row.lifecycle)),
    new Set([null, "active", "retired", "disabled", "placeholder"]),
  );
  const md = box.run(program, [...build, "--format", "markdown"]);
  assert.equal(md.status, 0, md.stderr);
  assert.match(md.stdout, /MCP exposure describes a saved snapshot/);
  const blocks = [...md.stdout.matchAll(/^```json\n([\s\S]*?)^```$/gm)].map(
    (match) => JSON.parse(match[1] ?? ""),
  );
  assert.deepEqual(blocks, [...data.sources, ...data.entries]);
});

test("find, exact show, and sources keep scopes and give a distinct no-match result", async (test) => {
  const box = await fixture(test);
  assert.equal(
    box.run(program, [...build, "--output", "catalog.json"]).status,
    0,
  );
  const cmd = (/** @type {string} */ name, /** @type {string[]} */ ...args) =>
    box.run(program, [name, "--catalog", "catalog.json", ...args]);
  const summary = "weekly-summary: https://example.invalid/workflow\n";
  for (const job of ["DIGEST", "weekly, reporting, unrelated", "weekly report"])
    assert.ok(cmd("find", job).stdout.startsWith(summary), job);
  assert.equal(cmd("show", "--source", "other", "weekly-summary").status, 1);
  assert.equal(cmd("show", "--source", "reports", "weekly-summary").status, 0);
  // The same ID stands in three scopes, and find prints each of them.
  assert.equal(
    cmd("find", "line-count").stdout,
    "line-count: line-count\n".repeat(3),
  );
  assert.equal(
    JSON.parse(cmd("show", "--placement", "sample", "line-count").stdout).source
      .placement,
    "sample",
  );
  assert.deepEqual(cmd("find", "no-such-item"), {
    status: 1,
    stdout: "",
    stderr: "toolshed: Keyword search.\n",
  });
  assert.deepEqual(cmd("show", "no-such-item"), {
    status: 1,
    stdout: "null\n",
    stderr: "",
  });
  assert.match(cmd("show", "line-count").stderr, /ambiguous.*--account/);
  const shown = cmd("show", "--account", "reader", "line-count");
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(JSON.parse(shown.stdout).source.account, "reader");
  assert.equal(
    JSON.parse(cmd("show", "--account=", "--placement=", "line-count").stdout)
      .source.id,
    "text-box",
  );
  const matchingSources = cmd("sources", "--source", "line-service");
  assert.equal(matchingSources.status, 0, matchingSources.stderr);
  assert.equal(JSON.parse(matchingSources.stdout).length, 2);
  assert.deepEqual(cmd("sources", "--account", "unlisted"), {
    status: 1,
    stdout: "[]\n",
    stderr: "",
  });
  await writeConfig(box.dir, []);
  assert.equal(
    box.run(program, [...build, "--output", "empty.json"]).status,
    0,
  );
  assert.deepEqual(box.run(program, ["sources", "--catalog", "empty.json"]), {
    status: 0,
    stdout: "[]\n",
    stderr: "",
  });
  assert.deepEqual(cmd("sources", "--source", "line-service", "--account="), {
    status: 1,
    stdout: "[]\n",
    stderr: "",
  });
  assert.equal(
    JSON.parse(cmd("show", "old guide").stdout).entry.lifecycle,
    "retired",
  );
  for (const args of [
    ["find", "--catalog", "missing.json", "line"],
    ["find", "--catalog", "missing.json", " "],
    ["find", "line"],
    ["show", "--catalog", "missing.json", "one", "two"],
    ["find", "--catalog", "missing.json", "--unknown", "value", "line"],
    ["find", "--catalog", "first", "--catalog", "second", "line"],
    ["build", "--config", "config.json", "--format", "csv"],
    ["check", "--config", "config.json", "--format", "json"],
  ]) {
    const invalid = box.run(program, args);
    assert.equal(invalid.status, 2, JSON.stringify(args));
    assert.equal(invalid.stdout, "");
    assert.match(invalid.stderr, /^toolshed: /);
  }
  const { version } = JSON.parse(
    await readFile(join(root, "package.json"), "utf8"),
  );
  assert.equal(box.run(program, ["--version"]).stdout, `${version}\n`);
});

test("query commands reject duplicate identities and dangling source tuples in saved catalogs", async (test) => {
  const box = await fixture(test);
  const result = box.run(program, build);
  assert.equal(result.status, 0, result.stderr);
  const data = /** @type {Catalog} */ (JSON.parse(result.stdout));
  const source = data.sources[0];
  const entry = data.entries[0];
  assert.ok(source && entry);
  const cases = [
    {
      data: { ...data, sources: [...data.sources, source] },
      diagnostic: /duplicate source identity/,
    },
    {
      data: { ...data, entries: [...data.entries, entry] },
      diagnostic: /duplicate entry identity/,
    },
    {
      data: {
        ...data,
        entries: [
          { ...entry, source: { ...entry.source, account: "unknown" } },
        ],
      },
      diagnostic: /entry .*references a missing source/,
    },
  ];
  for (const { data, diagnostic } of cases) {
    await writeJson(join(box.dir, "catalog.json"), data);
    for (const [command, ...args] of [
      ["sources"],
      ["find", "line-count"],
      ["show", entry.id],
    ]) {
      assert.ok(command);
      const result = box.run(program, [
        command,
        "--catalog",
        "catalog.json",
        ...args,
      ]);
      assert.equal(
        result.status,
        2,
        `${command}: expected ${diagnostic}, got ${result.stderr}`,
      );
      assert.equal(result.stdout, "");
      assert.match(result.stderr, diagnostic);
    }
  }
});

test("query commands read a saved catalog written before entries carried sandbox_reach", async (test) => {
  const box = await fixture(test);
  const result = box.run(program, build);
  assert.equal(result.status, 0, result.stderr);
  const data = /** @type {Catalog} */ (JSON.parse(result.stdout));
  const entry = data.entries[0];
  assert.ok(entry);
  const older = {
    ...data,
    entries: data.entries.map(({ sandbox_reach: _omitted, ...rest }) => rest),
  };
  await writeJson(join(box.dir, "catalog.json"), older);
  for (const [command, ...args] of [
    ["sources"],
    ["find", "line-count"],
    ["show", entry.id],
  ]) {
    assert.ok(command);
    const query = box.run(program, [
      command,
      "--catalog",
      "catalog.json",
      ...args,
    ]);
    assert.equal(query.status, 0, `${command}: ${query.stderr}`);
  }
});

test("check detects edited output and byte-level source drift without blocking queries", async (test) => {
  const box = await fixture(test);
  const file = join(box.dir, "catalog.json");
  await writeFile(file, "prior bytes\n");
  const prior = await stat(file);
  await writeFile(join(box.dir, "input/native.json"), "{invalid JSON");
  const rejected = box.run(program, [...build, "--output", "catalog.json"]);
  assert.equal(rejected.status, 2);
  assert.match(rejected.stderr, /native\.json.*invalid UTF-8 JSON/);
  assert.equal(await readFile(file, "utf8"), "prior bytes\n");
  assert.equal((await stat(file)).ino, prior.ino);
  await cp(
    join(root, "test/fixtures/native.json"),
    join(box.dir, "input/native.json"),
  );
  const result = box.run(program, build);
  assert.deepEqual(box.run(program, [...build, "--output", "catalog.json"]), {
    status: 0,
    stdout: "",
    stderr: "",
  });
  assert.notEqual((await stat(file)).ino, prior.ino);
  assert.equal(await readFile(file, "utf8"), result.stdout);
  const check = [
    "check",
    "--config",
    "config.json",
    "--catalog",
    "catalog.json",
  ];
  assert.deepEqual(box.run(program, check), {
    status: 0,
    stdout: "OK\n",
    stderr: "",
  });
  await writeFile(
    file,
    result.stdout.replace("Index page headings", "Edited description"),
  );
  assert.match(
    box.run(program, check).stderr,
    /differs from a fresh build.*Regenerate/,
  );
  assert.equal(box.run(program, check).status, 1);
  assert.equal(
    box.run(program, ["find", "--catalog", "catalog.json", "edited"]).status,
    0,
  );
  await writeFile(file, result.stdout);
  const input = join(box.dir, "input/native.json");
  await writeFile(input, `${await readFile(input, "utf8")}\n`);
  assert.equal(box.run(program, check).status, 1);
  assert.equal(
    box.run(program, ["check", "--config", "config.json"]).stdout,
    "OK\n",
  );
  assert.equal(
    box.run(program, [
      ...build,
      "--format",
      "markdown",
      "--output",
      "catalog.md",
    ]).status,
    0,
  );
  assert.equal(
    box.run(program, [
      "check",
      "--config",
      "config.json",
      "--catalog",
      "catalog.md",
      "--format",
      "markdown",
    ]).status,
    0,
  );
  await symlink(join(box.dir, "input"), join(box.dir, "alias"));
  const original = await readFile(input, "utf8");
  assert.match(
    box.run(program, [...build, "--output", "alias/native.json"]).stderr,
    /output must not replace an input/,
  );
  assert.equal(await readFile(input, "utf8"), original);
  await link(input, join(box.dir, "same-file.json"));
  assert.match(
    box.run(program, [...build, "--output", "same-file.json"]).stderr,
    /output must not replace an input/,
  );
  assert.equal(
    await readFile(join(box.dir, "same-file.json"), "utf8"),
    original,
  );
  // A link at the destination is replaced, and the file it names stays as it is.
  const linked = join(box.dir, "linked-file");
  await writeFile(linked, "user data");
  await symlink(linked, join(box.dir, "link-output"));
  assert.equal(
    box.run(program, [...build, "--output", "link-output"]).status,
    0,
  );
  assert.equal(await readFile(linked, "utf8"), "user data");
  assert.ok(!(await lstat(join(box.dir, "link-output"))).isSymbolicLink());
  const directory = join(box.dir, "directory-output");
  await mkdir(directory);
  await writeFile(join(directory, "keep"), "user data");
  const badOutput = box.run(program, [
    ...build,
    "--output",
    "directory-output",
  ]);
  assert.equal(badOutput.status, 2);
  assert.match(badOutput.stderr, /output.*directory-output/);
  assert.equal(await readFile(join(directory, "keep"), "utf8"), "user data");
  assert.ok(
    (await readdir(box.dir)).every((file) => !file.startsWith(".toolshed-")),
  );
});

test("config and adapter errors name the bad source or field and reject identity conflicts", async (test) => {
  const box = await sandbox(test);
  /** @type {unknown[]} */
  const sources = [
    { id: "same", adapter: "declarations", file: "entries.json" },
  ];
  await writeConfig(box.dir, sources);
  assert.match(box.run(program, build).stderr, /same.*entries\.json.*ENOENT/);
  /** @param {unknown[]} entries */
  const declarations = (entries) =>
    writeJson(join(box.dir, "entries.json"), {
      schema: "toolshed.declarations.v1",
      entries,
    });
  await declarations([
    { kind: "cli", name: "same", id: "stable", lifecycle: "disabled" },
    { kind: "cli", name: "changed", id: "stable" },
  ]);
  assert.match(
    box.run(program, build).stderr,
    /conflicting identity.*stable.*first defined.*row 1/,
  );
  const entry = {
    kind: "cli",
    name: "same",
    id: "stable",
    lifecycle: "disabled",
  };
  await declarations([entry, entry]);
  assert.equal(JSON.parse(box.run(program, build).stdout).entries.length, 1);
  await declarations([
    {
      ...entry,
      observations: [{ facet: "verified", value: "yes", origin: "notes" }],
    },
  ]);
  assert.match(
    box.run(program, build).stderr,
    /observations\[0\]\.value.*boolean/,
  );
  await declarations([entry]);
  await writeConfig(box.dir, [
    ...sources,
    {
      id: "same",
      adapter: "declarations",
      file: "entries.json",
      owner: "one team",
    },
  ]);
  assert.match(
    box.run(program, build).stderr,
    /sources\[1\].*conflicting identity.*sources\[0\]/,
  );
  await writeConfig(box.dir, [
    { id: "unknown", adapter: "guess", file: "entries.json" },
  ]);
  assert.match(
    box.run(program, build).stderr,
    /adapter: expected declarations or repo-commands or mcp-tools or native-tools/,
  );
  await writeConfig(box.dir, [
    {
      id: "unknown",
      adapter: "declarations",
      file: "entries.json",
      credentials: {},
    },
  ]);
  assert.match(box.run(program, build).stderr, /unknown field "credentials"/);
  await writeConfig(box.dir, [
    { id: "snap", adapter: "mcp-tools", file: "entries.json" },
  ]);
  await writeJson(join(box.dir, "entries.json"), [
    { name: "example", annotations: { readOnlyHint: "yes" } },
  ]);
  assert.match(box.run(program, build).stderr, /readOnlyHint.*boolean/);
  await writeJson(join(box.dir, "entries.json"), {
    tools: [{ name: "example", inputSchema: [] }],
  });
  assert.match(box.run(program, build).stderr, /inputSchema.*object/);
  await writeJson(join(box.dir, "entries.json"), {
    jsonrpc: "2.0",
    id: 2,
    result: { tools: [] },
    error: {},
  });
  assert.match(
    box.run(program, build).stderr,
    /expected a successful JSON-RPC/,
  );
  await writeJson(join(box.dir, "entries.json"), [
    {
      name: "example",
      annotations: { readOnlyHint: false },
      unknown: "not copied",
    },
  ]);
  assert.equal(
    JSON.parse(box.run(program, build).stdout).entries[0].metadata.annotations
      .readOnlyHint,
    false,
  );
  assert.doesNotMatch(box.run(program, build).stdout, /not copied/);
  await writeConfig(box.dir, [
    { id: "snap", adapter: "native-tools", file: "entries.json" },
  ]);
  assert.equal(
    JSON.parse(box.run(program, build).stdout).entries[0].kind,
    "native",
  );
});

test("markup and control characters stay data in JSON, Markdown, and diagnostics", async (test) => {
  const box = await sandbox(test);
  const name =
    "<img src=x> [outside](https://example.invalid) \u001b[31m \u009d \u202e";
  const id = "row\u000a### not a heading";
  const description =
    "```\n# not a heading\n<script>alert(0)</script>\u0007\u2028";
  await writeConfig(box.dir, [
    { id: name, adapter: "declarations", file: "entries.json" },
  ]);
  await writeJson(join(box.dir, "entries.json"), {
    schema: "toolshed.declarations.v1",
    entries: [{ kind: "cli", name, id, description }],
  });
  const machine = box.run(program, build);
  const controls = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
  assert.doesNotMatch(machine.stdout.replaceAll("\n", ""), controls);
  const parsed = JSON.parse(machine.stdout);
  // Compare test data only. The assertion never renders the literal script tag.
  assert.equal(parsed.entries[0].description, description); // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  assert.equal(parsed.entries[0].id, id);
  const human = box.run(program, [...build, "--format", "markdown"]);
  assert.doesNotMatch(human.stdout.replaceAll("\n", ""), controls);
  for (const heading of human.stdout.match(/^### .*$/gm) ?? []) {
    assert.doesNotMatch(heading, /<|\[|https:|\x60/u);
  }
  assert.equal((human.stdout.match(/^```$/gm) ?? []).length, 2);
  await writeJson(join(box.dir, "entries.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      { kind: "cli", name, id },
      { kind: "native", name, id },
    ],
  });
  const failure = box.run(program, build);
  assert.equal(failure.status, 2);
  assert.equal(failure.stderr.split("\n").length, 2);
  assert.doesNotMatch(failure.stderr.replaceAll("\n", ""), controls);
});

test("ambient registry, HOME, XDG, PATH, and endpoint or command references do not affect the build", async (test) => {
  const box = await fixture(test);
  await writeJson(join(box.dir, "input/repositories/text-box/repo.json"), {
    commands: [{ name: "example-command", does: "Count lines" }],
  });
  const preload = join(root, "test/fixtures/offline-probe.mjs");
  const clean = box.run(process.execPath, [
    "--import",
    preload,
    program,
    ...build,
  ]);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /https:\/\/example\.invalid\/workflow/);
  const dirtyHome = join(box.dir, "other-home");
  const dirtyBin = join(dirtyHome, "bin");
  await mkdir(dirtyBin, { recursive: true });
  const marker = join(box.dir, "executed");
  const env = {
    HOME: dirtyHome,
    XDG_CONFIG_HOME: join(dirtyHome, "config"),
    XDG_STATE_HOME: join(dirtyHome, "state"),
    XDG_DATA_HOME: join(dirtyHome, "data"),
    XDG_CACHE_HOME: join(dirtyHome, "cache"),
    PATH: dirtyBin,
    TOOL_REGISTRY: join(dirtyHome, "config", "tool-registry.json"),
  };
  await writeJson(env.TOOL_REGISTRY, {
    tools: [{ name: "example-command", description: "unrelated live entry" }],
  });
  await writeJson(join(env.XDG_CONFIG_HOME, "toolshed", "config.json"), {
    schema: "not this fixture",
  });
  await writeFile(
    join(dirtyBin, "example-command"),
    '#!/bin/sh\nprintf executed > "$PROBE_MARKER"\n',
    { mode: 0o700 },
  );
  assert.deepEqual(
    box.run(process.execPath, ["--import", preload, program, ...build], {
      ...env,
      PROBE_MARKER: marker,
    }),
    clean,
  );
  await assert.rejects(stat(marker), { code: "ENOENT" });
  await writeConfig(box.dir, [
    { id: "absent", adapter: "repo-commands", file: "absent.json" },
  ]);
  const error = box.run(program, build);
  assert.equal(error.status, 2);
  assert.deepEqual(
    box.run(process.execPath, ["--import", preload, program, ...build], env),
    error,
  );
  await writeFile(
    join(box.dir, "source.mjs"),
    'import {writeFileSync} from "node:fs";\nwriteFileSync(process.env.PROBE_MARKER, "executed");\n',
  );
  await writeConfig(box.dir, [
    { id: "script", adapter: "declarations", file: "source.mjs" },
  ]);
  const rejected = box.run(
    process.execPath,
    ["--import", preload, program, ...build],
    { ...env, PROBE_MARKER: marker },
  );
  assert.equal(rejected.status, 2);
  assert.match(rejected.stderr, /source\.mjs.*invalid UTF-8 JSON/);
  await assert.rejects(stat(marker), { code: "ENOENT" });
});

test("a config or a catalog that declares groups is refused as an unknown field", async (test) => {
  const box = await sandbox(test);
  const groups = [{ name: "text", description: "Read text." }];
  await writeJson(join(box.dir, "grouped.json"), {
    schema: "toolshed.config.v1",
    sources: [],
    groups,
  });
  await writeJson(join(box.dir, "catalog.json"), {
    schema: "toolshed.catalog.v1",
    sources: [],
    entries: [],
    groups,
  });
  for (const args of [
    ["check", "--config", "grouped.json"],
    ["find", "--catalog", "catalog.json", "read text"],
  ]) {
    const result = box.run(program, args);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /: unknown field "groups"\n$/);
  }
});
