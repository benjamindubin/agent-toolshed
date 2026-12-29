import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";

const cli = join(root, "bin/toolshed");

/** @param {string} dir */
async function buildSampleCatalog(dir) {
  await writeJson(join(dir, "declarations.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      {
        id: "file-read",
        kind: "native",
        name: "file-read",
        description: "Read a workspace file",
        interface: "Pi: read; Other: Read",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "local-program",
            status: "granted",
            packages: ["tool-base"],
          },
        ],
      },
      {
        id: "file-edit",
        kind: "native",
        name: "file-edit",
        description: "Edit a workspace file",
        interface: "Pi: edit; Other: Edit",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "local-program",
            status: "granted",
            packages: ["tool-base"],
          },
        ],
      },
      {
        id: "file-write",
        kind: "native",
        name: "file-write",
        description: "Write a workspace file",
        interface: "Pi: write; Other: Write",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "local-program",
            status: "granted",
            packages: ["tool-base"],
          },
        ],
      },
      {
        id: "shell-cmd",
        kind: "native",
        name: "shell-cmd",
        description: "Run shell commands",
        interface: "Pi: bash, with an optional timeout",
        sandbox_reach: [
          {
            operations: ["bash"],
            route: "local-program",
            status: "granted",
            packages: ["run-workspace"],
          },
          {
            operations: ["shell_list", "shell_cancel"],
            route: "local-program",
            status: "planned",
            packages: [],
          },
        ],
      },
      {
        id: "web-search",
        kind: "native",
        name: "web-search",
        description: "Search public web pages",
        interface: "WebSearch",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "local-program",
            status: "granted",
            packages: ["public-web"],
          },
        ],
      },
      {
        id: "agent-msg",
        kind: "native",
        name: "agent-msg",
        description: "Send direct session messages",
        interface:
          "Pi: messaging_list, messaging_send, and messaging_lookup tools",
        sandbox_reach: [
          {
            operations: ["messaging_list", "messaging_send"],
            route: "local-program",
            status: "granted",
            packages: ["parent-messaging"],
          },
          {
            operations: ["messaging_lookup"],
            route: "owner-only",
            status: "owner-only",
            packages: [],
          },
        ],
      },
      {
        id: "local-model-api",
        kind: "native",
        name: "local-model-api",
        description: "Run local classifier calls",
        interface: "Host native classifier models through models.classify()",
        sandbox_reach: [
          {
            operations: ["classify"],
            route: "brokered-service",
            status: "package-ready",
            packages: ["local-classifier"],
          },
        ],
      },
      {
        id: "mail-cli",
        kind: "cli",
        name: "mail-cli",
        description: "Read and send mail",
        owner: "mail-pkg",
        interface: "Shell: mail-tool list",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "owner-account-only",
            status: "owner-account-only",
            packages: [],
          },
        ],
      },
      {
        id: "mail-scoped-cli",
        kind: "cli",
        name: "mail-scoped-cli",
        description: "Read scoped owner mail",
        owner: "mail-scoped-pkg",
        interface: "Shell: mail-scoped list",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "owner-account-only",
            status: "owner-account-only",
            packages: ["owner-mail"],
          },
        ],
      },
      {
        id: "owner-vault",
        kind: "cli",
        name: "owner-vault",
        description: "Manage owner vault secrets",
        owner: "vault-pkg",
        interface: "Shell: vault-tool open",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "owner-only",
            status: "owner-only",
            packages: [],
          },
        ],
      },
      {
        id: "retired-tool",
        kind: "cli",
        name: "retired-tool",
        description: "Retired workspace tool",
        lifecycle: "retired",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "local-program",
            status: "granted",
            packages: ["run-workspace"],
          },
        ],
      },
      {
        id: "disabled-tool",
        kind: "cli",
        name: "disabled-tool",
        description: "Disabled workspace tool",
        lifecycle: "disabled",
        sandbox_reach: [
          {
            operations: ["all"],
            route: "local-program",
            status: "granted",
            packages: ["run-workspace"],
          },
        ],
      },
      {
        id: "unreached-tool",
        kind: "cli",
        name: "unreached-tool",
        description: "Tool with no sandbox reach",
      },
      {
        id: "diff-checker",
        kind: "cli",
        name: "diff-checker",
        description: "Run deterministic diff checks",
        owner: "gate-mirror",
        interface: "Shell: diff-gate check --deterministic-only",
        sandbox_reach: [
          {
            operations: ["check", "check --verbose", "check --dir"],
            route: "local-program",
            status: "granted",
            packages: ["design-bundle"],
          },
          {
            operations: ["publish"],
            route: "owner-only",
            status: "owner-only",
            packages: [],
          },
        ],
      },
      {
        id: "tracker-cli",
        kind: "cli",
        name: "tracker-cli",
        description: "Query project decisions and tickets",
        owner: "tracker-mirror",
        interface: "Shell: tracker decision search | tracker list",
        sandbox_reach: [
          {
            operations: [
              "decision search",
              "decision show",
              "decision list",
              "list",
              "show",
              "ticket list",
            ],
            route: "local-program",
            status: "granted",
            packages: ["design-bundle"],
          },
        ],
      },
      {
        id: "tracker-record-cli",
        kind: "cli",
        name: "tracker-record-cli",
        description: "List tracker operational records",
        owner: "tracker-mirror",
        interface: "Shell: tracker-record list | tracker-record error",
        sandbox_reach: [
          {
            operations: ["list"],
            route: "local-program",
            status: "granted",
            packages: ["design-bundle"],
          },
        ],
      },
      {
        id: "catalog-cli",
        kind: "cli",
        name: "catalog-cli",
        description: "Search and build tool catalogs",
        owner: "catalog-tool",
        interface: "Shell: catalog-bin search | catalog-bin build",
        sandbox_reach: [
          {
            operations: ["search", "show"],
            route: "local-program",
            status: "granted",
            packages: ["run-workspace"],
          },
          {
            operations: ["build", "check"],
            route: "local-program",
            status: "granted",
            packages: ["design-bundle"],
          },
        ],
      },
    ],
  });
  await writeConfig(dir, [
    { id: "sample", adapter: "declarations", file: "declarations.json" },
  ]);
}

test("find and show filter the catalog for a restricted run from PI_DELEGATED_RUN_FOLDER/grants.json", async (t) => {
  const box = await sandbox(t);
  await buildSampleCatalog(box.dir);
  const built = box.run(cli, [
    "build",
    "--config",
    "config.json",
    "--output",
    "catalog.json",
  ]);
  assert.equal(built.status, 0, built.stderr);

  const runFolder = join(box.dir, "restricted-run");
  await writeJson(join(runFolder, "grants.json"), {
    schema: "example.run-grants.v1",
    account: { role: "agent", user: "agent-user" },
    packages: [
      { name: "tool-base", kind: "bundle", revision: "rev-1" },
      { name: "run-workspace", kind: "bundle", revision: "rev-2" },
    ],
    tools: {
      pi: ["read", "edit", "write", "bash"],
      connectors: [],
      rewritten_lists: [["read", "bash"]],
    },
  });

  const env = { PI_DELEGATED_RUN_FOLDER: runFolder };

  /** @param {string} job */
  const find = (job) =>
    box.run(cli, ["find", "--catalog", "catalog.json", job], env);

  // This run sees file-read only. edit and write are excluded by rewritten_lists.
  const fileHits = find("workspace file");
  assert.equal(fileHits.status, 0, fileHits.stderr);
  assert.equal(fileHits.stdout, "file-read: read; Other: Read\n");

  // This run sees only the granted bash op on shell-cmd (not planned shell_list/shell_cancel).
  const shellHits = find("shell");
  assert.equal(shellHits.status, 0, shellHits.stderr);
  assert.equal(shellHits.stdout, "shell-cmd: this run may use: bash\n");

  // This run cannot see unheld packages, owner-account-only, owner-only, retired, disabled, or empty sandbox_reach.
  for (const job of [
    "public web",
    "mail",
    "vault",
    "retired",
    "disabled",
    "unreached",
  ]) {
    const miss = find(job);
    assert.equal(miss.status, 1, job);
    assert.equal(miss.stdout, "", job);
  }

  // show returns null (exit 1) for unreachable entries and includes operations for reachable entries.
  const editShow = box.run(
    cli,
    ["show", "--catalog", "catalog.json", "file-edit"],
    env,
  );
  assert.equal(editShow.status, 1);
  assert.equal(editShow.stdout, "null\n");

  const readShow = box.run(
    cli,
    ["show", "--catalog", "catalog.json", "file-read"],
    env,
  );
  assert.equal(readShow.status, 0, readShow.stderr);
  const readBody = JSON.parse(readShow.stdout);
  assert.equal(readBody.entry.id, "file-read");
  assert.deepEqual(readBody.operations, ["all"]);

  const shellShow = box.run(
    cli,
    ["show", "--catalog", "catalog.json", "shell-cmd"],
    env,
  );
  assert.equal(shellShow.status, 0, shellShow.stderr);
  assert.deepEqual(JSON.parse(shellShow.stdout).operations, ["bash"]);

  // Unfiltered mode (no --grants and no PI_DELEGATED_RUN_FOLDER) remains unchanged without operations.
  const unfilteredShow = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "file-edit",
  ]);
  assert.equal(unfilteredShow.status, 0);
  const unfilteredBody = JSON.parse(unfilteredShow.stdout);
  assert.equal(unfilteredBody.entry.id, "file-edit");
  assert.equal("operations" in unfilteredBody, false);
});

test("--grants narrows cli_commands, merges multiple reach items, keeps non-tool native APIs, and respects owner-account-only", async (t) => {
  const box = await sandbox(t);
  await buildSampleCatalog(box.dir);
  assert.equal(
    box.run(cli, [
      "build",
      "--config",
      "config.json",
      "--output",
      "catalog.json",
    ]).status,
    0,
  );

  const workerGrants = join(box.dir, "worker-grants.json");
  await writeJson(workerGrants, {
    account: { role: "agent" },
    packages: [
      { name: "run-workspace" },
      { name: "design-bundle" },
      { name: "parent-messaging" },
      { name: "local-classifier" },
      { name: "owner-mail" },
    ],
    tools: {
      pi: ["messaging_list", "messaging_send"],
      rewritten_lists: [["messaging_list"]],
    },
    resources: {
      selected: {
        cli_packages: [
          "gate-mirror",
          "tracker-mirror",
          "example-catalog-mirror",
        ],
        cli_commands: {
          "gate-mirror": {
            "diff-gate": [
              {
                command: ["check"],
                options: ["--deterministic-only", "--dir"],
                required: ["--deterministic-only"],
              },
            ],
          },
          "tracker-mirror": {
            tracker: [
              { command: ["decision", "search"], options: ["--json"] },
              { command: ["list"], options: ["--json"] },
              { command: ["ticket", "list"], options: ["--json"] },
            ],
          },
          "example-catalog-mirror": {
            "catalog-bin": [{ command: ["search"] }],
          },
        },
      },
    },
  });

  // diff-checker narrows check -> check --deterministic-only, drops disallowed --verbose, keeps allowed --dir.
  const diffShow = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    workerGrants,
    "diff-checker",
  ]);
  assert.equal(diffShow.status, 0, diffShow.stderr);
  assert.deepEqual(JSON.parse(diffShow.stdout).operations, [
    "check --deterministic-only",
    "check --dir --deterministic-only",
  ]);

  // tracker-cli narrows to the allowed subcommands only.
  const trackerShow = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    workerGrants,
    "tracker-cli",
  ]);
  assert.equal(trackerShow.status, 0, trackerShow.stderr);
  assert.deepEqual(JSON.parse(trackerShow.stdout).operations, [
    "decision search",
    "list",
    "ticket list",
  ]);

  // tracker-record-cli belongs to narrowed tracker-mirror, which does not name tracker-record -> excluded.
  const trackerRecShow = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    workerGrants,
    "tracker-record-cli",
  ]);
  assert.equal(trackerRecShow.status, 1);
  assert.equal(trackerRecShow.stdout, "null\n");

  // catalog-cli narrowed by program token even when mirror name differs from entry.owner.
  const catalogNarrow = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    workerGrants,
    "catalog-cli",
  ]);
  assert.equal(catalogNarrow.status, 0, catalogNarrow.stderr);
  assert.deepEqual(JSON.parse(catalogNarrow.stdout).operations, ["search"]);

  // agent-msg narrowed to messaging_list by rewritten_lists.
  const msgShow = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    workerGrants,
    "agent-msg",
  ]);
  assert.equal(msgShow.status, 0, msgShow.stderr);
  assert.deepEqual(JSON.parse(msgShow.stdout).operations, ["messaging_list"]);

  // local-model-api (package-ready, non-Pi-tool native API with named op) is kept.
  const modelShow = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    workerGrants,
    "local-model-api",
  ]);
  assert.equal(modelShow.status, 0, modelShow.stderr);
  assert.deepEqual(JSON.parse(modelShow.stdout).operations, ["classify"]);

  // Agent role NEVER sees owner-account-only even if holding owner-mail.
  const agentScopedMail = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    workerGrants,
    "mail-scoped-cli",
  ]);
  assert.equal(agentScopedMail.status, 1);

  // The owner needs the package too when the part lists one.
  await writeJson(join(box.dir, "owner-without.json"), {
    account: { role: "owner" },
    packages: ["run-workspace"],
  });
  assert.equal(
    box.run(cli, [
      ...["show", "--catalog", "catalog.json"],
      ...["--grants", "owner-without.json", "mail-scoped-cli"],
    ]).status,
    1,
  );

  // Without cli_commands, multiple eligible sandbox_reach items merge their operations.
  const fullBundleGrants = join(box.dir, "full-bundle.json");
  await writeJson(fullBundleGrants, {
    account: { role: "owner" },
    packages: ["run-workspace", "design-bundle", "owner-mail"],
  });
  const mergedShow = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    fullBundleGrants,
    "catalog-cli",
  ]);
  assert.equal(mergedShow.status, 0, mergedShow.stderr);
  assert.deepEqual(JSON.parse(mergedShow.stdout).operations, [
    "search",
    "show",
    "build",
    "check",
  ]);

  // Owner role sees owner-account-only (both empty-package and held-package), never owner-only.
  assert.equal(
    box.run(cli, [
      "show",
      "--catalog",
      "catalog.json",
      "--grants",
      fullBundleGrants,
      "mail-cli",
    ]).status,
    0,
  );
  assert.equal(
    box.run(cli, [
      "show",
      "--catalog",
      "catalog.json",
      "--grants",
      fullBundleGrants,
      "mail-scoped-cli",
    ]).status,
    0,
  );
  assert.equal(
    box.run(cli, [
      "show",
      "--catalog",
      "catalog.json",
      "--grants",
      fullBundleGrants,
      "owner-vault",
    ]).status,
    1,
  );
});

test("a command rule without a subcommand grants the program itself", async (t) => {
  const box = await sandbox(t);
  await buildSampleCatalog(box.dir);
  const build = [
    "build",
    "--config",
    "config.json",
    "--output",
    "catalog.json",
  ];
  assert.equal(box.run(cli, build).status, 0);
  const grants = join(box.dir, "program-grants.json");
  const operations = async (
    /** @type {string} */ id,
    /** @type {unknown} */ cliCommands,
  ) => {
    await writeJson(grants, {
      account: { role: "owner" },
      packages: ["design-bundle", "owner-mail"],
      resources: { selected: { cli_commands: cliCommands } },
    });
    const shown = box.run(cli, [
      "show",
      "--catalog",
      "catalog.json",
      "--grants",
      grants,
      id,
    ]);
    assert.equal(shown.status, 0, shown.stderr);
    return JSON.parse(shown.stdout).operations;
  };
  const mail = (/** @type {object} */ rule) => ({
    "mail-scoped-pkg": { "mail-scoped": [{ command: [], ...rule }] },
  });
  assert.deepEqual(await operations("mail-scoped-cli", mail({})), ["all"]);
  const json = { options: ["--json"], required: ["--json"] };
  assert.deepEqual(await operations("mail-scoped-cli", mail(json)), ["--json"]);
  // The rule's options still decide which declared operations remain.
  assert.deepEqual(
    await operations("diff-checker", {
      "gate-mirror": { "diff-gate": [{ command: [], options: ["--dir"] }] },
    }),
    ["check", "check --dir"],
  );
  // A rule that names no command list is still a broken grants file.
  await writeJson(grants, {
    packages: ["run-workspace"],
    resources: {
      selected: { cli_commands: { "tracker-mirror": { tracker: [{}] } } },
    },
  });
  const broken = box.run(cli, [
    "find",
    "--catalog",
    "catalog.json",
    "--grants",
    grants,
    "tracker",
  ]);
  assert.equal(broken.status, 2);
});

test("the classifier only receives grants-filtered tools, and find skips requests when none match", async (t) => {
  const box = await sandbox(t);
  await buildSampleCatalog(box.dir);
  assert.equal(
    box.run(cli, [
      "build",
      "--config",
      "config.json",
      "--output",
      "catalog.json",
    ]).status,
    0,
  );

  /** @type {Array<Record<string, string>>} */
  const seenCandidates = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const parsed = JSON.parse(body);
      const { no_route: _, ...tools } = parsed.questions.route.criteria;
      seenCandidates.push(tools);
      const keys = Object.keys(parsed.questions.route.criteria);
      const choice = keys[0] ?? "no_route";
      const probabilities = Object.fromEntries(
        keys.map((k) => [k, Number(k === choice)]),
      );
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          answers: { route: { type: "choice", choice, probabilities } },
        }),
      );
    });
  });
  await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(undefined)),
  );
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const settingsPath = join(box.dir, "settings.json");
  await writeJson(settingsPath, {
    classifier: {
      url: `http://127.0.0.1:${address.port}/v1/systemone`,
      model: "example-model",
    },
  });

  /** @param {string[]} args @param {Record<string, string>} [env] */
  const invoke = (args, env) =>
    new Promise((resolve) => {
      execFile(
        cli,
        args,
        { cwd: box.dir, env: { ...box.env, ...env } },
        (error, stdout, stderr) => {
          resolve({
            status: error ? Number(error.code) : 0,
            stdout,
            stderr,
          });
        },
      );
    });

  const fileGrants = join(box.dir, "file-grants.json");
  await writeJson(fileGrants, {
    account: { role: "agent" },
    packages: [{ name: "tool-base" }],
    tools: { pi: ["read", "edit"], rewritten_lists: [["read"]] },
  });

  const run = ["--catalog", "catalog.json", "--grants", fileGrants];
  const result =
    /** @type {{ status: number, stdout: string, stderr: string }} */ (
      await invoke(["find", ...run, "--settings", settingsPath, "read", "file"])
    );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(seenCandidates.length, 1);
  assert.deepEqual(Object.values(seenCandidates[0] ?? {}), [
    "file-read: Read a workspace file",
  ]);
  assert.equal(result.stdout, "file-read: read; Other: Read\n");

  // Empty packages -> 0 candidates -> classifier is not called.
  const emptyGrants = join(box.dir, "empty-grants.json");
  await writeJson(emptyGrants, { account: { role: "agent" }, packages: [] });
  const emptyResult = await invoke([
    "find",
    "--catalog",
    "catalog.json",
    "--settings",
    settingsPath,
    "--grants",
    emptyGrants,
    "read",
  ]);
  assert.equal(emptyResult.status, 1);
  assert.equal(seenCandidates.length, 1);
});

test("grants filtering fails closed with exit 2 on invalid folder, missing file, or invalid JSON shape", async (t) => {
  const box = await sandbox(t);
  await buildSampleCatalog(box.dir);
  assert.equal(
    box.run(cli, [
      "build",
      "--config",
      "config.json",
      "--output",
      "catalog.json",
    ]).status,
    0,
  );

  // Relative PI_DELEGATED_RUN_FOLDER fails closed.
  const rel = box.run(cli, ["find", "--catalog", "catalog.json", "file"], {
    PI_DELEGATED_RUN_FOLDER: "relative/folder",
  });
  assert.equal(rel.status, 2);
  assert.match(rel.stderr, /PI_DELEGATED_RUN_FOLDER/);

  // Empty PI_DELEGATED_RUN_FOLDER fails closed.
  const blank = box.run(cli, ["find", "--catalog", "catalog.json", "file"], {
    PI_DELEGATED_RUN_FOLDER: "",
  });
  assert.equal(blank.status, 2);
  assert.match(blank.stderr, /PI_DELEGATED_RUN_FOLDER/);

  // Missing grants.json in PI_DELEGATED_RUN_FOLDER fails closed.
  const missingEnv = box.run(
    cli,
    ["find", "--catalog", "catalog.json", "file"],
    { PI_DELEGATED_RUN_FOLDER: join(box.dir, "missing-run") },
  );
  assert.equal(missingEnv.status, 2);
  assert.match(missingEnv.stderr, /grants file/i);

  // Missing explicit --grants fails closed.
  const missingFlag = box.run(cli, [
    "show",
    "--catalog",
    "catalog.json",
    "--grants",
    join(box.dir, "missing.json"),
    "file-read",
  ]);
  assert.equal(missingFlag.status, 2);
  assert.match(missingFlag.stderr, /grants file/i);

  // Malformed JSON and missing packages array fail closed.
  const badJson = join(box.dir, "bad.json");
  await writeFile(badJson, "{not-json\n");
  assert.equal(
    box.run(cli, [
      "find",
      "--catalog",
      "catalog.json",
      "--grants",
      badJson,
      "file",
    ]).status,
    2,
  );

  const badShape = join(box.dir, "bad-shape.json");
  await writeJson(badShape, { account: { role: "agent" } });
  assert.equal(
    box.run(cli, [
      "find",
      "--catalog",
      "catalog.json",
      "--grants",
      badShape,
      "file",
    ]).status,
    2,
  );
});
