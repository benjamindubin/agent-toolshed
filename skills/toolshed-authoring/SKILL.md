---
name: toolshed-authoring
description: "Load when the user wants a first Toolshed catalog, wants their agents told to search it, or wants it taken out of a home repository, and before writing or changing an entry, the config it is built from, or the commands that a repo.json declares for one. Load it too after installing a tool or a program, to decide whether sessions see it from the start or find it with a search, and when the user asks which of their tools should stay in view. Holds how to write a name, aliases and call that agents find and can use, what each field is for, and how to build and check the catalog. Not for finding a tool."
---

# Toolshed authoring

A catalog tells agents which tools there are, what each one is for and how to call it. An entry installs nothing and allows nothing.

When the user has their own rules or a skill about which tools they choose and who approves them, load it first. This skill covers how to write an entry that works.

The [reference](references/reference.md) lists every field and its form. The [author guide](references/for-package-authors.md) has two worked examples. Read both before your first entry.

When there is no catalog yet, or the user wants agents told about it or wants it taken out, read [Start a catalog, tell agents about it, take it out](references/first-catalog.md).

## Look first

Commands that a `repo.json` lists reach the catalog through a `repo-commands` source. Each has a `name`, the command itself, and `does`, one line on what it does. It may have `taskQuestions`, and other fields are ignored. For an entry with a `call` and aliases, write a declaration, as described below.

Search the catalog for the job. When an entry covers it, correct that one. Make a second entry only when the account, the place, what is disclosed or what changes is different, and give it an `id` of its own.

## Write for `find`

`toolshed find` is what an agent runs when a job needs a tool it does not know. By default the agent sees only the ID and the `call` of the best three tools. Without a classifier, `find` prints every keyword match, so pass `--limit`.

- **`name` and `aliases` decide most.** The classifier ranks by these two alone. Without aliases, it reads the name and the start of the `description`. `find` adds the best keyword match when there is room, and that match also reads the description, the tags and the category. Without a classifier, keywords are the whole ranking. So the name says what the tool does. A program's name alone hides it.
- **`aliases` are how people ask.** Give three to six short phrases without the tool's name. Commands and flags belong in `interface`.
- **`call` is all the agent sees before the first use.** Write the two or three most common forms, with capitals for the values to fill in and a semicolon between the forms, because `|` reads as a pipe. A rule that it must know first belongs here in a few words, such as "read the entry first" or "needs a yes".
- **Try each form.** Run the ones that only read. Check the others with `--help` or in the program's source.
- **`only` marks a tool that needs a special run.** Begin the `call` with that word, and `find --open` leaves the tool out.

## Write the rest

| Field | What it is for |
|---|---|
| `description` | The action and object first, in everyday words, then what it returns. Then the limit against the nearest entry, put positively: which account, which place, a new thing or one already open |
| `category` | A word or two that people ask with, such as `mail` or `pictures`. Keyword ranking reads it, so it counts without a classifier and for the best keyword match that `find` adds |
| `interface` | The exact command, tool or entry point |
| `requirements` | What has to be true before use, and the rules for using it |
| `sideEffects` | What the tool sends out or changes |
| `taskQuestions` | Real requests that do not use the entry's `name` |
| `observations` | What someone saw, with its source and date. Leave it out when nobody did. It does not prove that the tool works today |
| `sandbox_reach` | Optional. For a catalog whose agents run with limited grants: which operations reach them, by which route and in what state |

Give a part of `sandbox_reach` a `call` of its own when some runs hold only that part. Without one, those runs see only the names of the operations. Do the same for every part when the entry's own `call` begins with `only`. Otherwise a run that holds the tool is told that it needs a special run.

## Decide whether sessions see it from the start

Decide this for every tool or program that you add, and tell the user what you chose and why. Every session pays for what it is shown, so what only some sessions use stays hidden. After the user turned hiding on, do it once for the tools that they [already have](references/first-catalog.md#choose-what-stays-in-view).

| The tool | Where it goes in Pi |
|---|---|
| Every session has to know it at the start, and most sessions use it | In view: a tool's name in `keepInView` |
| The same, and one line with the call is enough. Always for a command-line program | One line at the start: a tool's name, or the ID of a program's entry, in `named` |
| Only some sessions use it | Hidden. Set nothing. The search finds it |

Both settings are lists in [`pi.json`](references/settings.md), and they matter only while hiding tools is on.

- **Judge by what sessions did**, when there is a record of it. When you do not know, leave the tool hidden and say so.
- **One rare exception:** a session goes wrong because it does not know that the tool exists, such as a tool for asking the user. Then show it although few sessions use it, and give the user the reason.
- **A hidden program needs an entry.** Look first whether its package brought one: `toolshed sources` lists that as `package:NAME`, with its file.
- **An agent outside Pi has no such setting.** There, a program that most sessions need gets one line in the instructions that every session reads.

**A program can also stay out of the catalog,** when agents have no use for it or already know it, as they know `git`. Write its name and the reason under `leftOut` in the config. `toolshed check --installed --config config.json` names each installed program that is neither listed nor left out. For each one, decide with the user: hidden with an entry, shown at the start, or left out.

You are done when a new session shows it: a tool in view or named is there without a search. For a hidden one, ask for its job in words of your own: `find_tool` in that session finds tools and programs. `toolshed find` in a shell finds only programs and other entries, not the tools of a session.

## Keep the whole catalog working

All tools in a request share one score, so better words for one can hide its neighbor.

- Change the wording only when a real request misses the tool. Correct a wrong fact at once.
- Do not rewrite many entries together. One such attempt found two more tools and lost four.
- Never claim more than the tool does to win a request.

## Build and check

Work from the folder of the config, and build each format that the catalog is kept in:

```sh
toolshed build --config config.json --output catalog.json
toolshed check --config config.json --catalog catalog.json
toolshed check --config config.json --catalog catalog.json --questions
```

For a Markdown catalog, run the first two again with `--format markdown` and its own file.

The last command asks each entry's `taskQuestions` and ranks them the way `find` does. An entry passes when `find` would show it among the first three. `--rank-bar 1` accepts only the first place. With a classifier in the settings, it sends the questions there. A question written with the entry in view still passes too easily.

So the real test is `find`, with the request in other words, ones that the entry does not use. When `PI_DELEGATED_RUN_FOLDER` is set, `find` shows only what that run may use. Unset it for this test, or name another run's grants with `--grants FILE`:

```sh
toolshed find --catalog catalog.json "the job as a person would say it"
```

It is done when all checks pass, `find` names the tool for such requests, and the tools beside it are still found for theirs.
