# Reference

## Config

The config is a UTF-8 JSON object with `schema: "toolshed.config.v1"` and a `sources` array. It can also have [`leftOut`](#installed-programs). Every source is a regular file. Paths can be absolute or relative to the supplied config path's directory. Toolshed reads paths as filenames, not shell commands or URLs. It rejects unknown fields in the config and in neutral declarations.

| Source key   | Meaning                                                                    |
| ------------ | -------------------------------------------------------------------------- |
| `id`         | Required stable source label, independent of filename                      |
| `adapter`    | Required adapter from the table below                                      |
| `file`       | Required path to a supplied file                                           |
| `account`    | Optional non-secret account label                                          |
| `placement`  | Optional label for a host role, workspace, or other location               |
| `owner`      | Optional source owner label                                                |
| `reference`  | Optional origin, revision, or reference label. Toolshed does not follow it |
| `observedAt` | Optional snapshot time, kept as a string                                   |
| `context`    | Optional description of the snapshot context                               |

Labels are nonblank strings. Paths and times are labels. An optional label or `context` can be omitted or set to `null`. Use an unambiguous timestamp with a time zone when you have one. Toolshed preserves each supplied time and does not interpret or sort it.

| Adapter         | Accepted input                                                                                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `declarations`  | An object with `schema: "toolshed.declarations.v1"` and an `entries` array                                                                                                        |
| `repo-commands` | An object with a `commands` array of `name` and `does` labels, plus optional `taskQuestions`. Optional manifest `name` and `version` are retained                                 |
| `mcp-tools`     | A tools array, an object with a `tools` array, or a successful JSON-RPC 2.0 response with `result.tools`. An envelope can carry `nextCursor`, which is retained but never fetched |
| `native-tools`  | A tools array or an object with a `tools` array                                                                                                                                   |

Both snapshot adapters require a nonblank `name`. The optional `description` and `title` fields accept strings. The optional `inputSchema` and `outputSchema` fields accept JSON Schema documents given as objects or booleans. The optional `taskQuestions` field accepts a list of nonblank strings. The adapters check the document's outer type, not its dialect or keywords. Toolshed never resolves schema references.

The MCP adapter accepts a string `nextCursor` in an envelope and retains an `annotations` object, including server extensions inside it. Standard hints in that object accept booleans. The annotation `title` accepts a string. Toolshed ignores other fields in repository and snapshot inputs.

All of these optional fields also accept `null` for unknown values. The catalog records omitted snapshot fields and cursors as `null`, and omitted `taskQuestions` as `[]`. Inside an annotations object, Toolshed keeps omitted keys absent and preserves explicit `null` and `false` values. Source hashes still describe the exact input bytes. Metadata is supplied text or data, not a safety check.

## Neutral declarations

Each member of `entries` uses the following fields. Omission means no fact was supplied. A list is an array of nonblank strings unless stated otherwise.

| Entry key       | Meaning                                                                         |
| --------------- | ------------------------------------------------------------------------------- |
| `id`            | Optional stable entry label, defaults to `name`                                 |
| `kind`          | Required: `cli`, `native`, `mcp`, `workflow`, `skill`, or `agent`               |
| `name`          | Required display name, a nonblank string                                        |
| `description`   | Optional purpose, a string or `null`                                            |
| `aliases`       | Optional list of alternate names                                                |
| `tags`          | Optional list of topics                                                         |
| `category`      | Optional category label or `null`                                               |
| `owner`         | Optional capability owner label or `null`                                       |
| `interface`     | Optional string describing the public entry point or `null`                     |
| `call`          | Optional short call that `find` prints, a string or `null`                      |
| `requirements`  | Optional list of prerequisites and non-secret references                        |
| `sideEffects`   | Optional list of effects when someone uses the capability outside Toolshed      |
| `lifecycle`     | Optional: `active`, `retired`, `disabled`, `placeholder`, or `null`             |
| `runtime`       | Optional object of runtime declarations                                         |
| `observations`  | Optional array of evidence records                                              |
| `sandbox_reach` | Optional array of sandbox reach declarations by operation                       |
| `taskQuestions` | Optional list of task questions for ranking checks, phrased without entry names |

Runtime fields are declarations, not restrictions or measurements. The optional `starts_processes` and `heavy` fields accept booleans or `null`. The optional `launch` field accepts a label, a boolean, or `null`. Use a label such as `"none"` for an explicit no-launch declaration. The optional `owner` field is the process or runtime owner label or `null`. An omitted runtime field normalizes to `null`, distinct from `false` or `"none"`.

`sandbox_reach` is for a catalog whose agents run with limited access. Each item describes one part of the capability and how a restricted run reaches it. Omitted, it becomes `[]`.

| Reach key    | Meaning                                                                                       |
| ------------ | --------------------------------------------------------------------------------------------- |
| `operations` | Required: a list of operation labels that is not empty. `all` stands for the whole capability |
| `status`     | Required: whether a run can use this part, from the table below                               |
| `route`      | Required: the way there, from the table below. Information only, it filters nothing           |
| `packages`   | Optional list of the grant packages that hold this part                                       |
| `call`       | Optional call for a run that holds this part, a string or `null`                              |
| `ticket`     | Optional label of the work that will change this, or `null`                                   |
| `reason`     | Optional string that says why, or `null`                                                      |

| Status                                        | A run finds this part                                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `granted`, `package-ready`                    | When it holds one of the `packages`                                                                  |
| `owner-account-only`                          | When it runs in the owner's own account and, if the part lists `packages`, holds one of them         |
| `planned`, `blocked`, `owner-only`, `retired` | Never. The words record why: not built yet, not possible now, for the owner alone, or no longer used |

| Route                                         | How the part is reached                                    |
| --------------------------------------------- | ---------------------------------------------------------- |
| `local-program`                               | A program that runs inside the restricted run              |
| `brokered-http`, `brokered-service`           | A helper outside the run that holds the credential         |
| `search-broker`                               | A helper outside the run that does web searches            |
| `vault-writer`                                | A helper outside the run that writes to protected files    |
| `connector`                                   | A connection that the agent's host provides                |
| `owner-account-only`, `owner-only`, `retired` | No way for a restricted run, for the reason the word gives |

| Observation key | Meaning                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------- |
| `facet`         | Required: `installed`, `assigned`, `discoverable`, `exposed`, `authorized`, or `verified` |
| `value`         | Required: `true` for observed yes, `false` for observed no, or `null` for unknown         |
| `origin`        | Required label for who or what reported the observation                                   |
| `reference`     | Optional evidence reference label or `null`                                               |
| `observedAt`    | Optional timestamp string or `null`                                                       |
| `context`       | Optional string describing the observation context or `null`                              |

## Catalog

The machine format has `schema: "toolshed.catalog.v1"` and two arrays: `sources` and `entries`. Markdown has the same format label and a JSON block per source and entry. It escapes headings and keeps data inside the blocks. Both views escape terminal control characters without changing the values a JSON parser reads.

| Source record key | Meaning                                                         |
| ----------------- | --------------------------------------------------------------- |
| `id`              | Source ID supplied in the config                                |
| `account`         | Account scope or `null`                                         |
| `placement`       | Placement scope or `null`                                       |
| `adapter`         | Adapter used                                                    |
| `file`            | Path spelling supplied in the config                            |
| `owner`           | Source owner or `null`                                          |
| `reference`       | Source reference or `null`                                      |
| `observedAt`      | Source observation time or `null`                               |
| `context`         | Source observation context or `null`                            |
| `sha256`          | SHA-256 hex digest of the exact bytes read from the source file |
| `manifestName`    | Name in a repository command manifest or `null`                 |
| `manifestVersion` | Version in a repository command manifest or `null`              |
| `nextCursor`      | Snapshot continuation cursor or `null`                          |

Each entry has the neutral declaration fields listed above. Absent scalars are `null` and absent arrays are empty. An empty array means no list members were supplied, not that someone checked and found none. Repository commands use the command name as the entry ID and interface. Snapshots use the tool name as the entry ID.

| Additional entry key | Meaning                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`             | Exact reference to a source record by `id`, `account`, and `placement`                                                                        |
| `declared`           | `true` for repository commands and neutral declarations, `null` for snapshots                                                                 |
| `metadata`           | `null` or an object with `origin`, `title`, `inputSchema`, `outputSchema`, and `annotations`. The origin is `mcp-server` or `native-snapshot` |

Every normalized observation has a `basis`. It is `supplied` for a neutral declaration's evidence or `mcp-tools-list` for a snapshot's exposure. Only the latter inherits the source's reference, time, and context. Native metadata alone does not establish exposure. The compiler keeps contradictory reports and does not compute a current or aggregate state.

A source's identity is the exact tuple of source ID, account, and placement. An entry's identity adds its local entry ID to that tuple. Identity is case-sensitive. The compiler orders the records by the JSON encoding of these tuples in ascending JavaScript string order. It does not infer relationships from matching filenames or names.

An identical source record under the same identity is accepted once. That includes its path, scope, metadata, and digest. Identical normalized entries under the same identity are also accepted once. A difference under the same identity is an error that names both locations. To represent distinct capabilities, use distinct entry IDs or source scopes. To keep an entry ID stable across a rename, set it explicitly in a neutral declaration.

## Package entries

An installed package can add its own tools to the search. It puts one file, `PACKAGE.json`, in the `toolshed/entries` folder of the XDG data home: `$XDG_DATA_HOME` when that is an absolute path, otherwise `~/.local/share`. The file has the [neutral declarations](#neutral-declarations) format. [The author guide](for-package-authors.md#offer-your-command-to-find) has the contract for packages.

`find`, `show`, `sources`, and the Pi tool `find_tool` read these files beside your catalog, and also without one. Each file is a source with the ID `package:PACKAGE`, the adapter `declarations`, and the file's full path. `build` and `check` read only the files that you give them, except that [`check --installed`](#installed-programs) counts these entries too.

A `find`, `show` or `sources` call that names its catalog with `--catalog` reads that file alone. A script gets the same answer whatever is installed. The [setting](settings.md#search-settings) `packageEntries` turns the files off for every other call, `check --installed` included.

Your catalog wins. A package's entry is left out when an entry of your catalog is for the same command or tool:

- The two have the same `id`.
- The package's entry is a `cli` entry, your entry is one too, and they call the same program. The programs of an entry are the first word of each form of its `interface` and `call`, without folders. `|` or `;` ends a form, and `Shell:` before it does not count. The word `only` names no program. Without an `interface` and a `call`, the whole `name` stands in.
- The package's entry has another kind, and your entry [covers](#query-and-rebuild) a tool with its `name`.

This comes before run grants. A package's entry does not show in place of a catalog entry that a run may not use. Two packages that offer the same command both show.

A file that cannot be read, is not a regular file, or is not a valid declarations file is left out whole. Each query names it on standard error, and goes on with the rest. A folder that cannot be listed is named the same way. `find_tool` shows the notice when a session starts and in its answers. A missing or empty folder changes nothing. Names that do not end in `.json` are ignored.

The files are data. Toolshed runs nothing in them, and escapes their terminal control characters as it does for catalog entries.

## Query and rebuild

`find` joins its `JOB` arguments with spaces. A blank job is a usage error.

Keyword search normalizes to Unicode NFC and lowercase. It splits words at punctuation and indexes both whole mixed-case identifiers and their parts. It ranks an exact name first, then an exact alias, then names and aliases with the same words. Other matches rank by term coverage, then by weighted BM25 over names, aliases, tags, categories, and descriptions. A field word that begins with a search term also matches it, and a tool that matches only some terms still counts. Name, source identity, and entry ID break ties.

`--tools FILE` adds tools that no catalog holds, and `--tools -` reads them from standard input. The input has the form of the `native-tools` adapter and passes the same checks. Pass only tools that may be found, because Toolshed does not judge that. `--tools` works without a catalog. When `--catalog` or the settings name one, `find` searches both together. [Package entries](#package-entries) count as catalog entries here and below.

A passed tool has its own name as its ID, so `find` prints it as `NAME: NAME`. If a catalog entry covers it, only that entry is listed. An entry covers a tool when its kind is not `cli` and its `name` equals the tool's name, or its `interface` or `call` holds that name as a whole word. Letters, digits, `_`, `-`, and a colon between two of them belong to a word, and case counts.

An entry can also stand for a whole MCP server: its `name`, `interface` or `call` then holds `mcp__SERVER__*`, and its kind is not `cli`. No tool of that server is listed on its own. Give a large server such an entry, because a classifier takes at most 254 tools in one question.

If several entries cover a tool, all of them stay. With `--open`, an entry for special runs stays when it covers a passed tool, because the caller has that tool. The entry's call then carries its warning. An entry for special runs also stays for a whole server that the caller has, unless an entry that is not for special runs stands for that server.

With run grants, `find` leaves out the catalog and package entries that the run may not use. The passed tools stay, because the caller already has them. `show` explains catalog and package entries only, so it does not know a passed tool.

When a classifier is configured, `find` asks it one question, whose options are the tools in scope. For a tool with aliases, the classifier reads the name and the aliases. For a tool without aliases, it reads the name and the first 80 characters of the description, with each run of white space as one space. `descriptionLength` changes that number, and `sendDescriptions` turns descriptions off. A tool without either is named alone.

If the endpoint refuses a question that holds descriptions with HTTP status 413 or 422, `find` asks once more with names and aliases only. `--wait` limits both questions together. A question takes at most 254 tools. With more, `find` does not ask. It ranks by keywords and says why on standard error.

From the answer, `find` prints `ID: CALL` for each tool that reaches `findMinScore` and `findMinShare`, the best first, up to `resultLimit` or `--limit N`. `--limit all` lifts that number. See [search settings](settings.md#search-settings) for the endpoint and credential configuration.

If there is room, the best keyword match for the job comes last, because a short job often names a tool that the classifier passes over. If the classifier finds no tool that fits, `find` prints none. Standard error says so, and names that match as the nearest, without its call.

The call is the entry's `call`. Without one, `find` prints the first form of its `interface`, or its name. If no tool fits, `find` prints nothing on standard output and exits with status 1.

Without a classifier, or when it gives no answer, `find` ranks by keywords and says so on standard error. It then has every match, but only when at least one tool shares two words with the job, or the only word of a one-word job. Otherwise no tool fits, and standard error names the nearest.

If the endpoint answered with an HTTP error status, the message names the status. If it sent a redirect, the message says so. An agent that needs a short answer in every case passes `--limit N`.

When the classifier was asked and gave no answer, nothing has judged the matches, and words alone often lead to a tool that does something else. So `find` prints `ID: NAME` for each, without the call, and names the reason. `toolshed show ID` gives the call. Without a classifier in the settings, and for a search with more tools than the classifier takes, it prints the calls.

`--wait SECONDS` ends the wait for the classifier after that time. `find` then ranks by keywords and says so on standard error. A wait above about 24 days sets no time limit. Without `--wait`, `find` waits for the answer. `--open` leaves out the entries whose call begins with the word `only`, which marks a tool that needs a special run, such as a sandbox with its own grants.

Show matches the entry ID exactly and returns an object with `entry` and the full `source` record (plus `operations` when grants filtering is active). If more than one scope contains the ID, narrow it with `--source`, `--account`, or `--placement`. Use `--account=` or `--placement=` to match an omitted label. These exact filters also work on sources. Sources returns an array of source records.

Build validates the full config and its sources before printing or writing a catalog. With `--output`, it writes a temporary file beside the destination and renames it into place. It does not update a file in place or overwrite a named input. The destination's parent must exist. An existing destination symlink is replaced, not followed. A successful file build prints nothing.

Check without `--catalog` validates the inputs. With `--catalog`, it compares the file byte for byte with what build would write for the same config and format. Source byte changes, including whitespace edits, change a recorded hash. Edits to the generated file also cause drift. To regenerate, run `toolshed build --config FILE --output FILE` with the original config, destination, and format. Find and show read a saved JSON catalog without consulting its sources.

### Installed programs

`toolshed check --installed --config FILE` names each package or program that you installed and that no entry calls. Without `--config` it takes the `config.json` beside the `catalog` in your [settings](settings.md#search-settings). It exits with status `1` when there is one. It reads links and the records of package managers, and starts no program.

| It looks at                                                         | Where                                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Homebrew packages that you asked for, and not those that came along | The links in the folders of your `PATH`, and each package's receipt |
| Global npm packages, and tools of uv and pipx                       | The links in the folders of your `PATH`                             |
| Cargo installs                                                      | `.crates2.json` in `$CARGO_HOME`, or else `~/.cargo`                |
| Your own programs and links                                         | `~/.local/bin` and `~/bin`, when they are on your `PATH`            |

A package with several programs is one item. An entry for one of them is enough, also one that the [package brings itself](#package-entries). Toolshed and the Node that runs it are not looked at. Tools of Pi packages and MCP servers are not either, because `find_tool` searches those of each session.

Not every program is for agents. Name the others under `leftOut` in the config, by package or program, each with the reason:

```json
{ "leftOut": { "ffmpeg": "Only my video editor uses it" } }
```

[Setup](settings.md#the-startup-check) can add this check to the startup report of a home repository.

### Task questions

Add `--questions` to `check` (with `--config`, `--catalog`, or both) to verify task-question rankings across every entry that is not `retired` or `disabled`. When `--config` and `--catalog` are both given, drift is checked first. Every checked entry must declare at least one nonblank string in `taskQuestions` containing searchable words and excluding the entry's display name. `taskQuestions` are never indexed by keyword search or sent to the classifier as part of a tool.

`check --questions` ranks each task question the way `find` does. With a classifier configured, an entry passes when `find` would show it within the rank bar, whether by the classifier's ranking or as the best keyword match that `find` adds. Without a classifier, it ranks by keywords across the full catalog. In both cases, a question for which `find` says that no tool fits does not pass.

Check fails with status `1` if an entry misses the rank bar (default `3`, settable via `rankBar` in settings or `--rank-bar N`), including when an edit pushes another entry out of the top results. Check exits with status `2` if a configured classifier gives no answer, which includes a catalog of more than 254 entries.

| Exit status | Meaning                                                                                                                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`         | Success. Check prints `OK`                                                                                                                                                                                  |
| `1`         | No results, drift, an installed program without an entry, or task-question check failure. `find` prints nothing, filtered `sources` prints `[]`, `show` prints `null`, and check reports failures on stderr |
| `2`         | Invalid arguments or data, ambiguous entry, missing input, no classifier answer during check, or read or write failure. A fault of Toolshed itself too                                                      |

A closed output pipe (`EPIPE`) does not change the status. Other stream write failures return `2`, even when a query finds no match or a check finds drift.

## Run grants

The run grants are a JSON file, written by the program that starts a restricted run. Only `packages` is required. Toolshed ignores keys that it does not know.

```json
{
  "account": { "role": "agent" },
  "packages": ["example-mail", "example-files"],
  "tools": { "pi": ["read", "bash"], "rewritten_lists": [["read"]] },
  "resources": {
    "selected": {
      "cli_commands": {
        "example-mail": {
          "mailer": [
            { "command": ["search"], "options": ["--limit"], "required": [] }
          ]
        }
      }
    }
  }
}
```

| Key                               | Meaning                                                                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages`                        | Names of the grant packages that the run holds, as strings or as objects with a `name`                                                        |
| `account.role`                    | `"owner"` for a run in the owner's own account. Anything else, or nothing, is a restricted one                                                |
| `tools.pi`                        | The Pi tools of the run. Without it and `rewritten_lists`, Pi tools are not narrowed                                                          |
| `tools.rewritten_lists`           | Lists that replaced `tools.pi` later. The last one counts. When `tools.pi` is there, only tools in both remain                                |
| `resources.selected.cli_commands` | For each repository and program, the allowed calls: the words after the program, its allowed options, and those of them that it must be given |

Pass `--grants FILE` to `find` or `show` to filter entries against a run grants file. When `--grants` is omitted and `PI_DELEGATED_RUN_FOLDER` is set, Toolshed reads `grants.json` from that folder. An invalid folder path or a missing, unreadable, or invalid grants file exits with status 2 instead of falling back to the unfiltered catalog.

Grants filtering excludes `retired` and `disabled` entries and entries without `sandbox_reach`. The status table under [neutral declarations](#neutral-declarations) says which parts stay. With grants, `show` adds an `operations` array, and `find` sends only reachable entries to the classifier.

Native Pi tool filtering (`tools.pi` and the last list in `tools.rewritten_lists`) applies only to `native` entries whose `interface` names concrete Pi tool identifiers. Non-Pi native APIs keep their package-granted operations. `resources.selected.cli_commands` narrowing applies only to `cli` entries whose `owner` or leading program name matches a narrowed entry in `cli_commands`. A rule with an empty `command` list grants the program itself, for programs without subcommands. Unmatched `cli` entries keep their package-granted operations, and any operation carrying flags outside a matched rule's `options` and `required` lists is excluded.

A run that holds only parts of an entry sees the `call` of each part it holds, in place of the entry's own `call` and `interface`. A part without a `call`, or one that its grants cut down further, is named by its operations. The answer leaves out the other parts of `sandbox_reach`.

A run holds a whole entry with a part whose operations are `all`, or with every part. It sees the entry's own `call` and `interface`, but when each of those parts has a `call`, those calls take the place of the entry's `call`, and of its `interface` when the run lacks another part. An entry's name, aliases, and description stay as written, so keep operations that only some runs hold out of them.

## The classifier

A classifier is a small model that answers a question with one of the options it is given, and with a probability for each. Toolshed uses the System One request format. Any endpoint that takes this request works. `find` posts it as JSON:

```json
{
  "model": "example-model",
  "state": { "request": "make a photo smaller" },
  "questions": {
    "route": {
      "type": "choice",
      "instructions": "Which tool does the job in `request`? ...",
      "criteria": {
        "t0": "Make a photo or another image smaller; resize a picture",
        "t1": "page_shot: Take a picture of a web page",
        "no_route": "No tool here does the job, or the request is only talk."
      }
    }
  }
}
```

It expects this answer, with a probability from 0 to 1 for every option and the most probable one as the `choice`:

```json
{
  "answers": {
    "route": {
      "type": "choice",
      "choice": "t0",
      "probabilities": { "t0": 0.93, "t1": 0.05, "no_route": 0.02 }
    }
  }
}
```

With any other answer, the search goes by words. A relay is a program that passes the request on and adds the credential, so that Toolshed never holds it. [Search settings](settings.md#search-settings) has the two forms of its descriptor.

## Trust boundary

The `toolshed` command lists one folder, the [package entries](#package-entries) folder. Only [`check --installed`](#installed-programs) lists others: it reads links and the records of package managers. No command crawls further. Toolshed does not read credential stores, discover live tools, load sources as code, or launch commands. The Pi extension reads the tools of its own session from Pi and starts only this command. Setup starts your Pi to count its tools. Only configured `find` or `check --questions` contacts an endpoint. Each sends these fields:

- the job, or the task question
- the `name` of every tool in scope
- the `aliases` of every tool that has them
- the start of the `description` of every tool without aliases

The settings `descriptionLength` and `sendDescriptions` shorten the descriptions or keep them back. Neither command sends source files, tool schemas, or `taskQuestions` as part of a tool, and neither sends the description of a tool that has aliases.

Ranking does not grant access, establish availability, or verify observations. Treat catalog text as untrusted data.

Use labels or variable names for credentials. Do not supply secrets in any file, including schemas and annotations. Toolshed is not a secret detector, and values retained in the catalog will appear in query results or generated files.
