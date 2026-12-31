import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { once } from "node:events";
import { realpathSync } from "node:fs";
import { chmod, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";
import { socketDir } from "../helpers/temp.mjs";

const program = join(root, "bin/toolshed");

/** @param {import('node:test').TestContext} t @param {boolean} [duplicateId] */
async function fixture(t, duplicateId = false) {
  const box = await sandbox(t);
  await writeJson(join(box.dir, "workspace.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      {
        id: "archive",
        kind: "cli",
        name: "Archive output",
        description: "Find text in a saved record of terminal output.",
      },
      {
        id: "live",
        kind: "cli",
        name: "Live output",
        description: "Watch a running process print new lines.",
        aliases: ["streaming transcript"],
      },
      {
        id: "report",
        kind: "cli",
        name: "Job summary",
        description: "Read exit codes and elapsed times.",
      },
    ],
  });
  await writeJson(join(box.dir, "external.json"), {
    schema: "toolshed.declarations.v1",
    entries: [
      {
        id: duplicateId ? "live" : "outside",
        kind: "cli",
        name: "External reader",
        description: "Read a shell log outside this workspace.",
      },
    ],
  });
  await writeConfig(box.dir, [
    { id: "workspace", adapter: "declarations", file: "workspace.json" },
    { id: "external", adapter: "declarations", file: "external.json" },
  ]);
  const built = box.run(program, [
    "build",
    "--config",
    "config.json",
    "--output",
    "catalog.json",
  ]);
  assert.equal(built.status, 0, built.stderr);

  /** @param {string[]} args @param {Record<string, string>} [env] */
  const invoke = (args, env) =>
    new Promise((resolve) => {
      execFile(
        program,
        args,
        { cwd: box.dir, env: { ...box.env, ...env } },
        (error, stdout, stderr) => {
          resolve({ status: error ? Number(error.code) : 0, stdout, stderr });
        },
      );
    });
  return { ...box, invoke };
}

/**
 * @typedef {{ model: string, state: { request: string }, questions: Record<string, {type: string, instructions: string, criteria: Record<string, string>}> }} WireRequest
 * @param {import('node:test').TestContext} t
 * @param {"rank" | "tie" | "busy" | "unfinished" | "invalid" | "redirect" | "disconnect" | "bad-json" | "wrong-winner" | "missing-score" | "extra-score" | "bad-score"} mode
 * @param {"tcp" | "unix"} [transport]
 */
async function endpoint(t, mode, transport = "tcp") {
  /** @type {{ path: string | undefined, method: string | undefined, auth: string | undefined, relayAuth: string | string[] | undefined, route: string | string[] | undefined, body: WireRequest }[]} */
  const calls = [];
  let gaveUp = false;
  const server = createServer((req, res) => {
    let payload = "";
    req.setEncoding("utf8").on("data", (chunk) => {
      payload += chunk;
    });
    req.on("end", () => {
      const body = /** @type {WireRequest} */ (JSON.parse(payload));
      calls.push({
        path: req.url,
        method: req.method,
        auth: req.headers.authorization,
        relayAuth: req.headers["x-broker-token"],
        route: req.headers["x-example-route"],
        body,
      });
      if (mode === "busy") {
        res.writeHead(503).end("example queue full");
        return;
      }
      if (mode === "unfinished") {
        res.writeHead(422, { "content-length": "10000" }).write("a part");
        const end = setTimeout(() => {
          gaveUp = true;
          res.destroy();
        }, 4000);
        res.on("close", () => clearTimeout(end));
        return;
      }
      if (mode === "redirect") {
        res.writeHead(307, { location: "/redirected" }).end();
        return;
      }
      if (mode === "disconnect") {
        res.destroy();
        return;
      }
      if (mode === "bad-json") {
        res.writeHead(200).end("not JSON");
        return;
      }
      const [[questionId, question] = []] = Object.entries(body.questions);
      const cards = Object.entries(question?.criteria ?? {});
      const forName = (/** @type {string} */ name) =>
        cards.find(([, text]) => text.split(/[;:]/u)[0] === name)?.[0];
      const first = mode === "invalid" ? "not-sent" : forName("Archive output");
      const probabilities = Object.fromEntries(
        cards.map(([id]) => [
          id,
          id === first
            ? 0.8
            : mode === "tie"
              ? 0.2 / (cards.length - 1)
              : id === forName("Job summary")
                ? 0.15
                : 0.05 / Math.max(1, cards.length - 2),
        ]),
      );
      const other = forName("Job summary") ?? "not-sent";
      if (mode === "missing-score") delete probabilities[other];
      if (mode === "extra-score") probabilities.extra = 0;
      if (mode === "bad-score") probabilities[first ?? "missing"] = 1.2;
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          answers: {
            [questionId ?? "missing"]: {
              type: "choice",
              choice: mode === "wrong-winner" ? other : first,
              probabilities,
            },
          },
        }),
      );
    });
  });
  if (transport === "unix") {
    const folder = await socketDir(t);
    const socketPath = join(folder, "s");
    t.after(async () => {
      if (!server.listening) return;
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve(undefined))),
      );
    });
    server.listen(socketPath);
    await once(server, "listening");
    return { calls, url: "", socketPath, gaveUp: () => gaveUp };
  }
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve(undefined))),
      ),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    calls,
    url: `http://127.0.0.1:${address.port}/v1/systemone`,
    socketPath: "",
    gaveUp: () => gaveUp,
  };
}

const find = ["find", "--catalog", "catalog.json"];
const selection = [...find, "--settings", "search.json"];

/** The lines of a classifier answer: the two tools whose scores reach find's defaults. */
const ranked = "archive: Archive output\nreport: Job summary\n";

test("a configured find asks one question and prints the classifier ranking", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "rank");
  await writeJson(join(box.dir, "search.json"), {
    classifier: {
      url: server.url,
      model: "example",
      auth: { env: "TEST_SEARCH_TOKEN" },
      headers: { "X-Example-Route": "fixture-route" },
    },
  });
  const job = "Recover what the finished command said earlier";
  assert.deepEqual(
    await box.invoke([...selection, job], {
      TEST_SEARCH_TOKEN: "fixture-credential",
    }),
    { status: 0, stdout: ranked, stderr: "" },
  );
  assert.equal(server.calls.length, 1);
  const [call] = server.calls;
  assert.equal(call?.path, "/v1/systemone");
  assert.equal(call?.method, "POST");
  assert.equal(call?.auth, "Bearer fixture-credential");
  assert.equal(call?.route, "fixture-route");
  assert.equal(call?.body.model, "example");
  assert.deepEqual(call?.body.state, { request: job });
  const questions = Object.values(call?.body.questions ?? {});
  assert.equal(questions.length, 1);
  assert.equal(questions[0]?.type, "choice");
  assert.match(
    questions[0]?.instructions ?? "",
    /every account, place or limit they name\. Choose no_route when no tool does it\./,
  );
  assert.deepEqual(Object.keys(questions[0]?.criteria ?? {}), [
    "t0",
    "t1",
    "t2",
    "t3",
    "no_route",
  ]);
  assert.doesNotMatch(JSON.stringify(call?.body), /fixture-credential/);
});

test("the classifier reads aliases, and same-ID tools from other sources both stay", async (t) => {
  const box = await fixture(t, true);
  const server = await endpoint(t, "tie");
  await writeJson(join(box.dir, "search.json"), {
    classifier: { url: server.url, model: "example" },
    findMinShare: 0,
    resultLimit: "all",
  });
  assert.deepEqual(await box.invoke([...selection, "streaming transcript"]), {
    status: 0,
    stdout:
      "archive: Archive output\nlive: External reader\nlive: Live output\nreport: Job summary\n",
    stderr: "",
  });
  assert.equal(server.calls.length, 1);
  const options = Object.values(
    server.calls[0]?.body.questions.route?.criteria ?? {},
  );
  assert.ok(options.includes("Live output; streaming transcript"));
});

/** What find says after each way the endpoint of these tests fails. @param {string} failure */
function saidAfter(failure) {
  if (failure === "busy")
    return "The classifier refused the request (HTTP 503). Used keyword search. These may not fit. toolshed show ID gives the call.";
  if (failure === "redirect")
    return "The classifier sent a redirect, which is not followed. Used keyword search. These may not fit. toolshed show ID gives the call.";
  return "Classifier search unavailable. Used keyword search. These may not fit. toolshed show ID gives the call.";
}

for (const failure of /** @type {const} */ ([
  "busy",
  "invalid",
  "redirect",
  "disconnect",
  "bad-json",
  "wrong-winner",
  "missing-score",
  "extra-score",
  "bad-score",
])) {
  test(`a configured find falls back without retrying after ${failure}`, async (t) => {
    const box = await fixture(t);
    const server = await endpoint(t, failure);
    await writeJson(join(box.dir, "search.json"), {
      classifier: { url: server.url, model: "example" },
    });
    const offline = box.run(program, [...find, "Archive output"]);
    assert.equal(
      offline.stdout,
      "archive: Archive output\nlive: Live output\n",
    );
    assert.deepEqual(await box.invoke([...selection, "Archive output"]), {
      status: 0,
      stdout: offline.stdout,
      stderr: `toolshed: ${saidAfter(failure)}\n`,
    });
    assert.equal(server.calls.length, 1);
  });
}

test("a failed request with no keyword match shows nothing and still says why", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "busy");
  await writeJson(join(box.dir, "search.json"), {
    classifier: { url: server.url, model: "example" },
  });
  assert.deepEqual(await box.invoke([...selection, "cerulean lighthouse"]), {
    status: 1,
    stdout: "",
    stderr: `toolshed: The classifier refused the request (HTTP 503). Used keyword search. No tool fits.\n`,
  });
  assert.equal(server.calls.length, 1);
});

test("settings errors, unset credentials and empty scopes send no request", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "rank");
  const offline = box.run(program, [...find, "Archive output"]);
  assert.equal(
    offline.stderr,
    "toolshed: Keyword search, so a tool here may not fit.\n",
  );
  await writeJson(join(box.dir, "empty-grants.json"), { packages: [] });
  const empty = [...selection, "--grants", "empty-grants.json"];
  for (const args of [selection, empty]) {
    const missing = /** @type {{ status:number }} */ (
      await box.invoke([...args, "Archive output"])
    );
    assert.equal(missing.status, 2);
  }
  await writeFile(join(box.dir, "search.json"), "not JSON");
  for (const job of ["Archive output", "?!"]) {
    const malformed = /** @type {{ status:number }} */ (
      await box.invoke([...selection, job])
    );
    assert.equal(malformed.status, 2);
  }
  await writeJson(join(box.dir, "search.json"), {
    classifier: {
      url: server.url,
      model: "example",
      auth: { env: "TEST_SEARCH_TOKEN" },
    },
  });
  const noCredential =
    /** @type {{ status:number, stdout:string, stderr:string }} */ (
      await box.invoke([...selection, "Archive output"])
    );
  assert.equal(noCredential.status, 0);
  assert.equal(noCredential.stdout, offline.stdout);
  assert.match(noCredential.stderr, /keyword search/i);
  assert.deepEqual(await box.invoke([...empty, "anything"]), {
    status: 1,
    stdout: "",
    stderr: "toolshed: No tools in the selected scope.\n",
  });
  assert.equal(server.calls.length, 0);
});

test("configured relay reloads its credential and falls back without disclosing it", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "rank");
  const descriptor = join(box.dir, "relay.json");
  const tokenFile = join(box.dir, "relay-auth");
  await writeFile(
    descriptor,
    JSON.stringify({
      url: server.url.replace(/\/v1\/systemone$/u, "/relay"),
      tokenFile,
      tokenHeader: "x-broker-token",
      headers: { "x-example-route": "fixture-route" },
    }),
    { mode: 0o600 },
  );
  await writeJson(join(box.dir, "search.json"), {
    classifier: { model: "example", relayFile: descriptor },
  });
  for (const credential of ["fixture-initial", "fixture-rotated"]) {
    await writeFile(tokenFile, `${credential}\n`, { mode: 0o600 });
    const result = await box.invoke([...selection, "Archive output"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, ranked);
  }
  assert.deepEqual(
    server.calls.map(({ path, relayAuth, route }) => [path, relayAuth, route]),
    [
      ["/relay/v1/systemone", "fixture-initial", "fixture-route"],
      ["/relay/v1/systemone", "fixture-rotated", "fixture-route"],
    ],
  );
  await chmod(tokenFile, 0o644);
  const fallback = await box.invoke([...selection, "Archive output"]);
  assert.equal(fallback.status, 0, fallback.stderr);
  assert.match(fallback.stderr, /used keyword search/i);
  assert.doesNotMatch(
    fallback.stderr,
    /fixture-initial|fixture-rotated|relay-auth/,
  );
  assert.equal(server.calls.length, 2);
});

test("configured unix socket relay ranks results without a token file", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "rank", "unix");
  const descriptor = join(box.dir, "relay.json");
  await writeFile(
    descriptor,
    JSON.stringify({
      socketPath: server.socketPath,
      headers: { "x-example-route": "socket-route" },
    }),
    { mode: 0o600 },
  );
  await writeJson(join(box.dir, "search.json"), {
    classifier: { model: "example", relayFile: descriptor },
  });
  const result = await box.invoke([...selection, "Archive output"]);
  assert.deepEqual(result, { status: 0, stdout: ranked, stderr: "" });
  assert.deepEqual(
    server.calls.map(({ path, method, auth, relayAuth, route }) => [
      path,
      method,
      auth,
      relayAuth,
      route,
    ]),
    [["/v1/systemone", "POST", undefined, undefined, "socket-route"]],
  );
});

for (const failure of /** @type {const} */ ([
  "busy",
  "redirect",
  "disconnect",
  "bad-json",
])) {
  test(`unix socket relay falls back without retrying after ${failure}`, async (t) => {
    const box = await fixture(t);
    const server = await endpoint(t, failure, "unix");
    const descriptor = join(box.dir, "relay.json");
    await writeFile(
      descriptor,
      JSON.stringify({ socketPath: server.socketPath }),
      { mode: 0o600 },
    );
    await writeJson(join(box.dir, "search.json"), {
      classifier: { model: "example", relayFile: descriptor },
    });
    const result = await box.invoke([...selection, "Archive output"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, `toolshed: ${saidAfter(failure)}\n`);
    assert.equal(server.calls.length, 1);
  });
}

test("unix socket relay rejects invalid, mixed, or non-socket targets and accepts symlinks or standard modes", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "rank", "unix");
  const descriptor = join(box.dir, "relay.json");
  const tokenFile = join(box.dir, "relay-auth");
  await writeFile(tokenFile, "unused\n", { mode: 0o600 });
  const regularFile = join(box.dir, "not-a-socket");
  await writeFile(regularFile, "plain\n", { mode: 0o600 });
  await writeJson(join(box.dir, "search.json"), {
    classifier: { model: "example", relayFile: descriptor },
  });
  for (const record of [
    { socketPath: "relative/socket" },
    { socketPath: `${server.socketPath}\0bad` },
    {
      socketPath: server.socketPath,
      url: "http://127.0.0.1:1/relay",
      tokenFile,
    },
    { socketPath: server.socketPath, tokenHeader: "x-broker-token" },
    { socketPath: server.socketPath, encryptedNetwork: true },
    { socketPath: join(box.dir, "missing.sock") },
    { socketPath: regularFile },
  ]) {
    await writeFile(descriptor, JSON.stringify(record), { mode: 0o600 });
    const result = await box.invoke([...selection, "Archive output"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /used keyword search/i);
  }
  assert.equal(server.calls.length, 0);

  await chmod(server.socketPath, 0o644);
  const linkSocket = join(await socketDir(t), "link");
  await symlink(server.socketPath, linkSocket);
  await writeFile(descriptor, JSON.stringify({ socketPath: linkSocket }), {
    mode: 0o600,
  });
  const ok = await box.invoke([...selection, "Archive output"]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, ranked);
  assert.equal(ok.stderr, "");
  assert.equal(server.calls.length, 1);
});

test("a socket relay whose refusal never ends does not hold the answer up", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "unfinished", "unix");
  const descriptor = join(box.dir, "relay.json");
  await writeFile(
    descriptor,
    JSON.stringify({ socketPath: server.socketPath }),
    { mode: 0o600 },
  );
  await writeJson(join(box.dir, "search.json"), {
    classifier: { model: "example", relayFile: descriptor },
  });
  const result = await box.invoke([
    ...["find", "--catalog", "catalog.json", "--settings", "search.json"],
    "Archive output",
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /422/);
  assert.equal(server.gaveUp(), false, "find waited for the rest");
});

test("unix socket relay connects directly when stat and lstat fail with EPERM", {
  skip:
    "registerHooks" in nodeModule
      ? false
      : "This version of Node cannot replace modules",
}, async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "rank", "unix");
  const descriptor = join(box.dir, "relay.json");
  await writeFile(
    descriptor,
    JSON.stringify({
      socketPath: server.socketPath,
      headers: { "x-example-route": "eperm-socket" },
    }),
    { mode: 0o600 },
  );
  await writeJson(join(box.dir, "search.json"), {
    classifier: { model: "example", relayFile: descriptor },
  });

  const cliModule = pathToFileURL(join(root, "lib/cli.mjs")).href;
  const relayModule = pathToFileURL(join(root, "lib/relay.mjs")).href;
  const script = `
    import { registerHooks } from "node:module";
    import { Writable } from "node:stream";
    const blocked = process.env.EPERM_SOCKET_PATH;
    const eperm = (syscall, path) =>
      Object.assign(new Error(\`EPERM: operation not permitted, \${syscall} '\${path}'\`), {
        code: "EPERM",
        errno: -1,
        syscall,
        path,
      });
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "node:fs" && !context.parentURL?.startsWith("eperm-mock:")) {
          return { shortCircuit: true, url: "eperm-mock:node:fs" };
        }
        if (specifier === "node:fs/promises" && !context.parentURL?.startsWith("eperm-mock:")) {
          return { shortCircuit: true, url: "eperm-mock:node:fs/promises" };
        }
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === "eperm-mock:node:fs") {
          return {
            shortCircuit: true,
            format: "module",
            source: \`
              import * as orig from "node:fs";
              export * from "node:fs";
              export default orig.default;
              const blocked = \${JSON.stringify(blocked)};
              const eperm = (syscall, path) =>
                Object.assign(new Error("EPERM: operation not permitted, " + syscall + " '" + path + "'"), {
                  code: "EPERM",
                  errno: -1,
                  syscall,
                  path,
                });
              export const statSync = (path, ...rest) => {
                if (String(path) === blocked) throw eperm("stat", String(path));
                return orig.statSync(path, ...rest);
              };
              export const lstatSync = (path, ...rest) => {
                if (String(path) === blocked) throw eperm("lstat", String(path));
                return orig.lstatSync(path, ...rest);
              };
            \`,
          };
        }
        if (url === "eperm-mock:node:fs/promises") {
          return {
            shortCircuit: true,
            format: "module",
            source: \`
              import * as orig from "node:fs/promises";
              export * from "node:fs/promises";
              export default orig.default;
              const blocked = \${JSON.stringify(blocked)};
              const eperm = (syscall, path) =>
                Object.assign(new Error("EPERM: operation not permitted, " + syscall + " '" + path + "'"), {
                  code: "EPERM",
                  errno: -1,
                  syscall,
                  path,
                });
              export const stat = async (path, ...rest) => {
                if (String(path) === blocked) throw eperm("stat", String(path));
                return orig.stat(path, ...rest);
              };
              export const lstat = async (path, ...rest) => {
                if (String(path) === blocked) throw eperm("lstat", String(path));
                return orig.lstat(path, ...rest);
              };
            \`,
          };
        }
        return nextLoad(url, context);
      },
    });
    const { checkRelay } = await import(${JSON.stringify(relayModule)});
    let checkError = null;
    try {
      await checkRelay(${JSON.stringify(descriptor)});
    } catch (error) {
      checkError = error instanceof Error ? error.message : String(error);
    }
    const { main } = await import(${JSON.stringify(cliModule)});
    const out = [];
    const err = [];
    const sink = (target) =>
      new Writable({
        write(chunk, _enc, cb) {
          target.push(String(chunk));
          cb();
        },
      });
    const status = await main(
      ["find", "--catalog", "catalog.json", "--settings", "search.json", "Archive output"],
      { stdout: sink(out), stderr: sink(err) },
      process.env,
    );
    process.stdout.write(JSON.stringify({ checkError, status, stdout: out.join(""), stderr: err.join("") }));
  `;

  const child = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        cwd: box.dir,
        env: { ...box.env, EPERM_SOCKET_PATH: server.socketPath },
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`child exited ${error.code}: ${stderr}\n${stdout}`));
          return;
        }
        resolve(JSON.parse(stdout));
      },
    );
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, "");
  assert.equal(child.checkError, null);
  assert.equal(child.stdout, ranked);
  assert.equal(server.calls.length, 1);
  assert.equal(server.calls[0]?.route, "eperm-socket");
});

test("macOS sandbox-exec denying file-read-metadata while allowing network-outbound reaches unix socket relay", async (t) => {
  if (process.platform !== "darwin") {
    t.skip("sandbox-exec test is macOS only");
    return;
  }
  const probe = spawnSync(
    "/usr/bin/sandbox-exec",
    ["-p", "(version 1)(allow default)", "/usr/bin/true"],
    { encoding: "utf8" },
  );
  if (probe.status !== 0) {
    t.skip(
      `sandbox-exec unsupported in this environment: ${probe.stderr.trim()}`,
    );
    return;
  }

  const box = await fixture(t);
  const server = await endpoint(t, "rank", "unix");
  const realSocket = realpathSync(server.socketPath);
  const descriptor = join(box.dir, "relay.json");
  await writeFile(
    descriptor,
    JSON.stringify({
      socketPath: server.socketPath,
      headers: { "x-example-route": "seatbelt-socket" },
    }),
    { mode: 0o600 },
  );
  await writeJson(join(box.dir, "search.json"), {
    classifier: { model: "example", relayFile: descriptor },
  });
  const profile = [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    `(allow network-outbound (literal ${JSON.stringify(realSocket)}))`,
    `(deny file-read-metadata (literal ${JSON.stringify(realSocket)}))`,
  ].join("\n");
  const result = await new Promise((resolve) => {
    execFile(
      "/usr/bin/sandbox-exec",
      ["-p", profile, program, ...selection, "Archive output"],
      { cwd: box.dir, env: box.env },
      (error, stdout, stderr) => {
        resolve({ status: error ? Number(error.code) : 0, stdout, stderr });
      },
    );
  });
  assert.deepEqual(result, { status: 0, stdout: ranked, stderr: "" });
  assert.equal(server.calls.length, 1);
  assert.equal(server.calls[0]?.route, "seatbelt-socket");
});

test("unsafe classifier URLs fail settings validation before requesting anything", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "rank");
  for (const url of [
    "http://example.invalid/v1/systemone",
    server.url.replace("127.0.0.1", "user:example@127.0.0.1"),
    `${server.url}?token=fixture-secret`,
    `${server.url}#fixture-secret`,
  ]) {
    await writeJson(join(box.dir, "search.json"), {
      classifier: { url, model: "example", auth: { env: "UNSET_TEST_TOKEN" } },
    });
    const result = await box.invoke([...selection, "Archive output"]);
    assert.equal(result.status, 2);
    assert.doesNotMatch(result.stderr, /fixture-secret|user:example/);
  }
  assert.equal(server.calls.length, 0);
});

test("uses its XDG settings for find but not for exact show", async (t) => {
  const box = await fixture(t);
  const server = await endpoint(t, "rank");
  await writeJson(join(box.env.XDG_CONFIG_HOME, "toolshed", "settings.json"), {
    classifier: { url: server.url, model: "example" },
  });
  const exact = /** @type {{ status:number, stdout:string }} */ (
    await box.invoke(["show", "--catalog", "catalog.json", "archive"])
  );
  assert.equal(exact.status, 0);
  assert.equal(JSON.parse(exact.stdout).entry.id, "archive");
  assert.equal(server.calls.length, 0);
  const result = /** @type {{ status:number }} */ (
    await box.invoke([...find, "Recover the finished output"])
  );
  assert.equal(result.status, 0);
  assert.equal(server.calls.length, 1);
});

test("unconfigured keyword ranking finds a tool by two words, and only names one that shares a single word", async (t) => {
  const box = await fixture(t);
  const result = box.run(program, [
    ...find,
    "Watch the live printing for an operator around midnight",
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    "toolshed: Keyword search, so a tool here may not fit.\n",
  );
  assert.match(result.stdout, /^live: /);
  assert.deepEqual(
    box.run(program, [...find, "Watch the printing around midnight"]),
    {
      status: 1,
      stdout: "",
      stderr:
        "toolshed: No tool fits. Nearest by words alone, and probably not it: live (Live output).\n",
    },
  );
});

test("unconfigured keyword ranking omits unmatched entries", async (t) => {
  const box = await fixture(t);
  assert.deepEqual(box.run(program, [...find, "elapsed times"]), {
    status: 0,
    stdout: "report: Job summary\n",
    stderr: "toolshed: Keyword search, so a tool here may not fit.\n",
  });
});
