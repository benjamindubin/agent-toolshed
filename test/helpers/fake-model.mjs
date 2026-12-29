// A stand-in for a chat model, so that a test can run the real Pi without a network or an account. Each request takes the
// next scripted reply: a tool call or text. "done" follows the last one. Every request is kept for the test to read.
import { createServer } from "node:http";

/** @typedef {string | {tool: string, args: object}} Reply */
/** @typedef {{role: string, content: any, tool_call_id?: string}} Message */
/** @typedef {{messages: Message[], tools?: {function: {name: string, description: string}}[]}} Request */

/** @param {import("node:test").TestContext} test @param {Reply[]} replies */
export async function fakeModel(test, replies) {
  const script = [...replies];
  /** @type {Request[]} */
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    requests.push(JSON.parse(body));
    /** @param {object} delta @param {string | null} [finish] */
    const send = (delta, finish = null) =>
      response.write(
        `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "example-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
      );
    response.writeHead(200, { "content-type": "text/event-stream" });
    const reply = script.shift() ?? "done";
    if (typeof reply === "string") {
      send({ role: "assistant", content: reply });
      send({}, "stop");
    } else {
      const call = {
        index: 0,
        id: `call_${requests.length}`,
        type: "function",
        function: { name: reply.tool, arguments: JSON.stringify(reply.args) },
      };
      send({ role: "assistant", tool_calls: [call] });
      send({}, "tool_calls");
    }
    response.end("data: [DONE]\n\n");
  });
  await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(null)),
  );
  test.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (
    server.address()
  );
  return {
    requests,
    /** Pi's models.json for this stand-in. */
    models: {
      providers: {
        example: {
          baseUrl: `http://127.0.0.1:${port}/v1`,
          api: "openai-completions",
          apiKey: "not-a-key",
          models: [{ id: "example-model", name: "Example model" }],
        },
      },
    },
    /** The text of each tool result that Pi sent back, in order. */
    results() {
      const seen = new Map();
      for (const { messages } of requests)
        for (const { role, content, tool_call_id: id } of messages)
          if (role === "tool" && !seen.has(id))
            seen.set(
              id,
              typeof content === "string"
                ? content
                : content.map((/** @type {any} */ part) => part.text).join(""),
            );
      return [...seen.values()];
    },
  };
}
