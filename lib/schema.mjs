import {
  boolean,
  label,
  list,
  nullable,
  object,
  oneOf,
  optional,
  shape,
  text,
} from "./validation.mjs";

export const versions = {
  config: "toolshed.config.v1",
  declarations: "toolshed.declarations.v1",
  catalog: "toolshed.catalog.v1",
};

export const kinds = ["cli", "native", "mcp", "workflow", "skill", "agent"];
export const lifecycles = ["active", "retired", "disabled", "placeholder"];
export const facets = [
  "installed",
  "assigned",
  "discoverable",
  "exposed",
  "authorized",
  "verified",
];
export const sandboxReachRoutes = [
  "local-program",
  "brokered-http",
  "brokered-service",
  "search-broker",
  "vault-writer",
  "connector",
  "owner-account-only",
  "owner-only",
  "retired",
];
export const sandboxReachStatuses = [
  "granted",
  "package-ready",
  "planned",
  "blocked",
  "owner-account-only",
  "owner-only",
  "retired",
];

const labels = list(label);
const maybeLabel = nullable(label);
const maybeText = nullable(text);
const maybeBoolean = nullable(boolean);
const maybeLifecycle = nullable(oneOf(lifecycles));
const maybeLaunch = nullable((value, at) =>
  typeof value === "boolean" ? value : label(value, at),
);

const timeContext = { observedAt: maybeLabel, context: maybeText };
const scope = { id: label, account: maybeLabel, placement: maybeLabel };
const reference = shape(scope);
const sourceFields = {
  file: label,
  owner: maybeLabel,
  reference: maybeLabel,
  ...timeContext,
};
const runtime = {
  // Keep the external declaration key as written, even in the catalog.
  starts_processes: maybeBoolean,
  heavy: maybeBoolean,
  launch: maybeLaunch,
  owner: maybeLabel,
};
export const observationFields = {
  facet: oneOf(facets),
  value: maybeBoolean,
  origin: label,
  reference: maybeLabel,
  ...timeContext,
};

/** @param {unknown} value @param {string} at */
function nonEmptyLabels(value, at) {
  const items = labels(value, at);
  if (items.length === 0) {
    throw new Error(`${at}: expected a non-empty array of strings`);
  }
  return items;
}

export const sandboxReachFields = {
  operations: nonEmptyLabels,
  route: oneOf(sandboxReachRoutes),
  status: oneOf(sandboxReachStatuses),
  packages: labels,
  ticket: maybeLabel,
  reason: maybeText,
  // Catalogs built before a part had a call omit it.
  call: (/** @type {unknown} */ value, /** @type {string} */ at) =>
    value === undefined ? null : maybeText(value, at),
};

export const declarationFields = {
  id: optional(label),
  kind: oneOf(kinds),
  name: label,
  description: optional(maybeText),
  aliases: optional(labels),
  tags: optional(labels),
  category: optional(maybeLabel),
  owner: optional(maybeLabel),
  interface: optional(maybeText),
  call: optional(maybeText),
  requirements: optional(labels),
  sideEffects: optional(labels),
  lifecycle: optional(maybeLifecycle),
  runtime: optional(
    shape({
      starts_processes: optional(runtime.starts_processes),
      heavy: optional(runtime.heavy),
      launch: optional(runtime.launch),
      owner: optional(runtime.owner),
    }),
  ),
  observations: optional(
    list(
      shape({
        ...observationFields,
        reference: optional(observationFields.reference),
        observedAt: optional(observationFields.observedAt),
        context: optional(observationFields.context),
      }),
    ),
  ),
  sandbox_reach: optional(
    list(
      shape({
        operations: sandboxReachFields.operations,
        route: sandboxReachFields.route,
        status: sandboxReachFields.status,
        packages: optional(sandboxReachFields.packages),
        ticket: optional(sandboxReachFields.ticket),
        reason: optional(sandboxReachFields.reason),
        call: optional(maybeText),
      }),
    ),
  ),
  taskQuestions: optional(labels),
};

const declarationFile = shape({
  schema: oneOf([versions.declarations]),
  entries: list(shape(declarationFields)),
});
const manifestFile = shape(
  {
    name: optional(label),
    version: optional(label),
    commands: list(
      shape(
        { name: label, does: label, taskQuestions: optional(labels) },
        false,
      ),
    ),
  },
  false,
);

/** @param {unknown} value @param {string} at */
function schemaDocument(value, at) {
  if (typeof value === "boolean") return value;
  return /** @type {import('./validation.mjs').JsonObject} */ (
    object(value, at)
  );
}

/** @param {unknown} value @param {string} at */
function annotations(value, at) {
  const row = object(value, at);
  for (const key of [
    "readOnlyHint",
    "destructiveHint",
    "idempotentHint",
    "openWorldHint",
  ]) {
    if (Object.hasOwn(row, key)) maybeBoolean(row[key], `${at}.${key}`);
  }
  if (Object.hasOwn(row, "title")) maybeText(row.title, `${at}.title`);
  return /** @type {import('./validation.mjs').JsonObject} */ (row);
}

const maybeLabels = nullable(labels);
const maybeSchema = nullable(schemaDocument);
const maybeAnnotations = nullable(annotations);
const snapshotFields = {
  name: label,
  description: optional(maybeText),
  title: optional(maybeText),
  inputSchema: optional(maybeSchema),
  outputSchema: optional(maybeSchema),
  taskQuestions: optional(maybeLabels),
};
const nativeTools = list(shape(snapshotFields, false));
const mcpTools = list(
  shape({ ...snapshotFields, annotations: optional(maybeAnnotations) }, false),
);
const nativeEnvelope = shape({ tools: nativeTools }, false);
const mcpEnvelope = shape(
  { tools: mcpTools, nextCursor: optional(maybeText) },
  false,
);

/** @param {unknown} value @param {string} at */
function mcpFile(value, at) {
  if (Array.isArray(value))
    return { tools: mcpTools(value, at), nextCursor: undefined };
  const row = object(value, at);
  if (
    Object.hasOwn(row, "jsonrpc") ||
    Object.hasOwn(row, "result") ||
    Object.hasOwn(row, "error")
  ) {
    oneOf(["2.0"])(row.jsonrpc, `${at}.jsonrpc`);
    if (
      row.id !== null &&
      typeof row.id !== "string" &&
      typeof row.id !== "number"
    ) {
      throw new Error(
        `${at}.id: expected a JSON-RPC response ID (string, number, or null)`,
      );
    }
    if (Object.hasOwn(row, "error") || Object.hasOwn(row, "tools")) {
      throw new Error(
        `${at}: expected a successful JSON-RPC tools/list response`,
      );
    }
    return mcpEnvelope(row.result, `${at}.result`);
  }
  return mcpEnvelope(row, at);
}

export const adapters = {
  declarations: declarationFile,
  "repo-commands": manifestFile,
  "mcp-tools": mcpFile,
  /** @param {unknown} value @param {string} at */
  "native-tools": (value, at) =>
    Array.isArray(value)
      ? nativeTools(value, at)
      : nativeEnvelope(value, at).tools,
};

const adapter = oneOf(
  /** @type {(keyof typeof adapters)[]} */ (Object.keys(adapters)),
);
export const configSourceFields = {
  id: scope.id,
  adapter,
  file: sourceFields.file,
  account: optional(scope.account),
  placement: optional(scope.placement),
  owner: optional(sourceFields.owner),
  reference: optional(sourceFields.reference),
  observedAt: optional(timeContext.observedAt),
  context: optional(timeContext.context),
};
export const configFile = shape({
  schema: oneOf([versions.config]),
  sources: list(shape(configSourceFields)),
  // Installed programs that the catalog leaves out on purpose, each with the reason. Only `check --installed` reads it.
  leftOut: optional((value, at) => {
    for (const [name, reason] of Object.entries(object(value, at)))
      label(reason, `${at}.${name}`);
    return /** @type {Record<string, string>} */ (value);
  }),
});

/** @param {unknown} value @param {string} at */
function sha256(value, at) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw new Error(`${at}: expected a SHA-256 hex digest`);
  return value;
}

export const catalogSourceFields = {
  ...scope,
  adapter,
  ...sourceFields,
  sha256,
  manifestName: maybeLabel,
  manifestVersion: maybeLabel,
  nextCursor: maybeText,
};
export const catalogEntryFields = {
  source: reference,
  id: label,
  kind: oneOf(kinds),
  name: label,
  description: maybeText,
  aliases: labels,
  tags: labels,
  category: maybeLabel,
  owner: maybeLabel,
  interface: maybeText,
  // Catalogs built before call existed omit it; read them as declaring none.
  call: (/** @type {unknown} */ value, /** @type {string} */ at) =>
    value === undefined ? null : maybeText(value, at),
  requirements: labels,
  sideEffects: labels,
  lifecycle: maybeLifecycle,
  runtime: shape(runtime),
  declared: maybeBoolean,
  observations: list(
    shape({
      basis: oneOf(["supplied", "mcp-tools-list"]),
      ...observationFields,
    }),
  ),
  // Catalogs built before sandbox_reach existed omit it; read them as declaring none.
  sandbox_reach: (/** @type {unknown} */ value, /** @type {string} */ at) =>
    value === undefined ? [] : list(shape(sandboxReachFields))(value, at),
  // Catalogs built before taskQuestions existed omit it; read them as declaring none.
  taskQuestions: (/** @type {unknown} */ value, /** @type {string} */ at) =>
    value === undefined ? [] : labels(value, at),
  metadata: nullable(
    shape({
      origin: oneOf(["mcp-server", "native-snapshot"]),
      title: maybeText,
      inputSchema: maybeSchema,
      outputSchema: maybeSchema,
      annotations: maybeAnnotations,
    }),
  ),
};
export const normalizedCatalog = shape({
  schema: oneOf([versions.catalog]),
  sources: list(shape(catalogSourceFields)),
  entries: list(shape(catalogEntryFields)),
});

/** @typedef {ReturnType<typeof configFile>['sources'][number]} ConfigSource */
/** @typedef {ReturnType<typeof declarationFile>['entries'][number]} Declaration */
/** @typedef {ReturnType<typeof normalizedCatalog>} Catalog */
/** @typedef {Catalog['entries'][number]} Entry */
/** @typedef {Catalog['sources'][number]} Source */
/** @typedef {Entry['source']} Scope */
