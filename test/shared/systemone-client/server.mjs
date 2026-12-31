// A stand-in for the classifier service. It records every request and answers as a case tells it.
import { mkdtempSync, realpathSync, renameSync, rmSync } from "node:fs";
import { createServer, request as sendRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * How to answer, see "Replies" in README.md.
 * @typedef {{ status?: number, text?: string, token?: string, redirectTo?: string, hold?: "all" | "half",
 *   cut?: boolean, leaveOutAnswers?: boolean, change?: Record<string, unknown>, firstProbability?: unknown,
 *   extraProbability?: Record<string, unknown>, extraFields?: Record<string, unknown> }} Reply
 * @typedef {{ probability?: number, probabilities?: number[] }} Values The probabilities of a right answer.
 * @typedef {{ type?: string, criteria?: Record<string, string> }} Question
 * @typedef {{ method: string | undefined, path: string | undefined, headers: import("node:http").IncomingHttpHeaders,
 *   text: string, json: any, isClosed: () => boolean, release: () => void }} ReceivedRequest
 * @typedef {Awaited<ReturnType<typeof startServer>>} Server
 */

/** The path of the test's own requests, which are not recorded. */
const OWN_PATH = "/own-request-of-the-test";

// A Unix socket path has room for about 100 bytes, so a long temporary folder gives way to /tmp.
function makeSocketFolder() {
  const usual = realpathSync(tmpdir());
  const parent = Buffer.byteLength(join(usual, "s1-XXXXXX", "gone")) <= 100 ? usual : "/tmp";
  return mkdtempSync(join(parent, "s1-"));
}

/**
 * The right answer to one question. It is built from the request, because a client may choose its own names for
 * questions and options and may add an option.
 * @param {Question | undefined} question @param {Values} values
 * @returns {Record<string, any>}
 */
function rightAnswer(question, { probability, probabilities: given = [] }) {
  if (question?.type !== "choice") return { type: "noul", noul: probability };
  const options = Object.keys(question.criteria ?? {});
  const probabilities = Object.fromEntries(options.map((option, i) => [option, given[i] ?? 0]));
  return { type: "choice", choice: options[0], probabilities, confidence: given[0] };
}

/**
 * The text of an answer with status 200, changed in the way the case describes.
 * @param {Reply} reply @param {ReceivedRequest} request @param {Values} values
 */
function answerText(reply, request, values) {
  const questions = /** @type {[string, Question][]} */ (Object.entries(request.json?.questions ?? {}));
  /** @type {Record<string, unknown>} */
  const answers = {};
  for (const [id, question] of reply.leaveOutAnswers ? [] : questions) {
    const answer = { ...rightAnswer(question, values), ...reply.change };
    if (reply.firstProbability !== undefined) {
      const [first = ""] = Object.keys(answer.probabilities);
      answer.probabilities[first] = reply.firstProbability;
    }
    if (reply.extraProbability) Object.assign(answer.probabilities, reply.extraProbability);
    answers[id] = answer;
  }
  const body = {
    model: request.json?.model,
    answers,
    usage: { input_tokens: 5, output_tokens: 1 },
    ...reply.extraFields,
  };
  // "raw:1e999" stands for the bare text 1e999, which JSON.stringify cannot write.
  return JSON.stringify(body).replace(/"raw:([^"]*)"/gu, "$1");
}

/**
 * Start the stand-in.
 * @param {{ reply?: Reply, values: Values, overSocket?: boolean }} options `overSocket` listens on a Unix socket
 *   instead of 127.0.0.1.
 */
export async function startServer({ reply = {}, values, overSocket = false }) {
  /** @type {ReceivedRequest[]} */
  const requests = [];
  /** @type {((request: ReceivedRequest) => void)[]} */
  const waiting = [];
  const folder = overSocket ? makeSocketFolder() : undefined;
  const socketPath = folder ? join(folder, "s") : undefined;

  const server = createServer(async (req, res) => {
    if (req.url === OWN_PATH) {
      res.writeHead(204, { Connection: "close" }).end();
      return;
    }
    /** @type {Buffer[]} */
    const chunks = [];
    try {
      for await (const chunk of req) chunks.push(chunk);
    } catch {
      return; // The client went away before its request was complete.
    }
    const text = Buffer.concat(chunks).toString("utf8");
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    let release = () => {};
    let closed = false;
    res.once("close", () => {
      closed = true;
    });
    const request = {
      method: req.method,
      path: req.url,
      headers: req.headers,
      text,
      json,
      /** Whether the connection of this request has ended. */
      isClosed: () => closed,
      /** Send the rest of an answer that the case holds back. */
      release: () => release(),
    };
    requests.push(request);
    // A kept connection could meet the next stand-in if that one gets the same port.
    res.setHeader("Connection", "close");

    if (reply.redirectTo) {
      res.writeHead(reply.status ?? 302, { Location: reply.redirectTo });
      res.end();
    } else {
      const body = (reply.text ?? answerText(reply, request, values)).replaceAll("{token}", reply.token ?? "");
      const type = reply.text === undefined ? "application/json" : "text/plain";
      const writeHead = () =>
        res.writeHead(reply.status ?? 200, { "Content-Type": type, "Content-Length": Buffer.byteLength(body) });
      const half = Math.floor(body.length / 2);
      if (reply.cut) {
        writeHead();
        await new Promise((resolve) => res.write(body.slice(0, half), resolve));
        res.destroy();
      } else if (reply.hold === "all") {
        release = () => writeHead().end(body);
      } else if (reply.hold === "half") {
        release = () => res.end(body.slice(half));
        writeHead();
        await new Promise((resolve) => res.write(body.slice(0, half), resolve));
      } else {
        writeHead().end(body);
      }
    }
    for (const resolve of waiting.splice(0)) resolve(request);
  });

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath ? { path: socketPath } : { host: "127.0.0.1", port: 0 }, () => resolve(undefined));
    });
  } catch (error) {
    if (folder) rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  // A client that never settles must end as a failed test, not keep the test file alive.
  server.unref();

  const close = async () => {
    if (!server.listening) return;
    await new Promise((resolve) => {
      server.close(() => resolve(undefined));
      server.closeAllConnections();
    });
  };

  return {
    requests,
    socketPath,
    address: socketPath
      ? undefined
      : `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`,
    /** Sends a request that does not come from the client, and resolves when it has been answered. */
    passOwnRequest: () =>
      new Promise((resolve, reject) => {
        const { port } = /** @type {import("node:net").AddressInfo} */ (socketPath ? { port: 0 } : server.address());
        const to = socketPath ? { socketPath } : { host: "127.0.0.1", port };
        sendRequest({ ...to, path: OWN_PATH, agent: false }, (res) => {
          res.resume().once("end", () => resolve(undefined));
        })
          .once("error", reject)
          .end();
      }),
    /** Resolves with the next request, once the server has begun to answer it or holds the answer back. */
    nextRequest: () => /** @type {Promise<ReceivedRequest>} */ (new Promise((resolve) => waiting.push(resolve))),
    /**
     * Stop listening. "gone" leaves a socket file behind that nobody listens on, as after a crash. "missing" leaves
     * no file.
     * @param {"gone" | "missing"} how
     */
    async leave(how) {
      if (!socketPath || !folder || how === "missing") return close();
      const kept = join(folder, "gone");
      renameSync(socketPath, kept);
      await close();
      renameSync(kept, socketPath);
    },
    async stop() {
      await close();
      if (folder) rmSync(folder, { recursive: true, force: true });
    },
  };
}
