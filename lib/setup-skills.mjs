// Links the skill in skills/ into Pi and Claude Code, for each of the two that is on this computer. A link is ours when
// it points at the skill in this checkout. Any other entry stays as it is.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";
import { messages } from "./messages.mjs";
import { safeText } from "./validation.mjs";

const SKILL = "toolshed-authoring";
const SOURCE = join(
  realpathSync(fileURLToPath(new URL("..", import.meta.url))),
  "skills",
  SKILL,
);

/** @param {string} path @param {string} home */
const expand = (path, home) => path.replace(/^~(?=\/|$)/, home);

/** @param {string | undefined} value @param {string} fallback @param {string} home */
const folder = (value, fallback, home) =>
  resolve(expand(value?.trim() || fallback, home));

/** @param {string} home */
function folders(home) {
  const xdg = process.env.XDG_CONFIG_HOME;
  return {
    pi: folder(process.env.PI_CODING_AGENT_DIR, join(home, ".pi/agent"), home),
    claude: folder(process.env.CLAUDE_CONFIG_DIR, join(home, ".claude"), home),
    choice: join(
      xdg && isAbsolute(xdg) ? xdg : join(home, ".config"),
      "toolshed/setup.json",
    ),
  };
}

/** @param {string} path */
const entry = (path) => lstatSync(path, { throwIfNoEntry: false });

/** @param {string} link */
const ours = (link) =>
  entry(link)?.isSymbolicLink() === true &&
  resolve(dirname(link), readlinkSync(link)) === SOURCE;

/** @param {string} home @returns {boolean} */
export function skillWanted(home = homedir()) {
  const { choice } = folders(home);
  if (!existsSync(choice)) return true;
  let saved;
  try {
    saved = JSON.parse(readFileSync(choice, "utf8"));
  } catch {
    saved = null;
  }
  if (typeof saved?.agentSkills !== "boolean")
    throw new Error(messages.setupSkillsChoiceInvalid(safeText(choice)));
  return saved.agentSkills;
}

/** The entries under "skills" in Pi's settings. @param {string} pi @returns {string[]} */
function piEntries(pi) {
  try {
    const { skills } = JSON.parse(
      readFileSync(join(pi, "settings.json"), "utf8"),
    );
    return Array.isArray(skills)
      ? skills.filter((item) => typeof item === "string")
      : [];
  } catch {
    return []; // No settings, or none that can be read.
  }
}

/** Whether Pi's settings leave this SKILL.md out: "-" does, and "!" does unless "+" brings it back. Each names the file
 * or its folder, in full or from the base folder, and "!" also by the name of either. A pattern with wildcards is not
 * worked out here, so that copy counts, and setup says where it is.
 * @param {string} file @param {string} base @param {string[]} entries @param {string} home */
function leftOut(file, base, entries, home) {
  const paths = [file, dirname(file)].flatMap((path) => [
    path,
    relative(base, path),
  ]);
  /** @param {string} mark @param {string[]} names */
  const marked = (mark, names) =>
    entries.some(
      (item) =>
        item.startsWith(mark) &&
        names.includes(expand(item.slice(1).replace(/^\.\//, ""), home)),
    );
  const names = [basename(file), basename(dirname(file))];
  return (
    marked("-", paths) ||
    (marked("!", [...paths, ...names]) && !marked("+", paths))
  );
}

/** Whether a page is a skill of this name. Pi takes the name from the page, or else from its folder. @param {string} file */
function sameSkill(file) {
  const [, head = ""] =
    readFileSync(file, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/) ?? [];
  const [, name = basename(dirname(file))] =
    head.match(/^name:[ \t]*["']?([^"'\s]+)["']?[ \t]*$/m) ?? [];
  return name === SKILL;
}

/** A skill of this name that Pi would load from elsewhere. Pi follows links and skips hidden folders, so this does too.
 * @param {string} pi @param {string} home @returns {string | null} */
function otherInPi(pi, home) {
  const entries = piEntries(pi);
  /** @type {Set<string>} */
  const seen = new Set();
  /** @param {string} place @param {string} base @returns {string | null} */
  const visit = (place, base) => {
    let names;
    try {
      const real = realpathSync(place);
      if (seen.has(real) || real === SOURCE || dirname(real) === SOURCE)
        return null;
      seen.add(real);
      if (basename(place) === "SKILL.md")
        return sameSkill(place) && !leftOut(place, base, entries, home)
          ? place
          : null;
      names = readdirSync(place);
    } catch {
      return null; // Not a folder, or not readable.
    }
    // Pi reads no skill inside a skill.
    if (names.includes("SKILL.md")) return visit(join(place, "SKILL.md"), base);
    for (const name of names) {
      if (name.startsWith(".") || name === "node_modules") continue;
      const found = visit(join(place, name), base);
      if (found) return found;
    }
    return null;
  };
  const shared = join(home, ".agents");
  const places = [
    { place: join(pi, "skills"), base: pi },
    { place: join(shared, "skills"), base: shared },
  ];
  // An entry with a mark is no folder of that name, so nothing is found there.
  for (const item of entries)
    places.push({ place: resolve(pi, expand(item, home)), base: pi });
  for (const { place, base } of places) {
    const found = visit(place, base);
    if (found) return found;
  }
  return null;
}

/** Each program that is here, its link, and another copy that it already has. @param {string} home */
function programs(home) {
  const { pi, claude } = folders(home);
  /** @type {{program: string, link: string, other: string | null}[]} */
  const here = [];
  if (existsSync(pi))
    here.push({
      program: "Pi",
      link: join(pi, "skills", SKILL),
      other: otherInPi(pi, home),
    });
  if (existsSync(claude)) {
    const link = join(claude, "skills", SKILL);
    const file = join(link, "SKILL.md");
    const other = !ours(link) && existsSync(file) ? file : null;
    here.push({ program: "Claude Code", link, other });
  }
  return here;
}

/** Removes the links of this checkout. Says whether there was any. @param {string} [home] */
export function removeSkill(home = homedir()) {
  const { pi, claude } = folders(home);
  const links = [pi, claude]
    .map((program) => join(program, "skills", SKILL))
    .filter(ours);
  links.forEach((link) => {
    unlinkSync(link);
  });
  return links.length > 0;
}

/** Whether an agent can use the skill. @param {string} [home] */
export const hasSkill = (home = homedir()) =>
  programs(home).some(({ link, other }) => ours(link) || other);

/** Says what each program has, and fails when that is not what the saved choice asks for. Changes nothing.
 * @param {string} [home] @returns {string} */
export function checkSkill(home = homedir()) {
  const wanted = skillWanted(home);
  const lines = [];
  for (const { program, link, other } of programs(home)) {
    if (!wanted) {
      if (ours(link)) throw new Error(messages.setupSkillStillThere(program));
    } else if (other && ours(link))
      throw new Error(messages.setupSkillTwice(program, safeText(other)));
    else if (other)
      lines.push(messages.setupSkillOther(program, safeText(other)));
    else if (ours(link)) lines.push(messages.setupSkillLinked(program));
    else if (entry(link))
      lines.push(messages.setupSkillInTheWay(program, safeText(link)));
    else throw new Error(messages.setupSkillMissing(program));
  }
  if (!wanted) return messages.setupSkillOff;
  return lines.length > 0 ? lines.join("\n") : messages.setupSkillNoProgram;
}

/** Applies the saved choice, or a new one. @param {{home?: string, choice?: boolean}} [options] @returns {string} */
export function installSkill({ home = homedir(), choice } = {}) {
  const wanted = skillWanted(home);
  if (choice !== undefined) {
    const file = folders(home).choice;
    mkdirSync(dirname(file), { recursive: true });
    const draft = `${file}.${process.pid}`;
    writeFileSync(
      draft,
      `${JSON.stringify({ agentSkills: choice }, null, 2)}\n`,
      { mode: 0o600 },
    );
    renameSync(draft, file);
  }
  if (!(choice ?? wanted)) {
    removeSkill(home);
    return checkSkill(home);
  }
  for (const { link, other } of programs(home)) {
    if (other) {
      if (ours(link)) unlinkSync(link);
    } else if (!entry(link)) {
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(SOURCE, link);
    }
  }
  return checkSkill(home);
}
