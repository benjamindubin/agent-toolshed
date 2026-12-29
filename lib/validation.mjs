/** @template T @typedef {(value: unknown, at: string) => T} Rule */
/** @typedef {string | boolean | number | null | Json[] | {[key: string]: Json}} Json */
/** @typedef {{[key: string]: Json}} JsonObject */

/** @param {unknown} value @param {string} at */
export function object(value, at) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${at}: expected an object`);
  }
  return /** @type {Record<string, unknown>} */ (value);
}

/**
 * @template {Record<string, Rule<unknown>>} T
 * @param {T} fields
 * @param {boolean} [strict]
 * @returns {Rule<{[K in keyof T]: ReturnType<T[K]>}>}
 */
export function shape(fields, strict = true) {
  return (value, at) => {
    const row = object(value, at);
    if (strict) {
      for (const key of Object.keys(row)) {
        if (!Object.hasOwn(fields, key))
          throw new Error(`${at}: unknown field ${JSON.stringify(key)}`);
      }
    }
    return /** @type {{[K in keyof T]: ReturnType<T[K]>}} */ (
      Object.fromEntries(
        Object.entries(fields).map(([key, rule]) => [
          key,
          rule(Object.hasOwn(row, key) ? row[key] : undefined, `${at}.${key}`),
        ]),
      )
    );
  };
}

/** @param {unknown} value @param {string} at */
export function text(value, at) {
  if (typeof value !== "string") throw new Error(`${at}: expected a string`);
  return value;
}

/** @param {unknown} value @param {string} at */
export function label(value, at) {
  const result = text(value, at);
  if (!result.trim()) throw new Error(`${at}: expected a nonblank string`);
  return result;
}

/** @param {unknown} value @param {string} at */
export function boolean(value, at) {
  if (typeof value !== "boolean") throw new Error(`${at}: expected a boolean`);
  return value;
}

/** @template T @param {Rule<T>} rule @returns {Rule<T | null>} */
export function nullable(rule) {
  return (value, at) => (value === null ? null : rule(value, at));
}

/** @template T @param {Rule<T>} rule @returns {Rule<T | undefined>} */
export function optional(rule) {
  return (value, at) => (value === undefined ? undefined : rule(value, at));
}

/** @template T @param {Rule<T>} rule @returns {Rule<T[]>} */
export function list(rule) {
  return (value, at) => {
    if (!Array.isArray(value)) throw new Error(`${at}: expected an array`);
    return value.map((item, index) => rule(item, `${at}[${index}]`));
  };
}

/** @template {string} T @param {readonly T[]} choices @returns {Rule<T>} */
export function oneOf(choices) {
  return (value, at) => {
    const match = choices.find((choice) => choice === value);
    if (match === undefined)
      throw new Error(`${at}: expected ${choices.join(" or ")}`);
    return match;
  };
}

const terminalControls = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/** @param {string} char */
function escapeCodeUnits(char) {
  return char
    .split("")
    .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");
}

/** @param {string} value */
export function safeText(value) {
  return value.replace(terminalControls, escapeCodeUnits);
}

/** @param {unknown} value */
export function json(value) {
  const encoded = JSON.stringify(value, null, 2).replace(
    terminalControls,
    (char) => (char === "\n" ? char : escapeCodeUnits(char)),
  );
  return `${encoded}\n`;
}
