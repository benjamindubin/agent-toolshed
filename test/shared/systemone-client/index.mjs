// Runs the shared cases against the System One client of one repository. README.md describes the adapter.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "node:util";
import { startServer } from "./server.mjs";

const { questions, cases } = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));

const FIRST_TOKEN = "first-token-4f9a1c7e";
const SECOND_TOKEN = "second-token-b83d26f0";
const DEFAULT_TOKEN = { header: "Authorization", prefix: "Bearer " };
const SOCKET_TOKEN = { header: "X-Classifier-Token", prefix: "" };
const ERROR_KINDS = ["answer", "cancelled", "redirect", "status", "unavailable"];

/** The names an adapter may use in `cannot` for several cases at once. */
const GROUPS = {
  socket: (tc) => tc.overSocket === true,
  "yes-or-no": (tc) => tc.question === "yes-or-no",
  choice: (tc) => tc.question === "choice",
};

/** The reason why this client cannot support this case, if its adapter gives one. */
function reasonAgainst(tc, cannot) {
  const group = Object.keys(GROUPS).find((name) => name in cannot && GROUPS[name](tc));
  return cannot[tc.id] ?? (group && cannot[group]);
}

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

/** The token must stand in the configured header, with the configured prefix, and nowhere else in the request. */
function checkRequest(request, token, value) {
  assert.equal(request.method, "POST");
  assert.equal(request.path, "/v1/systemone");
  const header = token.header.toLowerCase();
  assert.equal(request.headers[header], `${token.prefix}${value}`, `the header ${token.header}`);
  const elsewhere = Object.keys(request.headers).filter((key) => key !== header && request.headers[key].includes(value));
  assert.deepEqual(elsewhere, [], "other headers that hold the token");
  assert.ok(!request.text.includes(value), "the token stands in the body of the request");
}

function checkNoToken(outcome) {
  const shown = `${inspect(outcome, { depth: Infinity, showHidden: true, maxStringLength: Infinity })}`;
  for (const token of [FIRST_TOKEN, SECOND_TOKEN]) {
    assert.ok(!shown.includes(token), "the token stands in what the client gives back or prints");
  }
}

/** Text of the server may appear only behind the status number, on the same line. */
function checkServerText(shown, serverText, status) {
  for (const line of shown.split(/\r?\n/u)) {
    for (const part of serverText.split("\n").filter(Boolean)) {
      const at = line.indexOf(part);
      if (at < 0) continue;
      assert.ok(line.slice(0, at).includes(String(status)), `the client shows "${part}" as if it were its own text`);
    }
  }
}

/** The entry of `expect` that an outcome is held against: the one of its kind and status, or else the nearest. */
export function expectedOutcome(expect, outcome) {
  const allowed = expect.anyOf ?? [expect];
  if (!("error" in outcome)) return allowed.find((one) => one.result) ?? allowed[0];
  const errors = allowed.filter((one) => one.error);
  const sameKind = errors.filter((one) => one.error === outcome.error?.kind);
  return sameKind.find((one) => !one.status || one.status === outcome.error.status) ?? sameKind[0] ?? errors[0] ?? allowed[0];
}

function checkOutcome(outcome, tc, result) {
  checkNoToken(outcome);
  assert.ok(("result" in outcome) !== ("error" in outcome), "ask must give back either a result or an error");
  const expected = expectedOutcome(tc.expect, outcome);
  if (expected.result) {
    assert.equal(outcome.error, undefined, "the client must give a result");
    for (const [key, value] of Object.entries(result)) assert.deepEqual({ ...outcome.result }[key], value, key);
    return;
  }
  assert.equal(outcome.result, undefined, "the client must give an error and no result");
  const { kind, status, text } = outcome.error;
  assert.ok(ERROR_KINDS.includes(kind), `error.kind is ${inspect(kind)}, expected one of ${ERROR_KINDS.join(", ")}`);
  assert.equal(kind, expected.error, `error.kind, with the text: ${text}`);
  assert.ok(typeof text === "string" && text.trim(), "the error needs a text");
  if (expected.status) {
    assert.equal(status, expected.status, "error.status");
    if (tc.reply.text) checkServerText(`${text}\n${outcome.output ?? ""}`, tc.reply.text, status);
  }
}

async function runCase(adapter, tc, atEnd) {
  const { state, question, values, result } = questions[tc.question ?? (adapter.cannot?.["yes-or-no"] ? "choice" : "yes-or-no")];
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "systemone-case-")));
  atEnd(() => rmSync(folder, { recursive: true, force: true }));
  const start = async (options) => {
    const server = await startServer({ values, ...options });
    atEnd(() => server.stop());
    return server;
  };

  const { redirect, ...reply } = tc.reply ?? {};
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
    const request = await Promise.race([arrived, pending]);
    assert.ok(request.isClosed, "the client gave up before it was cancelled");
    // Once a whole second request has ended, the client has handled everything that reached it before that request.
    const passSecondRequest = async () => {
      const reached = server.nextRequest().then((next) => ({ next }));
      const answered = client.ask({ state, question, signal: new AbortController().signal });
      const { next } = await Promise.race([reached, answered]);
      assert.ok(next, "a second request must reach the server while the first one is open");
      next.release();
      checkOutcome(await answered, { ...tc, expect: { result: true } }, result);
    };
    // The client must have begun to read the first half. That the server has sent it does not show this.
    if (tc.reply.hold === "half") await passSecondRequest();
    control.abort();
    await passSecondRequest();
    // The rest of the answer is still held back, so only the client can have ended this connection.
    const ended = request.isClosed();
    // A client that ignored the cancel still waits. With the whole answer it comes to an end, and the case fails.
    if (!ended) request.release();
    const outcome = await pending;
    assert.ok(ended, "the client must close the connection of a cancelled request");
    checkOutcome(outcome, tc, result);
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
 */
export function testSystemOneClient(adapter) {
  checkAdapter(adapter);
  for (const tc of cases) {
    const reason = reasonAgainst(tc, adapter.cannot ?? {});
    test(`${adapter.name} ${tc.name} [${tc.id}]`, { skip: reason ?? false }, async () => {
      const cleanups = [];
      try {
        await runCase(adapter, tc, (cleanup) => cleanups.push(cleanup));
      } finally {
        for (const cleanup of cleanups.reverse()) await cleanup();
      }
    });
  }
}
