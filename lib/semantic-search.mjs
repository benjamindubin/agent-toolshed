import { request as httpRequest } from "node:http";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { entryKey } from "./catalog.mjs";
import { errorCode, parseJson, readRegular } from "./io.mjs";
import { messages } from "./messages.mjs";
import { readRelay, systemOnePath } from "./relay.mjs";
import { search } from "./view.mjs";

/** @typedef {{ url: string, headers: Headers, auth?: {env: string, header: string, prefix: string} }} DirectEndpoint */
/** @typedef {{model: string} & (DirectEndpoint | {relayFile: string})} Classifier */
/** @typedef {{ catalog: string | undefined, packageEntries: boolean, classifier: Classifier | null, rankBar: number, resultLimit: number, findMinScore: number, findMinShare: number, descriptionLength: number, sendDescriptions: boolean }} SearchSettings */
/** @typedef {import('./schema.mjs').Entry} Entry */
/** @typedef {'status' | 'answer' | 'redirect' | 'unavailable' | 'cancelled'} FailureKind */
/** `refused` is the HTTP status of a `status` failure, and null for every other kind.
 * @typedef {{refused: number | null, kind: FailureKind}} Failure */

export const DEFAULT_RANK_BAR = 3;
export const DEFAULT_RESULT_LIMIT = 3;
export const DEFAULT_FIND_MIN_SCORE = 0.02;
export const DEFAULT_FIND_MIN_SHARE = 0.1;
export const DEFAULT_DESCRIPTION_LENGTH = 80;
export const DEFAULT_SEND_DESCRIPTIONS = true;

/** A question takes 255 options, and no_route is one of them. */
export const MAX_TOOLS = 254;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string} */
function nonblank(value) {
  return typeof value === "string" && value.trim() !== "";
}

/** @param {unknown} value @returns {Classifier} */
function classifier(value) {
  const bad = () => new Error(messages.searchSettingsInvalid);
  if (!record(value) || !nonblank(value.model)) throw bad();
  const { model, auth, relayFile } = value;
  if (relayFile !== undefined) {
    if (
      !nonblank(relayFile) ||
      !isAbsolute(relayFile) ||
      value.url !== undefined ||
      auth !== undefined ||
      value.headers !== undefined
    )
      throw bad();
    return { model, relayFile };
  }
  if (!nonblank(value.url)) throw bad();
  let url;
  try {
    url = new URL(value.url);
  } catch {
    throw bad();
  }
  if (
    url.username ||
    url.password ||
    url.href.includes("?") ||
    url.href.includes("#") ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw bad();
  // An address without a path, or one that already names the endpoint, leads to /v1/systemone. Any other path stands.
  const path = url.pathname.replace(/\/+$/u, "");
  if (path === "" || path.endsWith("/v1/systemone"))
    url.pathname = systemOnePath(path);
  const headers = new Headers();
  if (value.headers !== undefined) {
    if (!record(value.headers)) throw bad();
    try {
      for (const [name, text] of Object.entries(value.headers)) {
        if (typeof text !== "string") throw bad();
        headers.set(name, text);
      }
    } catch {
      throw bad();
    }
  }
  if (auth === undefined) return { url: url.href, model, headers };
  if (!record(auth) || !nonblank(auth.env)) throw bad();
  const { env, header = "Authorization", prefix = "Bearer " } = auth;
  if (!nonblank(header) || typeof prefix !== "string") throw bad();
  try {
    new Headers({ [header]: `${prefix}example` });
  } catch {
    throw bad();
  }
  return { url: url.href, model, headers, auth: { env, header, prefix } };
}

/** @param {string} [home] @param {Record<string, string | undefined>} [env] */
export function searchSettingsPath(home = homedir(), env = process.env) {
  const xdg = env.XDG_CONFIG_HOME;
  const configHome = xdg && isAbsolute(xdg) ? xdg : join(home, ".config");
  return join(configHome, "toolshed", "settings.json");
}

/** @param {unknown} value @param {number} missing @param {number} [lowest] @returns {number} */
function wholeNumber(value, missing, lowest = 1) {
  if (value === undefined || value === null) return missing;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < lowest
  ) {
    throw new Error(messages.searchSettingsInvalid);
  }
  return value;
}

/** @param {unknown} value @param {number} missing @returns {number} */
function parseScore(value, missing) {
  if (value === undefined || value === null) return missing;
  if (typeof value !== "number" || !(value >= 0 && value <= 1))
    throw new Error(messages.searchSettingsInvalid);
  return value;
}

/** @param {unknown} value @param {boolean} missing @returns {boolean} */
function onOff(value, missing) {
  if (value === undefined || value === null) return missing;
  if (typeof value !== "boolean")
    throw new Error(messages.searchSettingsInvalid);
  return value;
}

/** @param {unknown} value */
function catalogPath(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !isAbsolute(value))
    throw new Error(messages.searchSettingsInvalid);
  return value;
}

/** Which entries the queries read. @param {Record<string, unknown>} value */
function catalogSettings(value) {
  return {
    catalog: catalogPath(value.catalog),
    packageEntries: onOff(value.packageEntries, true),
  };
}

/** @param {Record<string, unknown>} value @returns {SearchSettings} */
function searchSettings(value) {
  return {
    ...catalogSettings(value),
    classifier: value.classifier == null ? null : classifier(value.classifier),
    rankBar: wholeNumber(value.rankBar, DEFAULT_RANK_BAR),
    resultLimit:
      value.resultLimit === "all"
        ? Infinity
        : wholeNumber(value.resultLimit, DEFAULT_RESULT_LIMIT),
    findMinScore: parseScore(value.findMinScore, DEFAULT_FIND_MIN_SCORE),
    findMinShare: parseScore(value.findMinShare, DEFAULT_FIND_MIN_SHARE),
    descriptionLength: wholeNumber(
      value.descriptionLength,
      DEFAULT_DESCRIPTION_LENGTH,
      0,
    ),
    sendDescriptions: onOff(value.sendDescriptions, DEFAULT_SEND_DESCRIPTIONS),
  };
}

/** The object in the settings file. Without a file at the usual place, it is empty.
 * @param {string} [explicit] @param {string} [home] @returns {Promise<Record<string, unknown>>} */
async function settingsObject(explicit, home) {
  const path =
    explicit ??
    (home === undefined ? searchSettingsPath() : searchSettingsPath(home, {}));
  let bytes;
  try {
    bytes = await readRegular(path);
  } catch (error) {
    if (!explicit && errorCode(error) === "ENOENT") return {};
    throw new Error(messages.searchSettingsUnreadable);
  }
  let value;
  try {
    value = parseJson(bytes, path);
  } catch {
    throw new Error(messages.searchSettingsInvalid);
  }
  if (!record(value)) throw new Error(messages.searchSettingsInvalid);
  return value;
}

/** @param {string | undefined} explicit @param {string} [home] @returns {Promise<SearchSettings>} */
export async function readSettings(explicit, home) {
  return searchSettings(await settingsObject(explicit, home));
}

/** The settings that say which entries to read. The other settings may be wrong. */
export async function readCatalogSettings() {
  return catalogSettings(await settingsObject());
}

const noRoute = "no_route";

/**
 * The probability of each candidate, or null when the answer is not usable.
 * @param {unknown} data @param {string[]} keys @returns {number[] | null}
 */
export function probabilitiesOf(data, keys) {
  if (!record(data) || !record(data.answers) || !record(data.answers.route))
    return null;
  const { type, choice, probabilities } = data.answers.route;
  const all = [...keys, noRoute];
  if (
    type !== "choice" ||
    typeof choice !== "string" ||
    !all.includes(choice) ||
    !record(probabilities)
  )
    return null;
  if (Object.keys(probabilities).length !== all.length) return null;
  /** @type {Map<string, number>} */
  const scores = new Map();
  for (const key of all) {
    const score = probabilities[key];
    if (
      typeof score !== "number" ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > 1
    )
      return null;
    scores.set(key, score);
  }
  const winner = scores.get(choice) ?? 0;
  if ([...scores.values()].some((score) => score > winner)) return null;
  return keys.map((key) => scores.get(key) ?? 0);
}

/** @param {DirectEndpoint} setting */
function directEndpoint(setting) {
  const headers = new Headers(setting.headers);
  if (setting.auth) {
    const token = process.env[setting.auth.env];
    if (!token) return null;
    headers.set(setting.auth.header, setting.auth.prefix + token);
  }
  return { url: setting.url, headers };
}

/** @param {FailureKind} kind @returns {Failure} */
function failure(kind) {
  return { refused: null, kind };
}

/** The failure for a status that is not 2xx. A redirect is never followed.
 * @param {number} status @returns {Failure} */
function statusFailure(status) {
  return status >= 300 && status < 400
    ? failure("redirect")
    : { refused: status, kind: "status" };
}

/** What a person reads about a request that brought no ranking.
 * @param {Failure} failed */
export function failureMessage({ refused, kind }) {
  if (refused !== null) return messages.classifierRefused(refused);
  return kind === "redirect"
    ? messages.classifierRedirected
    : messages.classifierFallback;
}

/**
 * @param {string} socketPath
 * @param {Headers} headers
 * @param {string} body
 * @param {AbortSignal} [signal]
 * @returns {Promise<{data: unknown} | Failure>}
 */
function postJsonOverSocket(socketPath, headers, body, signal) {
  return new Promise((resolve) => {
    /** @type {Record<string, string>} */
    const requestHeaders = {};
    for (const [key, value] of headers.entries()) requestHeaders[key] = value;
    requestHeaders["content-length"] = String(Buffer.byteLength(body));
    let settled = false;
    /** @param {{data: unknown} | Failure} value */
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const req = httpRequest(
      {
        socketPath,
        path: "/v1/systemone",
        method: "POST",
        headers: requestHeaders,
        agent: false,
        ...(signal ? { signal } : {}),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          // The rest of a refusal is not needed, and it may never come.
          finish(statusFailure(status));
          req.destroy();
          return;
        }
        /** @type {Buffer[]} */
        const chunks = [];
        res.on("data", (chunk) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
        });
        res.on("error", () => finish(failure("unavailable")));
        res.on("aborted", () => finish(failure("unavailable")));
        res.on("end", () => {
          if (!res.complete) {
            finish(failure("unavailable"));
            return;
          }
          try {
            finish({
              data: JSON.parse(Buffer.concat(chunks).toString("utf8")),
            });
          } catch {
            finish(failure("answer"));
          }
        });
      },
    );
    req.on("error", () => finish(failure("unavailable")));
    req.end(body);
  });
}

/**
 * One request with one choice question named route.
 * @param {{keys: string[], state: unknown, questions: unknown}} question
 * @param {Classifier} setting
 * @param {AbortSignal} [signal] Ends the wait for the answer.
 * @returns {Promise<{scores: number[]} | Failure>}
 */
export async function ask({ keys, state, questions }, setting, signal) {
  // An ended wait looks like a lost connection, so the signal decides between the two.
  const lost = () => failure(signal?.aborted ? "cancelled" : "unavailable");
  try {
    const endpoint =
      "relayFile" in setting
        ? await readRelay(setting.relayFile)
        : directEndpoint(setting);
    if (endpoint === null) return lost();
    const { headers } = endpoint;
    headers.set("content-type", "application/json");
    const body = JSON.stringify({ model: setting.model, state, questions });
    let answer;
    if ("socketPath" in endpoint) {
      answer = await postJsonOverSocket(
        endpoint.socketPath,
        headers,
        body,
        signal,
      );
    } else {
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers,
        body,
        redirect: "manual",
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return statusFailure(response.status);
      }
      const text = await response.text();
      try {
        answer = { data: JSON.parse(text) };
      } catch {
        return failure("answer");
      }
    }
    if ("kind" in answer)
      return answer.kind === "unavailable" ? lost() : answer;
    const scores = probabilitiesOf(answer.data, keys);
    return scores === null ? failure("answer") : { scores };
  } catch {
    return lost();
  }
}

/**
 * What the classifier reads about a tool. The start of the description stands in for aliases that nobody wrote.
 * @param {Pick<Entry, 'name' | 'aliases' | 'description'>} entry
 * @param {number} descriptionLength The most characters of a description, where 0 leaves it out.
 */
function optionText({ name, aliases, description }, descriptionLength) {
  if (aliases.length > 0) return [name, ...aliases].join("; ");
  const line = (description ?? "").replace(/\s+/gu, " ").trim();
  // Array.from counts whole characters, so the cut never splits a surrogate pair.
  const start = Array.from(line).slice(0, descriptionLength).join("");
  return start ? `${name}: ${start}` : name;
}

/**
 * The tools themselves as the options of one short question, so that a whole catalog fits one quick request.
 * @param {readonly Pick<Entry, 'name' | 'aliases' | 'description'>[]} entries @param {string} job
 * @param {number} descriptionLength
 */
export function toolQuestion(entries, job, descriptionLength) {
  const keys = entries.map((_, i) => `t${i}`);
  /** @type {Record<string, string>} */
  const criteria = Object.fromEntries(
    entries.map((entry, i) => [keys[i], optionText(entry, descriptionLength)]),
  );
  criteria[noRoute] = "No tool here does the job, or the request is only talk.";
  return {
    keys,
    state: { request: job },
    questions: {
      route: {
        type: "choice",
        instructions:
          "Which tool does the job in `request`? Match what the person wants done, and every account, place or limit they name. Choose no_route when no tool does it.",
        criteria,
      },
    },
  };
}

/**
 * Ask which tools do the job. An endpoint can refuse a question for its size or its text, so a refused question that
 * held descriptions is asked once more without them.
 * @param {Entry[]} entries @param {string} job @param {Classifier} setting
 * @param {number} descriptionLength @param {AbortSignal} [signal] Ends the wait for both answers together.
 */
async function askAboutTools(entries, job, setting, descriptionLength, signal) {
  const answer = await ask(
    toolQuestion(entries, job, descriptionLength),
    setting,
    signal,
  );
  const again =
    "refused" in answer &&
    (answer.refused === 413 || answer.refused === 422) &&
    entries.some(
      (entry) => optionText(entry, descriptionLength) !== optionText(entry, 0),
    );
  return again ? ask(toolQuestion(entries, job, 0), setting, signal) : answer;
}

/**
 * The entries that find shows for a job when it asks the classifier: those that fit, the best first, and then the
 * best keyword match. `check --questions` judges this same list.
 * @param {Entry[]} entries @param {string} job @param {Classifier} setting
 * @param {{findMinScore: number, findMinShare: number, descriptionLength: number, sendDescriptions: boolean, limit: number, signal?: AbortSignal | undefined}} options
 * @returns {Promise<{entries: Entry[], nearest: Entry | null} | Failure | {refused: null, tooMany: true}>} nearest: when no
 * tool fits, the best keyword match, which is no answer. tooMany: one question cannot hold all the tools, so none was asked.
 */
export async function matchTools(
  entries,
  job,
  setting,
  {
    findMinScore,
    findMinShare,
    descriptionLength,
    sendDescriptions,
    limit,
    signal,
  },
) {
  if (entries.length > MAX_TOOLS) return { refused: null, tooMany: true };
  const answer = await askAboutTools(
    entries,
    job,
    setting,
    sendDescriptions ? descriptionLength : 0,
    signal,
  );
  if ("refused" in answer) return answer;
  const ranked = entries
    .map((entry, index) => ({ entry, score: answer.scores[index] ?? 0 }))
    .sort((a, b) => b.score - a.score);
  const lowest = Math.max(findMinScore, findMinShare * (ranked[0]?.score ?? 0));
  const shown = ranked
    .filter(({ score }) => score >= lowest - Number.EPSILON)
    .map(({ entry }) => entry);
  const named = search(entries, job)[0];
  // A tool that the classifier just called unfit is no answer, however well its words match.
  if (shown.length === 0) return { entries: [], nearest: named ?? null };
  // The words of a short job often name the tool that the classifier passes over, so the best keyword match comes last.
  if (named && !shown.some((entry) => entryKey(entry) === entryKey(named)))
    shown.push(named);
  return { entries: shown.slice(0, limit), nearest: null };
}
