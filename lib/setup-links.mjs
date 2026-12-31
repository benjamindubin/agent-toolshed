// The places where setup put the command, for when --prefix chose one that a later setup cannot guess.
import { readlinkSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { read, write } from "./setup-finder.mjs";

/** The place without --prefix. @param {string} [home] */
export const usualLink = (home = homedir()) =>
  join(home, ".local", "bin", "toolshed");

/** @param {string} home */
function recordIn(home) {
  const state = process.env.XDG_STATE_HOME;
  return join(
    state && isAbsolute(state) ? state : join(home, ".local/state"),
    "toolshed/setup-links.json",
  );
}

/** The recorded places. A record that cannot be read names none. @param {string} home @returns {string[]} */
function recorded(home) {
  try {
    const links = read(recordIn(home))?.links;
    return Array.isArray(links)
      ? links.filter((link) => typeof link === "string")
      : [];
  } catch {
    return [];
  }
}

/** @param {string} link */
function targetOf(link) {
  try {
    return readlinkSync(link);
  } catch {
    return null; // It is gone, or no link.
  }
}

/** The links to this command: the given one, the usual one and the recorded ones.
 * @param {string} command @param {string} link @param {string} [home] */
export const linksTo = (command, link, home = homedir()) =>
  [...new Set([link, usualLink(home), ...recorded(home)])].filter(
    (one) => targetOf(one) === command,
  );

/** Remembers a place that is not the usual one. Setup is complete without it, so a record that cannot be written stops nothing.
 * @param {string} link @param {string} [home] */
export function recordLink(link, home = homedir()) {
  const before = recorded(home);
  if (link === usualLink(home) || before.includes(link)) return;
  try {
    write(recordIn(home), { links: [...before, link] });
  } catch {
    // Then --hide-tools and --uninstall need the same --prefix.
  }
}

/** Forgets these places and those that are gone. Another checkout's own stay. @param {string[]} links @param {string} [home] */
export function forgetLinks(links, home = homedir()) {
  const rest = recorded(home).filter(
    (link) => !links.includes(link) && targetOf(link) !== null,
  );
  if (rest.length > 0) write(recordIn(home), { links: rest });
  else rmSync(recordIn(home), { force: true });
}
