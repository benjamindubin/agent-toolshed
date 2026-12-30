// A stand-in for the classifier service. It records every request and answers as a case tells it.
import { mkdtempSync, realpathSync, renameSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A Unix socket path has room for about 100 bytes, so a long temporary folder gives way to /tmp.
function makeSocketFolder() {
  const usual = realpathSync(tmpdir());
  const parent = Buffer.byteLength(join(usual, "s1-XXXXXX", "gone")) <= 100 ? usual : "/tmp";
  return mkdtempSync(join(parent, "s1-"));
}

/**
 * The right answer to one question. It is built from the request, because a client may choose its own names for
 * questions and options and may add an option.
 */
function rightAnswer(question, values) {
  if (question?.type !== "choice") return { type: "noul", noul: values.probability };
  const options = Object.keys(question.criteria ?? {});
  const probabilities = Object.fromEntries(options.map((option, i) => [option, values.probabilities[i] ?? 0]));
  return { type: "choice", choice: options[0], probabilities, confidence: values.probabilities[0] };
}

/** The text of an answer with status 200, changed in the way the case describes. */
function answerText(reply, request, values) {
  const questions = Object.entries(request.json?.questions ?? {});
  const answers = {};
  for (const [id, question] of reply.leaveOutAnswers ? [] : questions) {
    const answer = { ...rightAnswer(question, values), ...reply.change };
    if (reply.firstProbability !== undefined) {
      answer.probabilities[Object.keys(answer.probabilities)[0]] = reply.firstProbability;
    }
    if (reply.extraProbability) Object.assign(answer.probabilities, reply.extraProbability);
    answers[id] = answer;
  }
  const body = { model: request.json?.model, answers, usage: { input_tokens: 5, output_tokens: 1 }, ...reply.extraFields };
  // "raw:1e999" stands for the bare text 1e999, which JSON.stringify cannot write.
  return JSON.stringify(body).replace(/"raw:([^"]*)"/gu, "$1");
}

/**
 * Start the stand-in.
 *
 * reply: how to answer, see "Replies" in README.md
 * values: the probabilities of a right answer
 * overSocket: listen on a Unix socket instead of 127.0.0.1
 */
export async function startServer({ reply = {}, values, overSocket = false }) {
  const requests = [];
  const waiting = [];
  const folder = overSocket ? makeSocketFolder() : undefined;
  const socketPath = folder ? join(folder, "s") : undefined;

  const server = createServer(async (req, res) => {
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
      res.writeHead(reply.status, { Location: reply.redirectTo });
      res.end();
    } else {
      const body = (reply.text ?? answerText(reply, request, values)).replaceAll("{token}", reply.token ?? "");
      const type = reply.text === undefined ? "application/json" : "text/plain";
      const head = [reply.status ?? 200, { "Content-Type": type, "Content-Length": Buffer.byteLength(body) }];
      const half = Math.floor(body.length / 2);
      if (reply.cut) {
        res.writeHead(...head);
        await new Promise((resolve) => res.write(body.slice(0, half), resolve));
        res.destroy();
      } else if (reply.hold === "all") {
        release = () => res.writeHead(...head).end(body);
      } else if (reply.hold === "half") {
        release = () => res.end(body.slice(half));
        res.writeHead(...head);
        await new Promise((resolve) => res.write(body.slice(0, half), resolve));
      } else {
        res.writeHead(...head).end(body);
      }
    }
    for (const resolve of waiting.splice(0)) resolve(request);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath ? { path: socketPath } : { host: "127.0.0.1", port: 0 }, resolve);
  });
  // A client that never settles must end as a failed test, not keep the test file alive.
  server.unref();

  const close = async () => {
    if (!server.listening) return;
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  };

  return {
    requests,
    socketPath,
    address: socketPath ? undefined : `http://127.0.0.1:${server.address().port}`,
    /** Resolves with the next request, once the server has begun to answer it or holds the answer back. */
    nextRequest: () => new Promise((resolve) => waiting.push(resolve)),
    /**
     * Stop listening. "gone" leaves a socket file behind that nobody listens on, as after a crash. "missing" leaves
     * no file.
     */
    async leave(how) {
      if (!socketPath || how === "missing") return close();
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
