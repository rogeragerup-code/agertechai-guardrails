#!/usr/bin/env node
/**
 * Self-test: run guardrails against deliberately-broken fixtures and assert
 * exactly which rules fire, and how many times. Run: node test/run.mjs
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bevist } from "../bevis.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const script = join(__dirname, "..", "guardrails.mjs");

/** The fixtures and the generated groups that were judged as expected. The proof at the end needs all of them. */
const ran = [];
function run(fixtureDir) {
  try {
    const stdout = execFileSync("node", [script, resolve(__dirname, fixtureDir)], { encoding: "utf8" });
    return { exitCode: 0, output: stdout };
  } catch (e) {
    if (typeof e.status !== "number") throw e; // it never started, or a signal ended it: not an answer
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
/** A generated group, below. Its name is in the proof when it ran to the end, where it gives `true`, and nothing in it failed. */
function group(name, judge) {
  const before = failures.length;
  const done = judge();
  if (done !== true) failures.push(`${name}: the group did not run to its end`);
  if (failures.length === before) ran.push(name);
}
/** Every finding, as `rule file:line`. The generated groups compare the whole list, so a finding too many is a failure too. */
const found = (output) => [...output.matchAll(/^ {2}\[([a-z-]+)\] (.+:\d+)$/gm)].map(([, rule, at]) => `${rule} ${at.replaceAll("\\", "/")}`).sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify([...b].sort());
/** Run on a folder and require exactly these findings: exit 1 and the count in the first line, or exit 0 and no finding. */
function judged(label, dir, expected) {
  const r = run(dir);
  const got = found(r.output);
  const head = expected.length === 0 ? "✓ guardrails: " : `✗ guardrails: ${expected.length} finding(s) in `;
  assert(r.exitCode === (expected.length === 0 ? 0 : 1) && r.output.startsWith(head) && same(got, expected), `${label}: exit ${r.exitCode} with ${JSON.stringify(got)}, expected ${JSON.stringify([...expected].sort())}: ${r.output.slice(0, 300)}`);
  return r;
}

// ── The fixtures: the whole answer, for all of them ──────────────────────────
// A number: green, with that many code files read. An object: red, with exactly these findings and no other. A fixture that is red
// for another reason than its own, or green because its file wasn't read, is a failure here (five were red of no-code-files as well,
// unseen, until 2026-12-26). The assertions further down read the same answers, and say which line or table it is about.
const FIXTURES = {
  fixtures: {
    "select-star": 3, //         bad.tsx + embedded-resource form + no-spill line
    "dangerous-html": 1,
    "cors-wildcard": 4, //       bad.tsx + lowercase + backtick + next.config key/value
    "service-role-client": 1,
    "weak-redirect": 1,
    "secret-in-log": 2, //       bad.tsx + supabase/functions edge fn
    "missing-rls": 1,
    "missing-csp": 1,
  },
  "fixtures-csp-report-only": { "missing-csp": 1 },
  "fixtures-csp-suppressed": 1,
  "fixtures-duplicate-edge": { "duplicate-edge-entry": 1 },
  "fixtures-grants": { "missing-grant": 12, "missing-rls": 17 },
  "fixtures-proxy-config-csp": 2,
  "fixtures-proxy-csp": 1,
  "fixtures-proxy-csp-commented": { "missing-csp": 1 },
  "fixtures-proxy-no-csp": { "missing-csp": 1 },
  "fixtures-sentry-no-boundary": 1,
  "fixtures-sentry-no-scrub": { "sentry-scrub-disconnected": 2 },
  "fixtures-sentry-scrub-suppressed": 1,
  "fixtures-suite-comment-only": { "test-suite-unregistered": 1 },
  "fixtures-suite-manifest-file": 1,
  "fixtures-suite-registered": 1,
  "fixtures-suite-unregistered": { "test-suite-unregistered": 1 },
};
const sorted = (o) => JSON.stringify(Object.entries(o).sort());
const answers = {};
for (const [name, expected] of Object.entries(FIXTURES)) {
  const r = run(name);
  answers[name] = r;
  const got = {};
  for (const [, rule] of r.output.matchAll(/^ {2}\[([a-z-]+)\] /gm)) got[rule] = (got[rule] ?? 0) + 1;
  const total = Object.values(got).reduce((a, b) => a + b, 0);
  const right =
    typeof expected === "number"
      ? r.exitCode === 0 && total === 0 && r.output.includes(`: ${name} passed (${expected} code files scanned).`)
      : r.exitCode === 1 && sorted(got) === sorted(expected) && r.output.includes(`: ${total} finding(s) in ${name}:`);
  if (right) ran.push(name);
  else failures.push(`${name}: exit ${r.exitCode} with ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}: ${r.output.slice(0, 300)}`);
}

// ── A green fixture is green because the rule ran, not because it didn't ─────
// Each has a twin: the same folder with one text changed, and then exactly one finding, of the rule the fixture is about. Made here
// from the fixture itself, so the two can't drift apart. `sentry-no-boundary` only warns, so its twin has the file and no warning.
// Limit: a name that stays silent inside a RED fixture (`safe_table`, the eighteen in `fixtures-grants`) has no twin.
const TWINS = {
  "fixtures-csp-suppressed": ["middleware.ts", "guardrails-allow: missing-csp", "no marker", ["missing-csp middleware.ts:1"]],
  "fixtures-proxy-csp": ["src/proxy.ts", '"Content-Security-Policy"', '"X-Nothing"', ["missing-csp src/proxy.ts:1"]],
  "fixtures-proxy-config-csp": ["next.config.ts", '"Content-Security-Policy"', '"X-Nothing"', ["missing-csp src/proxy.ts:1"]],
  "fixtures-sentry-scrub-suppressed": ["sentry.server.config.ts", "guardrails-allow: sentry-scrub-disconnected", "no marker", ["sentry-scrub-disconnected sentry.server.config.ts:5"]],
  "fixtures-suite-registered": ["supabase/tests/run.mjs", '"01_alpha_test.sql", ', "", ["test-suite-unregistered supabase/tests/run.mjs:1"]],
  "fixtures-suite-manifest-file": ["supabase/tests/MANIFEST", "01_alpha_test.sql", "# 01_alpha_test.sql", ["test-suite-unregistered supabase/tests/run.mjs:1"]],
  "fixtures-sentry-no-boundary": ["src/app/page.tsx", "no sibling global-error.tsx", "one", []],
};
const green = Object.keys(FIXTURES).filter((n) => typeof FIXTURES[n] === "number");
assert(JSON.stringify(green.sort()) === JSON.stringify(Object.keys(TWINS).sort()), `the green fixtures are ${green}, with a twin ${Object.keys(TWINS)}`);
for (const [name, [file, from, to, expected]] of Object.entries(TWINS)) group(`twin of ${name}`, () => {
  const dir = mkdtempSync(join(tmpdir(), "guardrails-twin-"));
  cpSync(join(__dirname, name), dir, { recursive: true });
  const parts = readFileSync(join(dir, file), "utf8").split(from);
  if (parts.length !== 2) throw new Error(`twin of ${name}: ${JSON.stringify(from)} is ${parts.length - 1} times in ${file}`);
  writeFileSync(join(dir, file), parts.join(to));
  if (name === "fixtures-sentry-no-boundary") writeFileSync(join(dir, "src/app/global-error.tsx"), "export {};\n");
  const r = judged(`twin of ${name}`, dir, expected);
  if (/suite/.test(name)) assert(r.output.includes("MANIFEST file: 01_alpha_test.sql. "), `twin of ${name}: it does not name the one suite: ${r.output}`);
  if (name === "fixtures-sentry-no-boundary") assert(!/global-error/.test(r.output), `twin of ${name}: the warning is there with the file in place: ${r.output}`);
  rmSync(dir, { recursive: true }); // only the folder this test made with mkdtemp
  return true;
});

// ── Main fixture: hardened regexes catch the variants ────────────────────────
const main = answers.fixtures;
assert(/leaky_table/.test(main.output), "fixtures: missing-rls did not name leaky_table");
for (const t of ["safe_table", "pgdump_table", "allowed_table", "ghost_table"]) {
  assert(!main.output.includes(t), `fixtures: ${t} was wrongly flagged`);
}
assert(
  /vercel\.json sets Access-Control-Allow-Origin/.test(main.output),
  "fixtures: vercel.json wildcard warning missing",
);

// ── Report-Only CSP must NOT satisfy missing-csp ─────────────────────────────
const reportOnly = answers["fixtures-csp-report-only"];
assert(count(reportOnly.output, "missing-csp") === 1, "csp-report-only: missing-csp did not fire");

// ── missing-csp suppression path (marker anywhere in the middleware file) ───
const suppressedCsp = answers["fixtures-csp-suppressed"];

// ── Next 16 renamed middleware → proxy. The checker must SEE the new name ───
// Before this, a migrated repo dropped silently out of rule 7: no file found,
// so missing-csp could not fire, and CI looked green because it had stopped
// looking. Each case below is one rung of the severity ladder.

// proxy.* WITH an enforcing CSP — the target shape, must be clean.
const proxyCsp = answers["fixtures-proxy-csp"];
assert(
  !/No proxy\.\* or middleware/.test(proxyCsp.output),
  "proxy-csp: checker did not recognise src/proxy.ts as the edge entrypoint",
);

// proxy.* with NO CSP anywhere — must be a hard fail, not a warning.
const proxyNoCsp = answers["fixtures-proxy-no-csp"];
assert(count(proxyNoCsp.output, "missing-csp") === 1, "proxy-no-csp: missing-csp did not fire on a proxy.ts");

// proxy.* where the CSP header exists ONLY in comments — must fail. Until
// 2026-09-05 the rule searched the raw file, so commenting out every header
// line still read as "enforcing CSP present" (mutation-proved on HR-Kompis).
// This is the "can the word sit in a comment while the code changed?" test the
// Sentry and suite rules already have; rule 7 lacked it.
const proxyCommentedCsp = answers["fixtures-proxy-csp-commented"];
assert(
  count(proxyCommentedCsp.output, "missing-csp") === 1,
  "proxy-csp-commented: a CSP header present ONLY in comments was accepted — comment stripping in rule 7 is broken, which is the exact false-green this fixture exists to prevent",
);

// proxy.* without CSP but next.config has one — documented static-surface
// exception (reference §1.4). Must WARN and must NOT gate: failing here would
// red agertechai-web and agerup.it for a decision that was deliberate.
const proxyConfigCsp = answers["fixtures-proxy-config-csp"];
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
const duplicateEdge = answers["fixtures-duplicate-edge"];
assert(
  count(duplicateEdge.output, "duplicate-edge-entry") === 1,
  "duplicate-edge: duplicate-edge-entry did not fire when both middleware.ts and src/proxy.ts exist",
);

// ── Sentry without app/global-error.* — WARNS but must NOT gate ─────────────
const sentryNoBoundary = answers["fixtures-sentry-no-boundary"];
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
const sentryNoScrub = answers["fixtures-sentry-no-scrub"];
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

const sentrySuppressed = answers["fixtures-sentry-scrub-suppressed"];
assert(
  !/sentry-scrub-disconnected/.test(sentrySuppressed.output),
  "sentry-scrub-suppressed: guardrails-allow marker was not honored",
);

// ── test-suite-unregistered — a glob cannot notice a DELETED suite ──────────
// Three fixtures, because two would not discriminate: firing on the broken one
// proves nothing unless the correct one is proven to PASS, and neither proves
// that a filename appearing only in PROSE is rejected.
const suiteUnreg = answers["fixtures-suite-unregistered"];
assert(
  count(suiteUnreg.output, "test-suite-unregistered") === 1,
  "suite-unregistered: rule did not fire on a runner that globs without a manifest",
);
for (const s of ["01_alpha_test.sql", "02_beta_test.sql"]) {
  assert(suiteUnreg.output.includes(s), `suite-unregistered: did not name ${s}`);
}

const suiteReg = answers["fixtures-suite-registered"];
assert(
  !/test-suite-unregistered/.test(suiteReg.output),
  "suite-registered: a runner that DOES name every suite was flagged — without this the rule could fire unconditionally and still look correct",
);

const suiteComment = answers["fixtures-suite-comment-only"];
assert(
  count(suiteComment.output, "test-suite-unregistered") === 1,
  "suite-comment-only: suite names present ONLY in comments were accepted as a manifest — comment stripping is broken, and that is the exact false-green this rule exists to prevent",
);

// Both: one is only in a line comment, the other in a block comment as well.
assert(suiteComment.output.includes("MANIFEST file: 01_alpha_test.sql, 02_beta_test.sql. "), `suite-comment-only: it does not name both suites: ${suiteComment.output}`);

// The shape the fleet actually uses: a separate supabase/tests/MANIFEST file
// (one filename per line, `#` comments) read by the runner. The first draft of
// this rule demanded the names live in run.mjs and would have turned CRM and
// Aktsom red the moment the pin moved — caught by a pre-flight against all 13
// repos before anything was pushed, not by CI afterwards.
const suiteManifest = answers["fixtures-suite-manifest-file"];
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
const grantsRun = answers["fixtures-grants"];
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
for (const [label, bad] of [["##[", "##[error]x"], ...(process.platform === "win32" ? [] : [["newline", "a\n::error::x"], ["carriage return", "a\r::error::x"]])]) group(`names ${label}`, () => {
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
  return true;
});

// ── Every code file is read, except in the listed folders at the root ────────
// One violation per file, so the findings ARE the list of files that were read. Each skipped folder has a twin under src/ that is
// read: `src/app/build/` is a route. Made here, not committed: node_modules is ignored by git, and .well-known by most tools.
group("read", () => {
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
  assert(EXT.length === 8 && READ.length === 26 && SKIPPED.length === 16, `read: ${EXT.length} extensions, ${READ.length} read and ${SKIPPED.length} skipped, expected 8, 26 and 16`);
  for (const f of [...READ, ...SKIPPED]) write(f, "db.from('t').select('*');\n");
  judged("read", dir, [...READ.map((f) => `select-star ${f}:1`), "missing-csp middleware.ts:1"]); // the middleware has no CSP
  rmSync(dir, { recursive: true }); // only the folder this test made with mkdtemp
  return true;
});

// ── A link where code is read is one finding, and is not followed ────────────
// `scripts/deep/a.ts` has a violation, so a link that is followed gives another finding, and a link that throws gives none. A junction
// needs no rights on Windows, and is a plain link elsewhere. A linked file does need them, so that form runs in CI. The names go
// through the same filter as in the `names` groups.
const LINKS = {
  "to a folder": ["src/linked", "scripts/deep", ["linked-path src/linked:1"]],
  "to a file": ["src/linked.ts", "scripts/deep/a.ts", ["linked-path src/linked.ts:1"]],
  "to nothing": ["src/linked", "gone", ["linked-path src/linked:1"]],
  "to its parent": ["src/linked", "src", ["linked-path src/linked:1"]],
  "in migrations": ["supabase/migrations/linked", "scripts/deep", ["linked-path supabase/migrations/linked:1"]], // both walks pass it
  "with a command in its name": ["src/##[error]x", "scripts/deep", ["linked-path src/# #[error]x:1"]],
  "in a folder that is not read": ["scripts/linked", "scripts/deep", []],
  "in place of a folder that is not read": ["node_modules", "scripts/deep", []],
};
for (const [label, [at, to, expected]] of Object.entries(LINKS)) {
  if (process.platform === "win32" && label === "to a file") continue;
  group(`link ${label}`, () => {
    const dir = mkdtempSync(join(tmpdir(), "guardrails-link-"));
    for (const d of ["src", "scripts/deep", "supabase/migrations"]) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, "src/a.ts"), "export {};\n");
    writeFileSync(join(dir, "scripts/deep/a.ts"), "db.from('t').select('*');\n");
    writeFileSync(join(dir, "supabase/migrations/20261101_a.sql"), "select 1;\n");
    judged(`link ${label}: without it`, dir, []);
    symlinkSync(join(dir, to), join(dir, at), label === "to a file" ? "file" : "junction");
    judged(`link ${label}`, dir, expected);
    unlinkSync(join(dir, at)); // the link itself, before the folder this test made with mkdtemp
    rmSync(dir, { recursive: true });
    return true;
  });
}

// ── Sentry.init: the call, and only the code in it ───────────────────────────
// One form per file. The number is the line with the call when it is a finding, and 0 when it isn't.
group("sentry", () => {
  const dir = mkdtempSync(join(tmpdir(), "guardrails-sentry-"));
  const FORMS = [
    [1, "Sentry.init({ dsn });\nconst beforeSend = makeScrubber();"],
    [1, "Sentry.init({\n  dsn, // beforeSend temporarily disconnected\n});"],
    [1, "Sentry.init({\n  dsn,//beforeSend off\n});"],
    [1, "Sentry.init({ dsn, /* beforeSend off */ tracesSampleRate: 1 });"],
    [1, "Sentry.init({\n  dsn, /* beforeSend\n  is off */\n});"],
    [1, "Sentry.init({\n  dsn,\n  beforeSendTransaction: scrub,\n});"],
    [1, 'Sentry.init({\n  release: "without beforeSend",\n});'],
    [1, "Sentry.init({\n  release: `without ${'x'} beforeSend`,\n});"],
    [1, 'Sentry.init({\n  release: "(",\n});\nother({ beforeSend });'],
    [1, "Sentry.init({\n  beforeSend: scrub,\n"],
    [2, "foo(a,\n  b); Sentry.init({ dsn });"],
    // Red, and wrongly so (README): the call is only mentioned, after code on the same line, and a template inside a template.
    [1, "x(); // Sentry.init( later"],
    [1, "Sentry.init({\n  release: `a${x ? `(` : ''}`,\n  beforeSend,\n});"],
    // The line is the one in the file, with whole-line comments above and inside.
    [5, "/*\n * Sentry.init(\n */\n// beforeSend\nSentry.init({\n  // beforeSend: scrub,\n  dsn,\n});"],
    [0, 'Sentry.init({ dsn: "https://x@o1.ingest.sentry.io/1", beforeSend: scrub });'],
    [0, "Sentry.init({\n  dsn,\n  beforeSend,\n});"],
    [0, "Sentry.init({\n  dsn: a(b(1)),\n  beforeSend(event) { return scrub(event); },\n});"],
    [0, "foo(a,\n  b); Sentry.init({\n  dsn,\n  beforeSend,\n});"],
    [0, 'Sentry.init({\n  release: ":)", // it\'s (\n  beforeSend: scrub,\n});'],
    [0, 'Sentry.init({\n  release: `a${b("c")}`,\n  beforeSend,\n});'],
    [0, String.raw`Sentry.init({ denyUrls: [/extensions\//i, /^chrome:\/\//i], ignoreErrors: [/can't/, /\(/], beforeSend: scrub });`],
  ];
  assert(FORMS.length === 21 && FORMS.filter(([line]) => line > 0).length === 14, `sentry: ${FORMS.length} forms, expected 21, 14 of them red`);
  FORMS.forEach(([, text], i) => writeFileSync(join(dir, `f${i}.ts`), `${text}\n`));
  const r = judged("sentry", dir, FORMS.flatMap(([line], i) => (line === 0 ? [] : [`sentry-scrub-disconnected f${i}.ts:${line}`])));
  // Each of the green ones was read: with `beforeSend` renamed in every file, all of them are red.
  FORMS.forEach(([, text], i) => writeFileSync(join(dir, `f${i}.ts`), `${text.replaceAll("beforeSend", "beforeSent")}\n`));
  assert(count(run(dir).output, "sentry-scrub-disconnected") === FORMS.length, `sentry: a form is green without beforeSend: ${r.output}`);
  rmSync(dir, { recursive: true });
  return true;
});

// ── Code that is read may not point to a folder that isn't ───────────────────
// The last line of each RED form is the one with the string.
group("import", () => {
  const dir = mkdtempSync(join(tmpdir(), "guardrails-import-"));
  mkdirSync(join(dir, "src/lib"), { recursive: true });
  const RED = [
    'import { a } from "../../scripts/lib/a.mjs";', "import a from '../../tests/helpers/a';", 'export * from "../../supabase/tests/a.mjs";', 'import "../../videos/a";',
    'const a = await import("../../docs/a.mjs");', 'const a = require("../../scripts/a.cjs");', 'import a from "@/scripts/a";', "const a = import(`../../build/a.js`);",
    'const b = await import(\n  "../../scripts/a.mjs"', 'const b = require(\n  "../../scripts/a.cjs"', 'import {\n  b,\n} from\n  "../../scripts/a";',
    'const b = import(/* webpackIgnore: true */ "../../scripts/a.mjs");', 'const b = require.resolve("../../scripts/a.cjs");', 'const b = import.meta.resolve("../../scripts/a.mjs");',
    'const b = new Worker(new URL("../../scripts/a.mjs", import.meta.url));', 'import b from "@/../scripts/a.mjs";', 'const path = "../../scripts/a.mjs";', "const b = import(`../../scripts/${name}.mjs`);",
    // Another quote inside the string, or one that is open further left on the line.
    'const c = "../../scripts/it\'s.mjs";', 'const c = import(`../../scripts/${name ?? "a"}.mjs`);', "const c = import(`../../scripts/${name ?? 'a'}.mjs`);",
    '// see \'./foo and "../../scripts/a" isn\'t here', "const c = cond ? './x' : \"../../scripts/a\";", 'const c = "../../scripts/a\\"b.mjs";',
    // Through the folder, wherever the string ends: a query, a fragment, the folder itself with one, and in and out again.
    'import "../../scripts/a.mjs?base=../../../..";', 'import "../../scripts/a.mjs#../../../..";', 'import "@/../scripts/a.mjs?base=../../..";', 'import "../../scripts?a";', 'import "@/scripts#a";', 'const c = "../../docs/../src/a";',
    "const c = ['./a', \"../../scripts/b\", `../../scripts/c`];", 'x = "it\'s \'./ok" + "../../scripts/a" + \'y\';', 'const c = "../../scripts/a\\\\";',
  ];
  const GREEN = [
    'import a from "../scripts/a";', 'import a from "./tests/a";', 'import a from "@/lib/a";', 'import a from "scripts/a";', 'import a from "next/dist/build/a";', 'const text = "scripts/a.mjs";',
    'import a from "../../scripts/a"; // guardrails-allow: unscanned-import', 'const c = "../it\'s/scripts/a"; const d = "./ok\\"/../../scripts/a";',
    'import "./a.mjs?scripts/b";', 'import "../lib/a?from=scripts#docs";',
  ];
  assert(RED.length === 33 && GREEN.length === 10, `import: ${RED.length} red and ${GREEN.length} green forms, expected 33 and 10`);
  // The last line is a finding of another rule, and its number says that every form above it was written.
  const all = [...RED, ...GREEN, "db.from('t').select('*');"];
  writeFileSync(join(dir, "src/lib/a.ts"), `${all.join("\n")}\n`);
  const last = (forms) => forms.join("\n").split("\n").length;
  const below = last([...RED, ...GREEN]) + 1;
  judged("import", dir, [...RED.map((_, i) => `unscanned-import src/lib/a.ts:${last(RED.slice(0, i + 1))}`), `select-star src/lib/a.ts:${below}`]);
  rmSync(dir, { recursive: true });
  return true;
});

// Registreringen (Fable r5 E50, r6 E57): CI kjører bare `npm test`, så `scripts.test` må kjøre alle testene. Påstanden står
// her også, fordi det er denne testen som fortsatt kjører når de to andre fjernes.
const pakke = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));
assert(
  pakke.scripts?.test === "node test/run.mjs && node test/basevakt.mjs && node test/db-advisor.mjs && node test/bevis.mjs",
  `T6-registrering: scripts.test i package.json er ${JSON.stringify(pakke.scripts?.test)}`,
);

const onDisk = readdirSync(__dirname).filter((d) => /^fixtures/.test(d) && d !== "fixtures-basevakt"); // that one is JSON for test/basevakt.mjs
assert(onDisk.length === 16 && JSON.stringify(Object.keys(FIXTURES).sort()) === JSON.stringify(onDisk.sort()), `the fixtures in the table are ${Object.keys(FIXTURES)}, on disk ${onDisk}`);

if (failures.length) {
  console.error("✗ self-test FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  console.error("\n--- fixtures output ---\n" + main.output);
  console.error("\n--- csp-report-only output ---\n" + reportOnly.output);
  process.exit(1);
}
console.log(`✓ self-test passed: ${onDisk.length} fixtures with exactly the findings expected, and ${ran.length - onDisk.length} generated groups.`);
// The generated groups: seven twins, `names` (one form on Windows, three elsewhere), `read`, the links (seven and eight), `sentry` and `import`.
bevist("test_run", ran, 16 + 7 + (process.platform === "win32" ? 1 + 7 : 3 + 8) + 3);
