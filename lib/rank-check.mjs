import { entryKey, sourceKey } from "./catalog.mjs";
import { messages } from "./messages.mjs";
import {
  DEFAULT_DESCRIPTION_LENGTH,
  DEFAULT_FIND_MIN_SCORE,
  DEFAULT_FIND_MIN_SHARE,
  DEFAULT_RANK_BAR,
  DEFAULT_RESULT_LIMIT,
  DEFAULT_SEND_DESCRIPTIONS,
  MAX_TOOLS,
  matchTools,
} from "./semantic-search.mjs";
import { camelParts, searchJob, searchText, splitWords } from "./view.mjs";

export { DEFAULT_RANK_BAR };

/**
 * @typedef {import("./schema.mjs").Entry} Entry
 * @typedef {import("./schema.mjs").Scope} Scope
 * @typedef {import("./semantic-search.mjs").Classifier} Classifier
 * @typedef {{
 *   kind: "missing-questions" | "no-terms" | "uses-entry-name" | "rank-miss",
 *   entryId: string,
 *   entryName: string,
 *   source: Scope,
 *   question: string | null,
 *   rank: number | null,
 *   topIds: string[],
 * }} RankFailure
 */

/** @param {string} value */
const camelWords = (value) => splitWords(camelParts(value.normalize("NFC")));

/** @param {string[]} haystack @param {string[]} needle */
function containsWordSequence(haystack, needle) {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    let matched = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

/**
 * Return true when a task question contains the entry's display name as a contiguous word sequence
 * (including camelCase-split forms), without flagging unrelated substring overlaps.
 *
 * @param {string} question
 * @param {string} entryName
 */
export function questionUsesEntryName(question, entryName) {
  const normalizedName = searchText(entryName);
  const normalizedQuestion = searchText(question);
  if (!normalizedName || !normalizedQuestion) return false;
  const nameWords = splitWords(normalizedName);
  if (nameWords.length === 0) {
    return normalizedQuestion.includes(normalizedName);
  }
  const questionWords = splitWords(normalizedQuestion);
  if (containsWordSequence(questionWords, nameWords)) return true;
  const nameCamel = camelWords(entryName);
  const questionCamel = camelWords(question);
  return containsWordSequence(questionCamel, nameCamel);
}

/**
 * Check that find shows every active catalog entry within the rank bar for each of its taskQuestions. The other
 * options are find's own settings, so that the check ranks as the command does.
 *
 * @param {Entry[]} entries
 * @param {{ rankBar?: number, classifier?: Classifier | null, resultLimit?: number, findMinScore?: number, findMinShare?: number, descriptionLength?: number, sendDescriptions?: boolean }} [options]
 * @returns {Promise<{ failures: RankFailure[] }>}
 */
export async function checkTaskQuestions(
  entries,
  {
    rankBar = DEFAULT_RANK_BAR,
    classifier = null,
    resultLimit = DEFAULT_RESULT_LIMIT,
    findMinScore = DEFAULT_FIND_MIN_SCORE,
    findMinShare = DEFAULT_FIND_MIN_SHARE,
    descriptionLength = DEFAULT_DESCRIPTION_LENGTH,
    sendDescriptions = DEFAULT_SEND_DESCRIPTIONS,
  } = {},
) {
  /** @type {RankFailure[]} */
  const failures = [];

  for (const entry of entries) {
    if (entry.lifecycle === "retired" || entry.lifecycle === "disabled") {
      continue;
    }
    const questions = entry.taskQuestions ?? [];
    if (questions.length === 0) {
      failures.push({
        kind: "missing-questions",
        entryId: entry.id,
        entryName: entry.name,
        source: entry.source,
        question: null,
        rank: null,
        topIds: [],
      });
      continue;
    }

    const targetKey = entryKey(entry);
    for (const question of questions) {
      if (splitWords(searchText(question)).length === 0) {
        failures.push({
          kind: "no-terms",
          entryId: entry.id,
          entryName: entry.name,
          source: entry.source,
          question,
          rank: null,
          topIds: [],
        });
        continue;
      }
      if (questionUsesEntryName(question, entry.name)) {
        failures.push({
          kind: "uses-entry-name",
          entryId: entry.id,
          entryName: entry.name,
          source: entry.source,
          question,
          rank: null,
          topIds: [],
        });
        continue;
      }

      let shown;
      if (classifier !== null) {
        const outcome = await matchTools(entries, question, classifier, {
          findMinScore,
          findMinShare,
          descriptionLength,
          sendDescriptions,
          limit: resultLimit,
        });
        if ("refused" in outcome) {
          throw new Error(
            "tooMany" in outcome
              ? messages.checkTooManyTools(MAX_TOOLS, entries.length)
              : messages.checkClassifierUnavailable,
          );
        }
        shown = outcome.entries;
      } else {
        shown = searchJob(entries, question).entries;
      }
      const position = shown.findIndex((row) => entryKey(row) === targetKey);
      if (position === -1 || position + 1 > rankBar) {
        failures.push({
          kind: "rank-miss",
          entryId: entry.id,
          entryName: entry.name,
          source: entry.source,
          question,
          rank: position === -1 ? null : position + 1,
          topIds: shown.slice(0, rankBar).map((row) => row.id),
        });
      }
    }
  }

  return { failures };
}

/**
 * Format rank-check failures as plain single-line diagnostic messages.
 *
 * @param {RankFailure[]} failures
 * @param {number} rankBar
 * @returns {string[]}
 */
export function formatRankFailures(failures, rankBar) {
  return failures.map((failure) => {
    const scope = sourceKey(failure.source);
    const id = JSON.stringify(failure.entryId);
    if (failure.kind === "missing-questions") {
      return `entry ${id} (${scope}) has no taskQuestions`;
    }
    const question = JSON.stringify(failure.question ?? "");
    if (failure.kind === "no-terms") {
      return `entry ${id} (${scope}) question ${question} has no search terms`;
    }
    if (failure.kind === "uses-entry-name") {
      return `entry ${id} (${scope}) question ${question} uses the entry name ${JSON.stringify(failure.entryName)}`;
    }
    const top = failure.topIds.length
      ? `, top results: ${failure.topIds.join(", ")}`
      : "";
    if (failure.rank === null) {
      return `entry ${id} (${scope}) did not appear in the results (required rank ${rankBar} or better) for ${question}${top}`;
    }
    return `entry ${id} (${scope}) ranked #${failure.rank} (required rank ${rankBar} or better) for ${question}${top}`;
  });
}
