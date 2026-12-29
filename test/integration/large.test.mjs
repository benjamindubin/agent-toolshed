import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";

test("a larger catalog returns every match and ranks representative intent queries", async (test) => {
  const box = await sandbox(test);
  const program = join(root, "bin/toolshed");
  const domains = [
    {
      name: "page headings",
      aliases: ["document outline"],
      tags: ["document"],
      description: "Extract nested headings from a page",
    },
    {
      name: "column totals",
      aliases: ["sum columns"],
      tags: ["table"],
      description: "Add numeric values across a table",
    },
    {
      name: "resize photo",
      aliases: ["scale image"],
      tags: ["image"],
      description: "Fit a photo to new dimensions",
    },
    {
      name: "weekly digest",
      aliases: ["summary report"],
      tags: ["report"],
      description: "Summarize weekly activity",
    },
  ];
  const sources = [];
  for (const [index, domain] of domains.entries()) {
    const id = `examples-${index}`;
    const file = `${id}.json`;
    sources.push({ id, file, adapter: "declarations" });
    const entries = Array.from({ length: 400 }, (_, row) => ({
      id: `sample-${row}`,
      kind: "workflow",
      name: `${domain.name} ${row}`,
      aliases: row === 0 ? domain.aliases : [],
      tags: ["fixture", ...domain.tags],
      description: domain.description,
    }));
    await writeJson(join(box.dir, file), {
      schema: "toolshed.declarations.v1",
      entries,
    });
  }
  await writeConfig(box.dir, sources);
  const result = box.run(program, [
    "build",
    "--config",
    "config.json",
    "--output",
    "catalog.json",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const run = (/** @type {string} */ query) =>
    box.run(program, ["find", "--catalog", "catalog.json", query]);
  for (const [query, expected] of [
    ["scale image", "resize photo 0"],
    ["sum columns", "column totals 0"],
    ["extract headings", "page headings 0"],
    ["weekly activity", "weekly digest 0"],
  ]) {
    assert.ok(query);
    const matches = run(query);
    assert.equal(matches.status, 0, matches.stderr);
    assert.equal(matches.stdout.split("\n")[0], `sample-0: ${expected}`);
  }
  assert.equal(run("fixture").stdout.trim().split("\n").length, 1600);
  assert.equal(run("unrelated intent").status, 1);
});
