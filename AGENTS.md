## Writing

- README, CHANGELOG and docs are for people: use the `technical-writing` skill when installed.
- AGENTS.md, prompts and skills are for agents: use `writing-for-agents` when installed, and `skill-writing` too for a skill.
- One idea per paragraph, at most 100 words; detail goes on the reference page.
- Match the siblings of anything you add; name nothing that will go out of date.
- When behavior changes, rewrite the sentences that describe it, and check each against the code.

## Product boundary

Treat inputs as data. Apart from `check --installed`, described below, read only the explicit config, source files, and catalog paths named on the command line or by the `catalog` setting, the `*.json` files of the package entries folder (only when `packageEntries` is on and the call has no `--catalog`), the tools passed to `find` with `--tools` as a file or on standard input, plus the run grants receipt passed with `--grants` or located at `$PI_DELEGATED_RUN_FOLDER/grants.json` on `find` and `show` to filter catalog results to what the run received (never as a source of grant definitions or permissions).

`check --installed` also looks at what is installed: the folders of `PATH` and where their links lead, Homebrew's receipts, Cargo's `.crates2.json`, and the `package.json` or `.git` beside a program of the person's own folders. It reads the `packageEntries` setting too and, when that is on, the package entries folder, also with `--catalog`. No other command looks at what is installed on `PATH` or by a package manager.

`find` and `check --questions` also read the search settings file and the credential source it names. Without `--catalog`, `find`, `show`, and `sources` read the catalog's path from that file. An explicit relay setting points to an existing descriptor and credential file. Never copy a credential into settings or diagnostics. Keep declarations, observations, and server hints separate. Only configured `find` or `check --questions` may contact its classifier. Add no executor, permission check, ambient discovery beyond `check --installed`, or live integration. Read [the formats](docs/reference.md) before changing normalization, identity, or evidence.

When changing flags, update help, [settings](docs/settings.md), and the README command table. When changing setup, prove the change under a temporary home and prefix. Keep fixtures synthetic. `toolshed` starts no subprocess and owns no background job.

## Checks

Before committing, check the changed behavior with the smallest relevant test. For wording alone, check the edited passage. Run installed tests when the change depends on the installed program. Before merging, verify the required checks on the final commit. Let the standard checks reuse earlier passes where valid instead of repeating a full local suite or separate review solely because the commit ID changed.

Install development dependencies with `npm ci` when needed. Use `CHECK_REQUIRE_ALL=1 script/test` to require every system checker and Semgrep's downloadable rules. The standard Node pool runs the static checks and each test file once. `script/check` on its own includes the documentation test. Use `test/helpers/temp.mjs` for test folders and wait for child processes before cleanup.

Toolshed has checked JavaScript and POSIX shell. The unit and integration tests are credential-free. Installation tests use a fresh copy of the required product files with no development dependencies. `test/integration/pi-installed.test.mjs` and `setup-finder.test.mjs` run the installed Pi with made-up tools and a stand-in model. They belong to every run of `script/test`, and are skipped by name where Pi is not installed. No test needs macOS-specific features or a live account. GitHub runs all checks and tests on Linux at each push. It runs them on macOS only on `main` and by hand, because a macOS run is slow to start and every change is tested on macOS before it merges.

`test/fixtures/messages.jsonl`, named by `message_catalog` in `repo.json`, holds each runtime message for help, setup, check, and errors. `test/unit/messages.test.mjs` builds every entry from the code and fails when the committed file differs. After changing a message, regenerate the file with `TOOLSHED_WRITE_CATALOG=1 node --test test/unit/messages.test.mjs` and inspect the diff.

## Layout

| Entry or check                              | Reason                                                                                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Terminal cards and colors                   | The CLI emits plain text and machine data. It does not draw cards or change a terminal theme.                                                                                                     |
| `bin/toolshed` type checking                | The extensionless Node entry point only passes arguments to checked JavaScript in `lib/cli.mjs`.                                                                                                  |
| `pi/`                                       | The Pi extension with `find_tool`. It reads only its settings, the catalog they name and the package entries, and starts only this checkout's `toolshed`. Setup alone loads `pi/count-tools.mjs`. |
| `skills/`                                   | The `toolshed-authoring` skill, linked into Pi and Claude Code by `lib/setup-skills.mjs`. It names no person, computer or skill of someone else.                                                  |
| `test/shared/` formatting and type checking | A copy of cases that several clients pass. Never edit it here. `biome.jsonc` leaves it unformatted but linted, and `tsc` skips it. `test/integration/systemone-client.test.mjs` runs the cases.   |
| `package-lock.json` formatting              | npm owns the lockfile's formatting. Security checks still read the file.                                                                                                                          |
