/**
 * Supabase Advisor gate for CI (layer 2, database side). db-advisor.mjs is only the entry; the rule lives here, and
 * test/db-advisor.mjs imports this file.
 *
 * guardrails.mjs can't see the live database. This reads the Supabase Management API advisors in two lanes:
 *   • SECURITY     — fails CI on unambiguous findings (ERROR + high-signal WARN), and when it was not assessed.
 *   • PERFORMANCE  — advisory only: unindexed foreign keys, RLS-initplan perf, unused/duplicate indexes. A missing index is
 *                    a perf smell, not a vulnerability, so it is reported, not gated.
 *
 * The rule (Fable 2026-12-20, E209 + E218):
 *   With SUPABASE_PROJECT_REF set, the check is green in two cases only.
 *   (1) The token is empty and GITHUB_ACTOR is `dependabot[bot]`: skipped, with one line. GitHub gives Dependabot runs no
 *       repo secrets.
 *   (2) The security call answered 200 with an object where `lints` is a list, every row has `name` as non-empty text and
 *       `level` exactly ERROR, WARN or INFO, no row is named `advisor_check_unavailable`, and no row outside the allow list
 *       has `level` ERROR or a `name` in BLOCK_WARN.
 *   Everything else is red. With the ref empty the repo hasn't opted in: a reminder if it uses Supabase, never a failure.
 *   Performance (E224) uses the same fetch with one attempt. No answer from it, and no network error or timeout there, makes
 *   the job red. An exception no catch names is a bug in this code, and it is red in both lanes.
 *
 * Why it fails closed: until 2026-12-20 an API error, a dead token (401/403) and an answer of unknown shape were all green.
 * The caller runs on `edited`, so a text edit could replace a red Advisor with a green one on the same SHA. Measured over 30
 * days in the fleet: 1 failure in 809 calls (HTTP 502), and that run was green. A network error, a timeout, 429 and 5xx are
 * retried, so a blip doesn't stop a PR. There is no switch that turns the rule off.
 *
 * The form check reads only what the verdict reads. Both endpoints are marked experimental in Supabase's OpenAPI document,
 * so a field we don't judge can't turn the fleet red, and lint names are not checked against a list.
 *
 * Env: SUPABASE_ACCESS_TOKEN (secret), SUPABASE_PROJECT_REF, GITHUB_ACTOR.
 * Suppress a verified-safe finding: add its `cache_key` to .guardrails-db-allow (one per line; `#` comments allowed) in the
 * calling repo root.
 */
import { readFileSync, statSync } from "node:fs";

// High-signal SECURITY WARN lints treated as build failures — these are almost never intentional (engineering reference §1.6).
export const BLOCK_WARN = Object.freeze([
  "anon_security_definer_function_executable", // anon can call a SECURITY DEFINER fn via /rpc
  "rls_policy_always_true", // INSERT/UPDATE/DELETE policy with USING/WITH CHECK (true)
]);
// The API's own word for "this was not assessed". Checked before the allow list, so a cache_key can't silence the gate.
export const NOT_ASSESSED = "advisor_check_unavailable";
const LEVELS = ["ERROR", "WARN", "INFO"];
const TIMEOUT_MS = 15000;
const PAUSES_MS = [2000, 5000]; // before attempt 2 and 3

// Sanitize to printable ASCII: a secret set via a shell pipe (e.g. PowerShell `$t | gh secret set`) can arrive CRLF-tailed /
// BOM-prefixed, leaving a control char that makes the Authorization header invalid → undici throws before any request.
const clean = (v) => (v || "").replace(/[^\x21-\x7E]/g, "");
// GitHub's runner reads two forms as a command (actions/runner, src/Runner.Common/ActionCommand.cs): `::` first on the line,
// leading spaces trimmed, and the older `##[` anywhere on it. Text from the API goes on one line behind a fixed sign, and it
// never contains `##[` (Fable E228 and E231).
const oneLine = (v) => (typeof v === "string" ? v.replace(/[\r\n]+/g, " ").replace(/##\[/g, "# #[") : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** A failed read is a plain Error with `code` and `syscall` as text. A TypeError or RangeError is a bug, whatever it carries (E234). */
const isReadError = (e) => typeof e?.code === "string" && typeof e.syscall === "string" && Object.getPrototypeOf(e) === Error.prototype;

/**
 * Whether the repo uses Supabase, so a missing ref becomes a reminder exactly where it's needed. The outcome is exit 0 either
 * way, so a file the system can't read is "don't know", and the next source decides (E223).
 */
function usesSupabase(root) {
  let text = "null"; // not readable: the folder decides
  try {
    text = readFileSync(`${root}/package.json`, "utf8");
  } catch (e) {
    if (!isReadError(e)) throw e;
  }
  let pkg = null;
  try {
    pkg = JSON.parse(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e; // not JSON: the folder decides
  }
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if (Object.keys(deps).some((d) => d.startsWith("@supabase/"))) return true;
  try {
    return statSync(`${root}/supabase`).isDirectory();
  } catch (e) {
    if (!isReadError(e)) throw e;
    return false;
  }
}

function readAllow(root) {
  let text;
  try {
    text = readFileSync(`${root}/.guardrails-db-allow`, "utf8");
  } catch (e) {
    if (e?.code !== "ENOENT") throw e;
    return new Set(); // no allow file — fine
  }
  return new Set(
    text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#")),
  );
}

/**
 * The two failures without an answer, by name, else null: our own timeout (the only signal a call gets, so an AbortError can
 * only be that one), and a network error (undici's TypeError with a cause).
 */
function noAnswer(e) {
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return `no answer within ${TIMEOUT_MS / 1000} s`;
  if (!(e instanceof TypeError) || e.cause === undefined) return null;
  const code = e.cause?.code;
  return `network error${typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? ` (${code})` : ""}`;
}

/** Lets go of a body we don't read: an unfinished one keeps the process up until the timeout. The status stays the reason. */
async function release(res) {
  try {
    await res.body?.cancel();
  } catch (e) {
    if (noAnswer(e) === null) throw e;
  }
}

/** A failure noAnswer() names is worth another attempt. Anything else is thrown on, and an uncaught exception is red. */
function retryOrThrow(e) {
  const reason = noAnswer(e);
  if (reason === null) throw e;
  return { reason, retry: true };
}

/**
 * One call. { lints } when the answer has the form, else { reason, retry }. Each step has its own catch, so a SyntaxError is
 * "not JSON" only when it comes from parsing the body (E232).
 */
async function callOnce(url, token, hent) {
  let res;
  try {
    res = await hent(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        // Some WAFs (Supabase's API is fronted by one) reset UA-less requests at the connection layer.
        "User-Agent": "agertechai-guardrails-db-advisor",
        Accept: "application/json",
      },
      redirect: "manual", // a 3xx is not an answer of 200
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return retryOrThrow(e);
  }
  if (res.status !== 200) {
    await release(res);
    return { reason: `HTTP ${res.status}`, status: res.status, retry: res.status === 429 || (res.status >= 500 && res.status <= 599) };
  }
  let body;
  try {
    body = await res.json();
  } catch (e) {
    if (e instanceof SyntaxError) return { reason: "the answer is not JSON", retry: false };
    return retryOrThrow(e);
  }
  if (!isObject(body) || !Array.isArray(body.lints)) return { reason: "the answer has no list under `lints`", retry: false };
  for (const l of body.lints) {
    if (!isObject(l) || typeof l.name !== "string" || l.name === "" || !LEVELS.includes(l.level)) {
      return { reason: "a row has no `name`, or a `level` other than ERROR, WARN or INFO", retry: false };
    }
  }
  if (body.lints.some((l) => l.name === NOT_ASSESSED)) return { reason: `Supabase answered \`${NOT_ASSESSED}\``, retry: false };
  return { lints: body.lints };
}

async function fetchLane(lane, { ref, token, attempts, hent, vent }) {
  const url = `https://api.supabase.com/v1/projects/${ref}/advisors/${lane}`;
  for (let n = 1; ; n++) {
    const answer = await callOnce(url, token, hent);
    if (answer.lints || !answer.retry || n === attempts) return { ...answer, n };
    await vent(PAUSES_MS[n - 1]);
  }
}

const show = (l) => `${l.level} ${oneLine(l.name)}: ${oneLine(l.detail) || oneLine(l.title)}`;

function red(message) {
  return { kode: 1, linjer: [`::error title=Supabase DB advisor::${message}`, `[db-advisor] ✗ ${message}`] };
}

/**
 * The whole check. env, rot (the calling repo's root), hent (fetch) and vent (the pause) are replaced in the tests. `dom` is the name of
 * the green outcome, and the entry proves it: `kode: 0` without a name is red (bevis.mjs).
 */
export async function kjor({
  env = process.env,
  rot = ".",
  hent = globalThis.fetch,
  vent = (ms) => new Promise((ferdig) => setTimeout(ferdig, ms)),
} = {}) {
  const token = clean(env.SUPABASE_ACCESS_TOKEN);
  const ref = clean(env.SUPABASE_PROJECT_REF);

  if (!ref) {
    if (!usesSupabase(rot)) {
      return { kode: 0, dom: "no Supabase", linjer: ["[db-advisor] skipped — no Supabase usage detected (no @supabase/* dependency or supabase/ directory)."] };
    }
    const missing = ["the `supabase_project_ref` input in guardrails.yml"];
    if (!token) missing.push("the `SUPABASE_ACCESS_TOKEN` repo secret");
    const msg =
      `This repo uses Supabase but the DB Security Advisor gate isn't fully wired — missing ${missing.join(" + ")}. ` +
      `Wire it so schema regressions are caught in CI (engineering reference §1.6 / CLAUDE.md rule 22). Reminder only — not blocking.`;
    return { kode: 0, dom: "not wired", linjer: [`::warning title=Supabase DB advisor gate not wired::${msg}`, `[db-advisor] ⚠ ${msg}`] };
  }
  if (!token) {
    if (env.GITHUB_ACTOR === "dependabot[bot]") {
      return { kode: 0, dom: "Dependabot", linjer: ["[db-advisor] skipped — Dependabot started this run, and GitHub gives it no repo secrets."] };
    }
    return red(
      "SUPABASE_ACCESS_TOKEN is empty, so the database was not checked, and this check is red (fail closed). " +
        "Set the repo secret and pass it under `secrets:` in guardrails.yml.",
    );
  }

  const allow = readAllow(rot);
  const allowed = (l) => typeof l.cache_key === "string" && allow.has(l.cache_key);

  // ── SECURITY lane (can fail the build) ────────────────────────────────────
  const sec = await fetchLane("security", { ref, token, attempts: PAUSES_MS.length + 1, hent, vent });
  if (!sec.lints) {
    const hint =
      sec.status === 401 || sec.status === 403
        ? "The token was rejected: make a new one and set the SUPABASE_ACCESS_TOKEN repo secret, then re-run the job."
        : "Re-run the job when the Supabase API answers again.";
    return red(
      `The Supabase Security Advisor gave no usable answer (${sec.reason}, ${sec.n} attempt(s)), so the database was not checked, ` +
        `and this check is red (fail closed). ${hint}`,
    );
  }

  const shown = sec.lints.filter((l) => !allowed(l));
  const fails = shown.filter((l) => l.level === "ERROR" || BLOCK_WARN.includes(l.name));
  const advisories = shown.filter((l) => !fails.includes(l));
  const linjer = [
    `[db-advisor] security: ${sec.lints.length} row(s) read, ${fails.length} blocking, ${sec.lints.length - shown.length} allowed.`,
  ];
  if (advisories.length) {
    linjer.push("", `[db-advisor] security: ${advisories.length} advisory finding(s) (not blocking — review per §1.6):`);
    for (const l of advisories) linjer.push(`  · ${show(l)}`);
  }

  // ── PERFORMANCE lane (advisory only) ──────────────────────────────────────
  // Index/RLS hygiene the static code checker can't see. One attempt: surfaced, not gated.
  const perf = await fetchLane("performance", { ref, token, attempts: 1, hent, vent });
  if (!perf.lints) {
    linjer.push("", `[db-advisor] performance: not assessed (${perf.reason}) — advisory lane, not blocking.`);
  } else {
    const perfShown = perf.lints.filter((l) => !allowed(l));
    if (perfShown.length) {
      linjer.push("", `[db-advisor] performance: ${perfShown.length} advisory finding(s) (not blocking — index/RLS hygiene):`);
      for (const l of perfShown) linjer.push(`  · ${show(l)}`);
    }
  }

  // ── Verdict (only the security lane can fail the build) ───────────────────
  if (fails.length) {
    linjer.push("", `[db-advisor] ${fails.length} BLOCKING security finding(s):`);
    for (const l of fails) {
      linjer.push(`  ✗ ${show(l)}`);
      if (oneLine(l.remediation)) linjer.push(`    → ${oneLine(l.remediation)}`);
    }
    linjer.push("", "Fix these, or — if verified safe — add the finding's cache_key to .guardrails-db-allow.");
    return { kode: 1, linjer };
  }
  linjer.push("", "[db-advisor] OK — no blocking security advisor findings.");
  return { kode: 0, dom: "judged", linjer };
}
