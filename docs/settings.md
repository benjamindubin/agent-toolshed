# Settings

## Install prefix

`script/setup` defaults to `$HOME/.local`. Set `--prefix DIR` to use another directory. Relative prefixes start at the working directory. Setup links `DIR/bin/toolshed` to the clone. Keep the clone in place and add `DIR/bin` to your path yourself, or run the command by path.

Use the same prefix and clone for `--check`. Check reports a missing or conflicting link without writing.

Setup remembers a place chosen with `--prefix` in `$XDG_STATE_HOME/toolshed/setup-links.json`, or `~/.local/state/toolshed/setup-links.json` when XDG is not set. `--uninstall` removes every link to its clone that is in this record, under the given prefix, or in `~/.local/bin`. It leaves a file or a link to a different target alone. When such a file is in the place you name, or in `~/.local/bin` when you name none, uninstall changes nothing. Then give the prefix you installed with. Give it too when version 1.2.1 or earlier installed the command, or when setup could not write the record.

In other apps, setup makes two additions without asking: a link to Toolshed's [skill](#the-skill), and the [finder](#the-finder-for-pi) in Pi's packages. It hides tools only after your yes. An uninstall takes both additions out.

A relay is a program that passes requests on to a classifier and adds the credential. A small file, its descriptor, says how to reach it. To use a relay you already have, pass `--classifier-relay FILE` with an absolute descriptor path and `--classifier-model NAME` with a model served by that relay. Setup creates the Toolshed search settings only if they do not exist. Repeat both options with `--check` to verify the settings, check an HTTP relay's credential file without contacting the relay, and test whether a local Unix socket accepts connections. Setup does not read the credential value.

If you already have other search settings, for example with a `catalog`, setup with these options stops and installs nothing. Run it without them, and add a `classifier` with `relayFile` and `model` to the search settings yourself.

Uninstall removes a search settings file setup created only if it is unchanged. It leaves a preexisting or edited file and does not touch the descriptor or credential file. Use the same XDG paths for setup, check, and uninstall. Setup records the settings it owns in `${XDG_STATE_HOME:-$HOME/.local/state}/toolshed/setup-search.json`. If setup reports an old receipt, first try uninstall from the original clone with the original prefix and XDG paths. If the receipt is unreadable and the settings file is absent, back up the receipt before moving it out of the way and running setup again.

## The skill

The `toolshed-authoring` skill tells an agent how to write a catalog entry that other agents find and can use, and how to check the catalog. It also covers the first catalog, a paragraph that tells your agents to search it, a check for the startup report of a [home repository](../README.md#works-well-with), and how to take all of that out again. The agent shows you each change and waits for your yes.

Setup links it into each program that has a folder on this computer: `~/.pi/agent/skills` for Pi and `~/.claude/skills` for Claude Code. If `PI_CODING_AGENT_DIR` or `CLAUDE_CONFIG_DIR` is set, it replaces `~/.pi/agent` or `~/.claude`. If a program already has another skill with this name, setup says where it is and leaves its own out. It never changes an entry that is not its own.

`script/setup --skills off` removes the links, and `script/setup --skills on` brings them back. Each does nothing else. Setup saves the choice as `agentSkills`, `true` or `false`, in `$XDG_CONFIG_HOME/toolshed/setup.json`, or `~/.config/toolshed/setup.json` when XDG is not set, and later runs keep it. Start a new session afterwards. Uninstall removes the links and keeps the choice.

## The finder for Pi

Toolshed is also a Pi package with one extension. It gives the model the tool `find_tool`: the model names a job and gets the tools that fit, each with the call that works in this session. It searches every tool that the session can use, those of MCP servers included, and the programs of your catalog and of [installed packages](reference.md#package-entries). You need no catalog for the tools of the session.

Setup adds the finder to Pi, whatever you answer about hiding. Pi's own optional search, `tool_search`, then leaves the model's view, so that there is one search and not two. The finder reaches the same tools. It gives the call for `codemode`, or without `codemode` it puts the found tool in view for the next step, as `tool_search` does.

If another extension already gives your Pi a tool called `find_tool`, that one stays. Toolshed's finder is added beside it, but stays off and hides nothing. Setup, `script/setup --check` and the start of each session name the file that the other one comes from. Once it is gone, Toolshed's finder works from the next session on, with the answer about hiding that you gave.

Hiding is your choice. It takes the declarations of the other tools out of the model's view, which shortens the start of each session. A hidden tool stays active: the model calls it through Pi's `codemode`, and the finder can find each one. Pi's own tools for files and commands stay in view. If you set Pi's `codemode.mode` to `only`, Pi lists every tool itself, and that list stays.

When you have started Pi at least once, `script/setup` asks in a terminal whether to hide the tools, and names what each answer changes in Pi's settings. It starts your Pi for a moment without asking a model, waits for your MCP servers and counts the tools. It then says how many tokens they take at the start of a session, how many they would take with hiding, and the difference, also when that is nothing. The figures are estimates with four characters for a token, as Pi makes them.

Either answer adds this clone to Pi's packages. A yes also adds `codemode`, Pi's tool for calling other tools from a script, to `defaultTools`, and a no takes that out again if setup added it. The answer is `hideTools` in `pi.json`, beside the [search settings](#search-settings). If you close the question, nothing changes. `script/setup --uninstall` takes out all that setup added to Pi, with the answer.

`script/setup --hide-tools on` and `--hide-tools off` answer without the question. Without the command of this clone, they do the whole setup. They also find a command that you put somewhere else with `--prefix`, if it is on your `PATH` or [recorded](#install-prefix). Each later setup asks again with your earlier answer as the default. Without a terminal, it applies the earlier answer and asks nothing. If you have not answered before, it adds the finder and hides nothing. Changes apply to new sessions.

| Key           | Default | Meaning                                                                                                                                                                                                                                                                                                          |
| ------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hideTools`   | `false` | `true` hides the other tools. Up to version 1.1 this was `enabled`, which still counts when `hideTools` is absent.                                                                                                                                                                                               |
| `keepInView`  | `[]`    | Names of tools that stay in view, beside Pi's own and those that [a package asks for](for-package-authors.md#keep-a-tool-of-yours-in-view). `"-NAME"` takes back what a package asks for.                                                                                                                        |
| `named`       | `[]`    | Hidden tools and programs that most sessions use. The start of a session shows how to call them, so that they need no search. Give the name of a tool, or the ID of the entry of a command-line program.                                                                                                         |
| `allToolsFor` | `[]`    | Models that see every tool and get no finder, by ID or as `provider/ID`. In our tests, a small local model did fewer jobs right with hidden tools.                                                                                                                                                               |
| `covers`      | `""`    | What your tools are for, in a few words, such as `"invoices, client matters and scans"`. It is added to the instruction that tells the model when to use `find_tool`.                                                                                                                                            |
| `texts`       | `{}`    | Shorter texts for tools in view, by tool name: `{"description": "...", "fields": {"path": "..."}, "rules": ["..."]}`. Fields without a text here lose theirs. A field can also get a whole JSON schema of its own. `rules` replaces the rules that the tool adds to the system prompt, and `[]` leaves them out. |
| `listTools`   | `true`  | `false` leaves out the list of tools in Pi's system prompt. The model still gets the description of each tool in view.                                                                                                                                                                                           |
| `followUps`   | `[]`    | Hidden tools to name after a result: `{"after": "TOOL", "contains": "words in the result", "tools": ["NAME"]}`.                                                                                                                                                                                                  |
| `tools`       | `3`     | The most results of a search. A result that names a whole MCP server can hold several calls, see `serverForms`.                                                                                                                                                                                                  |
| `waitSeconds` | `15`    | The longest wait for a classifier. After it, the search goes by words, and the answer has names without calls. `0` waits for the answer.                                                                                                                                                                         |
| `serverForms` | `6`     | For a catalog entry that names a whole MCP server: up to this many tools are shown with their calls. A larger server gets a search inside it.                                                                                                                                                                    |

A value of the wrong kind counts as absent. The finder steps aside, and Pi works as without it, in four cases: the session's model is in `allToolsFor`, the run is a delegated one with grants of its own, Pi already has another `find_tool`, or Toolshed's settings or catalog cannot be read. In the last two cases, a notice says why.

With a [classifier](#search-settings), a search sends it the job, and the name and the start of the description of each of the session's tools. Of a catalog or package entry it sends the name and the aliases, or the start of the description when it has no aliases. This works for up to 254 tools and entries together. `"sendDescriptions": false` in the search settings keeps the descriptions back. With more, the search goes by words, and nothing is sent.

## The startup check

A home made from [home-repo-template](../README.md#works-well-with) shows a startup report. Toolshed can add a check to it that tells you when a program you installed is missing from your catalog. The [reference](reference.md#installed-programs) says what it looks at and how to leave a program out.

`script/setup` asks about it in a terminal when the `catalog` in your [search settings](#search-settings) is in such a home, with its `config.json` beside it. Without your yes, nothing is added. `script/setup --startup-check on` and `--startup-check off` answer without the question. Each later setup asks again with your earlier answer as the default.

The report runs the first `toolshed` on your `PATH` that can run. Setup and `script/setup --check` warn you when there is none, or when it is another program. The report itself cannot tell. When another program called `toolshed` comes first and ends without an error, the report says that all is in order.

A yes adds one item to `checks` in `.pi/extensions/startup-report/checks.json`, and your other checks stay as they are. A no, `--startup-check off` and `--uninstall` take it out. The check looks at the catalog that your search settings name, also when you change them later. It says nothing when every program has an entry or is left out. When the report cannot start Toolshed, it says that the check did not answer.

If you changed the item since, it stays, and setup says so. The check that version 1.2 added names its config, and the next setup replaces it. If you changed that one, setup tells you when it looks at another catalog.

Setup keeps the answer in `$XDG_STATE_HOME/toolshed/setup-check.json`, or `~/.local/state/toolshed/setup-check.json` when XDG is not set. An uninstall removes it.

## Catalog settings

There is no default config or catalog path. Pass `--config FILE` to build or check. Without a config, `check --installed` takes the `config.json` beside the catalog that the `catalog` setting names, and `check --catalog FILE --questions` needs none. Pass `--catalog FILE` to find, show, or inspect sources, or name the catalog once with the `catalog` key of the [search settings](#search-settings). `find --tools FILE` needs no catalog. Neither do `find`, `show`, and `sources` when installed packages offer [entries](reference.md#package-entries). The config selects the source files and their adapters. Relative source paths start at the directory of the supplied config path.

The default build format is JSON. Set `--format markdown` to change it for a build or comparison. Build writes to standard output unless you give it `--output FILE`. A comparison needs the format used to build the file.

The [reference](reference.md) defines the build config and command arguments. Catalog inputs and outputs are always explicit paths, on the command line or in the settings.

## Connect a classifier

Without a classifier, the search compares words, and words often lead to a tool that does something else. A classifier finds the right tool more often and says when none fits. [How well it finds](how-well-it-finds.md) has the numbers.

You need an address that answers [this request](reference.md#the-classifier), known as the System One format. There are two ways to get one:

- **Run a model yourself.** What you search for stays on your computer or network. You need a program that serves the model at such an address. We measured with a small copy of [elephant-1](https://huggingface.co/baselabs/elephant-1), whose page says what it needs.
- **Use a hosted service.** You need an account and a key, and you pay for what you send. The steps below follow [TypeSafe's documentation](https://docs.typesafe.ai/api/system-one). We have not tried a hosted service with Toolshed.

1. For a hosted service, put your key in an environment variable of the shell that starts your agents, here `CLASSIFIER_KEY`.
2. Add `classifier` to `$XDG_CONFIG_HOME/toolshed/settings.json`, or `~/.config/toolshed/settings.json` when XDG is not set. Keep the other keys of that file. For a model of your own, use its address and name, and leave out `auth` when it needs no key.

   ```json
   {
     "classifier": {
       "url": "https://api.typesafe.ai/v1/systemone",
       "model": "jev-latest",
       "auth": { "env": "CLASSIFIER_KEY" }
     }
   }
   ```

3. Try it. This needs no catalog:

   ```sh
   echo '[{"name":"page_shot","description":"Take a picture of a web page"}]' | toolshed find --tools - picture of a page
   ```

   The answer names `page_shot`. When the classifier did not answer, a line that begins with `toolshed:` also says why, and that the search went by keywords.

**What is sent:** each search sends the job and, for every tool in scope, its name with its aliases, or with the start of its description. That is the first 80 characters, unless `descriptionLength` says otherwise. Choose a service that you trust with that. `"sendDescriptions": false` keeps the descriptions back.

**How many tools:** Toolshed asks about up to 254 tools at once. A service that takes fewer options refuses the request, and the search then goes by words.

If you want no classifier, set `"classifier": null`. Setup then no longer mentions it.

## Search settings

`find` and `check --questions` read `$XDG_CONFIG_HOME/toolshed/settings.json`, or `~/.config/toolshed/settings.json` when XDG is not set. Use `--settings FILE` for a different file. A missing default file, an omitted classifier, or `"classifier": null` uses offline keyword search. Without `--catalog`, `show` and `sources` read only the `catalog` and `packageEntries` keys of the default file, and accept no `--settings`. `check --installed` reads these two keys too: `packageEntries`, and without `--config` also `catalog`. `build` reads no search settings, and any other `check` without `--questions` reads none.

| Key                      | Meaning                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalog`                | Optional absolute path to the catalog that `find`, `show`, and `sources` read. Overridden by `--catalog`.                                                                       |
| `packageEntries`         | Optional `true` or `false`. With `false`, the [package entries](reference.md#package-entries) are not read. Defaults to `true`. `--catalog` leaves them out too.                |
| `classifier.relayFile`   | Absolute path to an existing relay descriptor. Use this instead of `url`, `auth`, and `headers`.                                                                                |
| `classifier.url`         | System One endpoint URL. Use HTTPS or loopback HTTP. Without a path, or with one that ends in `/v1/systemone`, requests go to `/v1/systemone`. Any other path is used as it is. |
| `classifier.model`       | Model name served by the endpoint.                                                                                                                                              |
| `classifier.auth.env`    | Environment variable that holds the credential. Omit `auth` when the endpoint needs no credential.                                                                              |
| `classifier.auth.header` | Header that carries the credential. Defaults to `Authorization`.                                                                                                                |
| `classifier.auth.prefix` | Prefix before the credential. Defaults to `Bearer `, including the space. Use `""` for no prefix.                                                                               |
| `classifier.headers`     | Optional map of non-secret HTTP header names and values, such as a route label expected by a relay. Use `auth` for credentials.                                                 |
| `rankBar`                | Optional positive integer maximum rank required by `check --questions`. Defaults to `3`. Overridden by `--rank-bar N`.                                                          |
| `resultLimit`            | Optional number of tools that `find` shows at most from a classifier ranking, or `"all"`. Defaults to `3`. Overridden by `--limit`.                                             |
| `findMinScore`           | Optional lowest score, from 0 to 1, of a tool that `find` shows from the classifier. The best keyword match needs no score. Defaults to `0.02`.                                 |
| `findMinShare`           | Optional lowest share, from 0 to 1, of the best tool's score that another tool from the classifier needs before `find` shows it too. Defaults to `0.1`.                         |
| `descriptionLength`      | Optional number of characters, 0 or more, that the classifier reads of the description of a tool without aliases. `0` sends no description. Defaults to `80`.                   |
| `sendDescriptions`       | Optional `true` or `false`. With `false`, no description is sent to the classifier, whatever `descriptionLength` says. Defaults to `true`.                                      |

```json
{
  "classifier": {
    "url": "https://classifier.example/v1/systemone",
    "model": "example-model",
    "auth": { "env": "TOOLSHED_CLASSIFIER_TOKEN" }
  }
}
```

A low `findMinScore` is deliberate. The scores of all tools in a request share a total of 1, so two tools that both fit can each score low. Without a classifier ranking, `resultLimit` and the lowest scores do not apply, because keyword order can put the right tool far down. `--limit N` still does.

`check --questions` judges what these settings let `find` show, so a smaller `resultLimit` or a higher lowest score makes the check stricter.

A relay descriptor uses one of two forms. An HTTP relay descriptor contains a base `url`, an absolute `tokenFile` path, an optional `tokenHeader` (default `x-broker-token`), and optional routing `headers`. Toolshed adds the header `x-broker-run` with `toolshed:` and its process number, so that the relay's log can say who asked. An `x-broker-run` of your own in `headers` replaces it. A local Unix socket relay descriptor contains an absolute `socketPath` and optional routing `headers`, and rejects `url`, `tokenFile`, `tokenHeader`, and `encryptedNetwork`.

Toolshed sends its requests to `/v1/systemone`: below the base `url`, which may already end in `/v1` or `/v1/systemone`, or through the socket.

Toolshed requires owner-only regular files, never symlinks, for the descriptor and `tokenFile`. For a Unix socket relay, Toolshed connects directly to `socketPath` without reading socket file metadata first, and `script/setup` checks the socket by connecting to it. Toolshed reads the descriptor for each request without caching credentials. For HTTP relays, use HTTPS or loopback HTTP, and set `encryptedNetwork: true` only for an HTTP relay reached over an encrypted network you already trust.

`find` sends the job to this endpoint, and `check --questions` sends each task question. With it go the name and aliases of every tool in scope, or the name and the start of the description of a tool without aliases. To keep all descriptions back, set `sendDescriptions` to `false`. Configure an endpoint you trust with those inputs. An unreadable explicit file or invalid settings exits with status 2.

When the credential or relay is unavailable, a request fails, or there are more than 254 tools to ask about, `find` ranks by keywords and says so on standard error, and `check --questions` exits with status 2. If the endpoint answered a `find` request with an HTTP error status, the message names it. Toolshed does not follow redirects, and `find` says when it got one. It repeats a request only when the endpoint refuses descriptions with status 413 or 422, once and without them.

## Run grants

A program that starts agents with limited access can write down what a run may use, in a JSON file called the run grants. `find` and `show` accept `--grants FILE` and then show only what that run can reach. The [reference](reference.md#run-grants) has the format, the matching rules and the `operations` field. `--grants FILE` takes precedence over `PI_DELEGATED_RUN_FOLDER`. When `--grants` is omitted and `PI_DELEGATED_RUN_FOLDER` is set in the environment, Toolshed reads `grants.json` from that folder. When neither is present, `find` and `show` read the full catalog.

Grants limit the catalog and the package entries. They do not limit the tools that a caller passes with `find --tools`.

An invalid `PI_DELEGATED_RUN_FOLDER` path, a missing or unreadable grants file, or invalid JSON exits with status 2. Toolshed never falls back to the unfiltered catalog when grants filtering is active.
