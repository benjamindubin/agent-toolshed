import { Writable } from "node:stream";
import { setImmediate } from "node:timers";

const stream = process.env.FAIL_STREAM ?? "stdout";
const code = process.env.FAIL_CODE ?? "ENOSPC";
const sink = new Writable({
  write(_chunk, _encoding, callback) {
    setImmediate(
      callback,
      Object.assign(new Error("Simulated output failure"), { code }),
    );
  },
  destroy(error, callback) {
    // The error event can occur well after the write callback.
    setImmediate(() => setImmediate(callback, error));
  },
});
Object.defineProperty(process, stream, { value: sink, configurable: true });
