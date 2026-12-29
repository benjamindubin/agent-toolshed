import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";

/** @typedef {import("../../lib/schema.mjs").Catalog} Catalog */
/** @type {[string, string, (tools: unknown[], nextCursor?: null) => unknown][]} */
const forms = [
  ["native-tools", "array", (tools) => tools],
  ["native-tools", "envelope", (tools) => ({ tools })],
  ["mcp-tools", "array", (tools) => tools],
  ["mcp-tools", "envelope", (tools, nextCursor) => ({ tools, nextCursor })],
  [
    "mcp-tools",
    "JSON-RPC",
    (tools, nextCursor) => ({
      jsonrpc: "2.0",
      id: 1,
      result: { tools, nextCursor },
    }),
  ],
];
const program = join(root, "bin/toolshed");

for (const [adapter, form, wrap] of forms) {
  test(`${adapter} ${form} round-trips null metadata and preserves false values`, async (test) => {
    const box = await sandbox(test);
    const snapshot = join(box.dir, "snapshot.json");
    const saved = join(box.dir, "catalog.json");
    const isMcp = adapter === "mcp-tools";
    const origin = isMcp ? "mcp-server" : "native-snapshot";
    const unknown = { name: "unknown" };
    const annotations = isMcp
      ? {
          title: null,
          readOnlyHint: null,
          destructiveHint: false,
          idempotentHint: null,
          openWorldHint: null,
          extra: "server data",
        }
      : null;
    const mixed = {
      name: "mixed",
      inputSchema: false,
      outputSchema: false,
      ...(isMcp ? { annotations } : {}),
    };
    await writeConfig(box.dir, [
      { id: "snapshot", adapter, file: "snapshot.json" },
    ]);
    await writeJson(
      snapshot,
      wrap(
        [
          {
            ...unknown,
            description: null,
            title: null,
            inputSchema: null,
            outputSchema: null,
            ...(isMcp ? { annotations: null } : {}),
          },
          mixed,
        ],
        null,
      ),
    );
    const config = ["--config", "config.json"];
    assert.deepEqual(
      box.run(program, ["build", ...config, "--output", "catalog.json"]),
      {
        status: 0,
        stdout: "",
        stderr: "",
      },
    );
    const data = /** @type {Catalog} */ (
      JSON.parse(await readFile(saved, "utf8"))
    );
    const source = data.sources[0];
    assert.ok(source);
    assert.equal(source.nextCursor, null);
    assert.equal(
      source.sha256,
      createHash("sha256")
        .update(await readFile(snapshot))
        .digest("hex"),
    );
    const metadata = {
      unknown: {
        origin,
        title: null,
        inputSchema: null,
        outputSchema: null,
        annotations: null,
      },
      mixed: {
        origin,
        title: null,
        inputSchema: false,
        outputSchema: false,
        annotations,
      },
    };
    for (const [id, expected] of Object.entries(metadata)) {
      const show = box.run(program, ["show", "--catalog", "catalog.json", id]);
      assert.equal(show.status, 0, show.stderr);
      const record = JSON.parse(show.stdout);
      const entry = data.entries.find((entry) => entry.id === id);
      assert.ok(entry);
      assert.deepEqual(record, { entry, source });
      assert.equal(record.entry.description, null);
      assert.deepEqual(record.entry.metadata, expected);
    }
    assert.deepEqual(
      box.run(program, ["check", ...config, "--catalog", "catalog.json"]),
      {
        status: 0,
        stdout: "OK\n",
        stderr: "",
      },
    );
    await writeJson(snapshot, wrap([unknown, mixed]));
    const omitted = box.run(program, ["build", ...config]);
    assert.equal(omitted.status, 0, omitted.stderr);
    const omittedData = /** @type {Catalog} */ (JSON.parse(omitted.stdout));
    assert.deepEqual(omittedData.entries, data.entries);
    const omittedSource = omittedData.sources[0];
    assert.ok(omittedSource);
    assert.equal(omittedSource.nextCursor, null);
    assert.equal(
      omittedSource.sha256,
      createHash("sha256")
        .update(await readFile(snapshot))
        .digest("hex"),
    );
    assert.notEqual(omittedSource.sha256, source.sha256);
  });
}
