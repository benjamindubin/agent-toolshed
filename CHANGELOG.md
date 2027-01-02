# Changelog

## [Unreleased]

- Pi starts faster with the finder. A session no longer waits for the finder's check of your catalog. The check runs while you write your first message, and that message waits for it only if it is still running.
- An entry for a whole MCP server, with `mcp__SERVER__*` in its `interface`, now stands for all its tools in a search. Before, each of them counted. A server with hundreds of tools made every search one by words, also with a classifier.
- The description of the skill `toolshed-authoring` is shorter. Every session carries it, and it now says only when to open the skill.
- `find_tool` stays off after you switch it off in a session, also when you resume or reload that session. Since version 1.2.1 it came back.
- Toolshed names itself to a relay in the header `x-broker-run`, so that the relay's log can say who asked.
- `script/setup --hide-tools` finds a command that you installed with `--prefix`, also when it is not on your `PATH`. Before, it made a second link in `~/.local/bin`.
- `script/setup --uninstall` removes every link to its clone that setup made. Before, a second one could stay.
- The startup check looks at the catalog that your settings name. Before, a check that you had reworded stayed with the old catalog after you moved to another one, and the startup report could say that all was in order. The next `script/setup` replaces the check that version 1.2 added. If you changed that one, it stays, and setup tells you when it looks at another catalog.
- `toolshed check --installed` works without `--config`. It takes the `config.json` beside the catalog in your settings.
- Setup's warning about the startup report looks at the first `toolshed` on your `PATH` that can run, and names the folder where yours is. Before, a file that cannot run could cause the warning or hide it.

## [1.2.1] - 2026-12-30

- Pi starts when another extension already has a tool called `find_tool`. Before, Pi stopped at its start with `Tool "find_tool" conflicts`. Toolshed's finder now stays off beside the other one, hides nothing, and says so when a session starts.
- Setup and `script/setup --check` look for another `find_tool` in your Pi and name the file it comes from. To look, they start your Pi for a moment. No model is asked.

## [1.2.0] - 2026-12-30

- When no tool fits a job, `find` prints none and exits with status 1. Its message says so first and names the nearest entry without its call. `find_tool` answers the same way. Before, both gave that entry with its call.
- A search by words needs two words that a tool and the job share, unless the job has only one. In our [measurement](docs/how-well-it-finds.md), no right tool was lost.
- `check --installed` names packages and programs that you installed and that no entry calls. `leftOut` in the config names those that you leave out on purpose. Setup can add this check to the [startup report](docs/settings.md#the-startup-check) of a home repository, after your yes.
- When the classifier gives no answer, `find` and `find_tool` say why and name tools without their calls. Words alone often lead to a tool that does something else.
- A fault of Toolshed itself, such as a missing file, ends with status 2. Before, it ended with 1, which also means "nothing found".
- `check --questions` fails a question for which `find` says that no tool fits.
- A package can [keep a tool of its own in view](docs/for-package-authors.md#keep-a-tool-of-yours-in-view) when the others are hidden, whichever was installed first. Your setting `keepInView` has the last word.
- `texts` in `pi.json` can also replace a tool's rules and the whole form of a field, and `listTools` leaves out Pi's list of tools. Both shorten the start of a session.
- The setting `named` also takes the ID of a command-line program's entry. The start of a Pi session then shows its call.
- Setup adds `find_tool` to Pi whatever you answer about hiding tools. Before, a no left it out. Run `script/setup` again to get it. Your earlier answer about hiding is kept. Its setting in `pi.json` is now `hideTools`, and `enabled` still counts when `hideTools` is absent.
- Pi's own `tool_search`, if you use it, leaves the model's view, because `find_tool` takes its place. It is back when `find_tool` cannot work.
- `script/setup --hide-tools on` or `off` without an installed command does the whole setup. Before, it set up only the finder.
- `find_tool` works without `codemode`. It then puts the tool that it found in view for the next step.
- `find_tool` waits up to 15 seconds for a classifier. Before, it waited 3. `waitSeconds` changes that.
- [Connect a classifier](docs/settings.md#connect-a-classifier) says what a classifier changes, what it needs and what is sent to it. Setup points there in one line while you have none.
- The `toolshed-authoring` skill says how to decide whether sessions see a tool from the start or find it with a search. After you turned hiding on, it can propose which of your tools stay in view.
- `find` names the HTTP status for every error status of the classifier, such as 500 or 503, and not only for 4xx. It also says when the classifier sent a redirect, which it still does not follow.
- A classifier address without a path, or one that ends in `/v1/systemone` or `/v1/systemone/`, now leads to `/v1/systemone`. Before, a request could go to `/`, or a relay address could repeat the path.

## [1.1.0] - 2026-12-30

- Installed packages can offer their commands. `find`, `show`, `sources`, and `find_tool` read the [package entries](docs/reference.md#package-entries) beside your catalog, and also without one. Your catalog's entry wins. A call with `--catalog` reads that catalog alone, and the setting `packageEntries` turns them off.

## [1.0.0] - 2026-12-29

This is the first public release of agent-toolshed. See the [README](README.md) for what it does and how to use it.
