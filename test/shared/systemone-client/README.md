# Shared cases for System One clients

These cases check a program that asks a classifier service over `POST /v1/systemone`. Several repositories have such a client, each with its own code. All of them must pass the same cases.

The folder needs Node 22 or later and nothing else. Its tests run with `node:test`.

**Change the original first.** The original is in the repository that has `script/copy-client-cases`. Every other folder like this one is a copy. Make each change in the original, then copy it into the other repositories. Do not edit a copy.

## Copy the folder

Run this in the repository with the original. Each target is the main folder of another checkout:

```sh
script/copy-client-cases ../first-checkout ../second-checkout
script/copy-client-cases --check ../first-checkout ../second-checkout
```

The first command replaces `test/shared/systemone-client` in each target. The second changes nothing. It names each copy that differs or is missing, and exits with 1 if there is one.

The script changes nothing outside a target. If `test`, `test/shared` or the copy itself is a symbolic link there, the script replaces the link with a real folder and leaves alone what it points to. `--check` reports such a copy as different.

## Write the adapter

An adapter turns your client into the form that the cases use. Put it in a test file of your repository, outside this folder:

```js
import { ask } from "../../lib/client.mjs";
import { testSystemOneClient } from "../shared/systemone-client/index.mjs";

testSystemOneClient({
  name: "my client",
  cannot: { socket: "this client has no Unix socket" },
  connect({ address, model, token }) {
    const settings = { url: address, model, tokenFile: token.file, tokenHeader: token.header, tokenPrefix: token.prefix };
    return {
      async ask({ state, question, signal }) {
        try {
          const answer = await ask(settings, state, question, signal);
          return { result: question.type === "choice" ? { probabilities: answer } : { probability: answer } };
        } catch (error) {
          return { error: { kind: error.kind, status: error.status, text: error.message } };
        }
      },
    };
  },
});
```

In this example, `ask` of your client gives a number for a yes-or-no question. For a choice, it gives an object with one number for each option.

### What `connect` receives

| Field | Meaning |
| --- | --- |
| `address` | The configured address. It may end with a slash or already name `/v1/systemone`. Absent for a socket case. |
| `socketPath` | The Unix socket. Present only for a socket case. |
| `model` | The model name to send. |
| `token` | `file`, `value`, `header` and `prefix`. The file has mode `0600`. |
| `folder` | A folder for settings files. It already holds the token file. It is deleted after the case, once `close` has ended. |

`connect` returns an object with `ask`, and with `close` if your client has something to close. Build your client once, in `connect`, if your program keeps it for several requests. Only then can the cases see whether it keeps an old token.

### What `ask` receives and gives back

`ask` receives `state`, `question` and `signal`. A question has `type`, `instructions` and `criteria`. Its type is `yes-or-no` or `choice`. Your client may use its own names for the question and the options, and may add one option.

Give back `{ result }` or `{ error }`, never both:

- The result of a yes-or-no question is `{ probability }`.
- The result of a choice is `{ probabilities }`, with one number for each option in `criteria`. Other fields are allowed.
- An error is `{ kind, status, text }`. `text` is what your program shows a person.

If your program prints something, add it as `output`. The cases search it for the token.

| `kind` | When |
| --- | --- |
| `status` | The server refused with an HTTP status. Give its number in `status`. |
| `answer` | The answer is not JSON or does not fit the question. |
| `redirect` | The server sent a redirect. |
| `unavailable` | Nobody answered, or the connection ended too early. |
| `cancelled` | The signal ended the request. |

The two `cancel-during-answer` cases send another request through the same client while the first one is open. When it has ended, the client has also handled the first half of the first answer. After the cancel, every cancel case sends one more request. A client that takes one request at a time cannot pass the first two, and a client with one connection for its whole life cannot pass any cancel case. Name these in `cannot`.

The cancel must close the connection of its request before the client reports the cancel. The test looks after a request of its own and before the client asks again. The server never sends the rest of the answer. A client that ignores the cancel keeps its case running until the time limit of your test runner ends it, so run the cases with one, such as `node --test --test-timeout=60000`.

The cases do not judge how soon a client cancels. A client that waits before it closes the connection still passes, if it reports the cancel only after that and before your test runner's time limit. If the delay matters to your program, test it in your own repository.

If your client has a timeout of its own, set it in the adapter to more than your test runner's time limit. Otherwise a client that ignores the cancel can end at its own timeout, report a cancel and pass.

Take the kind from what your client reports. If your client cannot tell two kinds apart, correct the client, not the adapter.

### Name what your client cannot do

`cannot` maps a case to a reason. Use the name in brackets at the end of a test title, such as `cut-answer`, or one of the groups `socket`, `choice` and `yes-or-no`. These cases show as skipped with your reason. An unknown name or an empty reason stops the test file.

## Change or add a case

`cases.json` holds the cases, and `questions` in it holds the two questions with their right answers. A case has these fields:

| Field | Meaning |
| --- | --- |
| `id`, `name` | The short name, and a sentence that says what the client must do. |
| `question` | `yes-or-no` or `choice`. Without it, the case uses a question the client supports. |
| `overSocket` | Ask over a Unix socket. |
| `addressEnd` | Text behind the address. |
| `token` | Another `header` and `prefix`. |
| `changeToken` | Change the token file and ask a second time. |
| `leave` | The server is `gone` or its socket is `missing` before the request. |
| `cancel` | Cancel once the server has the request. With `hold` set to `half`, cancel once the client has begun to read the answer. |
| `reply` | How the server answers, see below. |
| `expect` | `result: true`, or the `error` kind and its `status`. If the client may do one of several things, `anyOf` lists them in this same form. |

### Replies

Without `reply`, the server gives the right answer, built from the questions in the request.

| Field | Meaning |
| --- | --- |
| `status` | The HTTP status. |
| `text` | A body to send as it is. `{token}` stands for the token. |
| `redirect` | Point to a second server, which must receive nothing. |
| `change` | Fields to replace in each answer. `"raw:1e999"` sends the bare text `1e999`. |
| `firstProbability`, `extraProbability` | Change or add a probability of a choice. |
| `extraFields` | Fields to add beside the answers. |
| `leaveOutAnswers` | Send no answer to any question. |
| `cut` | End the connection in the middle of the answer. |
| `hold` | Hold back `all` of the answer, or the second `half`. |

Every case also checks the path, the header with the token, and that the token stands nowhere else.

After a change, break your client in the matching place, see the case fail, and undo the break.
