export const messages = {
  keywordSearch: "Keyword search, so a tool here may not fit.",
  findNothing: "No tool fits.",
  /** @param {string} id @param {string} name */
  findNearest: (id, name) =>
    `Nearest by words alone, and probably not it: ${name === id ? id : `${id} (${name})`}.`,
  /** @param {number} status */
  classifierRefused: (status) =>
    `The classifier refused the request (HTTP ${status}). Used keyword search.`,
  /** @param {string} why */
  findNamesOnly: (why) => `${why} ${messages.findNamesHint}`,
  findNamesHint: "These may not fit. toolshed show ID gives the call.",
  /** @param {string} name @param {unknown} description */
  finderName: (name, description) => {
    const text = String(description ?? "")
      .replace(/\s+/gu, " ")
      .trim();
    return `${name}: ${text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text || name}`;
  },
  finderNamesHint:
    "These may not fit. When one fits the whole job, ask here for its ID to get the call. When none does, ask again.",
  classifierRedirected:
    "The classifier sent a redirect, which is not followed. Used keyword search.",
  installedCatalogNeedsConfig: "--installed with --catalog requires --config",
  installedNeedsConfig:
    "--installed requires --config, or a catalog in Toolshed's settings with its config.json beside it",
  /** @param {string} name @param {string[]} programs */
  installedNotListed: (name, programs) => {
    const more = programs.length > 4 ? programs.length - 3 : 0;
    const shown = programs.slice(0, more ? 3 : 4).join(", ");
    const list = more ? `${shown} and ${more} more` : shown;
    return `${name === list ? name : `${name} (${list})`} is installed, and no entry tells agents about it.`;
  },
  /** @param {string} config */
  installedAdvice: (config) =>
    `Ask your agent to add an entry for each one that agents should find. For the others, add the name and the reason under leftOut in ${config}.`,
  searchEmptyScope: "No tools in the selected scope.",
  classifierFallback: "Classifier search unavailable. Used keyword search.",
  /** @param {number} seconds */
  classifierTooSlow: (seconds) =>
    `The classifier did not answer within ${seconds} seconds. Used keyword search. ${messages.classifierWaitHint}`,
  classifierWaitHint:
    "Change the time with --wait, or leave --wait out to wait for the answer.",
  /** @param {string} file */
  finderWaitHint: (file) =>
    `waitSeconds in ${file} changes the time, and 0 waits for the answer.`,
  /** @param {number} most @param {number} count */
  findTooManyTools: (most, count) =>
    `The classifier takes at most ${most} tools at once, and this search has ${count}. Used keyword search.`,
  /** @param {number} most @param {number} count */
  checkTooManyTools: (most, count) =>
    `The classifier takes at most ${most} tools at once, and this catalog has ${count}. Could not verify task-question rankings.`,
  findWaitInvalid: "--wait must be a number of seconds above 0",
  checkClassifierUnavailable:
    "Classifier search unavailable. Could not verify task-question rankings.",
  relayUnavailable:
    "Could not use the classifier relay descriptor or its owner-only credential file.",
  relaySocketUnavailable: "Could not use the classifier relay Unix socket.",
  setupHelp:
    "Usage: script/setup [--prefix DIR] [--check | --uninstall]\n       [--classifier-relay FILE --classifier-model NAME]\n       script/setup --skills on | --skills off\n       script/setup --hide-tools on | --hide-tools off [--prefix DIR]\n       script/setup --startup-check on | --startup-check off\nDefault prefix: $HOME/.local",
  // What pi/find-tool.mjs says to the model, and one notice to the person.
  finderDescription: "Find the right tool for a job and how to call it.",
  finderJob:
    "The whole job in a few words: action, object, account. Or an exact ID or tool name from an answer, for its details.",
  /** @param {string} covers */
  finderRule: (covers) =>
    `Use a declared tool at once for what it does. For any other job, and before you write a script of your own, call find_tool first, together with your other first calls. Give it the whole job in at most ten words ("check a quotation on a web page"), not the step you plan. Ask once for each part, such as making a file and checking how it looks. ${covers ? `It knows tools for ${covers.replace(/\.$/, "")}. ` : ""}Use the tool it gives. Not for reading, searching or changing files. If nothing fits, ask once in other words, then say so.`,
  /** @param {string} forms */
  finderNamed: (forms) =>
    `No need to ask for these. In codemode, return await: ${forms}.`,
  /** @param {string} call */
  finderNamedProgram: (call) => `In a shell: ${call}`,
  /** @param {string} call */
  finderInCodemode: (call) => `in codemode, return await ${call}`,
  /** @param {string} name */
  finderDirect: (name) => `call ${name} directly`,
  /** @param {string} name */
  finderLoaded: (name) => `call ${name} directly, from your next step on`,
  /** @param {string} name @param {string} how @param {unknown} description */
  finderLive: (name, how, description) => {
    const text = String(description ?? "")
      .replace(/\s+/g, " ")
      .trim();
    const first = text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text;
    return first ? `${name}: ${how}\n  ${first}` : `${name}: ${how}`;
  },
  /** @param {string} text */
  finderRequires: (text) => `Requires: ${text}`,
  /** @param {string} text */
  finderChanges: (text) => `Changes: ${text}`,
  finderNothing:
    "No tool fits. Ask once more in other words. If nothing fits then either, say so and use what you would otherwise use.",
  /** @param {string} name */
  finderServerAbsent: (name) =>
    `The MCP server ${name} is not connected in this session.`,
  /** @param {string} name @param {number} count @param {string} job @param {string} space */
  finderServerLarge: (name, count, job, space) =>
    `MCP server ${name}, ${count} tools. In codemode, find the right ones first: return await api({ query: ${job}, namespace: "${space}" })`,
  /** @param {string} name @param {string} tools */
  finderServerNames: (name, tools) =>
    `The MCP server ${name} has many tools. Ask here for the name of the right one: ${tools}`,
  /** @param {string} names */
  finderPending: (names) =>
    `Still connecting, so not searched: ${names}. Ask again if you need one of them.`,
  /** @param {string} names */
  finderFollowUps: (names) => `To follow up, from codemode: ${names}.`,
  /** @param {string} reason */
  finderFailed: (reason) => `Toolshed gave no answer: ${reason}`,
  /** @param {string} reason */
  finderAside: (reason) =>
    `Toolshed cannot search, so every tool stays in view. ${reason}`,
  /** @param {string} file */
  finderNotAlone: (file) =>
    `Your Pi already has a find_tool, from ${file}. Toolshed's own stays off and hides nothing until that one is gone.`,
  setupAnswerWaits:
    "Your answer about hiding is saved and counts from then on.",
  /** @param {string} file @param {boolean} hides */
  setupFinderWaits: (file, hides) =>
    `find_tool in Pi: off, because another one is there, from ${file}. Hiding tools: ${hides ? "on once that one is gone" : "off"}.`,
  setupCounting: "Counting the tools in your Pi. No model is asked.",
  /** @param {{tools: number, hides: number, before: number, after: number, silent: string[]}} count */
  setupCount: ({ tools, hides, before, after, silent }) => {
    const n = (/** @type {number} */ value) => value.toLocaleString("en-US");
    const saved = before - after;
    return [
      `Your Pi shows the model ${n(tools)} tools at the start of each session, about ${n(before)} tokens.`,
      `With hiding, ${n(hides)} of them ${hides === 1 ? "leaves" : "leave"} its view, and the start takes about ${n(after)} tokens.`,
      saved > 0
        ? `That saves about ${n(saved)} tokens in each session. It saves more with each tool you add that Pi shows in full.`
        : `That saves nothing today: it takes about ${n(-saved)} tokens more. It starts to save when you add more tools that Pi shows in full.`,
      ...(silent.length > 0
        ? [`Not counted, because there was no answer: ${silent.join(", ")}.`]
        : []),
      "The model finds a hidden tool with find_tool and can always use it.",
    ].join("\n");
  },
  setupClassifier:
    "The search goes by words, so it can name a tool that does not fit. A classifier finds the right one more often, and says when none fits. How to add one: docs/settings.md#connect-a-classifier",
  setupFirstCatalog:
    "You have no catalog yet. To list your command-line programs, start a new session and tell your agent: Set up a first Toolshed catalog for me.",
  /** @param {string} catalog */
  setupCatalogLeft: (catalog) =>
    `The catalog ${catalog} is still there, with anything an agent added to use it. To have your agent take these out, run script/setup again, tell your agent to take Toolshed out, and then uninstall.`,
  setupNoCount:
    "Pi gave no answer, so its tools could not be counted. You can still choose.",
  /** @param {boolean} yes */
  setupQuestion: (yes) => `Hide the tools? [${yes ? "Y/n" : "y/N"}] `,
  /** @param {string} file @param {boolean} waits Whether another find_tool keeps ours off for now. */
  setupChanges: (file, waits) =>
    `Either answer adds find_tool to Pi: packages in Pi's settings, ${file}, then holds this folder. ${waits ? "Once the other find_tool is gone, " : ""}Pi's own tool_search leaves the model's view, because ${waits ? "Toolshed's" : "find_tool"} replaces it. A yes also adds codemode to defaultTools there. script/setup --hide-tools off shows the tools again, and script/setup --uninstall takes out all that setup added.`,
  setupNoReply: "No answer, so nothing changed in Pi.",
  /** @param {string} file @param {boolean} skill */
  setupFinderOn: (file, skill) =>
    `Hiding is on. Start a new Pi session to use it. find_tool finds the hidden tools. ${skill ? "To keep some in view, tell your agent there: Choose which of my tools stay in view." : "To choose which ones stay in view, your agent needs the toolshed-authoring skill. Add it with script/setup --skills on."} packages in Pi's settings, ${file}, holds this folder, and defaultTools there holds codemode. script/setup --hide-tools off shows the tools again, and script/setup --uninstall takes out what setup added.`,
  /** @param {string} link */
  setupRemovedRest: (link) =>
    `No command link from this clone at ${link}. Removed what setup added: its entries in Pi, the skill's links and unchanged search settings, as far as there were any.`,
  setupFinderOff:
    "Hiding is off. Every tool is in view, and find_tool is in Pi all the same. Start a new Pi session to use it. Hide the tools with script/setup --hide-tools on, or take find_tool out with script/setup --uninstall.",
  setupFinderOffNoPi:
    "Hiding is off. Pi was not found, so find_tool is not in it. After you install Pi, run script/setup to add it.",
  setupFinderAbsent: "find_tool in Pi: off. Add it with script/setup.",
  setupFinderUnasked:
    "find_tool is in Pi from the next session on, and every tool is still in view. Toolshed can also hide your tools, so that a session starts smaller. Run script/setup in a terminal to see what that saves, or turn it on with script/setup --hide-tools on.",
  /** @param {boolean} hides @param {string | null} catalog @param {boolean} classifier */
  setupFinderIsOn: (hides, catalog, classifier) =>
    `find_tool in Pi: on. Hiding tools: ${hides ? "on" : "off"}. Catalog: ${catalog ?? "none"}. Search: ${classifier ? "with a classifier" : "by words"}.`,
  setupNeedsPackage: "Pi does not load this package",
  setupNeedsCodemode: "codemode is off",
  /** @param {string} why */
  setupFinderBroken: (why) =>
    `Hiding is on, but ${why}. Run script/setup --hide-tools on to repair it.`,
  setupNoPi: "Pi was not found. Install it, then run script/setup again.",
  /** @param {string} said */
  setupPiFailed: (said) => `Pi could not change its packages. ${said}`,
  /** @param {string} file */
  setupFileInvalid: (file) =>
    `${file} cannot be read as settings. Correct it, then run setup again.`,
  setupHideFlag:
    "--hide-tools takes on or off, and no other option than --prefix",
  startupCheckFound:
    "Some programs you installed are missing from Toolshed's catalog. Ask Pi to add them or leave them out.",
  startupCheckName: "Toolshed's check of installed programs",
  /** @param {boolean} yes */
  startupCheckQuestion: (yes) =>
    `Your home has a startup report. Should it also tell you when a program you installed is missing from your catalog? [${yes ? "Y/n" : "y/N"}] `,
  startupCheckFlag: "--startup-check takes on or off, and no other option",
  /** @param {string} file */
  startupCheckOn: (file) =>
    `The startup report checks for installed programs that your catalog misses. The check is in ${file}. script/setup --startup-check off takes it out.`,
  startupCheckOff:
    "The startup report does not check for installed programs. Turn it on with script/setup --startup-check on.",
  /** @param {string} file */
  startupCheckChanged: (file) =>
    `The startup check in ${file} was changed since setup added it, so it stays. Take it out there if you do not want it.`,
  /** @param {string} file */
  startupCheckUnread: (file) =>
    `${file} cannot be read, so setup changed nothing in it. If it holds Toolshed's startup check, take it out there.`,
  /** @param {string} file */
  startupCheckRecordUnread: (file) =>
    `Setup's own record ${file} could not be read and is removed. If the startup report of your home still has Toolshed's check, take it out of checks.json there.`,
  startupCheckNoReply: "No answer, so the startup report stays as it is.",
  startupCheckNoHome:
    "The startup check needs a home made from home-repo-template, with a catalog in it, its config.json beside the catalog, and that catalog named in Toolshed's settings.",
  startupCheckStale:
    "The startup check looks at another catalog than the one in Toolshed's settings. Run script/setup --startup-check on to correct it.",
  /** @param {string} file @param {string} old @param {string} now */
  startupCheckElsewhere: (file, old, now) =>
    `You changed the startup check in ${file}, so setup leaves it as it is. It still looks at ${old}. Change that there to ${now}.`,
  /** @param {string} folder */
  startupCheckNotOnPath: (folder) =>
    `The startup report does not find Toolshed. If you have not run script/setup yet, run it. Then put ${folder} on your PATH, before any other program called toolshed.`,
  startupCheckMissing:
    "You asked for the startup check, but your home does not have it. Run script/setup --startup-check on to add it, or off to stop asking for it.",
  setupSkillsFlag: "--skills takes on or off, and no other option",
  /** @param {string} program */
  setupSkillLinked: (program) =>
    `${program} has the toolshed-authoring skill. Start a new session to use it.`,
  setupSkillOff:
    "The toolshed-authoring skill is off. Turn it on with script/setup --skills on.",
  /** @param {string} program */
  setupSkillMissing: (program) =>
    `${program} does not have the toolshed-authoring skill. Run script/setup to add it.`,
  /** @param {string} program */
  setupSkillStillThere: (program) =>
    `${program} still has the toolshed-authoring skill, which is off. Run script/setup to remove it.`,
  /** @param {string} program @param {string} path */
  setupSkillOther: (program, path) =>
    `${program} already has another toolshed-authoring skill at ${path}, so setup left its own out.`,
  /** @param {string} program @param {string} path */
  setupSkillTwice: (program, path) =>
    `${program} has two toolshed-authoring skills: another one at ${path}, and Toolshed's own. Run script/setup to remove Toolshed's own.`,
  /** @param {string} program @param {string} path */
  setupSkillInTheWay: (program, path) =>
    `${program} does not have the toolshed-authoring skill, because something else is at ${path}.`,
  setupSkillNoProgram:
    "Setup found no folder of Pi or Claude Code, so it added no skill. Start Pi or Claude Code once, then run script/setup again.",
  /** @param {string} path */
  setupSkillsChoiceInvalid: (path) =>
    `${path} must hold agentSkills as true or false. Correct or delete the file, then run setup again.`,
  setupSearchFlags:
    "Supply an absolute --classifier-relay FILE and a nonblank --classifier-model NAME together. Omit them when uninstalling.",
  setupSearchMissing:
    "Classifier search settings are missing. Run setup without --check.",
  setupSearchExists:
    "Toolshed search settings already exist. Left unchanged. To use the relay, add a classifier with relayFile and model to that file.",
  setupSearchReceiptExists:
    "A classifier setup receipt already exists. See docs/settings.md for the receipt path and recovery steps.",
  setupSearchEnabled: "Classifier relay configured.",
  searchSettingsInvalid:
    "Invalid Toolshed search settings. See docs/settings.md.",
  searchSettingsUnreadable: "Could not read the Toolshed search settings file.",
  grantsRunFolderInvalid:
    "PI_DELEGATED_RUN_FOLDER must name an absolute directory path.",
  grantsUnreadable: "Could not read the run grants file.",
  grantsInvalid: "Invalid run grants file.",
  /** @param {string} file */
  packageFile: (file) => `package entry file ${file}`,
  /** @param {string} label @param {string} code */
  packageFileUnreadable: (label, code) =>
    `${label}: cannot read file (${code})`,
  /** @param {string} why */
  packageFileSkipped: (why) => `Skipped ${why}`,
  /** @param {string} folder @param {string} code */
  packageFolderUnreadable: (folder, code) =>
    `Could not read the package entries folder ${folder} (${code}).`,
  catalogRequired:
    "--catalog FILE is required, or a catalog in the settings file",
  catalogOrToolsRequired:
    "--catalog FILE is required, or a catalog in the settings file, or --tools FILE",
  heldOperations: (/** @type {string[]} */ operations) =>
    `this run may use: ${operations.join(", ")}`,
};
