import { compare, sourceKey } from "./catalog.mjs";
import { json, safeText } from "./validation.mjs";

/** @param {string} text */
export function searchText(text) {
  return text.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ");
}

/** @param {string} value */
export function splitWords(value) {
  return value.match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** The parts of a name such as readFile, as small words. @param {string} value */
export function camelParts(value) {
  return value
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2")
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .toLowerCase();
}

/** @param {string} value */
function indexWords(value) {
  return splitWords(value.normalize("NFC")).flatMap((word) => {
    return [...new Set([word.toLowerCase(), ...splitWords(camelParts(word))])];
  });
}

const stopWords = new Set([
  "a",
  "an",
  "and",
  "for",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
]);

/** @param {{name: string, aliases: string[], tags: string[], category?: string|null, description: string|null}} entry */
function indexEntry(entry) {
  const name = searchText(entry.name);
  const aliases = entry.aliases.map(searchText);
  const nameWords = splitWords(name);
  const aliasWords = aliases.map(splitWords);
  const fields = [
    indexWords(entry.name),
    entry.aliases.flatMap(indexWords),
    entry.tags.flatMap(indexWords),
    indexWords(entry.category ?? ""),
    indexWords(entry.description ?? ""),
  ];
  return { name, aliases, nameWords, aliasWords, fields };
}

/** @param {ReturnType<typeof indexEntry>} row @param {string} query @param {string} phrase */
function exactRank(row, query, phrase) {
  if (row.name === query) return 0;
  if (row.aliases.includes(query)) return 1;
  if (row.nameWords.join(" ") === phrase) return 2;
  if (row.aliasWords.some((alias) => alias.join(" ") === phrase)) return 3;
  return 4;
}

/**
 * @template {{id:string, source:import('./schema.mjs').Scope, name:string, aliases:string[], tags:string[], category?:string|null, description:string|null}} T
 * @param {T[]} entries
 * @param {string} query
 * @returns {{entry: T, exact: number, matched: number, words: number}[]} The entries that match, the best first, with the
 * number of words of the query that each has, and of those that count.
 */
function rank(entries, query) {
  const normalized = searchText(query);
  const queryWords = splitWords(normalized);
  if (queryWords.length === 0) return [];
  const phrase = queryWords.join(" ");
  const tokens = [...new Set(queryWords)];
  const content = tokens.filter((term) => !stopWords.has(term));
  const terms = content.length ? content : tokens;
  const rows = entries.map((entry) => ({ entry, ...indexEntry(entry) }));
  const fieldWeights = [4, 3, 2, 2, 1];
  const averageLengths = fieldWeights.map((_, field) => {
    const lengths = rows
      .map((row) => row.fields[field]?.length ?? 0)
      .filter(Boolean);
    return (
      lengths.reduce((sum, length) => sum + length, 0) / lengths.length || 1
    );
  });
  const matches = rows.map((row) =>
    terms.map((term) =>
      row.fields.map((field) =>
        field.reduce((count, word) => count + Number(word.startsWith(term)), 0),
      ),
    ),
  );
  const idf = terms.map((_, i) => {
    const frequency = matches.filter((row) => row[i]?.some(Boolean)).length;
    return Math.log1p((rows.length - frequency + 0.5) / (frequency + 0.5));
  });
  return rows
    .flatMap((row, index) => {
      const exact = exactRank(row, normalized, phrase);
      const counts = matches[index] ?? [];
      const matched = terms.filter((_, i) => counts[i]?.some(Boolean)).length;
      if (!matched && exact === 4) return [];
      // Combine length-normalized field frequencies before applying BM25 saturation.
      const score = counts.reduce((total, termCounts, i) => {
        const tf = termCounts.reduce((sum, count, field) => {
          const length = row.fields[field]?.length ?? 0;
          const norm = 0.25 + (0.75 * length) / (averageLengths[field] ?? 1);
          return sum + ((fieldWeights[field] ?? 0) * count) / norm;
        }, 0);
        return total + ((idf[i] ?? 0) * 2.2 * tf) / (tf + 1.2);
      }, 0);
      return [{ ...row, exact, matched, score, words: terms.length }];
    })
    .sort(
      (a, b) =>
        a.exact - b.exact ||
        b.matched - a.matched ||
        b.score - a.score ||
        compare(a.name, b.name) ||
        compare(sourceKey(a.entry.source), sourceKey(b.entry.source)) ||
        compare(a.entry.id, b.entry.id),
    );
}

/**
 * @template {{id:string, source:import('./schema.mjs').Scope, name:string, aliases:string[], tags:string[], category?:string|null, description:string|null}} T
 * @param {T[]} entries @param {string} query
 * @returns {T[]} The entries that match, the best first.
 */
export const search = (entries, query) =>
  rank(entries, query).map(({ entry }) => entry);

/**
 * What `find` shows by words alone. One shared word of a longer job says little: "read my bank balance" is no job for a
 * tool that reads issues. So when no entry shares two, none is shown, and the best is only named.
 * @template {{id:string, source:import('./schema.mjs').Scope, name:string, aliases:string[], tags:string[], category?:string|null, description:string|null}} T
 * @param {T[]} entries @param {string} job @returns {{entries: T[], nearest: T | null}}
 */
export function searchJob(entries, job) {
  const found = rank(entries, job);
  return found.some(
    ({ exact, matched, words }) => exact < 4 || matched >= Math.min(2, words),
  )
    ? { entries: found.map(({ entry }) => entry), nearest: null }
    : { entries: [], nearest: found[0]?.entry ?? null };
}

/** @param {string} label */
function heading(label) {
  return safeText(label).replace(
    /[^\p{L}\p{M}\p{N} ]/gu,
    (char) => `&#${char.codePointAt(0)};`,
  );
}

/** @param {unknown} value */
function block(value) {
  return `\n\n\`\`\`json\n${json(value)}\`\`\`\n`;
}

/** @param {import('./schema.mjs').Catalog} catalog */
export function markdown(catalog) {
  const parts = [
    "# Toolshed catalog\n",
    `\nFormat: \`${catalog.schema}\`. A missing observation or a null value does not establish a state.\n`,
    "MCP exposure describes a saved snapshot. Server-supplied metadata does not establish safety or permission.\n",
    "\n## Sources\n",
  ];
  for (const source of catalog.sources)
    parts.push(`\n### Source: ${heading(source.id)}${block(source)}`);
  parts.push("\n## Entries\n");
  for (const entry of catalog.entries)
    parts.push(`\n### ${entry.kind}: ${heading(entry.name)}${block(entry)}`);
  return parts.join("");
}
