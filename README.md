# agertechai-guardrails

Mechanical enforcement of the **AgerTechAI security floor** for Next.js + Supabase + Vercel builds. One referenced workflow file makes every repo — existing or greenfield — fail CI on the breach classes that actually hit AI-built SaaS in 2025–2026.

This is **Layer 2** (enforcement). Layer 1 is the instruction layer in the global `CLAUDE.md` §8 and the canonical, sourced reference at `agertechai_no/docs/engineering/compliance-stack-engineering-reference.md`. When the reference and a rule here disagree, the reference wins — update the rule.

## Adoption — one file per repo

Add `.github/workflows/guardrails.yml` to any repo:

```yaml
name: guardrails
on:
  push:
    branches: [main]   # your default branch
  pull_request:
    types: [opened, synchronize, reopened, edited]   # `edited` is a base change
permissions:
  contents: read
  pull-requests: read   # issues/{n}/timeline answers 403 without it
jobs:
  guardrails:
    uses: rogeragerup-code/agertechai-guardrails/.github/workflows/check.yml@b4a792c630b0d59b8c8748497765c62a5a92f070 # guardrails#9
```

That's it. Four things in it are deliberate:

- **`push` only on the default branch.** `on: [push, pull_request]` runs everything twice for every push to a branch with an open PR. Measured 2026-08-27: the account ran out of Actions minutes and all CI stopped.
- **`edited` in `pull_request.types`.** A base change is the `edited` event, and `pull_request` without `types` does not run on it. Without `edited` the base guard (below) never runs when the base changes, and the checks that ran against the old base stay green: remove it and nothing goes red. The cost: a change to the PR title or body also runs the job.
- **`permissions: contents: read` and `pull-requests: read`.** Without the block the job gets the repo's default token permissions, which can change in the settings with no diff. The base guard reads the PR timeline, which answers 403 without `pull-requests: read`, and the guard is then red on every PR. The reusable workflow can narrow these, never widen them.
- **Pinned to a SHA, in one place.** `v1` is a movable tag in a public repo. The workflow fetches its scripts from the same commit as itself (`job.workflow_sha`), so `uses:` is the whole pin, and Dependabot moves all of it. Up to #8 the caller also had to give the SHA as `ref:`, and the two drifted apart. Leave `ref:` out: it is red when it is another commit, and does nothing when it is the same. Before the scripts run, a step checks that they are from that commit and that no file in it is changed. Node is set up before your code is checked out, so nothing in a pull request runs in this job.

The SHA above is the last code commit in #9, the one that was reviewed and tested. **Pin it or a later one** to get the rules this page describes. An older commit in `uses:` without `ref:` runs the scripts at the tag `v1`, so a caller that goes back to one must put `ref:` back too. Pin the commit you have reviewed. The reusable workflow checks out your repo, fetches the guardrails scripts, and runs them. (`examples/caller-workflow.yml` is the same file ready to copy.)

**Every step proves that it judged something.** Exit 0 only says that a script reported no error, so each of the three scripts writes `<name>_gronn=true` to `GITHUB_OUTPUT` as its last act (`bevis.mjs`), and the step is red without it. For `guardrails.mjs` the proof needs every code file in both loops over code, and every migration in both loops over migrations. For the other two it is the name of the green outcome they came to. The proof says that the script got to the end of every loop for every file it found, and nothing else. It does not prove that a rule is right, that a file the scan never found (see Scope) was judged, or that nobody moved the line that writes it down. That last one is a change to the proof itself, and is seen in the diff.

## Base guard — required checks must have run against today's base

`basevakt.mjs` is the first check in the job. It is red when the PR's base was changed after its last push, because then the required checks that show green ran against the **old** base. The real case (2026-10-25): a stacked PR's parent was merged and its branch deleted, GitHub moved the child to `main` (an *automatic* base change), and the child was merged 16 s later on checks that had run against the parent branch. A base change is the `pull_request` `edited` event, and a workflow without `edited` in `types` does not run on it, so nothing went red. Across the 12 repos, 16 of 1 519 PRs (measured 2026-12-19) created since 2026-08-01 had a base change, and 6 of them were merged with a merge call and no push after the change. That count is measured from the timelines; that their checks ran against the old base follows from the rule and was not read from each run.

The rule: the last push is the `timestamp` of the oldest entry the API returns in `repos/{o}/{r}/activity` for the head branch whose `after` is the head SHA. A base change is every timeline event whose name contains `base`, except `automatic_base_change_failed`, `base_ref_force_pushed` and `base_ref_deleted`. An automatic change has been measured both as `automatic_base_change_succeeded` alone and together with `base_ref_changed`, and a manual one as `base_ref_changed`, so the guard does not trust a list of known names. It is green only when the last push is strictly later than every base change. A run whose event has `changes.base` (the base change itself) is red regardless of `action` and of the timeline, and a `changes` that is not an object is red. Every value it compares, filters on or puts in a URL is checked for its form first, and a row or field without the form is red; two missing values are never equal. Everything it cannot judge is red: an event that is neither `pull_request` nor `push`, a non-200 answer, a row without its fields, a timeline `Link` header outside a closed table, any `Link` header on the activity (it must be one page), more than 50 pages, a page after the first without rows, a PR from a fork, a time not of the form `YYYY-MM-DDTHH:MM:SSZ` or not a real date, no activity entry for the head SHA (an expired log), and a head SHA that is no longer the PR's head. On `push` it prints one line and passes.

The timeline table: every URL in `Link` must be `https://api.github.com/repositories/{base repo id}/issues/{n}/timeline?per_page=100&page={p}` with `p` a whole number without a leading zero, and each name appears at most once. Page 1 has no `Link` (the only page) or exactly `next` and `last`. A later page has exactly `prev`, `next`, `last` and `first`, or exactly `prev` and `first` (the last page). On page k, `first` must be page 1, `prev` page k−1, `next` page k+1 (that is the next call), and `last` page k+1 or later, at most page 50, and never lower than a `last` already seen. A page after the first must have rows, because the page before it announced it. A page without `next` ends the timeline only when it is the highest `last` seen or later, so a contradiction (page 1 says the last page is 3, page 2 says it is the last) is red on the page where it shows. `last` may grow between pages. This catches a page number that goes down; it does not prove that the timeline stood still while it was read. The URLs are compared as text.

One push (or **Update branch**) fixes the fixed message about a base change: the push starts the required checks for the new SHA. A required workflow with a path filter the PR does not touch does not start; its check then stays pending and blocks the merge. A push does not fix the other reds: a missing permission, an API failure, a fork, the page cap, an announced page that stays empty (red until the timeline changes; not seen in the 7 PRs with more than one page we measured), or a head branch with more than 100 activity entries (the activity is then more than one page; open the PR again from a new branch).

The caller needs two lines for the guard, and both are in the snippet above: `edited` in `pull_request.types` and `pull-requests: read`. A caller that pins a commit with the guard but leaves out `edited` has a guard that never runs on a base change; one that leaves out `pull-requests: read` has a guard that is red on every PR.

Known limits: the window between a base change and the new check being queued has no measured upper bound. Two trials: a merge 3 s after the change went through, and a merge 4 s after was refused with the check queued. `strict` branch protection narrows it, but not when the new base is already in the head. A PR that was merged indirectly (its head already inside a merged train PR) is marked merged in the same second as the base change, with no merge call to stop. GitHub runs no `pull_request` workflow while the PR has a merge conflict, so a base change to a branch it conflicts with starts no check, and resolving the conflict on the base alone starts none either (read in the GitHub docs, not tried). Before a merge, read the guard line in a run on the PR itself that started after its last base change. The guard reads only the activity the API returns; if that history is incomplete, it judges what it gets. The required check belongs to the commit, not to the PR: two open PRs with the same head SHA share it, and the merge box follows the latest run. Measured in a test repo (2026-12-20): PR B was red after its base change and became mergeable when a title edit on PR A (same SHA, base `main`) gave a green run; B's next run blocked both again. Across the 12 repos, 8 groups of PRs created since 2026-08-01 shared a head SHA, and only one group had two of them open at the same time (4 minutes). The tests that lock the guard run through `npm test` in `selftest.yml`, so a change to `selftest.yml` or to `scripts.test` in `package.json` is read line by line in review: a test cannot catch its own removal.

`basevakt.mjs` is only the entry: it imports `kjor()` from `basevakt-lib.mjs`, calls it and sets the exit code, with no condition. The rule lives in `basevakt-lib.mjs`, which the tests import. The reusable workflow checks out the whole guardrails repo, at the commit in `uses:`, into `.guardrails/`, so both files are there.

## Run it locally

```bash
node guardrails.mjs            # scan the current repo
node guardrails.mjs ../some-other-repo
```

Exits `0` on pass, `1` on any finding.

## What it checks

Each rule maps 1:1 to a real breach class (see the engineering reference for sources).

| Rule id | Catches | Maps to |
|---|---|---|
| `select-star` | `.select('*')` and the embedded-resource form `.select('*, relation(*)')` | Bloated API contracts / column leakage |
| `dangerous-html` | `dangerouslySetInnerHTML` (not allowlisted) | Stored XSS — AI output rendered as raw HTML |
| `cors-wildcard` | `Access-Control-Allow-Origin: *` (any case/quote style, incl. the `headers()` key/value form; `vercel.json` gets a warning) | Open CORS on authenticated routes |
| `service-role-client` | `SUPABASE_SERVICE_ROLE_KEY` in a `"use client"` file | Service-role key in client bundle |
| `weak-redirect` | the specific `startsWith("//")` anti-pattern in a file without the canonical regex — it does **not** detect redirects with no validation at all | Open redirect (`/\evil.com` bypass) |
| `missing-rls` | a `create table` with no matching `enable row level security` (incl. pg_dump's `ALTER TABLE ONLY` form; commented-out DDL ignored) | Lovable CVE-2025-48757 RLS-bypass class |
| `missing-grant` | a `create table`/`create view`/non-trigger `create function` in `public`, in a migration dated **≥ 2026-09-30**, with no `GRANT … TO service_role` on it in the same or a later migration (for a table: one that lets service_role WRITE) — plus a `serial`/`nextval()` table with no sequence grant. `create or replace` of an object an earlier migration created is skipped (the ACL survives). Older migrations are not checked; undated ones are skipped with a warning | Supabase's 2026-10-30 default change: new public objects are no longer granted to anon, authenticated **or service_role**, so the Data API — server code on the service key included — answers `42501`. Four repos already defaulted new tables to service_role only, so their migrations grant `authenticated` and have never needed to grant service_role; that default is exactly what disappears |
| `missing-csp` | `proxy.*`/`middleware.*` present but no **enforcing** `Content-Security-Policy` there **or** in `next.config` (Report-Only doesn't count) | No nonce-based CSP |
| `duplicate-edge-entry` | Both a `middleware.*` **and** a `proxy.*` entrypoint exist | Next resolves one and silently ignores the other — this shipped a prod 404 on every unprefixed route |
| `secret-in-log` | `console.*` logging an env secret or a known secret identifier | Secrets leaking into logs / aggregators |
| `unscanned-import` | a string in code that is read that points to a folder that isn't (see Scope) | Production code sitting where no rule looks |
| `linked-path` | a symbolic link where code is read, to a folder or a file | Code judged by another path than the one it runs from |
| `no-code-files` | a repo where the code rules find no file to read | A green check that judged nothing |
| `sentry-scrub-disconnected` | `Sentry.init()` that passes no `beforeSend` | A credential scrubber can be correct, well-tested and **wired to nothing** — measured: deleting `beforeSend` left its own 12-gate suite at 12/12, plus tsc, eslint and guardrails all clean. Sentry events are logs, and an unwired scrubber redacts nothing |
| `test-suite-unregistered` | A `supabase/tests/*_test.sql` suite that is named neither in `run.mjs` nor in a `supabase/tests/MANIFEST` file | A runner that GLOBS cannot notice a suite that was **deleted** — it finds N−1 files, passes them all, and exits 0. `files.length === 0` catches total disappearance; nothing catches gradual. Measured 2026-08-30: four repos with suites, four carrying the hole |
| *(warning)* | `@sentry/nextjs` installed, app router present, but no `app/global-error.*` | Root render crashes reported nowhere |

Scope note for `test-suite-unregistered`: it checks ONE direction — every suite on disk is named somewhere. That is enough to catch "this repo has no manifest at all" and "a suite was added without registering it", and it fires for a greenfield repo the day it adds its FIRST suite, when nobody is thinking about this. It CANNOT see the other direction (listed-but-deleted): that needs the runner to compare against its own list at runtime, so passing this rule does not mean the local guard enforces both ways. Two manifest shapes are accepted — a filename list in `run.mjs`, or a separate `supabase/tests/MANIFEST` (one name per line, `#` comments) — because the first draft demanded the former and a pre-flight against all 13 repos flagged CRM and Aktsom, which both had a *correct* manifest in the latter shape. Comments are stripped from both, so a filename mentioned in prose does not count as registration; the self-test fails if that stripping is removed. Repos without `supabase/tests/run.mjs` never trigger it.

Scope note for `sentry-scrub-disconnected`: it reads the `Sentry.init(...)` call from its own parenthesis to the one that closes it, not the file ("beforeSend appears somewhere here" is a different claim from "this call passes it"), and takes out comments and strings first — a commented-out `beforeSend` INSIDE the call is the realistic false-green, and the self-test fails if that is removed. A call that never closes is red, and `beforeSendTransaction` alone doesn't count. It is one expression and not a parser. Wrongly **green**: a regex with an unescaped quote that has a twin later on the same line (a backtick has its twin on any later line), with `beforeSend` in a comment after it (`[/can't/], // don't use beforeSend`), and a call on a line that starts with a block comment (`/* x */ Sentry.init(…)`), which isn't seen. Wrongly **red**: `Sentry.init(` mentioned in a comment after code on the same line, an unescaped parenthesis in a regex, and a template inside a template. Repos without Sentry never trigger it.

Scope: code rules read **every code file in the repo** (`.ts .tsx .js .jsx .mjs .cjs .mts .cts`), also at the root and in folders this page has never heard of. The exceptions sit at the root and are listed with a reason in `NOT_SHIPPED`: `scripts/`, `tests/`, `supabase/tests/`, `docs/`, `videos/` and build output (`dist/`, `build/`, `out/`, `coverage/`), plus `node_modules` at any depth and, at the root, folders whose name starts with a dot. The same names further down are read: `src/app/build/` is a route. A symbolic link in a place that is read, to a folder or a file, is a finding (`linked-path`), and is not followed: Node resolves an import from where the file really is, so the code behind it would be judged by the wrong path. There is no marker for it. Put the code there, or take the link away. Windows without `core.symlinks` checks a link out as a text file, so there the finding shows in CI and not locally. None of the six callers has a link (2026-12-26). A repo with no code file to read is red. Measured 2026-12-26 at the six callers on `main`: 7 more files in agertechai-web and crm-agertechai, 3 in HR-Kompis, 2 in Raad-Kompis and ARP-Kompis, and none in agertechai-next-starter. The rules they already had gave no new finding. `unscanned-import` gave two, both in agertechai-web, on two lines in `playwright.config.ts`, which doesn't ship.

`unscanned-import` holds the exceptions: a string that starts with `./`, `../` or `@/` and goes **through** one of those folders is a finding, wherever it ends, whatever the code does with it, also in a comment. A query or a fragment after the path changes nothing. It is text and folders, not Node's own lookup. A file that is read but doesn't ship, such as a test config at the root, marks the line. What the scan does **not** see: an entry named somewhere else than in code, such as `scripts.start`, `main`, `exports` or `bin` in `package.json`, `vercel.json` or a Dockerfile, so `node ./scripts/server.mjs` as the start command runs code nobody read (none of the six callers has one: all are on Vercel, with `next build`); an alias other than `@/` or a bare path through `baseUrl`; a path put together from parts; a build step that copies or generates code; code in a file with another extension (`.mdx`, `.html`, `.vue`); a dot folder at the root that shipped code imports from; and `secret-in-log` in `scripts/`, whose output ends up in CI logs. The RLS and grant rules read `supabase/migrations/` only and say nothing when it is missing.

The RLS rule aggregates across all of `supabase/migrations/` (a table may be created in one migration and RLS-enabled in another); the CSP rule reads the edge entrypoint under either spelling — `proxy.ts`/`src/proxy.ts` (the Next 16 convention) **and** `middleware.ts`/`src/middleware.ts`. Checking only the old name is how a migrated repo drops silently out of this rule: the file is never found, `missing-csp` cannot fire, and CI reads green because it has stopped looking. A repo with **no** entrypoint at all gets a warning, not a failure — greenfield repos may not have one yet. A repo whose entrypoint sets no CSP but whose `next.config` does gets a **warning**, not a failure: per engineering reference §1.4, a static, no-auth marketing surface may deliberately keep a static CSP there, because a nonce forces per-request dynamic rendering and kills ISR/PPR. The checker cannot tell a marketing site from an authenticated product, so it names the situation instead of guessing. A wildcard-CORS header in `vercel.json` is a warning, not a failure — `*` on public static assets (fonts, images) is legitimate and JSON has no room for a suppression marker. A repo with `@sentry/nextjs` but no `app/global-error.*` also gets a warning: a React **render** error escaping the root layout never fires `window.onerror` (the error boundary catches it first), so without that file those crashes are reported nowhere — but several repos already ship in that state, so gating on it would red their CI the moment `v1` moves.

## Database side — Supabase Advisors (opt-in)

The rules above check **code**. They can't see the live database, where the
2026-06 cross-product sweep found the real issues (leftover `anon` execute on
`SECURITY DEFINER` functions, unpinned `search_path`, anon `INSERT WITH CHECK(true)`
lead tables). To run the Supabase **Advisors** automatically in CI, give the
caller a project ref + token:

```yaml
name: guardrails
on:
  push:
    branches: [main]   # your default branch
  pull_request:
    types: [opened, synchronize, reopened, edited]   # `edited` is a base change
permissions:
  contents: read
  pull-requests: read   # issues/{n}/timeline answers 403 without it
jobs:
  guardrails:
    uses: rogeragerup-code/agertechai-guardrails/.github/workflows/check.yml@b4a792c630b0d59b8c8748497765c62a5a92f070 # guardrails#9
    with:
      supabase_project_ref: your-project-ref      # not a secret
    secrets:
      SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}   # repo secret
```

Add `SUPABASE_ACCESS_TOKEN` (a Supabase personal/management token) as a repo secret.
With `supabase_project_ref` empty the step makes no API call and is green: a repo that uses Supabase
gets a reminder, the others one line. With it set, the security lane runs, and the performance lane
after it when security gave a usable answer:

- **Security** (can fail the build): **fails** CI on `ERROR`-level advisor lints plus
  the two high-signal WARN classes (`anon_security_definer_function_executable`,
  `rls_policy_always_true`), and **reports** the nuanced ones (search_path, intended
  definer fns, `extension_in_public`).
- **Performance** (advisory only): surfaces the index/RLS hygiene the static code checker
  structurally can't see — unindexed foreign keys, RLS-initplan perf (`auth.<fn>()`
  re-evaluated per row), unused/duplicate indexes. A missing index is a perf smell, not a
  vulnerability, so it is reported, not gated. It gets one attempt, and no answer from it, and
  no network error or timeout there, makes the job red. Only a bug in the script does.

**It fails closed** from `810e8ca` (#8) on. `34a6f96` (#6), the last pin before it, has the old step, which is green when the API fails. With `supabase_project_ref` set, the check is green in
two cases only: the token is empty **and** Dependabot started the run (GitHub gives it no repo
secrets), or the security lane answered 200 with a well-formed list and no blocking finding.
Everything else is red:

- A network error, a timeout (15 s), HTTP 429 and 5xx are tried up to three times, then red.
  Re-run the job when the Supabase API answers again.
- HTTP 401/403, an empty `SUPABASE_ACCESS_TOKEN`, any other status, and an answer of another
  shape are red at once. **An expired or revoked token therefore turns every run that receives it
  red, in every repo that uses it, until it is replaced.** Runs started by Dependabot receive no
  token and still skip. A dead token used to give a green check with a warning.
- A row named `advisor_check_unavailable` is red whatever its level, and the allow file can't
  silence it: it is the API's own word for "not assessed". Other health rows (`db_not_reachable`,
  `project_not_active`, …) follow their level, so a WARN there does not mean the database was read.

Why: `edited` runs the job on text edits, so a failed call could replace a red Advisor with a
green one on the same commit. Measured over 30 days in the fleet: 1 failed call in 809, and that
run was green. Both endpoints are marked *experimental* in Supabase's OpenAPI document, so the
shape check requires only `lints`, and `name` and `level` in each row. `cache_key` is looked up in
the allow file when it is text, and `detail`, `title` and `remediation` are only printed.

Suppress a verified-safe finding (either lane) by adding its `cache_key` to
`.guardrails-db-allow`.

Full DB-side floor + the human-review items the Advisor can't check (rate-limit
coverage, JWT-theft posture, DoS resilience): engineering reference §1.6 +
`agertechai-next-starter/supabase/SECURITY-CHECKLIST.md`.

## Suppressing a justified line

When input is provably safe, add an inline marker on the offending line, or a standalone comment (`//`, `/* */`, JSX `{/* */}`, SQL `--`) on the line directly above it:

```ts
// guardrails-allow: dangerous-html
<div dangerouslySetInnerHTML={{ __html: sanitizedTrustedHtml }} />
```

```sql
-- guardrails-allow: missing-rls
create table public.reviewed_exception (...);
```

A marker covers exactly **one** line: an inline marker covers its own line only (it does not spill onto the next), and an above-line marker only counts when that line is a pure comment. `missing-csp` is file-level — put `// guardrails-allow: missing-csp` anywhere in the proxy/middleware file (e.g. when the CSP deliberately lives in `next.config` headers on a static site).

Use sparingly. Every suppression is a place a human took responsibility for the exception.

## Bumping a rule

Callers pin a commit SHA, not a tag (see *Adoption*). When a rule tightens:

1. Land the change on `main` with a merge commit, so the commit callers pin is on `main`. Keep `npm test` green (it runs `test/run.mjs`, `test/basevakt.mjs`, `test/db-advisor.mjs` and `test/bevis.mjs`).
2. Move each caller's pin, the SHA in `uses:`, after reading the diff from that caller's old pin. A Dependabot PR moves it too, and is green without anyone having read the diff, unless the caller locks the SHA in a check of its own (agertechai-web and HR-Kompis do).

Moving `v1` (`git tag -f v1 && git push -f origin v1`) changes no caller that pins a SHA from #9 on. It reaches a caller on `@v1`, and one that pins an older commit without `ref:`.

The self-test (`test/run.mjs`) runs guardrails on 16 fixtures and compares which rules fire and how many times, and how many files a green one read. Each green fixture has a twin made from it with one text changed, which must give exactly one finding, so it is green because the rule ran. A table or a line that stays silent inside a **red** fixture has no such twin. The generated groups (names, links, folders, strings and `Sentry.init`) compare the whole list of findings with file and line. All four files run in CI on every pull request and on a push to `main`, and the step in `selftest.yml` needs the proof from each of them. Run locally, `npm test` goes by the exit codes alone.

## Why these rules

They are the rules a linter passes straight through — authorization, policy, and data-exposure correctness, not style. Spend human review here; let CI hold the floor.

## Known limits / threat model

This is a **reflex layer** — line-based regexes that catch the naive form of each breach class. It is not a parser, a taint tracker, or a substitute for `/code-review`, `/security-review`, and the Supabase Advisors. Known blind spots, kept here honestly so nobody mistakes a green check for a clean bill:

- **Line-based matching.** Any construct split across lines (`.select(` + `'*'` on the next line, a `console.log(` with the secret argument on its own line, a CORS header name and value far apart) is invisible. The one mitigation: the `headers()` key/value CORS form is checked with a 2-line lookahead window.
- **`weak-redirect` detects one named anti-pattern** (`startsWith("//")` without the canonical regex `/^\/(?!\/)[^\\]*$/` in the file). A redirect with *no* validation at all passes clean — that's a review-cadence catch, not a regex catch.
- **`service-role-client` only sees the literal name in the same file.** The realistic leak — a `"use client"` file importing a server module that holds the key, pulled in transitively by the bundler — needs a build-level check. New-style `sb_secret_...` key env names that don't contain `SERVICE_ROLE_KEY` are also not matched.
- **`missing-grant` checks service_role, not every role.** It demands a grant to `service_role` because that is the default four repos silently relied on — and for a TABLE the grant must let service_role WRITE (`all`/`insert`/`update`/`delete`; select-only and column-level grants are flagged, because server writes 42501 otherwise). It cannot know whether `authenticated` or `anon` also need one — that is still a review question. `create or replace` of a function/view an EARLIER migration created is skipped (Postgres keeps the ACL) unless a `drop` sits between them (ordered by file AND offset, since HR drops and re-creates inside one file) or the SAME file drops the name anywhere — that is the fleet's signature-change pattern (HR 000089: new signature first, old one dropped after), and the new signature is a new object with no ACL. Gaps: the match is by NAME, so an overload added WITHOUT dropping the old one (`f(text)` beside an existing `f(uuid)`) is still treated as a replace; a `grant … on all tables in schema public` placed BEFORE the `create` in the same file still counts; DDL built dynamically via `execute` and SQL outside `supabase/migrations/` (e.g. a `docs/*.sql` pasted into the prod SQL editor) are not seen; and `alter default privileges … to service_role` only counts when dated **≥ 2026-10-30**, because Supabase's own revoke on that day undoes every earlier one — including the copy every pg_dump baseline carries. The first draft counted those, which made the rule inert in every repo with a baseline: the fleet preflight read "0 findings, identical" and measured nothing, and only a probe migration that should have been flagged exposed it. Positive control since then: a probe migration in each of the 7 repos with migrations is flagged. Also pre-existing and unrelated: `missing-rls` strips `--` comments but not `/* … */` blocks, so a block-commented `create table` still counts there.
- **`test-suite-unregistered` proves registration, not enforcement.** It sees that a name is listed; it cannot see whether the runner actually compares the list against the directory, or in which direction. A repo could list every suite in a dead constant and pass. The runtime half is the local runner's job — and neither half survives the whole workflow file being deleted, which no guard can prevent (a guard cannot guarantee its own invocation).
- **`secret-in-log` needs the call and the secret on one line**, and `console.log(JSON.stringify(process.env))` — the worst case — carries no secret identifier to match.
- **Supply chain: the `v1` tag is mutable.** Callers pin `uses:` to a commit SHA (see *Adoption*), and the scripts come from that same commit, so moving the tag changes nothing in them. A caller on `@v1`, or one that pins a commit older than #9 without `ref:`, runs whatever the tag points to, and the reusable workflow hands `SUPABASE_ACCESS_TOKEN` to the fetched `db-advisor.mjs`: anyone who can push this repo's tags then runs code in that caller's CI with the secret in the environment. A pinned caller runs whatever its pin contains, so read the diff from the old pin before moving it.

### Decision record: no rule for swallowed failure signals (2026-08-21)

Considered and **declined**, recorded so it isn't re-litigated. A failure signal that goes nowhere was measured across the fleet in three mechanical shapes:

1. Destructure the result, omit `error` — `const { data } = await …listFactors()`. The return *is* used, so no floating-value rule can fire.
2. Bare `await fn(...)` as a statement, discarding a returned failure state — `compensateRacedDelivery()` returns `"none" | "compensated" | "failed"`; two call sites threw it away.
3. plpgsql `raise warning …; return;` — a normal return, so the caller's `exception when others` never fires and no failure row is written.

A rule was proposed for shape 2 (an awaited call used as a statement whose declared return type isn't `void`). It was declined for three reasons:

- **It needs type-aware ESLint, not this checker.** This repo is line-based text matching; the rule requires type information. It belongs in each repo's `eslint.config`, and none of them currently enables `projectService`.
- **It covers 2 of the 4 measured instances** — and misses the one that actually reached production (shape 1, in HR's `MfaSection`: a transient error rendered as "two-factor not set up" while disabling the only self-service recovery path).
- **Shapes 1 and 3 are semantic.** No text pattern distinguishes "correctly ignored a value" from "dropped the error".

Half-coverage on a class like this is worse than none — a green check would read as "we don't swallow failure signals" when it only means "not in the one shape we can see". Kept as a review question instead — *where else do we swallow a failure signal?* — carried in global CLAUDE.md floor rule 20 and in each product's `docs/SECURITY-TODO.md`. Revisit if a repo adopts type-aware linting for other reasons, at which point shape 2 becomes nearly free.
