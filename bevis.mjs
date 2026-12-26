/**
 * The positive proof for a check in CI. A copy of `scripts/lib/bevis.mjs` in agertechai-web (SECURITY-TODO 61 there), kept here
 * because this repo has no dependencies and its scripts run in the caller's job.
 *
 * WHY: exit 0 only says that the process reported no error. A script that leaves early is green without having judged anything.
 * So the script calls `bevist` as its last act, with the names of what it judged green and the number it expected, and the step in
 * the workflow is red without `<name>_gronn=true` in GITHUB_OUTPUT.
 *
 * The path is read and removed from the environment when this file loads. A child inherits GITHUB_OUTPUT otherwise, and the
 * self-tests start these scripts as children: the child would have written the proof in the step of its parent.
 */
import { appendFileSync } from "node:fs";

const FILE = process.env.GITHUB_OUTPUT;
delete process.env.GITHUB_OUTPUT;
let used = false;

export function bevist(name, green, expected) {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error("proof: the name is not a-z, 0-9 and _");
  if (used) throw new Error(`proof ${name}: this process has already given one`);
  if (process.exitCode) throw new Error(`proof ${name}: the exit code is already ${process.exitCode}`);
  if (!Array.isArray(green) || ![...green].every((n) => typeof n === "string" && n !== "")) throw new Error(`proof ${name}: what is judged green is not a list of names`);
  const twice = green.filter((n, i) => green.indexOf(n) !== i);
  if (twice.length > 0) throw new Error(`proof ${name}: judged green more than once: ${[...new Set(twice)].join(", ")}`);
  if (!Number.isSafeInteger(expected) || expected < 1 || green.length !== expected) throw new Error(`proof ${name}: ${green.length} judged green, expected ${expected}`);
  used = true;
  // If the file can't be written, appendFileSync throws and the step is red. Outside Actions only the names and the number count.
  if (FILE) appendFileSync(FILE, `${name}_gronn=true\n`);
}
