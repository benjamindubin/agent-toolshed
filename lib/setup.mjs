import {
  accessSync,
  constants,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { access, mkdir, readlink, symlink, unlink } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { errorCode, errorMessage } from "./io.mjs";
import { messages } from "./messages.mjs";
import {
  askAboutStartupCheck,
  checkStartupCheck,
  removeStartupCheck,
  setStartupCheck,
  wantsStartupCheck,
} from "./setup-check.mjs";
import {
  askAboutFinder,
  checkFinder,
  hasPi,
  preparePi,
  removeEmptyFolders,
  removeFinder,
  setFinder,
} from "./setup-finder.mjs";
import { forgetLinks, linksTo, recordLink, usualLink } from "./setup-links.mjs";
import {
  classifierOpen,
  namedCatalog,
  setupSearch,
  uninstallSearch,
} from "./setup-search.mjs";
import {
  checkSkill,
  hasSkill,
  installSkill,
  removeSkill,
  skillWanted,
} from "./setup-skills.mjs";
import { safeText } from "./validation.mjs";

const flags = {
  prefix: { type: /** @type {const} */ ("string") },
  "classifier-relay": { type: /** @type {const} */ ("string") },
  "classifier-model": { type: /** @type {const} */ ("string") },
  check: { type: /** @type {const} */ ("boolean") },
  uninstall: { type: /** @type {const} */ ("boolean") },
  skills: { type: /** @type {const} */ ("string") },
  "startup-check": { type: /** @type {const} */ ("string") },
  "hide-tools": { type: /** @type {const} */ ("string") },
  help: { type: /** @type {const} */ ("boolean") },
};

/** Whether one of these files is this checkout's own command. @param {string} command @param {string[]} files */
const isOneOf = (command, files) =>
  files.some((file) => {
    try {
      return realpathSync(file) === realpathSync(command);
    } catch {
      return false;
    }
  });

/** Whether a shell would run this file. It passes over a folder and a file without the permission. @param {string} file */
const canRun = (file) => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/** Whether this file is the command of a Toolshed, of this checkout or another. @param {string} [file] */
const isToolshed = (file) => {
  if (!file) return false;
  try {
    const top = dirname(dirname(realpathSync(file)));
    return (
      JSON.parse(readFileSync(join(top, "package.json"), "utf8")).name ===
      "agent-toolshed"
    );
  } catch {
    return false;
  }
};

/**
 * @param {string[]} args
 * @param {{home?: string, nodeMajor?: number, command?: string, path?: string, ask?: (question: string) => Promise<string>, say?: (text: string) => void}} [env]
 * @returns {Promise<{status: number, stdout?: string, stderr?: string}>}
 */
export async function runSetup(args, env = {}) {
  try {
    const { values, tokens } = parseArgs({
      args,
      options: flags,
      tokens: true,
    });
    const seen = new Set();
    for (const token of tokens) {
      if (token.kind !== "option") continue;
      if (seen.has(token.name))
        throw new Error(`--${token.name} can only be supplied once`);
      seen.add(token.name);
    }
    if (values.help) {
      if (seen.size !== 1) throw new Error("--help takes no other options");
      return {
        status: 0,
        stdout: messages.setupHelp,
      };
    }
    if (values.check && values.uninstall)
      throw new Error("--check and --uninstall are separate operations");
    if (values.skills !== undefined) {
      if (seen.size !== 1 || !["on", "off"].includes(values.skills))
        throw new Error(messages.setupSkillsFlag);
      const choice = values.skills === "on";
      return { status: 0, stdout: installSkill({ home: env.home, choice }) };
    }
    const hide = values["hide-tools"];
    if (
      hide !== undefined &&
      (!["on", "off"].includes(hide) ||
        [...seen].some((name) => name !== "hide-tools" && name !== "prefix"))
    )
      throw new Error(messages.setupHideFlag);
    const startup = values["startup-check"];
    if (
      startup !== undefined &&
      (seen.size !== 1 || !["on", "off"].includes(startup))
    )
      throw new Error(messages.startupCheckFlag);
    if (values.prefix !== undefined && !values.prefix.trim())
      throw new Error("--prefix requires a nonblank directory");
    const relayFile = values["classifier-relay"];
    const model = values["classifier-model"];
    if (
      (relayFile !== undefined || model !== undefined) &&
      (values.uninstall ||
        !relayFile ||
        !isAbsolute(relayFile) ||
        !model?.trim())
    )
      throw new Error(messages.setupSearchFlags);
    const node = env.nodeMajor ?? Number(process.versions.node.split(".")[0]);
    if (node < 22) throw new Error("Node 22 or later is required");
    const command =
      env.command ?? fileURLToPath(new URL("../bin/toolshed", import.meta.url));
    const link =
      values.prefix === undefined
        ? usualLink(env.home)
        : join(resolve(values.prefix), "bin", "toolshed");
    const shown = safeText(link);
    // Looked up each time, because setup itself can put the command there.
    const onPath = () =>
      (env.path ?? process.env.PATH ?? "")
        .split(delimiter)
        .filter(isAbsolute)
        .map((folder) => join(folder, "toolshed"))
        .filter(canRun);
    const ownLinks = () => linksTo(command, link, env.home);
    const installed = isOneOf(command, [link, ...ownLinks(), ...onPath()]);
    // The startup report runs the first one on the PATH.
    const pathHint = () =>
      wantsStartupCheck(env.home) && !isToolshed(onPath()[0])
        ? [
            messages.startupCheckNotOnPath(
              safeText(dirname(ownLinks()[0] ?? link)),
            ),
          ]
        : [];
    if (startup !== undefined) {
      const said = await setStartupCheck(startup === "on", env.home);
      // A check that cannot do what was asked is a fault here, and only a line in a whole setup.
      if (startup === "on") await checkStartupCheck(env.home);
      return { status: 0, stdout: [said, ...pathHint()].join("\n") };
    }
    let current;
    try {
      current = await readlink(link);
    } catch (error) {
      const code = errorCode(error);
      if (code !== "ENOENT" && code !== "EINVAL") throw error;
      if (code === "EINVAL") current = false;
    }
    if (values.uninstall) {
      const none = `No link from this clone at ${shown}. Left unchanged.`;
      // Another program or checkout owns this link.
      if (current !== undefined && current !== command)
        return { status: 0, stdout: none };
      const own = ownLinks();
      let search = false;
      for (const one of new Set([link, ...own]))
        if (await uninstallSearch(one, env.home)) search = true;
      const finder = await removeFinder(env.home);
      const skill = removeSkill(env.home);
      const startupCheck = removeStartupCheck(env.home);
      for (const one of own) await unlink(one);
      forgetLinks(own, env.home);
      const catalog = await namedCatalog(env.home);
      removeEmptyFolders(env.home);
      const removed =
        own.length > 0
          ? own.map((one) => `Removed ${safeText(one)}`).join("\n")
          : search || finder || skill || startupCheck
            ? messages.setupRemovedRest(shown)
            : none;
      return {
        status: 0,
        stdout: [
          removed,
          ...(startupCheck?.left ? [startupCheck.left] : []),
          ...(catalog && removed !== none
            ? [messages.setupCatalogLeft(safeText(catalog))]
            : []),
        ].join("\n"),
      };
    }
    await access(command, constants.X_OK);
    skillWanted(env.home); // A choice that cannot be read stops here, before a change.
    if (hide !== undefined && installed) {
      if (!(await preparePi(env.home)) && hide === "on")
        throw new Error(messages.setupNoPi);
      installSkill({ home: env.home }); // Pi can be newer than Toolshed here.
      return { status: 0, stdout: await setFinder(hide === "on", env.home) };
    }
    if (current !== undefined && current !== command)
      throw new Error(
        `${shown} belongs to another installation or file. Left unchanged.`,
      );
    // Without the command this is the first setup. The flag is the answer to the question, and all the rest is installed.
    if (hide !== undefined && !(await preparePi(env.home)) && hide === "on")
      throw new Error(messages.setupNoPi);
    if (current === undefined && values.check)
      throw new Error(
        `Missing ${shown}. Run script/setup with the same prefix.`,
      );
    const createdSettings =
      relayFile && model
        ? await setupSearch({
            link,
            relayFile,
            model,
            check: values.check === true,
            home: env.home,
          })
        : false;
    if (current === undefined) {
      try {
        await mkdir(dirname(link), { recursive: true });
        await symlink(command, link);
      } catch (error) {
        if (createdSettings) await uninstallSearch(link, env.home);
        throw error;
      }
    }
    if (!values.check) recordLink(link, env.home);
    const skill = values.check
      ? checkSkill(env.home)
      : installSkill({ home: env.home });
    // The flag is an answer, so it is kept also when Pi comes later.
    const finder =
      hide === undefined && !(await hasPi(env.home))
        ? []
        : [
            values.check
              ? await checkFinder(env.home)
              : hide !== undefined
                ? await setFinder(hide === "on", env.home)
                : await askAboutFinder({
                    home: env.home,
                    ask: env.ask,
                    say: env.say,
                  }),
          ];
    const startupLine = values.check
      ? await checkStartupCheck(env.home)
      : await askAboutStartupCheck({
          home: env.home,
          ask: hide === undefined ? env.ask : undefined,
        });
    // The last line starts someone who has the skill and no catalog.
    const next =
      !values.check && hasSkill(env.home) && !(await namedCatalog(env.home))
        ? [messages.setupFirstCatalog]
        : [];
    return {
      status: 0,
      stdout: [
        `Installed: ${shown}`,
        ...(relayFile ? [messages.setupSearchEnabled] : []),
        skill,
        ...finder,
        ...(startupLine ? [startupLine, ...pathHint()] : []),
        ...(!values.check && (await classifierOpen(env.home))
          ? [messages.setupClassifier]
          : []),
        ...next,
      ].join("\n"),
    };
  } catch (error) {
    return {
      status: 2,
      stderr: `setup: ${safeText(errorMessage(error))}`,
    };
  }
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  // It asks only a person at a terminal.
  const terminal =
    process.stdin.isTTY && process.stdout.isTTY
      ? createInterface({ input: process.stdin, output: process.stdout })
      : null;
  const result = await runSetup(process.argv.slice(2), {
    say: console.log,
    ...(terminal ? { ask: (question) => terminal.question(question) } : {}),
  });
  terminal?.close();
  if (result.stdout !== undefined) console.log(result.stdout);
  if (result.stderr !== undefined) console.error(result.stderr);
  process.exitCode = result.status;
}
