import assert from "node:assert/strict";
import { test } from "node:test";
import { adapters, normalizedCatalog } from "../../lib/schema.mjs";
import { search } from "../../lib/view.mjs";

test("schema rejects malformed source references and invalid field types", () => {
  assert.throws(
    () =>
      normalizedCatalog(
        { schema: "toolshed.catalog.v1", sources: [], entries: [{}] },
        "catalog",
      ),
    /entries\[0\]\.source/,
  );
  assert.throws(
    () =>
      adapters.declarations(
        {
          schema: "toolshed.declarations.v1",
          entries: [{ name: "item", kind: "cli", runtime: { heavy: "no" } }],
        },
        "fixture",
      ),
    /heavy.*boolean/,
  );
});

test("snapshot adapters require names and reject invalid non-null metadata", () => {
  for (const adapter of [adapters["native-tools"], adapters["mcp-tools"]]) {
    for (const name of [undefined, null, 3, " "]) {
      assert.throws(() => adapter([{ name }], "fixture"), /\.name: expected/);
    }
    for (const [key, value] of [
      ["description", false],
      ["title", 10],
      ["inputSchema", []],
      ["outputSchema", "string"],
    ]) {
      const field = String(key);
      assert.throws(
        () => adapter([{ name: "sample", [field]: value }], "fixture"),
        new RegExp(`\\.${field}: expected`),
      );
    }
  }
  const mcp = adapters["mcp-tools"];
  assert.throws(
    () => mcp({ tools: [], nextCursor: false }, "fixture"),
    /\.nextCursor: expected a string/,
  );
  assert.throws(
    () => mcp([{ name: "sample", annotations: [] }], "fixture"),
    /\.annotations: expected an object/,
  );
  assert.throws(
    () => mcp([{ name: "sample", annotations: { title: false } }], "fixture"),
    /\.annotations.title: expected a string/,
  );
  for (const hint of [
    "readOnlyHint",
    "destructiveHint",
    "idempotentHint",
    "openWorldHint",
  ]) {
    assert.throws(
      () =>
        mcp([{ name: "sample", annotations: { [hint]: "yes" } }], "fixture"),
      new RegExp(`\\.annotations\\.${hint}: expected a boolean`),
    );
  }
});

test("all query terms match across fields, with exact names and aliases first", () => {
  const source = { id: "fixture", account: null, placement: null };
  const entries = [
    {
      id: "1",
      source,
      name: "Overview",
      aliases: [],
      tags: ["text"],
      description: "Counts lines",
    },
    {
      id: "2",
      source,
      name: "Line count",
      aliases: [],
      tags: [],
      description: null,
    },
    {
      id: "3",
      source,
      name: "Summarize",
      aliases: ["line count"],
      tags: [],
      description: null,
    },
    {
      id: "4",
      source,
      name: "Count",
      aliases: [],
      tags: ["line"],
      description: null,
    },
  ];
  assert.deepEqual(
    search(entries, " LINE   COUNT ").map((entry) => entry.id),
    ["2", "3", "4", "1"],
  );
  assert.deepEqual(
    search(entries, "line unmatched")
      .map((entry) => entry.id)
      .sort(),
    ["1", "2", "3", "4"],
  );
});

const searchSource = { id: "fixture", account: null, placement: null };
const searchEntries = [
  {
    id: "category",
    source: searchSource,
    name: "Répertoire",
    aliases: ["address book"],
    tags: [],
    category: "Local contacts",
    description: "Edit an editable entry",
  },
  {
    id: "description",
    source: searchSource,
    name: "Directory",
    aliases: [],
    tags: [],
    category: null,
    description: "Local contacts",
  },
];

test("search tokenizes punctuation and accents and ranks category before description", () => {
  assert.deepEqual(search(searchEntries, "(local, contacts)"), searchEntries);
  assert.deepEqual(search(searchEntries, "RE\u0301PERTOIRE!"), [
    searchEntries[0],
  ]);
  assert.deepEqual(search(searchEntries, "(?! )"), []);
});

test("keyword search keeps mixed-case identifiers searchable as words and parts", () => {
  const base = {
    source: searchSource,
    aliases: [],
    tags: [],
    description: null,
  };
  const entries = [
    { ...base, id: "github", name: "GitHub CLI" },
    { ...base, id: "read", name: "readFile" },
    { ...base, id: "oauth", name: "OAuth2Client" },
    { ...base, id: "output", name: "Output archive" },
  ];
  for (const [query, expected] of [
    ["github", "github"],
    ["readf", "read"],
    ["read file", "read"],
    ["oauth", "oauth"],
    ["OAuth2", "oauth"],
  ]) {
    assert.deepEqual(
      search(entries, query ?? "").map(({ id }) => id),
      [expected],
      query,
    );
  }
});

test("normalized whole names and aliases outrank token-only matches", () => {
  const base = { source: searchSource, tags: [], description: null };
  const entries = [
    { ...base, id: "name-space", name: "Line count", aliases: [] },
    { ...base, id: "name-dash", name: "Line-count", aliases: [] },
    { ...base, id: "alias-dash", name: "Other", aliases: ["line-count"] },
  ];
  assert.deepEqual(
    search(entries, " LINE-COUNT ").map(({ id }) => id),
    ["name-dash", "alias-dash", "name-space"],
  );
  assert.deepEqual(
    search(entries, "(line, count)").map(({ id }) => id),
    ["name-space", "name-dash", "alias-dash"],
  );
});

test("keyword search keeps partial matches and counts each content word once", () => {
  assert.deepEqual(search(searchEntries, "rép, add, location"), [
    searchEntries[0],
  ]);
  assert.deepEqual(
    search(searchEntries, "local with contacts lookup"),
    searchEntries,
  );
  for (const query of [
    "rép location",
    "rép table location",
    "rép rép location",
  ]) {
    assert.deepEqual(
      search(searchEntries, query).map((entry) => entry.id),
      ["category"],
    );
  }
  // Counted twice, "directory" would lift the second entry to the top.
  assert.deepEqual(
    search(searchEntries, "directory directory address book").map(
      ({ id }) => id,
    ),
    ["category", "description"],
  );
  assert.deepEqual(search(searchEntries, "mail sync phone"), []);
  assert.deepEqual(search(searchEntries, "local contacts"), searchEntries);
});

test("declarations validate optional sandbox_reach routes, statuses, and non-empty operations", () => {
  const valid = adapters.declarations(
    {
      schema: "toolshed.declarations.v1",
      entries: [
        {
          id: "sample-tool",
          kind: "cli",
          name: "Sample Tool",
          sandbox_reach: [
            {
              operations: ["read"],
              route: "brokered-http",
              status: "package-ready",
              packages: ["sample-read"],
            },
            {
              operations: ["write"],
              route: "owner-account-only",
              status: "owner-account-only",
              reason: "Runs only in the owner account.",
            },
          ],
        },
      ],
    },
    "fixture",
  );
  assert.equal(valid.entries[0]?.sandbox_reach?.length, 2);

  assert.throws(
    () =>
      adapters.declarations(
        {
          schema: "toolshed.declarations.v1",
          entries: [
            {
              name: "bad-route",
              kind: "cli",
              sandbox_reach: [
                {
                  operations: ["all"],
                  route: "unknown-route",
                  status: "granted",
                },
              ],
            },
          ],
        },
        "fixture",
      ),
    /\.route:/,
  );

  assert.throws(
    () =>
      adapters.declarations(
        {
          schema: "toolshed.declarations.v1",
          entries: [
            {
              name: "empty-ops",
              kind: "cli",
              sandbox_reach: [
                { operations: [], route: "local-program", status: "granted" },
              ],
            },
          ],
        },
        "fixture",
      ),
    /\.operations: expected a non-empty array/,
  );

  assert.throws(
    () =>
      adapters.declarations(
        {
          schema: "toolshed.declarations.v1",
          entries: [
            {
              name: "bad-status",
              kind: "cli",
              sandbox_reach: [
                {
                  operations: ["read"],
                  route: "local-program",
                  status: "unknown-status",
                },
              ],
            },
          ],
        },
        "fixture",
      ),
    /\.status:/,
  );
});
