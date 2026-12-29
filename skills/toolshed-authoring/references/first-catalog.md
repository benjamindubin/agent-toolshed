# Start a catalog, tell agents about it, take it out

Three jobs. Do the ones the user asked for. Show each change and wait for the yes before you write it. An instruction to set up Toolshed is not that yes, because the user has not seen the change yet.

## Start a catalog

1. **Find the programs.** Read the instructions that the user's agents follow, such as `AGENTS.md` in their home repository, and the skills they name. Take each command-line program that is named there. Ask the user which others their agents should know. Do not list everything that is installed, and leave out the tools that agents already have, such as those of an MCP server.
2. **Look at each program.** Read its `--help` and run a form that only reads. Leave out a program that does not start, and say so.
3. **Choose the place.** In a home repository, use `toolshed/`. Without one, propose a folder that the user keeps and backs up.
4. **Write the entries** as the skill says, in one `programs.json`:

   ```json
   {
     "schema": "toolshed.declarations.v1",
     "entries": [
       {
         "id": "photos-resize",
         "kind": "cli",
         "name": "Make a photo or another image smaller",
         "description": "Resize an image file and write the result to a new file. Keeps the whole picture.",
         "aliases": ["resize a picture", "shrink an image for email", "reduce the size of a photo"],
         "interface": "pic resize",
         "call": "pic resize FILE --width PIXELS --out NEW",
         "sideEffects": ["Writes the new file"],
         "taskQuestions": ["This picture is too big to send. Can you shrink it to 1000 pixels?"]
       }
     ]
   }
   ```

   and name it in `config.json`:

   ```json
   {
     "schema": "toolshed.config.v1",
     "sources": [{ "id": "programs", "adapter": "declarations", "file": "programs.json" }]
   }
   ```

   Never write a password, a key or a private detail into an entry. Name an account by its label.
5. **Show the user** the programs, what each entry says, the place, and the programs you left out with the reason. In the same message, show the paragraph and the startup check [below](#tell-agents-about-it) word for word, with the file each goes into, when an agent or the home needs them. Then one yes covers everything. After the yes, write the files, build the catalog and check it.
6. **Name the catalog in the settings,** so that `find` and `show` need no path. Set `catalog` to its full path in Toolshed's [settings file](settings.md#search-settings), `$XDG_CONFIG_HOME/toolshed/settings.json` or else `~/.config/toolshed/settings.json`. Keep every other key in that file.

It is done when `toolshed find --limit 3 -- 'JOB'` names the right program for each entry, for a job in words of your own. Without a classifier the search goes by words, so a job then needs at least one word that the entry has. When it misses a word that people would use, such as "photo" beside "image", add an alias with it.

## Tell agents about it

An installed search helps only when agents use it. Give this paragraph to each agent that has no rule for it yet. A Pi session with the tool `find_tool` has one, because the tool brings it along. So when you have `find_tool`, leave `AGENTS.md` alone, unless agents without that tool read it too. Subagents often lack it.

> **Finding a tool:** Use a tool you already have directly. For any other job, and before you write a script of your own, run `toolshed find --limit 3 -- 'JOB'` in the shell, with the whole job in at most ten words. Ask once for each part, such as making a file and checking how it looks. The answer names the tools that fit and how to call them. Run `toolshed show ID` when a call fails, and before a tool sends, publishes, buys, deletes or installs something. If nothing fits, ask once in other words. Then say that no tool fits, and go on with what you would otherwise use.

1. Run `toolshed find --limit 3 -- 'JOB'` yourself, from another folder and without `--catalog`. When it asks for a catalog, name one in the settings first.
2. Find the places: the user's `AGENTS.md`, unless the rule above leaves it out, and each definition of a subagent. A subagent often does not read `AGENTS.md`. Leave out an agent that has no shell.
3. Show the user the paragraph and the list of files. After the yes, add it to each.

In a home repository with a startup report, offer a check too. It reports a catalog that no longer matches its sources, and stays quiet when Toolshed is not installed. For the report of a home made from `home-repo-template`, add this to `checks` in `.pi/extensions/startup-report/checks.json`:

```json
{
  "name": "Toolshed catalog",
  "command": ["sh", "-c", "command -v toolshed >/dev/null || exit 0; exec toolshed check --config toolshed/config.json --catalog toolshed/catalog.json"]
}
```

The command runs in the top folder of the home. Put in the real paths of the config and the catalog, and run it once from there before you report it done. Leave the check out when the catalog has no config beside it.

Put what you add to a home repository into one commit of its own, with "Toolshed" in its message.

## Take it out

`script/setup --uninstall` removes the command, the skill and what setup added to Pi. It does not touch the catalog, the instructions or a home repository. When the user wants those gone too:

1. Search the user's instructions, their definitions of subagents and the home repository for `toolshed`. In a Git repository, look at the commits that name Toolshed.
2. Show what you found, and say what stays because the user changed it since.
3. After the yes, remove the paragraph, the startup check, the `catalog` setting, and the catalog with its config and the sources that only it uses. Remove the settings file too when nothing else is in it. Remove their folder only when it was made for the catalog and is empty then. Do not revert a whole commit when later changes touch the same lines.
