// script/setup and the skill: its links for Pi and Claude Code, and the saved choice.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { commands } from "../../lib/cli.mjs";
import { root, sandbox } from "../helpers/cli.mjs";

const NAME = "toolshed-authoring";
const SOURCE = join(root, "skills", NAME);

/** @param {import("node:test").TestContext} t @param {string[]} [programs] */
async function home(t, programs = [".pi/agent", ".claude"]) {
  const box = await sandbox(t);
  const dir = box.env.HOME;
  for (const program of programs)
    mkdirSync(join(dir, program), { recursive: true });
  return {
    dir,
    pi: join(dir, ".pi/agent/skills", NAME),
    claude: join(dir, ".claude/skills", NAME),
    choice: join(box.env.XDG_CONFIG_HOME, "toolshed/setup.json"),
    /** @param {string[]} args @param {number} [status] @param {Record<string, string>} [env] */
    setup(args, status = 0, env = {}) {
      const run = box.run(join(root, "script/setup"), args, env);
      assert.equal(run.status, status, run.stdout + run.stderr);
      return run.stdout + run.stderr;
    },
  };
}

/** @param {string} path */
const linked = (path) =>
  !!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() &&
  readlinkSync(path) === SOURCE;

/** @param {string} folder */
function theirs(folder) {
  mkdirSync(join(folder, NAME), { recursive: true });
  writeFileSync(join(folder, NAME, "SKILL.md"), "theirs");
  return join(folder, NAME, "SKILL.md");
}

test("an install links the skill in both programs, saves no choice, and a second one changes nothing", async (t) => {
  const h = await home(t);
  for (let i = 0; i < 2; i += 1) {
    h.setup([]);
    assert.ok(linked(h.pi) && linked(h.claude));
    assert.equal(existsSync(h.choice), false);
  }
  h.setup(["--check"]);
});

test("--skills off removes the links and lasts, and on brings them back", async (t) => {
  const h = await home(t);
  h.setup([]);
  h.setup(["--skills", "off"]);
  h.setup([]);
  assert.match(h.setup(["--check"]), /skill is off/);
  assert.equal(linked(h.pi) || linked(h.claude), false);
  h.setup(["--skills", "on"]);
  assert.ok(linked(h.pi) && linked(h.claude));
});

test("--check fails when a link is missing or still there against the choice, and changes nothing", async (t) => {
  const h = await home(t);
  h.setup([]);
  rmSync(h.pi);
  assert.match(h.setup(["--check"], 2), /Pi does not have/);
  assert.equal(existsSync(h.pi), false);
  h.setup(["--skills", "off"]);
  symlinkSync(SOURCE, h.claude);
  assert.match(h.setup(["--check"], 2), /Claude Code still has/);
  assert.ok(linked(h.claude));
});

test("a program that is not there gets no folder, and the programs' own variables are followed", async (t) => {
  const none = await home(t, []);
  assert.match(none.setup([]), /no folder of Pi or Claude Code/);
  assert.equal(existsSync(join(none.dir, ".pi")), false);
  const h = await home(t);
  const env = {
    PI_CODING_AGENT_DIR: join(h.dir, "pi"),
    CLAUDE_CONFIG_DIR: join(h.dir, "claude"),
  };
  for (const folder of Object.values(env)) mkdirSync(folder);
  h.setup([], 0, env);
  for (const folder of Object.values(env))
    assert.ok(linked(join(folder, "skills", NAME)));
  assert.equal(linked(h.pi) || linked(h.claude), false);
});

for (const place of ["linked", "shared", "~/named", "file"])
  test(`Pi gets no second copy beside one that is ${place}`, async (t) => {
    const h = await home(t);
    h.setup([]);
    assert.ok(linked(h.pi));
    const folder = join(h.dir, place === "shared" ? ".agents/skills" : "named");
    let file = theirs(folder);
    if (place === "linked") {
      symlinkSync(folder, join(h.dir, ".pi/agent/skills/linked"));
      file = join(h.dir, ".pi/agent/skills/linked", NAME, "SKILL.md");
    } else if (place !== "shared") {
      const entry = place === "file" ? file : place;
      writeFileSync(
        join(h.dir, ".pi/agent/settings.json"),
        JSON.stringify({ skills: [entry] }),
      );
    }
    assert.ok(h.setup([]).includes(file));
    assert.equal(linked(h.pi), false);
    assert.ok(linked(h.claude));
    h.setup(["--check"]);
  });

test("a hidden copy does not count", async (t) => {
  const h = await home(t);
  theirs(join(h.dir, ".pi/agent/skills/theirs/.off"));
  h.setup([]);
  assert.ok(linked(h.pi));
});

// What Pi 1.11 loads for each of these settings, from asking Pi itself. A copy that it leaves out does not count.
for (const [folder, entries, counts] of /** @type {const} */ ([
  ["named", ["+~/named"], false],
  ["named", ["~/named", "-~/named"], true],
  ["named", ["~/named", `-~/named/${NAME}`], false],
  ["named", ["~/named", `!~/named/${NAME}`], false],
  [".agents/skills", [`-skills/${NAME}`], false],
  [".agents/skills", [`-~/.agents/skills/${NAME}/SKILL.md`], false],
  [".agents/skills", [`-${NAME}`], true],
  [".agents/skills", [`!${NAME}`], false],
  [".agents/skills", [`!${NAME}`, `+skills/${NAME}`], true],
  [".pi/agent/skills/theirs", [`-./skills/theirs/${NAME}`], false],
  [".pi/agent/skills/theirs", ["!skills/theirs"], true],
]))
  test(`with ${entries.join(" and ")}, a copy in ${folder} ${counts ? "counts" : "does not count"}`, async (t) => {
    const h = await home(t);
    theirs(join(h.dir, folder));
    writeFileSync(
      join(h.dir, ".pi/agent/settings.json"),
      JSON.stringify({ skills: entries }),
    );
    h.setup([]);
    assert.equal(linked(h.pi), !counts);
  });

test("a second copy counts when Pi leaves out the first one in the same folder", async (t) => {
  const h = await home(t);
  theirs(join(h.dir, "named/a"));
  const second = theirs(join(h.dir, "named/b"));
  writeFileSync(
    join(h.dir, ".pi/agent/settings.json"),
    JSON.stringify({ skills: ["~/named", `-~/named/a/${NAME}`] }),
  );
  assert.ok(h.setup([]).includes(second));
  assert.equal(linked(h.pi), false);
});

// Pi takes a skill's name from its page, and compares "!" with the name of its folder.
for (const [skills, counts] of /** @type {const} */ ([
  [["~/named"], true],
  [["~/named", `!${NAME}`], true],
  [["~/named", "!other-folder"], false],
  [["~/named", "!SKILL.md"], false],
]))
  test(`with ${skills.join(" and ")}, a copy in a folder of another name ${counts ? "counts" : "does not count"}`, async (t) => {
    const h = await home(t);
    const folder = join(h.dir, "named/other-folder");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "SKILL.md"),
      `---\nname: ${NAME}\ndescription: "Theirs."\n---\n`,
    );
    writeFileSync(
      join(h.dir, ".pi/agent/settings.json"),
      JSON.stringify({ skills }),
    );
    h.setup([]);
    assert.equal(linked(h.pi), !counts);
  });

test("a page with an empty name goes by its folder", async (t) => {
  const h = await home(t);
  const folder = join(h.dir, ".agents/skills", NAME);
  mkdirSync(folder, { recursive: true });
  const page = join(folder, "SKILL.md");
  writeFileSync(page, "---\nname:\nmetadata:\n  a: b\n---\n");
  assert.ok(h.setup([]).includes(page));
});

test("settings of Pi that name skills in a wrong form are passed over", async (t) => {
  const h = await home(t);
  theirs(join(h.dir, "named"));
  for (const skills of ["~", [7, null], { a: 1 }]) {
    writeFileSync(
      join(h.dir, ".pi/agent/settings.json"),
      JSON.stringify({ skills }),
    );
    h.setup([]);
    assert.ok(linked(h.pi));
  }
});

test("--check fails when another copy came after setup, until setup runs again", async (t) => {
  const h = await home(t);
  h.setup([]);
  const file = theirs(join(h.dir, ".agents/skills"));
  const twice = h.setup(["--check"], 2);
  assert.ok(twice.includes(file));
  assert.match(
    twice,
    /two toolshed-authoring skills[\s\S]*to remove Toolshed's own/,
  );
  assert.ok(linked(h.pi));
  h.setup([]);
  assert.equal(linked(h.pi), false);
  h.setup(["--check"]);
});

test("an entry of someone else is named and never changed", async (t) => {
  const h = await home(t);
  const file = theirs(join(h.dir, ".claude/skills"));
  mkdirSync(join(h.dir, ".pi/agent/skills"));
  writeFileSync(h.pi, "a file");
  const output = h.setup([]);
  assert.ok(output.includes(file) && output.includes(h.pi), output);
  h.setup(["--skills", "off"]);
  h.setup(["--uninstall"]);
  assert.equal(readFileSync(file, "utf8"), "theirs");
  assert.equal(readFileSync(h.pi, "utf8"), "a file");
});

test("--uninstall removes the links and keeps the choice", async (t) => {
  const h = await home(t);
  h.setup(["--skills", "on"]);
  h.setup([]);
  h.setup(["--uninstall"]);
  assert.equal(linked(h.pi) || linked(h.claude), false);
  assert.deepEqual(JSON.parse(readFileSync(h.choice, "utf8")), {
    agentSkills: true,
  });
});

test("a choice that cannot be read stops setup before a change", async (t) => {
  const h = await home(t);
  mkdirSync(join(h.choice, ".."), { recursive: true });
  for (const text of ["{not json", '{"agentSkills":"no"}', "{}"]) {
    writeFileSync(h.choice, text);
    for (const args of [[], ["--skills", "on"]])
      assert.ok(h.setup(args, 2).includes(h.choice));
    assert.equal(readFileSync(h.choice, "utf8"), text);
    assert.equal(linked(h.pi), false);
    assert.equal(existsSync(join(h.dir, ".local/bin/toolshed")), false);
  }
});

test("--skills takes on or off and nothing beside it", async (t) => {
  const h = await home(t);
  for (const args of [
    ["--skills", "maybe"],
    ["--check", "--skills", "off"],
    ["--skills", "off", "--prefix", "x"],
  ])
    assert.match(h.setup(args, 2), /--skills takes on or off/);
  assert.equal(existsSync(h.choice), false);
});

/** @param {string} text @returns {any[]} */
const examples = (text) =>
  [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((match) =>
    JSON.parse(match[1] ?? ""),
  );
const PAGES = ["SKILL.md", "references/first-catalog.md"];

test("the skill's commands, options and links exist on every page", () => {
  assert.match(
    readFileSync(join(SOURCE, "SKILL.md"), "utf8"),
    /^---\nname: toolshed-authoring\ndescription: "[^"]{40,1024}"\n---\n/,
  );
  for (const page of PAGES) {
    const text = readFileSync(join(SOURCE, page), "utf8");
    // An agent sees the skill through a link in its own folder, where a path that leaves the skill leads nowhere.
    for (const [, target = ""] of text.matchAll(/\]\(([^)#]+)/g)) {
      const file = join(SOURCE, page, "..", target);
      assert.ok(existsSync(file), target);
      assert.ok(!relative(SOURCE, file).startsWith(".."), target);
    }
    let checked = 0;
    const code = [...text.matchAll(/```\w*\n([\s\S]*?)```|`([^`\n]+)`/g)];
    for (const [, block, span] of code)
      for (const [, name = "", rest = ""] of (block ?? span ?? "").matchAll(
        /\btoolshed ([a-z][\w-]*)([^\n]*)/g,
      )) {
        const command = /** @type {Record<string, {options: object}>} */ (
          commands
        )[name];
        assert.ok(command, `toolshed ${name}`);
        for (const [, option = ""] of rest.matchAll(/--([a-z-]+)/g))
          assert.ok(
            Object.hasOwn(command.options, option),
            `${name} --${option}`,
          );
        checked += 1;
      }
    assert.ok(checked > 4, page);
  }
});

test("the page for a first catalog works as written, and its startup check speaks only when something is wrong", async (t) => {
  const box = await sandbox(t);
  const [programs, config, report] = examples(
    readFileSync(join(SOURCE, "references/first-catalog.md"), "utf8"),
  );
  const dir = join(box.env.HOME, "home/toolshed");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "programs.json"), JSON.stringify(programs));
  writeFileSync(join(dir, "config.json"), JSON.stringify(config));
  const toolshed = join(root, "bin/toolshed");
  const catalog = join(dir, "catalog.json");
  const built = box.run(toolshed, [
    ...["build", "--config", join(dir, "config.json"), "--output", catalog],
  ]);
  assert.equal(built.status, 0, built.stderr);

  // The settings name the catalog, so the paragraph's two commands need no path.
  mkdirSync(join(box.env.XDG_CONFIG_HOME, "toolshed"), { recursive: true });
  writeFileSync(
    join(box.env.XDG_CONFIG_HOME, "toolshed/settings.json"),
    JSON.stringify({ catalog }),
  );
  const found = box.run(toolshed, [
    ...["find", "--limit", "3", "--", "shrink a picture for my email"],
  ]);
  assert.equal(
    found.stdout.trim(),
    `photos-resize: ${programs.entries[0].call}`,
  );
  assert.equal(box.run(toolshed, ["show", "photos-resize"]).status, 0);
  assert.equal(
    box.run(toolshed, ["check", "--catalog", catalog, "--questions"]).status,
    0,
  );

  const [program = "", ...args] = report.command;
  const home = join(dir, "..");
  /** @param {string} path */
  const check = (path) =>
    spawnSync(program, args, {
      cwd: home,
      env: { ...box.env, PATH: path },
      encoding: "utf8",
    });
  const system = "/usr/bin:/bin";
  const own = `${join(root, "bin")}:${dirname(process.execPath)}:${system}`;
  assert.equal(check(own).status, 0);
  writeFileSync(join(dir, "programs.json"), `${JSON.stringify(programs)}\n`);
  assert.equal(check(own).status, 1);
  const absent = check(system);
  assert.deepEqual([absent.status, absent.stdout, absent.stderr], [0, "", ""]);
});
