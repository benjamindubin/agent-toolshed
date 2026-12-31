// Runs the shared cases against the System One client of one repository. README.md describes the adapter.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "node:util";
import { startServer } from "./server.mjs";

/**
 * @typedef {{ header: string, prefix: string }} Token How the client sends its token.
 * @typedef {{ result: true, error?: undefined } | { result?: undefined, error: string, status?: number }} Expected
 * @typedef {Expected | { anyOf: Expected[], result?: undefined, error?: undefined }} Expect
 * @typedef {Record<string, unknown>} Result
 * @typedef {{ result?: Result, error?: { kind: string, status?: number, text: string }, output?: string }} Outcome
 * @typedef {{ id: string, name: string, question?: "yes-or-no" | "choice", overSocket?: boolean, addressEnd?: string,
 *   token?: Token, leave?: "gone" | "missing", cancel?: boolean, changeToken?: boolean, expect: Expect,
 *   reply?: import("./server.mjs").Reply & { redirect?: boolean } }} Case
 * @typedef {{ state: unknown, question: { type: string, instructions: string, criteria: Record<string, string> },
 *   values: import("./server.mjs").Values, result: Result }} SharedQuestion
 * @typedef {{ ask: (input: { state: unknown, question: SharedQuestion["question"], signal: AbortSignal }) =>
 *   Promise<Outcome>, close?: () => unknown }} Client
 * @typedef {{ name: string, connect: (options: any) => Client | Promise<Client>, cannot?: Record<string, string> }} Adapter
 *   README.md lists the options of `connect`.
 */

const { questions, cases } =
  /** @type {{ questions: Record<"yes-or-no" | "choice", SharedQuestion>, cases: Case[] }} */ (
    JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"))
  );

const FIRST_TOKEN = "first-token-4f9a1c7e";
const SECOND_TOKEN = "second-token-b83d26f0";
const DEFAULT_TOKEN = { header: "Authorization", prefix: "Bearer " };
const SOCKET_TOKEN = { header: "X-Classifier-Token", prefix: "" };
const ERROR_KINDS = ["answer", "cancelled", "redirect", "status", "unavailable"];

/** The names an adapter may use in `cannot` for several cases at once. @type {Record<string, (tc: Case) => boolean>} */
const GROUPS = {
  socket: (tc) => tc.overSocket === true,
  "yes-or-no": (tc) => tc.question === "yes-or-no",
  choice: (tc) => tc.question === "choice",
};

/**
 * The reason why this client cannot support this case, if its adapter gives one.
 * @param {Case} tc @param {Record<string, string>} cannot
 */
function reasonAgainst(tc, cannot) {
  const group = Object.keys(GROUPS).find((name) => name in cannot && GROUPS[name]?.(tc));
  return cannot[tc.id] ?? (group && cannot[group]);
}

/** @param {Adapter} adapter */
function checkAdapter({ name, connect, cannot = {} }) {
  assert.equal(typeof name, "string", "the adapter needs a name");
  assert.equal(typeof connect, "function", "the adapter needs a connect function");
  const known = new Set([...Object.keys(GROUPS), ...cases.map((tc) => tc.id)]);
  for (const [key, reason] of Object.entries(cannot)) {
    assert.ok(known.has(key), `cannot names "${key}", which is neither a case nor a group`);
    assert.ok(typeof reason === "string" && reason.trim(), `cannot.${key} needs a reason`);
  }
  assert.ok(!(cannot.choice && cannot["yes-or-no"]), "the client must support a choice or a yes-or-no question");
}

/**
 * The token must stand in the configured header, with the configured prefix, and nowhere else in the request.
 * @param {import("./server.mjs").ReceivedRequest} request @param {Token} token @param {string} value
 */
function checkRequest(request, token, value) {
  assert.equal(request.method, "POST");
  assert.equal(request.path, "/v1/systemone");
  const header = token.header.toLowerCase();
  assert.equal(request.headers[header], `${token.prefix}${value}`, `the header ${token.header}`);
  const elsewhere = Object.keys(request.headers).filter(
    (key) => key !== header && request.headers[key]?.includes(value),
  );
  assert.deepEqual(elsewhere, [], "other headers that hold the token");
  assert.ok(!request.text.includes(value), "the token stands in the body of the request");
}

/** @param {Outcome} outcome */
function checkNoToken(outcome) {
  const shown = `${inspect(outcome, { depth: Infinity, showHidden: true, maxStringLength: Infinity })}`;
  for (const token of [FIRST_TOKEN, SECOND_TOKEN]) {
    assert.ok(!shown.includes(token), "the token stands in what the client gives back or prints");
  }
}

/**
 * Text of the server may appear only behind the status number, on the same line.
 * @param {string} shown @param {string} serverText @param {number | undefined} status
 */
function checkServerText(shown, serverText, status) {
  for (const line of shown.split(/\r?\n/u)) {
    for (const part of serverText.split("\n").filter(Boolean)) {
      const at = line.indexOf(part);
      if (at < 0) continue;
      assert.ok(line.slice(0, at).includes(String(status)), `the client shows "${part}" as if it were its own text`);
    }
  }
}

/**
 * The entry of `expect` that an outcome is held against: the one of its kind and status, or else the nearest.
 * @param {Expect} expect @param {Outcome} outcome
 * @returns {Expected}
 */
export function expectedOutcome(expect, outcome) {
  const allowed = "anyOf" in expect ? expect.anyOf : [expect];
  const first = /** @type {Expected} */ (allowed[0]);
  if (!outcome.error) return allowed.find((one) => one.result) ?? first;
  const { kind, status } = outcome.error;
  const errors = allowed.flatMap((one) => (one.error === undefined ? [] : [one]));
  const sameKind = errors.filter((one) => one.error === kind);
  return sameKind.find((one) => !one.status || one.status === status) ?? sameKind[0] ?? errors[0] ?? first;
}

/** @param {Outcome} outcome @param {Case} tc @param {Result} result */
function checkOutcome(outcome, tc, result) {
  checkNoToken(outcome);
  assert.ok("result" in outcome !== "error" in outcome, "ask must give back either a result or an error");
  const expected = expectedOutcome(tc.expect, outcome);
  if (expected.result) {
    assert.equal(outcome.error, undefined, "the client must give a result");
    for (const [key, value] of Object.entries(result)) assert.deepEqual({ ...outcome.result }[key], value, key);
    return;
  }
  assert.equal(outcome.result, undefined, "the client must give an error and no result");
  assert.ok(outcome.error);
  const { kind, status, text } = outcome.error;
  assert.ok(ERROR_KINDS.includes(kind), `error.kind is ${inspect(kind)}, expected one of ${ERROR_KINDS.join(", ")}`);
  assert.equal(kind, expected.error, `error.kind, with the text: ${text}`);
  assert.ok(typeof text === "string" && text.trim(), "the error needs a text");
  if (expected.status) {
    assert.equal(status, expected.status, "error.status");
    if (tc.reply?.text) checkServerText(`${text}\n${outcome.output ?? ""}`, tc.reply.text, status);
  }
}

/** @param {Adapter} adapter @param {Case} tc @param {string} folder @param {(cleanup: () => unknown) => void} atEnd */
async function runCase(adapter, tc, folder, atEnd) {
  const { state, question, values, result } =
    questions[tc.question ?? (adapter.cannot?.["yes-or-no"] ? "choice" : "yes-or-no")];
  const start = async (/** @type {Omit<Parameters<typeof startServer>[0], "values">} */ options) => {
    const server = await startServer({ values, ...options });
    atEnd(() => server.stop());
    return server;
  };

  const { redirect, ...given } = tc.reply ?? {};
  /** @type {import("./server.mjs").Reply} */
  const reply = given;
  const second = redirect ? await start({}) : undefined;
  if (second) reply.redirectTo = `${second.address}/v1/systemone`;
  const server = await start({ reply: { ...reply, token: FIRST_TOKEN }, overSocket: tc.overSocket });

  const token = tc.token ?? (tc.overSocket ? SOCKET_TOKEN : DEFAULT_TOKEN);
  const file = join(folder, "token");
  writeFileSync(file, `${FIRST_TOKEN}\n`, { mode: 0o600 });
  const client = await adapter.connect({
    ...(tc.overSocket ? { socketPath: server.socketPath } : { address: `${server.address}${tc.addressEnd ?? ""}` }),
    model: "example-model",
    token: { ...token, file, value: FIRST_TOKEN },
    folder,
  });
  atEnd(() => client.close?.());
  if (tc.leave) await server.leave(tc.leave);

  const control = new AbortController();
  const ask = () => client.ask({ state, question, signal: control.signal });

  if (tc.cancel) {
    const arrived = server.nextRequest();
    const pending = ask();
    const request = await Promise.race([arrived, pending.then(() => undefined)]);
    assert.ok(request, "the client gave up before it was cancelled");
    // Once a whole second request has ended, the client has handled everything that reached it before that request.
    const passSecondRequest = async () => {
      const reached = server.nextRequest();
      const answered = client.ask({ state, question, signal: new AbortController().signal });
      const next = await Promise.race([reached, answered.then(() => undefined)]);
      assert.ok(next, "a second request must reach the server");
      next.release();
      checkOutcome(await answered, { ...tc, expect: { result: true } }, result);
    };
    // The client must have begun to read the first half. That the server has sent it does not show this.
    if (reply.hold === "half") await passSecondRequest();
    control.abort();
    // The rest of the answer stays held back. So a client that ignores the cancel never gets past this line, and the test
    // runner's own time limit ends the case.
    checkOutcome(await pending, tc, result);
    // The client has said that it was cancelled, so its connection must have ended. A request of the test's own gives the
    // server time to hear of that. The client takes no part in it, so it cannot use its next request to catch up.
    await server.passOwnRequest();
    assert.ok(request.isClosed(), "the client must close the connection of a cancelled request");
    // The client still works.
    await passSecondRequest();
  } else {
    checkOutcome(await ask(), tc, result);
  }

  if (second) assert.equal(second.requests.length, 0, "requests at the second address");
  if (tc.leave) return;
  assert.ok(server.requests.length > 0, "the client sent no request");
  for (const request of server.requests) checkRequest(request, token, FIRST_TOKEN);

  if (tc.changeToken) {
    const before = server.requests.length;
    writeFileSync(file, `${SECOND_TOKEN}\n`, { mode: 0o600 });
    checkOutcome(await ask(), tc, result);
    assert.ok(server.requests.length > before, "the client sent no second request");
    for (const request of server.requests.slice(before)) checkRequest(request, token, SECOND_TOKEN);
  }
}

/**
 * Register one test for each shared case. A case that the adapter lists in `cannot` is skipped with that reason.
 * @param {Adapter} adapter
 */
export function testSystemOneClient(adapter) {
  checkAdapter(adapter);
  for (const tc of cases) {
    const reason = reasonAgainst(tc, adapter.cannot ?? {});
    test(`${adapter.name} ${tc.name} [${tc.id}]`, { skip: reason ?? false }, async (t) => {
      const folder = realpathSync(mkdtempSync(join(tmpdir(), "systemone-case-")));
      /** @type {(() => unknown)[]} */
      const cleanups = [];
      // The runner calls this also when it ends a case that hangs.
      t.after(async () => {
        // All start at once: a client may wait for an answer that only the end of the server cuts off.
        const ended = await Promise.allSettled(cleanups.reverse().map(async (cleanup) => cleanup()));
        // The folder goes last: a client may still read its files while it closes.
        rmSync(folder, { recursive: true, force: true });
        for (const end of ended) if (end.status === "rejected") throw end.reason;
      });
      await runCase(adapter, tc, folder, (cleanup) => cleanups.push(cleanup));
    });
  }
}
