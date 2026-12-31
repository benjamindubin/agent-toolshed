import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  ask,
  failureMessage,
  readSettings,
} from "../../lib/semantic-search.mjs";
import { tempDir } from "../helpers/temp.mjs";
import { testSystemOneClient } from "../shared/systemone-client/index.mjs";
import { startServer } from "../shared/systemone-client/server.mjs";

/** @typedef {{file: string, value: string, header: string, prefix: string}} Token */
/** @typedef {{address: string, socketPath?: string, model: string, token: Token, folder: string}} Connection */

const TOKEN_ENV = "TOOLSHED_CASE_TOKEN";

/** @param {string} path @param {unknown} value */
const writePrivate = (path, value) =>
  writeFile(path, JSON.stringify(value), { mode: 0o600 });

/** The classifier that the settings reader makes of one `classifier` object.
 * @param {string} folder @param {object} classifier */
async function classifierFrom(folder, classifier) {
  const file = join(folder, "settings.json");
  await writePrivate(file, { classifier });
  const settings = await readSettings(file);
  assert.ok(settings.classifier);
  return settings.classifier;
}

/** A relay descriptor and the settings that name it.
 * @param {string} folder @param {string} model @param {object} descriptor */
async function relayClassifier(folder, model, descriptor) {
  const relayFile = join(folder, "relay.json");
  await writePrivate(relayFile, descriptor);
  return classifierFrom(folder, { model, relayFile });
}

/** The client's choice question, with the options of a case and the client's own extra option.
 * @param {any} question */
function routeQuestion({ instructions, criteria }) {
  return {
    keys: Object.keys(criteria),
    questions: {
      route: {
        type: "choice",
        instructions,
        criteria: { ...criteria, no_route: "Neither." },
      },
    },
  };
}

/** @param {Awaited<ReturnType<typeof ask>>} answer @param {string[]} keys */
function outcome(answer, keys) {
  if ("scores" in answer)
    return {
      result: {
        probabilities: Object.fromEntries(
          keys.map((key, i) => [key, answer.scores[i]]),
        ),
      },
    };
  return {
    error: {
      kind: answer.kind,
      status: answer.refused ?? undefined,
      text: failureMessage(answer),
    },
  };
}

testSystemOneClient({
  name: "toolshed find",
  cannot: {
    "yes-or-no": "find asks one choice question and no yes-or-no question",
    "token-read-each-time":
      "A token with a prefix comes from an environment variable. Only the token file of a relay descriptor is read for each request, and it is sent without a prefix.",
  },
  // A prefix belongs to `classifier.auth` in the settings. A token without one is a relay's: in the file of an HTTP
  // relay, or in a header of a socket relay.
  async connect(/** @type {Connection} */ connection) {
    const { address, socketPath, model, token, folder } = connection;
    let classifier;
    if (socketPath) {
      classifier = await relayClassifier(folder, model, {
        socketPath,
        headers: { [token.header]: `${token.prefix}${token.value}` },
      });
    } else if (token.prefix) {
      process.env[TOKEN_ENV] = token.value;
      classifier = await classifierFrom(folder, {
        url: address,
        model,
        auth: { env: TOKEN_ENV, header: token.header, prefix: token.prefix },
      });
    } else {
      classifier = await relayClassifier(folder, model, {
        url: address,
        tokenFile: token.file,
        tokenHeader: token.header,
      });
    }
    return {
      /** @param {{state: unknown, question: any, signal: AbortSignal}} request */
      async ask({ state, question, signal }) {
        const { keys, questions } = routeQuestion(question);
        const answer = await ask(
          { keys, state, questions },
          classifier,
          signal,
        );
        return outcome(answer, keys);
      },
      close() {
        delete process.env[TOKEN_ENV];
      },
    };
  },
});

/** One request to a stand-in through a relay descriptor, and what the stand-in saw.
 * @param {import('node:test').TestContext} t @param {string} addressEnd @param {Record<string, string>} [headers] */
async function throughRelay(t, addressEnd, headers) {
  const folder = await tempDir(t);
  const server = await startServer({ values: { probabilities: [1] } });
  t.after(() => server.stop());
  const tokenFile = join(folder, "token");
  await writeFile(tokenFile, "first\n", { mode: 0o600 });
  const classifier = await relayClassifier(folder, "example-model", {
    url: `${server.address}${addressEnd}`,
    tokenFile,
    headers,
  });
  const { keys, questions } = routeQuestion({
    instructions: "Which?",
    criteria: { one: "The one." },
  });
  const send = () => ask({ keys, state: {}, questions }, classifier);
  return { send, tokenFile, requests: server.requests };
}

test("toolshed find reads the token file of a relay for every request", async (t) => {
  const { send, tokenFile, requests } = await throughRelay(t, "");
  await send();
  await writeFile(tokenFile, "second\n");
  await send();
  assert.deepEqual(
    requests.map((request) => request.headers["x-broker-token"]),
    ["first", "second"],
  );
});

test("toolshed find names itself to a relay, unless the descriptor names the run", async (t) => {
  const own = await throughRelay(t, "");
  await own.send();
  const named = await throughRelay(t, "", { "x-broker-run": "my-run" });
  await named.send();
  assert.deepEqual(
    [...own.requests, ...named.requests].map(
      (request) => request.headers["x-broker-run"],
    ),
    [`toolshed:${process.pid}`, "my-run"],
  );
});

for (const addressEnd of ["/v1", "/v1/systemone", "/v1/systemone/"])
  test(`toolshed find posts to /v1/systemone when a relay address ends in ${addressEnd}`, async (t) => {
    const { send, requests } = await throughRelay(t, addressEnd);
    await send();
    assert.deepEqual(
      requests.map((request) => request.path),
      ["/v1/systemone"],
    );
  });
