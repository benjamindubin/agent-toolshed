# agent-toolshed

An agent does not know your command-line programs unless your instructions name each one. And each tool that a Pi extension adds goes to the model with its full description in every request, used or not.

With agent-toolshed, the agent asks for a tool in a few words, such as "make a photo smaller", and gets the one that fits and how to call it. In Pi, it brings the agent its own search, `find_tool`. It can also keep the other tools out of the model's view until they are needed, so that a session starts smaller. Setup counts what that would save you before you choose.

![Setup in a terminal: Pi shows the model 24 tools, hiding 20 of them saves about 306 tokens in each session, either answer adds find_tool, and setup asks whether to hide the tools](docs/setup-question.png)

## What it needs

- macOS or Linux
- [Pi](https://pi.dev) 1.11.0 or later, for `find_tool` in Pi. Without Pi, agents and people use the `toolshed` command in a shell.
- Node 22 or later
- Git, to clone the repository

You need no account. As installed, the search compares words, and it can name a tool that does not fit. We recommend that you add a [classifier](docs/settings.md#connect-a-classifier), a small model that picks one of many options. It finds the right tool more often, and it says when none fits. [The numbers](#how-well-it-finds) are below.

## Install

```sh
git clone https://github.com/benjamindubin/agent-toolshed.git
cd agent-toolshed
script/setup
```

Setup links `toolshed` into `$HOME/.local/bin`. If that directory is not on your path, run `export PATH="$HOME/.local/bin:$PATH"` in your current shell. Setup does not edit your shell profile. Keep the clone where it is, because everything runs from there.

If you use Pi, setup adds `find_tool`, the finder, by adding this clone to `packages` in Pi's settings file. It then counts the tools that Pi shows the model, says what hiding them would save, and asks. After a no, every tool stays in view beside `find_tool`. After a yes, the others are hidden behind it, and setup also adds `codemode`, Pi's tool for calling other tools from a script, to `defaultTools`. To answer without the question, or to change your mind, run `script/setup --hide-tools on` or `script/setup --hide-tools off`.

After a yes, go through your tools once. Start a new session and ask:

```text
Choose which of my tools stay in view.
```

The agent looks at which tools your sessions used, proposes a short list and writes it after your yes.

Setup also links the [`toolshed-authoring` skill](docs/settings.md#the-skill) into the skills folders of Pi and Claude Code, if you use them. `script/setup --skills off` takes it out again, and `--skills on` puts it back.

`script/setup --check` says what is installed and changes nothing, and `script/setup --help` lists every option. `--prefix DIR` installs the command somewhere else. While you have no classifier, setup also prints one line on [how to connect one](docs/settings.md#connect-a-classifier).

## Use

A catalog is a file that lists your programs, what each one does and how to call it. In Pi or Claude Code, start a new session and ask:

```text
Set up a first Toolshed catalog for me.
```

The agent looks for the command-line programs that your instructions name, tries their help, and shows you an entry for each. It writes nothing before your yes. With another agent, or without one, [write a catalog by hand](#write-a-catalog-by-hand).

From then on your agents find these programs by what they do, and you can take them out of your instructions.

A package that you install can bring its own entry. Toolshed [finds it beside your catalog](docs/reference.md#package-entries), and also when you have none.

Now ask for something that one of your programs does, without naming it. In Pi, you see the agent call `find_tool` and then use the program. Another agent searches in the shell, if you let the skill add the paragraph that tells it to:

```console
$ toolshed find make photo.png smaller
photos-resize: pic resize FILE --width PIXELS --out NEW
```

Toolshed only answers. It never runs a tool, installs one, or gives permission to use one.

### In Pi

Pi already keeps the tools of MCP servers out of the model's view and lets the model search them by words. If you use only those, hiding saves you little or nothing. The search is then the difference. In our test with 120 jobs that a model wrote, the right tool was among the three shown for 98% with a classifier, 88% by words and 82% with Pi's own search.

`find_tool` covers everything else as well: the tools of other extensions, your programs, and a search by meaning when you have a classifier. It takes the place of Pi's optional search, `tool_search`, which leaves the model's view so that there is one search and not two. If `find_tool` cannot work, for example because Toolshed's settings cannot be read, no tool is hidden, and `tool_search` is back in view if you use it.

With hiding on, Pi's own tools for files and commands stay in view. A hidden tool stays active, and the model calls it through Pi's `codemode`. A package can ask for a tool of its own to stay in view, and you can [change that, add others, or leave out a model](docs/settings.md#the-finder-for-pi).

When the model needs a hidden tool, it looks it up first, which costs an extra request to the model. In our small test with one model, answers that needed the lookup took about 2.5 seconds longer. Your times will differ with the model and your tools.

### In a shell

| Command or key              | What it does                                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `toolshed`                  | Print command help                                                                                                   |
| `toolshed --help`           | Print command help                                                                                                   |
| `toolshed --version`        | Print the version                                                                                                    |
| `toolshed <command> --help` | Print the arguments for one command                                                                                  |
| `toolshed build`            | Compile a catalog from supplied files                                                                                |
| `toolshed check`            | Validate inputs, compare a generated file, name installed programs without an entry, or check task-question rankings |
| `toolshed find`             | Print the tools that fit a job, each with its ID and its call. `toolshed show ID` explains a catalog entry           |
| `toolshed show`             | Show one exact entry and its source, optionally filtered by grants                                                   |
| `toolshed sources`          | Inspect source provenance and hashes                                                                                 |

`find` works offline by default and lists keyword matches. To find tools by meaning, [configure a classifier](docs/settings.md#search-settings). `find` then shows at most three tools that fit, plus the best keyword match when there is room. When no tool fits, it prints none and says so. When it uses keywords, it says that too.

Give `find` the job in your own words. It prints one short line for each tool that fits. For work that needs several tools, run it once for each job.

To search tools that no catalog holds, pass them with `--tools FILE`, or with `--tools -` from standard input. The file is a JSON array of tools, each with a `name` and a `description`, as an agent's host lists them. `find` then needs no catalog, and searches both when it has one:

```sh
echo '[{"name":"page_shot","description":"Take a picture of a web page"}]' | toolshed find --tools - picture of a page
```

It prints `page_shot: page_shot`. See the [reference](docs/reference.md#query-and-rebuild) for tools that a catalog entry already covers.

`toolshed check --questions` tests whether each entry is found for the questions you wrote for it. `find` and `show` can also be limited to what a restricted run of an agent may use, see [run grants](docs/settings.md#run-grants).

See the [format and command reference](docs/reference.md) for evidence, ranking, and the checks for drift and task questions. See [the author guide](docs/for-package-authors.md) for the writing contract on tool names, descriptions, aliases, and the jobs that agents give `find`.

### Write a catalog by hand

Make a sample catalog in an empty working directory. These files declare a command without implying that it is installed.

```sh
cat > commands.json <<'EOF'
{"commands":[{"name":"word-list","does":"List the words in a text file"}]}
EOF
cat > config.json <<'EOF'
{"schema":"toolshed.config.v1","sources":[{"id":"example","adapter":"repo-commands","file":"commands.json"}]}
EOF
toolshed build --config config.json --output catalog.json
toolshed find --catalog catalog.json words file
toolshed show --catalog catalog.json word-list
toolshed check --config config.json --catalog catalog.json
```

Find prints `word-list: word-list`, the ID of the one tool that fits and its call. Show returns the full entry and its source. The entry says only what you wrote, not that the program is installed. Check prints `OK` when the catalog matches a fresh build.

### How well it finds

The search was tried with 120 short jobs on 250 tools of five public MCP servers, with their own names and descriptions.

| Search                                          | The right tool among the three shown | The right tool first |
| ----------------------------------------------- | ------------------------------------ | -------------------- |
| Toolshed with a classifier and its own defaults | 117 (98%)                            | 109 (91%)            |
| Toolshed by words, without a classifier         | 106 (88%)                            | 83 (69%)             |
| Pi's own search by words                        | 98 (82%)                             | 74 (62%)             |

**The limit of a search by words:** it often names a tool when none does the job. We took 130 real requests from daily use. For 38 of them, the classifier said that no tool fits. By words alone, 37 of these 38 still led to a tool. Such an answer comes with the line `Keyword search, so a tool here may not fit.`, and your agent should then check that the tool does the whole job.

A [classifier](docs/settings.md#connect-a-classifier) avoids most of these. Asked for 60 made-up jobs that no tool does, the search showed no tool for all 60 with a classifier, and for 53 by words.

[How we measured](docs/how-well-it-finds.md) has the jobs, the limits and a second trial.

## Run the tests

Use npm 10 or later for the development dependencies. Install shfmt, ShellCheck, gitleaks, Semgrep, curl, and osv-scanner at the versions listed in `repo.json`. Semgrep and osv-scanner use the network. Classifier tests use a local fixture server, not a live classifier.

```sh
npm ci
script/test
```

The test script names any missing system checker it skips. Set `CHECK_REQUIRE_ALL=1` to require all checkers.

## Uninstall

Run `script/setup --uninstall` from the clone that installed the command. If you used `--prefix DIR`, supply the same option. Without it, uninstall finds the command only when setup has [recorded its place](docs/settings.md#install-prefix). If an agent added a catalog, a paragraph or a startup check for you, ask it to take Toolshed out again first. Uninstall tells you when your settings still name a catalog.

Uninstall removes the command links to that clone, the skill's links, any unchanged search settings it created, and what setup added to Pi. It leaves your relay descriptor, credential, catalogs, inputs, other commands, your choice about the skill, and any search settings you created or edited. If you added the Pi package yourself, remove it with `pi remove` and the path of your clone.

## Works well with

These packages work beside agent-toolshed. Each is optional: agent-toolshed needs none of them, and none of them needs agent-toolshed.

- [home-repo-template](https://github.com/benjamindubin/home-repo-template) creates a home repository for the Pi coding agent, with instructions, skills and pointers to your other repositories. In such a home, the skill keeps the catalog beside your instructions, and can add a check to the startup report that tells you when the catalog is out of date.
- [agent-projects](https://github.com/benjamindubin/agent-projects) gives each project one folder of Markdown files that you and your coding agents share. Agents find its commands through Toolshed without an entry from you.
