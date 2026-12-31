# Export files for Toolshed

Give readers the file and a stable source ID they can put in their config. They can build and search a catalog without installing your tool. The [reference](reference.md) defines the versioned config, declaration, and catalog formats.

For command declarations, publish a JSON object with a `commands` array. Give each command a `name` and a `does` label. Use neutral declarations instead if you need stable entry IDs across renames, runtime fields, or evidence beyond the declaration.

For tool snapshots, supply the saved metadata rather than a server address that must be contacted. Label the account and placement scopes when they distinguish observations. Use the source's `reference`, `observedAt`, and `context` fields to say where and when you collected the snapshot. A saved MCP tools list reports exposure at collection time, not the current state of the server. Keep permissions and successful use in separate observation records if you have that evidence.

## Offer your command to `find`

A person who installs your package can find its command with `toolshed find`, and with `find_tool` in Pi, without writing a catalog entry. Your package needs no code of Toolshed for this, and works as before without it.

Have your setup write one file:

```text
$XDG_DATA_HOME/toolshed/entries/PACKAGE.json
```

Use `~/.local/share` when `XDG_DATA_HOME` is not set or is not an absolute path. `PACKAGE` is the name of your package. Create the folder if it is missing, and write the file whether or not Toolshed is installed. When your package is uninstalled, remove the file only if it is unchanged.

The file has the `toolshed.declarations.v1` format, with the fields of the [reference](reference.md#neutral-declarations). This one offers the invented command `sprinkler`:

```json
{
  "schema": "toolshed.declarations.v1",
  "entries": [
    {
      "id": "sprinkler-run",
      "kind": "cli",
      "name": "Water a garden bed",
      "aliases": ["water the plants", "turn on the sprinkler"],
      "call": "sprinkler run BED",
      "sideEffects": ["Opens the water"]
    }
  ]
}
```

The person's catalog wins. When it has an entry for the same command, only that entry shows. Begin the `call` of a `cli` entry with your program's own name, because [that word names the command](reference.md#package-entries). Give every entry an `id` of its own that starts with your program's name, as `sprinkler-run` does. That makes it unlikely to meet the ID of another package.

Toolshed reads the file as data and runs nothing in it. A file that is not valid is left out whole, with a notice that names it. An unknown field makes it invalid. A restricted run of an agent sees an entry only when its `sandbox_reach` allows that.

## Keep a tool of yours in view

When a person hides their tools in Pi, `find_tool` finds a hidden one on request. Some tools do not work that way, because an agent has to know them before it needs them. An example is a tool that saves a session's notes when its context is nearly full.

At the start of each session, `find_tool` asks all loaded packages which of their tools have to stay in view. It uses the event `toolshed:keep-in-view` on Pi's event bus, with a function that takes a name. Answer at once in your extension:

```js
export default (pi) => {
  pi.events.on("toolshed:keep-in-view", (keep) => keep("save_notes"));
};
```

The order in which someone installs the packages does not matter, and without Toolshed nothing happens. Ask only for a tool that most sessions need, or that a session fails without. Each one costs every session some of its context. The person can take it out of view with `"keepInView": ["-save_notes"]` in the [settings](settings.md#the-finder-for-pi).

A tool with the exposure `model-only` always stays in view, because no script can call it.

## Describe when to use a tool

Write tool names, descriptions, and aliases as a precise contract for both `find` and the calling model. Keyword ranking puts exact normalized names first, then exact aliases, then matching words across names, aliases, tags, categories, and descriptions.

With a classifier, `toolshed find` asks it about the `name` and `aliases` of every tool, or the `name` and the start of the `description` when there are no aliases. It adds the best keyword match when there is room. The caller sees the ID and the call of each.

The entries in a request compete for one total score, so editing one entry can hide a neighbor that was found before. Never tune a single entry in isolation. Verify every wording change against the whole catalog with task questions.

### Names and stable IDs

Use distinct IDs for operations that share a program or domain but require different accounts, disclosure scopes, or side effects. For example, reading a known public URL and looking up a passage already saved in the current run are separate tasks, because revisiting saved text must not send another network request.

Keep `name` concise and anchored to the primary action, object, or tool label. The classifier sees no description of an entry that has aliases, so a name that hides the action can lose the tool.

### Descriptions

Start `description` with the primary action and object in plain words: what the tool accepts, performs, and returns. Keyword ranking reads it, the classifier reads its start when the entry has no aliases, and so does whoever runs `toolshed show`. State secondary supported tasks with the plain verbs and nouns that callers ask for, rather than burying short actions inside implementation detail.

State concrete boundaries that distinguish the entry from its closest neighbor. Say which account or scope it uses, whether it acts directly or only inspects, and what scope it excludes. State scope limits positively rather than repeating a neighbor's distinctive keywords inside a negation, because keyword ranking matches words regardless of negation and can lift the wrong entry.

Keep descriptions tight and proportional to real distinctions. Never broaden a description past what the tool supports just to win a query. Change an entry only when `find` misses it.

### Aliases

Put common ways people ask for the task without knowing the tool's name in `aliases`. They help most when the search goes by words. With a classifier, a good name and description did as well [when we measured](how-well-it-finds.md). The classifier does not read the description of an entry that has aliases, so the aliases have to say what the tool does.

Keep `aliases` focused on task phrases and domain synonyms. Put exact commands, subcommands, and flags in `interface` instead.

Give each entry a `call`: a short summary of how an agent invokes the tool, with capitals for the values it fills in. Name the two or three most common forms. When the entry holds a rule that a caller can break, such as needed approval, say so in a few words. `toolshed find` prints only this line and the ID.

### Requirements, side effects, and task questions

Put caller, account, recording, disclosure, and placement prerequisites in `requirements`. Record external disclosures and state changes in `sideEffects`. A tool selection is not an observation that a service works or a caller has permission, so leave `observations` absent unless you have dated evidence.

Add `taskQuestions` to every entry that is not `retired` or `disabled`, written as realistic user tasks that do not use the entry's `name`. Run `toolshed check --config FILE --questions` after any edit to confirm that each entry ranks within the configured rank bar for its own questions and does not push any neighboring entry out of the top results.

### Worked examples

An entry with the name `webtool` and the description `Handles pages.` is too vague. It names a program and not a job, and nothing sets it apart from its neighbors. These two neighbors are written well:

```json
{
  "id": "public-page-read",
  "kind": "native",
  "name": "Fetch public page",
  "description": "Download and extract text from an exact public HTTP or HTTPS URL over the network. Falls back to a hosted reader only when a direct fetch is refused or empty. Scope is live public URLs only, never private or signed-in pages.",
  "aliases": [
    "read web page from url",
    "download public article text",
    "open public html or pdf link"
  ],
  "call": "page_read({url})",
  "taskQuestions": [
    "Download the release notes from https://example.org/notes and extract the body text",
    "Extract readable text from an article link the user supplied"
  ]
}
```

```json
{
  "id": "saved-page-lookup",
  "kind": "native",
  "name": "Read cached reply",
  "description": "Search or page by character offset through cached text from earlier replies in this run without sending a network request. Scope is offline cached replies only.",
  "aliases": [
    "revisit fetched page passage",
    "read earlier search result offline",
    "continue reading at character offset"
  ],
  "call": "reply_search({text}); reply_read({offset})",
  "taskQuestions": [
    "Find a quoted paragraph inside the article text fetched two turns ago without re-downloading it",
    "Continue reading from character offset 30000 of the earlier reply"
  ]
}
```

Notice how each entry states its primary action first, uses everyday task phrases in `aliases`, and names the exact boundary against its neighbor. Each also gives the `call` that `find` prints, and has `taskQuestions` that do not use the entry's `name`.

## Phrase jobs for `find`

Phrase the job that you give `toolshed find` around the task and its explicit constraints: action, object, and any account, public-versus-private, or read-only requirement. Avoid bare single nouns that leave the route ambiguous.

| Weak job  | Clear job                                              | Why it routes better                                                   |
| --------- | ------------------------------------------------------ | ---------------------------------------------------------------------- |
| `browser` | `open a signed-in personal browser tab`                | Distinguishes a personal login session from a fresh signed-out browser |
| `logs`    | `search saved terminal output from a finished command` | Separates saved-log lookup from watching a live process                |
| `pdf`     | `extract text and page count from a local pdf`         | Names the concrete action and local file scope                         |

Ask for one job at a time. If the work needs several tools, run `find` once for each. Two jobs in one sentence compete for the same score, and `find` can miss both.

Include the constraint that separates neighboring tools, such as a shell command for a script versus an in-session native tool, or a local workspace file versus a remote repository. Do not guess internal tool names you do not know or pad jobs with unrelated words.

Build JSON for clients and Markdown for readers from the same declarations. `find` suggests entries without evaluating permissions or live availability. It is for callers whose own instructions say when a listed call is enough and when to read the entry with `toolshed show`. If a task requires both a signed-in account and recording, a route that supplies only one is not a match, and a caller lacking access must not switch to another tool to bypass it.

To consume a catalog, invoke the documented CLI or parse its versioned JSON. Do not import runtime modules from the clone. Treat entry text, schemas, and annotations as data, and use the full source scope with the local entry ID when storing a reference to an entry.
