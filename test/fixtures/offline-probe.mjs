import childProcess from "node:child_process";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

/** @returns {never} */
function unexpected() {
  throw new Error(
    "Input data must not start a process or connect to an endpoint",
  );
}
Object.assign(
  childProcess,
  Object.fromEntries(
    [
      "exec",
      "execSync",
      "execFile",
      "execFileSync",
      "fork",
      "spawn",
      "spawnSync",
    ].map((key) => [key, unexpected]),
  ),
);
Object.assign(net, { connect: unexpected, createConnection: unexpected });
Object.assign(http, { request: unexpected, get: unexpected });
Object.assign(https, { request: unexpected, get: unexpected });
globalThis.fetch = unexpected;
syncBuiltinESMExports();
