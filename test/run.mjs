#!/usr/bin/env node
/**
 * Self-test: run guardrails against deliberately-broken fixtures and assert
 * every rule fires the expected number of times. Run: node test/run.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bevist } from "../bevis.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const script = join(__dirname, "..", "guardrails.mjs");

/** The committed fixtures that were run. The proof at the end needs all of them. */
const ran = [];
function run(fixtureDir) {
  if (/^fixtures/.test(fixtureDir)) ran.push(fixtureDir);
  try {
    const stdout = execFileSync("node", [script, resolve(__dirname, fixtureDir)], { encoding: "utf8" });
    return { exitCode: 0, output: stdout };
  } catch (e) {
    return { exitCode: e.status, output: (e.stdout || "") + (e.stderr || "") };
  }
}

const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}
function count(output, rule) {
  return (output.match(new RegExp(`\\[${rule}\\]`, "g")) || []).length;
}

// ── Main fixture: every rule fires; hardened regexes catch the variants ─────
const main = run("fixtures");
assert(main.exitCode === 1, `fixtures: expected exit 1, got ${main.exitCode}`);
const EXPECTED = {
  "select-star": 3, //         bad.tsx + embedded-resource form + no-spill line
  "dangerous-html": 1,
  "cors-wildcard": 4, //       bad.tsx + lowercase + backtick + next.config key/value
  "service-role-client": 1,
  "weak-redirect": 1,
  "secret-in-log": 2, //       bad.tsx + supabase/functions edge fn
  "missing-rls": 1,
  "missing-csp": 1,
};
for (const [rule, expected] of Object.entries(EXPECTED)) {
  const got = count(main.output, rule);
  if (got !== expected) failures.push(`fixtures: rule "${rule}" fired ${got} time(s), expected ${expected}`);
}
assert(/leaky_table/.test(main.output), "fixtures: missing-rls did not name leaky_table");
for (const t of ["safe_table", "pgdump_table", "allowed_table", "ghost_table"]) {
  assert(!main.output.includes(t), `fixtures: ${t} was wrongly flagged`);
}
assert(
  /vercel\.json sets Access-Control-Allow-Origin/.test(main.output),
  "fixtures: vercel.json wildcard warning missing",
);

// ── Report-Only CSP must NOT satisfy missing-csp ─────────────────────────────
const reportOnly = run("fixtures-csp-report-only");
assert(reportOnly.exitCode === 1, `csp-report-only: expected exit 1, got ${reportOnly.exitCode}`);
assert(count(reportOnly.output, "missing-csp") === 1, "csp-report-only: missing-csp did not fire");

// ── missing-csp suppression path (marker anywhere in the middleware file) ───
const suppressedCsp = run("fixtures-csp-suppressed");
assert(suppressedCsp.exitCode === 0, `csp-suppressed: expected exit 0, got ${suppressedCsp.exitCode}`);

// ── Next 16 renamed middleware → proxy. The checker must SEE the new name ───
// Before this, a migrated repo dropped silently out of rule 7: no file found,
// so missing-csp could not fire, and CI looked green because it had stopped
// looking. Each case below is one rung of the severity ladder.

// proxy.* WITH an enforcing CSP — the target shape, must be clean.
const proxyCsp = run("fixtures-proxy-csp");
assert(proxyCsp.exitCode === 0, `proxy-csp: expected exit 0, got ${proxyCsp.exitCode}`);
assert(
  !/No proxy\.\* or middleware/.test(proxyCsp.output),
  "proxy-csp: checker did not recognise src/proxy.ts as the edge entrypoint",
);

// proxy.* with NO CSP anywhere — must be a hard fail, not a warning.
const proxyNoCsp = run("fixtures-proxy-no-csp");
assert(proxyNoCsp.exitCode === 1, `proxy-no-csp: expected exit 1, got ${proxyNoCsp.exitCode}`);
assert(count(proxyNoCsp.output, "missing-csp") === 1, "proxy-no-csp: missing-csp did not fire on a proxy.ts");

// proxy.* where the CSP header exists ONLY in comments — must fail. Until
// 2026-09-05 the rule searched the raw file, so commenting out every header
// line still read as "enforcing CSP present" (mutation-proved on HR-Kompis).
// This is the "can the word sit in a comment while the code changed?" test the
// Sentry and suite rules already have; rule 7 lacked it.
const proxyCommentedCsp = run("fixtures-proxy-csp-commented");
assert(proxyCommentedCsp.exitCode === 1, `proxy-csp-commented: expected exit 1, got ${proxyCommentedCsp.exitCode}`);
assert(
  count(proxyCommentedCsp.output, "missing-csp") === 1,
  "proxy-csp-commented: a CSP header present ONLY in comments was accepted — comment stripping in rule 7 is broken, which is the exact false-green this fixture exists to prevent",
);

// proxy.* without CSP but next.config has one — documented static-surface
// exception (reference §1.4). Must WARN and must NOT gate: failing here would
// red agertechai-web and agerup.it for a decision that was deliberate.
const proxyConfigCsp = run("fixtures-proxy-config-csp");
assert(
  proxyConfigCsp.exitCode === 0,
  `proxy-config-csp: expected exit 0 (warning, not a gate), got ${proxyConfigCsp.exitCode}`,
);
assert(
  /next\.config does/.test(proxyConfigCsp.output),
  "proxy-config-csp: the next.config-CSP warning did not fire",
);
assert(
  count(proxyConfigCsp.output, "missing-csp") === 0,
  "proxy-config-csp: missing-csp fired even though next.config sets a CSP",
);

// BOTH spellings present — Next resolves one and ignores the other in silence.
// This duplicate shipped HR-Kompis to prod 404ing every unprefixed route.
const duplicateEdge = run("fixtures-duplicate-edge");
assert(duplicateEdge.exitCode === 1, `duplicate-edge: expected exit 1, got ${duplicateEdge.exitCode}`);
assert(
  count(duplicateEdge.output, "duplicate-edge-entry") === 1,
  "duplicate-edge: duplicate-edge-entry did not fire when both middleware.ts and src/proxy.ts exist",
);

// ── Sentry without app/global-error.* — WARNS but must NOT gate ─────────────
const sentryNoBoundary = run("fixtures-sentry-no-boundary");
assert(
  sentryNoBoundary.exitCode === 0,
  `sentry-no-boundary: expected exit 0 (warning, not a gate), got ${sentryNoBoundary.exitCode}`,
);
assert(
  /no app\/global-error\.tsx/.test(sentryNoBoundary.output),
  "sentry-no-boundary: global-error warning did not fire",
);
// And the inverse: no Sentry dependency means no warning, so repos without it stay quiet.
assert(
  !/global-error/.test(suppressedCsp.output),
  "csp-suppressed: global-error warning fired on a fixture with no @sentry/nextjs (false positive)",
);

// ---------------------------------------------------------------------------
// Rule 10 — sentry-scrub-disconnected.
//
// Three assertions, because the interesting one is the middle: a rule that only
// checked "does beforeSend appear in this file" would pass the comment-only
// fixture, and that false-green is the exact failure this rule exists to avoid.
// The third asserts the inverse — a correctly wired init must stay silent, or
// the rule is just noise that teaches people to suppress it.
// ---------------------------------------------------------------------------
const sentryNoScrub = run("fixtures-sentry-no-scrub");
// Use the existing count() helper, which anchors on the [rule-id] HEADER.
// A bare substring count reads 2 findings as 4: each finding prints the rule id
// twice — once in the header, once inside the guardrails-allow hint.
const noScrubHits = count(sentryNoScrub.output, "sentry-scrub-disconnected");
assert(
  noScrubHits === 2,
  `sentry-no-scrub: expected exactly 2 findings (missing + comment-only), got ${noScrubHits}`,
);
assert(
  /sentry\.server\.config\.ts/.test(sentryNoScrub.output),
  "sentry-no-scrub: did not flag the init with no beforeSend at all",
);
assert(
  /sentry\.edge\.config\.ts/.test(sentryNoScrub.output),
  "sentry-no-scrub: beforeSend present ONLY in a comment was accepted — comment stripping is broken, which is the false-green this rule exists to prevent",
);
assert(
  !/sentry\.client\.config\.ts/.test(sentryNoScrub.output),
  "sentry-no-scrub: a correctly wired init was flagged (false positive)",
);

const sentrySuppressed = run("fixtures-sentry-scrub-suppressed");
assert(
  !/sentry-scrub-disconnected/.test(sentrySuppressed.output),
  "sentry-scrub-suppressed: guardrails-allow marker was not honored",
);

// ── test-suite-unregistered — a glob cannot notice a DELETED suite ──────────
// Three fixtures, because two would not discriminate: firing on the broken one
// proves nothing unless the correct one is proven to PASS, and neither proves
// that a filename appearing only in PROSE is rejected.
const suiteUnreg = run("fixtures-suite-unregistered");
assert(suiteUnreg.exitCode === 1, `suite-unregistered: expected exit 1, got ${suiteUnreg.exitCode}`);
assert(
  count(suiteUnreg.output, "test-suite-unregistered") === 1,
  "suite-unregistered: rule did not fire on a runner that globs without a manifest",
);
for (const s of ["01_alpha_test.sql", "02_beta_test.sql"]) {
  assert(suiteUnreg.output.includes(s), `suite-unregistered: did not name ${s}`);
}

const suiteReg = run("fixtures-suite-registered");
assert(
  !/test-suite-unregistered/.test(suiteReg.output),
  "suite-registered: a runner that DOES name every suite was flagged — without this the rule could fire unconditionally and still look correct",
);

const suiteComment = run("fixtures-suite-comment-only");
assert(
  count(suiteComment.output, "test-suite-unregistered") === 1,
  "suite-comment-only: suite names present ONLY in comments were accepted as a manifest — comment stripping is broken, and that is the exact false-green this rule exists to prevent",
);

// The shape the fleet actually uses: a separate supabase/tests/MANIFEST file
// (one filename per line, `#` comments) read by the runner. The first draft of
// this rule demanded the names live in run.mjs and would have turned CRM and
// Aktsom red the moment the pin moved — caught by a pre-flight against all 13
// repos before anything was pushed, not by CI afterwards.
const suiteManifest = run("fixtures-suite-manifest-file");
assert(
  !/test-suite-unregistered/.test(suiteManifest.output),
  "suite-manifest-file: a MANIFEST-file manifest was rejected — this is the shape CRM and Aktsom use",
);

// ---------------------------------------------------------------------------
// Rule 6b — missing-grant (Supabase stops auto-granting new public objects to
// anon/authenticated/service_role on 2026-10-30).
//
// Twelve traps must fire and the look-alikes must not. The one that matters most
// is `bare_authenticated`: four repos already default new tables to
// service_role only, so their migrations grant authenticated and never
// service_role. "Any grant" would pass it — and break every server path.
// ---------------------------------------------------------------------------
const grantsRun = run("fixtures-grants");
assert(
  count(grantsRun.output, "missing-grant") === 12,
  `grants: missing-grant fired ${count(grantsRun.output, "missing-grant")} time(s), expected 12`,
);
for (const t of ["ny_uten", "bare_authenticated", "tidligere_grant", "v_uten", "rpc_uten", "sitert_uten", "gammel_fn2", "sig_fn", "mellom_fn"]) {
  assert(new RegExp(`"${t}" has no GRANT`).test(grantsRun.output), `grants: ${t} was NOT flagged`);
}
assert(/"teller" uses serial/.test(grantsRun.output), "grants: the ungranted serial sequence on teller was NOT flagged");
// READ-only for service_role is not enough for a TABLE: server writes 42501.
for (const t of ["bare_select", "kolonne"]) {
  assert(new RegExp(`"${t}" is only granted READ`).test(grantsRun.output), `grants: read-only/column grant on ${t} was accepted`);
}
for (const t of [
  "gammel_uten", // before the cutoff — got default grants when created
  "etter_default", // covered by a default re-grant dated after the enforcement day
  "gammel_fn", "gammel_v", // `or replace` of an EXISTING object keeps its ACL
  "samme_fil", // drop + create in ONE earlier file, then `or replace` — ordered by offset
  "ny_med", "senere", "sitert", "rpc_med", // granted (same file, later file, pg_dump quoting, arg list)
  "intern", "tmp_x", // other schema / temp
  "bevisst_uten", // suppressed
  "trig", // trigger function
  "kommentert", "blokkommentert", "i_kroppen", "dynamisk", // comments / function body (an UNcommented string there too)
  "udatert", // undated file — warned about, never guessed at
]) {
  // Scoped to THIS rule's messages: missing-rls fires on the same fixture tables.
  assert(!new RegExp(`"${t}" (?:has no GRANT|uses serial|is only granted READ)`).test(grantsRun.output), `grants: ${t} was wrongly flagged`);
}
assert(
  /missing-grant: 1 migration file\(s\) without a YYYYMMDD prefix were NOT checked/.test(grantsRun.output),
  "grants: the undated migration was skipped SILENTLY — a skip must be visible",
);
assert(count(main.output, "missing-grant") === 0, "fixtures: missing-grant fired on the main fixture (all undated)");

// ── File names from the PR can't become a workflow command (Fable E231) ───────
// The runner reads `::` first on a line and `##[` anywhere on it, and a bare carriage return also ends a line there. Made here,
// not committed: Windows has no name with a line break, so those two run in CI. One name per place that prints one: a
// finding's file, a finding's message, and a warning.
for (const [label, bad] of [["##[", "##[error]x"], ...(process.platform === "win32" ? [] : [["newline", "a\n::error::x"], ["carriage return", "a\r::error::x"]])]) {
  const dir = mkdtempSync(join(tmpdir(), "guardrails-names-"));
  for (const d of ["src", "supabase/migrations", "supabase/tests"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, "supabase/migrations", `${bad}_undated.sql`), "select 1;\n");
  writeFileSync(join(dir, "supabase/tests", "run.mjs"), "// no manifest\n");
  const none = run(dir);
  assert(none.exitCode === 1 && count(none.output, "no-code-files") === 1 && /1 finding\(s\)/.test(none.output), `names (${label}): a repo with no code file is not red: exit ${none.exitCode}: ${none.output}`);
  writeFileSync(join(dir, "src", "clean.ts"), "export {};\n");
  const clean = run(dir);
  writeFileSync(join(dir, "src", `${bad}.ts`), "db.from('t').select('*');\n");
  writeFileSync(join(dir, "supabase/tests", `${bad}_test.sql`), "select 1;\n");
  const red = run(dir);
  rmSync(dir, { recursive: true }); // only the folder this test made with mkdtemp
  assert(clean.exitCode === 0 && count(clean.output, "select-star") === 0 && /1 migration file\(s\) without/.test(clean.output), `names (${label}): the clean run: exit ${clean.exitCode}: ${clean.output}`);
  assert(red.exitCode === 1 && count(red.output, "select-star") === 1 && count(red.output, "test-suite-unregistered") === 1 && /1 migration file\(s\) without/.test(red.output), `names (${label}): the red run: exit ${red.exitCode}: ${red.output}`);
  for (const r of [clean, red]) {
    assert(/error\]?(::)?x_undated\.sql/.test(r.output), `names (${label}): the warning does not name the file`);
    assert(!r.output.split(/\r\n|\r|\n/).some((l) => l.includes("##[") || l.trimStart().startsWith("::")), `names (${label}): a line is a workflow command: ${r.output}`);
  }
}

// ── Every code file is read, except in the listed folders at the root ────────
// One violation per file, so the findings ARE the list of files that were read. Each skipped folder has a twin under src/ that is
// read: `src/app/build/` is a route. Made here, not committed: node_modules is ignored by git, and .well-known by most tools.
{
  const dir = mkdtempSync(join(tmpdir(), "guardrails-read-"));
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const EXT = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"];
  const READ = [
    ...EXT.map((e) => `root.${e}`), "middleware.ts", "instrumentation-client.ts", "sentry.server.config.ts", "eslint.config.mjs",
    "packages/unknown/deep/a.ts", "supabase/functions/hook/index.ts", "app/a.ts", "lib/a.ts",
    ...["scripts", "tests", "supabase/tests", "docs", "videos", "dist", "build", "out", "coverage", ".well-known"].map((d) => `src/app/${d}/route.ts`),
  ];
  const SKIPPED = [
    ...["scripts", "tests", "supabase/tests", "docs", "videos", "dist", "build", "out", "coverage"].map((d) => `${d}/deep/a.ts`),
    "node_modules/a/index.js", "packages/unknown/node_modules/a/index.js", ".next/server/a.js", ".guardrails/guardrails.mjs", ".github/scripts/a.mjs",
    "src/styles.css", "src/data.json",
  ];
  for (const f of [...READ, ...SKIPPED]) write(f, "db.from('t').select('*');\n");
  // A linked folder is read where the link is. A junction needs no rights on Windows, and is a plain link elsewhere.
  symlinkSync(join(dir, "scripts", "deep"), join(dir, "src", "linked"), "junction");
  READ.push("src/linked/a.ts");
  const r = run(dir);
  const hit = [...r.output.matchAll(/\[select-star\] (.+):1$/gm)].map((m) => m[1].replaceAll("\\", "/")).sort();
  assert(JSON.stringify(hit) === JSON.stringify([...READ].sort()), `read: the files read are ${JSON.stringify(hit)}`);
  rmSync(dir, { recursive: true }); // only the folder this test made with mkdtemp
}

// ── Code that is read may not point to a folder that isn't ───────────────────
// The last line of each RED form is the one with the string.
{
  const dir = mkdtempSync(join(tmpdir(), "guardrails-import-"));
  mkdirSync(join(dir, "src/lib"), { recursive: true });
  const RED = [
    'import { a } from "../../scripts/lib/a.mjs";', "import a from '../../tests/helpers/a';", 'export * from "../../supabase/tests/a.mjs";', 'import "../../videos/a";',
    'const a = await import("../../docs/a.mjs");', 'const a = require("../../scripts/a.cjs");', 'import a from "@/scripts/a";', "const a = import(`../../build/a.js`);",
    'const b = await import(\n  "../../scripts/a.mjs"', 'const b = require(\n  "../../scripts/a.cjs"', 'import {\n  b,\n} from\n  "../../scripts/a";',
    'const b = import(/* webpackIgnore: true */ "../../scripts/a.mjs");', 'const b = require.resolve("../../scripts/a.cjs");', 'const b = import.meta.resolve("../../scripts/a.mjs");',
    'const b = new Worker(new URL("../../scripts/a.mjs", import.meta.url));', 'import b from "@/../scripts/a.mjs";', 'const path = "../../scripts/a.mjs";', "const b = import(`../../scripts/${name}.mjs`);",
  ];
  const GREEN = [
    'import a from "../scripts/a";', 'import a from "./tests/a";', 'import a from "@/lib/a";', 'import a from "scripts/a";', 'import a from "next/dist/build/a";', 'const text = "scripts/a.mjs";',
    'import a from "../../scripts/a"; // guardrails-allow: unscanned-import',
  ];
  writeFileSync(join(dir, "src/lib/a.ts"), `${[...RED, ...GREEN].join("\n")}\n`);
  const r = run(dir);
  const lines = [...r.output.matchAll(/\[unscanned-import\] .+:(\d+)$/gm)].map((m) => Number(m[1]));
  const expected = RED.map((_, i) => RED.slice(0, i + 1).join("\n").split("\n").length);
  assert(r.exitCode === 1 && JSON.stringify(lines) === JSON.stringify(expected), `import: the lines flagged are ${lines}, expected ${expected}`);
  rmSync(dir, { recursive: true });
}

// Registreringen (Fable r5 E50, r6 E57): CI kjører bare `npm test`, så `scripts.test` må kjøre alle testene. Påstanden står
// her også, fordi det er denne testen som fortsatt kjører når de to andre fjernes.
const pakke = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));
assert(
  pakke.scripts?.test === "node test/run.mjs && node test/basevakt.mjs && node test/db-advisor.mjs && node test/bevis.mjs",
  `T6-registrering: scripts.test i package.json er ${JSON.stringify(pakke.scripts?.test)}`,
);

const onDisk = readdirSync(__dirname).filter((d) => /^fixtures/.test(d) && d !== "fixtures-basevakt"); // that one is JSON for test/basevakt.mjs
assert(JSON.stringify([...ran].sort()) === JSON.stringify(onDisk.sort()), `the fixtures run are ${ran}, on disk ${onDisk}`);

if (failures.length) {
  console.error("✗ self-test FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  console.error("\n--- fixtures output ---\n" + main.output);
  console.error("\n--- csp-report-only output ---\n" + reportOnly.output);
  process.exit(1);
}
console.log(
  `✓ self-test passed — all ${Object.keys(EXPECTED).length} rules fire at expected counts; ` +
    `safe/pg_dump/suppressed/commented tables not flagged; Report-Only rejected; missing-csp suppression honored.`,
);
bevist("test_run", ran, 16);
