import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { commands, globalOptions } from "../../lib/cli.mjs";
import { NAME } from "../../pi/find-tool.mjs";
import { root } from "../helpers/cli.mjs";

/**
 * @typedef {{
 *   name: string,
 *   does: string,
 *   options?: string[],
 *   subcommands?: SubcommandEntry[],
 * }} SubcommandEntry
 *
 * @typedef {{
 *   name: string,
 *   commands: SubcommandEntry[],
 *   pi_tools?: { name: string, does: string }[],
 *   slash_commands?: { name: string, does: string }[],
 * }} RepoManifest
 */

/**
 * Derive collision-free compact JSON tuple keys from a repo.json manifest.
 * @param {RepoManifest} manifest
 * @returns {string[]}
 */
function deriveManifestKeys(manifest) {
  const repo = manifest.name;
  assert.equal(typeof repo, "string", "repo.json must declare string name");
  /** @type {string[]} */
  const keys = [];
  /** @type {Set<string>} */
  const seen = new Set();

  /** @param {unknown[]} tuple */
  function record(tuple) {
    const key = JSON.stringify(tuple);
    assert.ok(!seen.has(key), `duplicate structured key: ${key}`);
    seen.add(key);
    keys.push(key);
  }

  for (const cmd of manifest.commands) {
    record(["cli", repo, cmd.name]);
    for (const option of cmd.options ?? []) {
      record(["cli-option", repo, cmd.name, [], option]);
    }
    /** @type {Array<{ path: string[], sub: SubcommandEntry }>} */
    const stack = [...(cmd.subcommands ?? [])]
      .reverse()
      .map((sub) => ({ path: [sub.name], sub }));
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) continue;
      record(["cli-subcommand", repo, cmd.name, current.path]);
      for (const option of current.sub.options ?? []) {
        record(["cli-option", repo, cmd.name, current.path, option]);
      }
      const children = current.sub.subcommands ?? [];
      for (let i = children.length - 1; i >= 0; i -= 1) {
        const child = children[i];
        if (!child) continue;
        stack.push({ path: [...current.path, child.name], sub: child });
      }
    }
  }

  for (const tool of manifest.pi_tools ?? []) {
    record(["pi-tool", repo, tool.name]);
  }
  for (const slash of manifest.slash_commands ?? []) {
    record(["slash-command", repo, slash.name]);
  }

  return keys.sort();
}

/**
 * Derive expected structured keys directly from lib/cli.mjs parser tables.
 * @param {string} repo
 * @returns {string[]}
 */
function deriveParserKeys(repo) {
  /** @type {string[]} */
  const keys = [
    JSON.stringify(["cli", repo, "toolshed"]),
    JSON.stringify(["pi-tool", repo, NAME]),
  ];
  for (const option of globalOptions) {
    keys.push(JSON.stringify(["cli-option", repo, "toolshed", [], option]));
  }
  for (const [subName, definition] of Object.entries(commands)) {
    keys.push(JSON.stringify(["cli-subcommand", repo, "toolshed", [subName]]));
    for (const optName of Object.keys(definition.options)) {
      keys.push(
        JSON.stringify([
          "cli-option",
          repo,
          "toolshed",
          [subName],
          `--${optName}`,
        ]),
      );
    }
  }
  return keys.sort();
}

/**
 * Compare derived manifest keys against expected parser keys with diagnostic detail.
 * @param {RepoManifest} manifest
 * @param {string[]} expectedKeys
 */
function assertManifestMatchesParser(manifest, expectedKeys) {
  const actualKeys = deriveManifestKeys(manifest);
  const actualSet = new Set(actualKeys);
  const expectedSet = new Set(expectedKeys);
  const missing = expectedKeys.filter((k) => !actualSet.has(k));
  const extra = actualKeys.filter((k) => !expectedSet.has(k));
  assert.deepEqual(
    { missing, extra },
    { missing: [], extra: [] },
    `repo.json structured keys drifted from CLI parser: missing=${missing.join(" ")} extra=${extra.join(" ")}`,
  );
}

/** @type {RepoManifest} */
const manifest = JSON.parse(await readFile(join(root, "repo.json"), "utf8"));

test("repo.json declares structured commands, options, subcommands, and the Pi tool, matching the code", () => {
  assert.ok(
    Array.isArray(manifest.slash_commands) &&
      manifest.slash_commands.length === 0,
    "repo.json must declare slash_commands as an empty array",
  );
  const expectedKeys = deriveParserKeys(manifest.name);
  assertManifestMatchesParser(manifest, expectedKeys);

  const toolshedCommand = manifest.commands.find((c) => c.name === "toolshed");
  assert.ok(toolshedCommand, "repo.json must declare toolshed command");
  const subByName = new Map(
    (toolshedCommand.subcommands ?? []).map((sub) => [sub.name, sub]),
  );
  for (const [name, definition] of Object.entries(commands)) {
    assert.equal(subByName.get(name)?.does, definition.does);
  }
});

test("structured key drift check fails when an option moves between subcommands or a subcommand is omitted", () => {
  const expectedKeys = deriveParserKeys(manifest.name);

  // Moving --output from build to find must fail naming both keys
  /** @type {RepoManifest} */
  const movedOption = structuredClone(manifest);
  const movedCmd = movedOption.commands.find((c) => c.name === "toolshed");
  assert.ok(movedCmd?.subcommands);
  const buildSub = movedCmd.subcommands.find((s) => s.name === "build");
  const findSub = movedCmd.subcommands.find((s) => s.name === "find");
  assert.ok(buildSub?.options && findSub?.options);
  buildSub.options = buildSub.options.filter((opt) => opt !== "--output");
  findSub.options = [...findSub.options, "--output"];

  assert.throws(
    () => assertManifestMatchesParser(movedOption, expectedKeys),
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(
        err.message,
        /\["cli-option","agent-toolshed","toolshed",\["build"\],"--output"\]/,
      );
      assert.match(
        err.message,
        /\["cli-option","agent-toolshed","toolshed",\["find"\],"--output"\]/,
      );
      return true;
    },
  );

  // Omitting a subcommand must fail naming the omitted subcommand key
  /** @type {RepoManifest} */
  const omittedSub = structuredClone(manifest);
  const omittedCmd = omittedSub.commands.find((c) => c.name === "toolshed");
  assert.ok(omittedCmd?.subcommands);
  omittedCmd.subcommands = omittedCmd.subcommands.filter(
    (s) => s.name !== "sources",
  );

  assert.throws(
    () => assertManifestMatchesParser(omittedSub, expectedKeys),
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(
        err.message,
        /\["cli-subcommand","agent-toolshed","toolshed",\["sources"\]\]/,
      );
      return true;
    },
  );
});
