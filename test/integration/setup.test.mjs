import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { root, sandbox, writeConfig, writeJson } from "../helpers/cli.mjs";
import { socketDir } from "../helpers/temp.mjs";

test("setup help shows usage, rejects other flags, and leaves home unchanged", async (test) => {
  const box = await sandbox(test);
  const setup = join(root, "script/setup");
  const help = box.run(setup, ["--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.equal(help.stderr, "");
  assert.match(
    help.stdout,
    /^Usage: script\/setup .*--prefix DIR.*--check.*--uninstall/m,
  );
  const mixed = box.run(setup, ["--help", "--check"]);
  assert.equal(mixed.status, 2);
  assert.equal(mixed.stdout, "");
  assert.match(mixed.stderr, /--help takes no other options/);
  assert.deepEqual(await readdir(box.env.HOME), []);
});

test("standalone checkout needs only Node to install, build, find, show, check, and uninstall", async (test) => {
  const box = await sandbox(test);
  const checkout = join(box.dir, "plain checkout");
  for (const component of [
    "bin",
    "lib",
    "pi",
    "package.json",
    "script/setup",
  ]) {
    await cp(join(root, component), join(checkout, component), {
      recursive: true,
    });
  }
  const setup = join(checkout, "script/setup");
  const prefix = join(box.dir, "user prefix");
  const command = join(prefix, "bin/toolshed");
  const options = ["--prefix", prefix];
  assert.equal(box.run(setup, [...options, "--check"]).status, 2);
  await assert.rejects(lstat(prefix), { code: "ENOENT" });
  const install = box.run(setup, options);
  assert.equal(install.status, 0, install.stderr);
  assert.equal(await readlink(command), join(checkout, "bin/toolshed"));
  const inode = (await lstat(command)).ino;
  assert.deepEqual(box.run(setup, options), install);
  // The check says the same, without the advice on a classifier.
  assert.deepEqual(box.run(setup, [...options, "--check"]), {
    ...install,
    stdout: install.stdout.replace(/The search goes by words.*\n/, ""),
  });
  assert.equal((await lstat(command)).ino, inode);
  const env = { PATH: `${join(prefix, "bin")}:${box.env.PATH}` };
  const run = (/** @type {string[]} */ args) => box.run("toolshed", args, env);
  const config = ["--config", "config.json"];
  const catalog = ["--catalog", "catalog.json"];
  await writeJson(join(box.dir, "commands.json"), {
    commands: [{ name: "word-list", does: "List the words in a file" }],
  });
  await writeConfig(box.dir, [
    { id: "example", adapter: "repo-commands", file: "commands.json" },
  ]);
  assert.equal(run(["build", ...config, "--output", "catalog.json"]).status, 0);
  const matches = run(["find", ...catalog, "words", "file"]);
  assert.equal(matches.status, 0, matches.stderr);
  assert.equal(matches.stdout, "word-list: word-list\n");
  const shown = run(["show", ...catalog, "word-list"]);
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(JSON.parse(shown.stdout).entry.declared, true);
  assert.equal(run(["check", ...config, ...catalog]).stdout, "OK\n");
  const output = await readFile(join(box.dir, "catalog.json"), "utf8");
  const other = join(prefix, "bin", "another-command");
  await symlink(join(checkout, "bin/toolshed"), other);
  assert.equal(box.run(setup, [...options, "--uninstall"]).status, 0);
  await assert.rejects(lstat(command), { code: "ENOENT" });
  assert.equal(await readFile(join(box.dir, "catalog.json"), "utf8"), output);
  assert.equal(await readlink(other), join(checkout, "bin/toolshed"));
  await symlink(other, command);
  assert.equal(box.run(setup, options).status, 2);
  assert.equal(box.run(setup, [...options, "--uninstall"]).status, 0);
  assert.equal(await readlink(command), other);
  await unlink(command);
  await writeFile(command, "user file");
  assert.equal(box.run(setup, options).status, 2);
  assert.equal(box.run(setup, [...options, "--uninstall"]).status, 0);
  assert.equal(await readFile(command, "utf8"), "user file");
  assert.equal(
    box.run(setup, ["--check", "--uninstall", ...options]).status,
    2,
  );
  const defaultLink = join(box.env.HOME, ".local/bin/toolshed");
  assert.equal(box.run(setup, []).status, 0);
  assert.equal(await readlink(defaultLink), join(checkout, "bin/toolshed"));
  assert.equal(box.run(setup, ["--uninstall"]).status, 0);
  await assert.rejects(lstat(defaultLink), { code: "ENOENT" });
});

test("setup enrolls a relay without copying a credential and removes its own unchanged settings", async (t) => {
  const box = await sandbox(t);
  const setup = join(root, "script/setup");
  const relay = join(box.dir, "relay.json");
  const tokenFile = join(box.dir, "fixture-credential");
  const settings = join(box.env.XDG_CONFIG_HOME, "toolshed", "settings.json");
  const options = [
    "--classifier-relay",
    relay,
    "--classifier-model",
    "example",
  ];
  await writeFile(
    relay,
    JSON.stringify({
      url: "http://example.invalid:1234/relay",
      encryptedNetwork: true,
      tokenFile,
    }),
    { mode: 0o600 },
  );
  await writeFile(tokenFile, "synthetic-credential\n", { mode: 0o600 });
  assert.equal(box.run(setup, [...options, "--check"]).status, 2);
  await assert.rejects(lstat(settings), { code: "ENOENT" });
  const installed = box.run(setup, options);
  assert.equal(installed.status, 0, installed.stderr);
  assert.match(installed.stdout, /classifier relay configured/i);
  const original = await readFile(settings, "utf8");
  assert.deepEqual(JSON.parse(original), {
    classifier: { model: "example", relayFile: relay },
  });
  assert.doesNotMatch(original, /synthetic-credential/);
  assert.deepEqual(box.run(setup, options), installed);
  assert.deepEqual(box.run(setup, [...options, "--check"]), installed);
  assert.equal(box.run(setup, ["--uninstall"]).status, 0);
  await assert.rejects(lstat(settings), { code: "ENOENT" });
  assert.equal(await readFile(tokenFile, "utf8"), "synthetic-credential\n");
});

test("setup enrolls and checks a tokenless unix socket relay descriptor", async (t) => {
  const box = await sandbox(t);
  const setup = join(root, "script/setup");
  const relay = join(box.dir, "relay.json");
  const settings = join(box.env.XDG_CONFIG_HOME, "toolshed", "settings.json");
  const folder = await socketDir(t);
  const socketPath = join(folder, "s");
  const server = createServer();
  t.after(async () => {
    if (!server.listening) return;
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve(undefined))),
    );
  });
  server.listen(socketPath);
  await once(server, "listening");
  await writeFile(relay, JSON.stringify({ socketPath }), { mode: 0o600 });
  const options = [
    "--classifier-relay",
    relay,
    "--classifier-model",
    "example",
  ];
  const installed = box.run(setup, options);
  assert.equal(installed.status, 0, installed.stderr);
  assert.deepEqual(box.run(setup, [...options, "--check"]), installed);
  assert.deepEqual(JSON.parse(await readFile(settings, "utf8")), {
    classifier: { model: "example", relayFile: relay },
  });
  const regularFile = join(box.dir, "not-a-socket");
  await writeFile(regularFile, "plain\n", { mode: 0o600 });
  await writeFile(relay, JSON.stringify({ socketPath: regularFile }), {
    mode: 0o600,
  });
  const badSocket = box.run(setup, [...options, "--check"]);
  assert.equal(badSocket.status, 2);
  assert.match(badSocket.stderr, /Unix socket/);
  await writeFile(relay, JSON.stringify({ socketPath }), { mode: 0o600 });
  assert.equal(box.run(setup, ["--uninstall"]).status, 0);
  await assert.rejects(lstat(settings), { code: "ENOENT" });
});

test("setup says in one line how to add a classifier, until the settings answer that", async (t) => {
  const box = await sandbox(t);
  const setup = join(root, "script/setup");
  const folder = join(box.env.XDG_CONFIG_HOME, "toolshed");
  const settings = join(folder, "settings.json");
  /** @param {string[]} args */
  const lines = (...args) => {
    const { status, stdout, stderr } = box.run(setup, args);
    assert.equal(status, 0, stderr);
    return stdout
      .split("\n")
      .filter((line) => line.includes("settings.md#connect-a-classifier"));
  };
  assert.equal(lines().length, 1);
  assert.equal(lines("--check").length, 0);
  await mkdir(folder, { recursive: true });
  await writeFile(settings, '{"catalog":"/example/catalog.json"}');
  assert.equal(lines().length, 1);
  // null says that the person wants none.
  for (const classifier of [null, { url: "https://a.example", model: "m" }]) {
    await writeFile(settings, JSON.stringify({ classifier }));
    assert.equal(lines().length, 0);
  }
  // Settings that cannot be read are no reason to advise.
  await writeFile(settings, "{");
  assert.equal(lines().length, 0);
});

test("setup preserves preexisting and subsequently edited search settings", async (t) => {
  const box = await sandbox(t);
  const setup = join(root, "script/setup");
  const relay = join(box.dir, "relay.json");
  const tokenFile = join(box.dir, "fixture-credential");
  const settingsDir = join(box.env.XDG_CONFIG_HOME, "toolshed");
  const settings = join(settingsDir, "settings.json");
  const command = join(box.env.HOME, ".local/bin/toolshed");
  const options = [
    "--classifier-relay",
    relay,
    "--classifier-model",
    "example",
  ];
  await writeFile(
    relay,
    JSON.stringify({ url: "http://127.0.0.1:1/relay", tokenFile }),
    { mode: 0o600 },
  );
  await writeFile(tokenFile, "synthetic-credential\n", { mode: 0o600 });
  await mkdir(settingsDir, { recursive: true });
  const existing = '{    "classifier": null }\n';
  await writeFile(settings, existing);
  const conflict = box.run(setup, options);
  assert.equal(conflict.status, 2);
  assert.match(conflict.stderr, /settings already exist/i);
  assert.equal(await readFile(settings, "utf8"), existing);
  await assert.rejects(lstat(command), { code: "ENOENT" });
  await unlink(settings);
  assert.equal(box.run(setup, options).status, 0);
  await writeFile(settings, existing);
  assert.equal(box.run(setup, ["--uninstall"]).status, 0);
  assert.equal(await readFile(settings, "utf8"), existing);
  await assert.rejects(lstat(command), { code: "ENOENT" });
});

test("setup exits silently on a closed stdout pipe", async (test) => {
  const box = await sandbox(test);
  const setup = join(root, "script/setup");
  const modulePath = join(root, "lib/setup.mjs");
  for (const [command, args] of /** @type {const} */ ([
    [setup, ["--help"]],
    [process.execPath, [modulePath, "--help"]],
  ])) {
    /** @type {{status: number | null, signal: NodeJS.Signals | null, stderr: string}} */
    const result = await new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: box.dir,
        env: box.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stdout.destroy();
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.once("error", reject);
      child.once("close", (status, signal) =>
        resolve({ status, signal, stderr }),
      );
    });
    assert.deepEqual(result, { status: 0, signal: null, stderr: "" });
  }
});
