#!/usr/bin/env node
/**
 * Selvtest for db-advisor.mjs (Fable 20.12.2026, E209–E211, E218–E220). Kjør: node test/db-advisor.mjs (eller npm test).
 *
 * A1 hver status 200–599 mot hver kropp. A2 genererte former av svaret med status 200: konvolutten, og lister med opptil to
 * rader over navn, nivå og cache_key, med og uten allow-fil. A3 alle rekker på tre utfall: antall forsøk og pausene. A4 token,
 * ref og hvem som startet kjøringen. A5 performance gjør ikke jobben rød, og hele utskriften av ett blandet svar. A6 uventede
 * unntak, allow-fila, en kropp som ikke leses, og teksten på én linje. A7 CLI-en som barneprosess mot et falskt API
 * (test/falsk-advisor-fetch.mjs), også i kallerens layout og med en annen rot enn cwd. A8 ekte undici mot en lokal server, med
 * fasene kallet gikk gjennom, og CLI-en mot en uferdig 401-kropp (test/lokal-advisor-fetch.mjs). A9 registreringen.
 *
 * Fasiten er skrevet for seg og importerer ingenting fra skriptet. Hver generert kjøring krever sitt eksakte antall.
 */
import { execFile, execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { kjor } from "../db-advisor-lib.mjs";

const HER = dirname(fileURLToPath(import.meta.url));
const REF = "abcdefghijklmnopqrst";
const SEC = `https://api.supabase.com/v1/projects/${REF}/advisors/security`;
const PERF = `https://api.supabase.com/v1/projects/${REF}/advisors/performance`;
const feil = [];
const tall = {};
function sjekk(id, ok, tekst) {
  if (!ok) feil.push(`${id}: ${tekst}`);
}

const tmp = mkdtempSync(join(tmpdir(), "db-advisor-"));
const mappe = (navn, filer = {}) => {
  const m = join(tmp, navn);
  mkdirSync(m);
  for (const [f, t] of Object.entries(filer)) writeFileSync(join(m, f), t);
  return m;
};
const TOM = mappe("tom");
const MED_ALLOW = mappe("allow", { ".guardrails-db-allow": "# kommentar\r\n\r\n  tillatt  \r\n5\n" });

const json = (kropp, status = 200) => new Response([204, 205, 304].includes(status) ? null : typeof kropp === "string" ? kropp : JSON.stringify(kropp), { status });
const perfTom = () => json({ lints: [] });

/**
 * Kjører med en falsk fetch. `sec(n)` gir svaret på security-forsøk n (fra 1), og `perf(n)` på performance. `vent: undefined`
 * gir standardpausen i skriptet.
 */
async function kjorMed({ env = {}, rot = TOM, sec, perf = perfTom, ...resten }) {
  const kall = [];
  const pauser = [];
  const frister = [];
  const ekteTimeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => (frister.push(ms), new AbortController().signal);
  const hent = async (url, valg) => {
    kall.push({ url, metode: valg?.method === undefined ? "GET" : valg.method, kropp: valg?.body ?? null, auth: valg?.headers?.Authorization, redirect: valg?.redirect, signal: valg?.signal instanceof AbortSignal });
    const n = kall.filter((k) => k.url === url).length;
    if (url === SEC) return sec(n);
    if (url === PERF) return perf(n);
    return json("ukjent adresse", 404);
  };
  const full = { SUPABASE_ACCESS_TOKEN: "tok", SUPABASE_PROJECT_REF: REF, GITHUB_ACTOR: "eier", ...env };
  for (const k of Object.keys(full)) if (full[k] === undefined) delete full[k];
  try {
    const ut = await kjor({ env: full, rot, hent, vent: "vent" in resten ? resten.vent : async (ms) => void pauser.push(ms) });
    return { ...ut, kall, pauser, frister, nSec: kall.filter((k) => k.url === SEC).length, nPerf: kall.filter((k) => k.url === PERF).length };
  } finally {
    AbortSignal.timeout = ekteTimeout;
  }
}
// Hvert kall i hele testen: GET uten kropp, tokenet som Bearer, `redirect: "manual"`, og 15 s frist.
let kallTotalt = 0;
function sjekkKall(id, ut) {
  kallTotalt += ut.kall.length;
  sjekk("A-kall", ut.kall.every((k) => k.metode === "GET" && k.kropp === null && k.auth === "Bearer tok" && k.redirect === "manual" && k.signal), `${id}: ${JSON.stringify(ut.kall)}`);
  sjekk("A-kall", ut.frister.length === ut.kall.length && ut.frister.every((ms) => ms === 15000), `${id}: frister ${ut.frister.join(", ")}`);
  // Ingen tekst fra API-et blir en arbeidsflytkommando (E231). Runneren leser to former: «::» først i linja etter trim, som
  // bare våre egne to faste linjer har, og «##[» hvor som helst. Bundet til utskriften, ikke til stedene som skriver.
  sjekk("A-kall", ut.linjer.every((l) => !/[\r\n]/.test(l) && !l.includes("##[") && (!l.trimStart().startsWith("::") || /^::(error|warning) title=Supabase DB advisor/.test(l))), `${id}: en linje har linjeskift eller en kommando: ${JSON.stringify(ut.linjer)}`);
}
const PROEVES = (status) => status === 429 || (status >= 500 && status <= 599);
const IKKE_SVAR = /^::error title=Supabase DB advisor::The Supabase Security Advisor gave no usable answer \((.+), (\d) attempt\(s\)\), so the database was not checked, and this check is red \(fail closed\)\. /;

// ── A1: hver status mot hver kropp ─────────────────────────────────────────────
{
  const INFO = { name: "rls_enabled_no_policy", level: "INFO", detail: "d", cache_key: "k" };
  const KROPPER = [
    [{ lints: [] }, true],
    [{ lints: [INFO] }, true],
    [{ lints: [{ ...INFO, level: "ERROR" }] }, false],
    [{ message: "feil" }, false],
    ["<html>", false],
  ];
  let n = 0, gronne = 0, avvik = 0;
  for (let status = 200; status <= 599; status++) {
    for (const [kropp, ren] of KROPPER) {
      n++;
      const ut = await kjorMed({ sec: () => json(kropp, status) });
      sjekkKall("A1", ut);
      const ventet = status === 200 && ren;
      const forsok = PROEVES(status) ? 3 : 1;
      const pauser = PROEVES(status) ? "2000,5000" : "";
      const riktig = ut.kode === (ventet ? 0 : 1) && ut.nSec === forsok && ut.pauser.join() === pauser;
      const tekst = status === 200 || (IKKE_SVAR.exec(ut.linjer[0])?.[1] === `HTTP ${status}` && IKKE_SVAR.exec(ut.linjer[0])[2] === String(forsok));
      const nokkel = [401, 403].includes(status) === ut.linjer[0].includes("The token was rejected");
      if (!(riktig && tekst && nokkel) && avvik++ < 5) feil.push(`A1: ${status} ${JSON.stringify(kropp)}: exit ${ut.kode}, ${ut.nSec} kall, pauser ${ut.pauser}: ${ut.linjer[0]}`);
      if (ut.kode === 0) gronne++;
    }
  }
  sjekk("A1", avvik === 0 && n === 2000 && gronne === 2, `${avvik} avvik av ${n}, ${gronne} grønne; ventet 0 av 2000 og 2`);
  tall.A1 = `${n} tilfeller, ${gronne} grønne`;
}

// ── A2: formen på svaret ───────────────────────────────────────────────────────
{
  // Fasiten: regelen i E209 og E218, skrevet fra setningen.
  const erObjekt = (v) => Object.prototype.toString.call(v) === "[object Object]";
  const radGyldig = (r) => erObjekt(r) && typeof r.name === "string" && r.name.length > 0 && (r.level === "ERROR" || r.level === "WARN" || r.level === "INFO");
  const fasit = (kropp, tillatte) => {
    if (!erObjekt(kropp) || !Array.isArray(kropp.lints) || !kropp.lints.every(radGyldig)) return false;
    if (kropp.lints.some((r) => r.name === "advisor_check_unavailable")) return false;
    return kropp.lints.every((r) => tillatte.includes(r.cache_key) || !(r.level === "ERROR" || r.name === "anon_security_definer_function_executable" || r.name === "rls_policy_always_true"));
  };
  const MANGLER = Symbol("mangler");
  const NAVN = ["rls_enabled_no_policy", "anon_security_definer_function_executable", "rls_policy_always_true", "advisor_check_unavailable", "db_not_reachable", "", 5, null, MANGLER];
  const NIVA = ["ERROR", "WARN", "INFO", "error", "Info", "", 5, null, MANGLER];
  const NOKLER = ["tillatt", "annen", 5, "5", MANGLER]; // tallet 5 er ikke teksten «5», som står i allow-fila
  const rader = [];
  for (const name of NAVN) for (const level of NIVA) for (const cache_key of NOKLER) {
    rader.push(Object.fromEntries(Object.entries({ name, level, cache_key, detail: "d" }).filter(([, v]) => v !== MANGLER)));
  }
  const IKKE_RADER = [null, "rad", 5, [], [{ name: "x", level: "INFO" }]];
  const gyldig = { name: "x", level: "INFO", cache_key: "annen" };
  const KONVOLUTTER = [null, [], [gyldig], "lints", 5, true, {}, { lints: null }, { lints: {} }, { lints: { 0: gyldig, length: 1 } }, { lints: "x" }, { result: { lints: [] } }, { result: { lints: [gyldig] } }, { Lints: [] }, { lints: [] }, { lints: [gyldig], result: 5 }];
  const alle = [...rader, ...IKKE_RADER];
  const kropper = [...KONVOLUTTER, ...alle.map((r) => ({ lints: [r] })), ...alle.flatMap((r) => [{ lints: [gyldig, r] }, { lints: [r, gyldig] }])];
  let n = 0, gronne = 0, avvik = 0, bareAllow = 0;
  for (const kropp of kropper) {
    const dommer = [];
    for (const [rot, tillatte] of [[TOM, []], [MED_ALLOW, ["tillatt", "5"]]]) {
      n++;
      let ut;
      try {
        ut = await kjorMed({ rot, sec: () => json(kropp) });
      } catch (e) {
        if (avvik++ < 5) feil.push(`A2: ${JSON.stringify(kropp)}: kastet ${e?.name}: ${e?.message}`);
        continue;
      }
      sjekkKall("A2", ut);
      const ventet = fasit(JSON.parse(JSON.stringify(kropp)), tillatte);
      dommer.push(ut.kode === 0);
      if ((ut.kode === 0) !== ventet || ut.nSec !== 1 || ut.pauser.length !== 0) if (avvik++ < 5) feil.push(`A2: ${JSON.stringify(kropp)} (allow: ${tillatte}): ventet ${ventet}, fikk exit ${ut.kode}: ${ut.linjer[0]}`);
      if (ut.kode === 0) gronne++;
    }
    if (dommer[1] && !dommer[0]) bareAllow++;
  }
  sjekk("A2", avvik === 0, `${avvik} av ${n} avvik fra fasiten`);
  sjekk("A2", n === 2492 && gronne === 172 && bareAllow === 48, `${n} / ${gronne} / ${bareAllow}, ventet 2492 / 172 / 48`);
  // Telleren i første linje er det E211 leser.
  const ut = await kjorMed({ rot: MED_ALLOW, sec: () => json({ lints: [gyldig, { name: "y", level: "ERROR", cache_key: "tillatt" }, { name: "w", level: "ERROR", cache_key: "5" }, { name: "z", level: "ERROR" }] }) });
  sjekkKall("A2", ut);
  sjekk("A2", ut.linjer[0] === "[db-advisor] security: 4 row(s) read, 1 blocking, 2 allowed.", `telleren: ${ut.linjer[0]}`);
  // E218: grunnen sier at sjekken ikke ble gjort, også når raden er tillatt.
  const borte = await kjorMed({ rot: MED_ALLOW, sec: () => json({ lints: [{ name: "advisor_check_unavailable", level: "INFO", cache_key: "tillatt" }] }) });
  sjekkKall("A2", borte);
  sjekk("A2", borte.kode === 1 && IKKE_SVAR.exec(borte.linjer[0])?.[1] === "Supabase answered `advisor_check_unavailable`", `ikke vurdert: ${borte.linjer[0]}`);
  tall.A2 = `${n} tilfeller, ${gronne} grønne (${bareAllow} bare med allow)`;
}

// ── A3: alle rekker på tre utfall ──────────────────────────────────────────────
const nettfeil = (code = "ECONNRESET") => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code }) });
const frist = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
const kast = (e) => { throw e; };
const UTFALL = {
  ren: () => json({ lints: [] }),
  brudd: () => json({ lints: [{ name: "x", level: "ERROR" }] }),
  502: () => json("feil", 502),
  429: () => json("feil", 429),
  nett: () => kast(nettfeil()),
  frist: () => kast(frist()),
  avbrutt: () => kast(new DOMException("This operation was aborted", "AbortError")),
  fristnavn: () => kast(Object.assign(new Error("x"), { name: "TimeoutError" })), // navnet avgjør, ikke klassen (E228)
  kropp: () => ({ status: 200, json: async () => kast(Object.assign(new TypeError("terminated"), { cause: new Error("other side closed") })) }),
  401: () => json("feil", 401),
  form: () => json({}),
  tekst: () => json("<html>"),
};
{
  const FORBIGAAENDE = ["502", "429", "nett", "frist", "avbrutt", "fristnavn", "kropp"];
  const navn = Object.keys(UTFALL);
  let n = 0, gronne = 0, avvik = 0;
  for (const a of navn) for (const b of navn) for (const c of navn) {
    n++;
    const rekke = [a, b, c];
    const siste = FORBIGAAENDE.includes(a) ? (FORBIGAAENDE.includes(b) ? 3 : 2) : 1;
    const ut = await kjorMed({ sec: (i) => (i > 3 ? json("et fjerde forsøk", 404) : UTFALL[rekke[i - 1]]()) });
    sjekkKall("A3", ut);
    const ventet = rekke[siste - 1] === "ren";
    if ((ut.kode === 0) !== ventet || ut.nSec !== siste || ut.pauser.join() !== [2000, 5000].slice(0, siste - 1).join()) {
      if (avvik++ < 5) feil.push(`A3: ${rekke}: exit ${ut.kode}, ${ut.nSec} kall, pauser ${ut.pauser}`);
    }
    if (ut.kode === 0) gronne++;
  }
  sjekk("A3", avvik === 0 && n === 1728 && gronne === 277, `${avvik} avvik av ${n}, ${gronne} grønne; ventet 0 av 1728 og 277`);
  // Pausen er ventet på: testen slipper den selv, og til da kommer det ikke noe nytt kall.
  const tikk = () => new Promise((videre) => setImmediate(videre));
  for (const [rekke, ventet] of [
    [["502", "ren"], "security, pause 2000, sluppet, security, performance"],
    [["502", "nett", "ren"], "security, pause 2000, sluppet, security, pause 5000, sluppet, security, performance"],
  ]) {
    const hendt = [];
    const slipp = [];
    let ferdig = false;
    const lopet = kjorMed({
      sec: (i) => (hendt.push("security"), UTFALL[rekke[i - 1]]()),
      perf: () => (hendt.push("performance"), perfTom()),
      vent: (ms) => (hendt.push(`pause ${ms}`), new Promise((videre) => slipp.push(() => (hendt.push("sluppet"), videre())))),
    }).finally(() => (ferdig = true));
    for (let i = 1; i <= 200 && !ferdig; i++) {
      await tikk();
      if (i % 20 === 0) slipp.shift()?.();
    }
    sjekk("A3-pause", ferdig && hendt.join(", ") === ventet, `${rekke}: ${ferdig ? "" : "ikke ferdig, "}${hendt.join(", ")}`);
    if (ferdig) sjekkKall("A3", await lopet);
  }
  // Standardpausen er et tidsur på tallet skriptet ber om.
  const ekteTidsur = globalThis.setTimeout;
  const bedt = [];
  globalThis.setTimeout = (fn, ms) => (bedt.push(ms), setImmediate(fn));
  try {
    const ut = await kjorMed({ sec: (i) => UTFALL[["502", "502", "ren"][i - 1]](), vent: undefined });
    sjekkKall("A3", ut);
    sjekk("A3-pause", ut.kode === 0 && bedt.join() === "2000,5000", `standardpausen: exit ${ut.kode}, tidsur ${bedt}`);
  } finally {
    globalThis.setTimeout = ekteTidsur;
  }
  tall.A3 = `${n} rekker, ${gronne} grønne`;
}

// ── A4: token, ref og hvem som startet kjøringen ───────────────────────────────
{
  const ROTTER = [
    [TOM, false],
    [mappe("pakke", { "package.json": '{"dependencies":{"@supabase/ssr":"1"}}' }), true],
    [mappe("dev", { "package.json": '{"devDependencies":{"@supabase/supabase-js":"1"}}' }), true],
    [mappe("annen", { "package.json": '{"dependencies":{"next":"1"}}' }), false],
    [mappe("ikke-json", { "package.json": "{" }), false],
    [mappe("null-json", { "package.json": "null" }), false],
    [mappe("fil", { supabase: "ikke en mappe" }), false],
  ];
  const medMappe = mappe("supabasemappe");
  mkdirSync(join(medMappe, "supabase"));
  ROTTER.push([medMappe, true]);
  // En package.json som ikke kan leses (her: en mappe), er «vet ikke», og supabase-mappa avgjør (E223).
  for (const [navn, under] of [["ulest", []], ["ulest-med", ["supabase"]]]) {
    const m = mappe(navn);
    for (const u of ["package.json", ...under]) mkdirSync(join(m, u));
    ROTTER.push([m, under.length > 0]);
  }
  let n = 0, avvik = 0, hoppet = 0;
  for (const token of [undefined, "", "\r\n", "\uFEFF", "tok", "tok\r\n"]) {
    for (const ref of [undefined, "", "\r\n", REF, `${REF}\r\n`]) {
      for (const aktor of [undefined, "", "eier", "dependabot", "Dependabot[bot]", "dependabot[bot]", "dependabot[bot] "]) {
        for (const [rot, bruker] of ROTTER) {
          n++;
          const ut = await kjorMed({ env: { SUPABASE_ACCESS_TOKEN: token, SUPABASE_PROJECT_REF: ref, GITHUB_ACTOR: aktor }, rot, sec: UTFALL.ren });
          sjekkKall("A4", ut);
          const harToken = token !== undefined && token.includes("tok");
          const harRef = ref !== undefined && ref.includes(REF);
          let ventet;
          // [exit, kall, linjer, starten på første linje]
          if (!harRef) ventet = bruker ? [0, 0, 2, "::warning title=Supabase DB advisor gate not wired::"] : [0, 0, 1, "[db-advisor] skipped — no Supabase usage detected"];
          else if (harToken) ventet = [0, 2, 3, "[db-advisor] security: 0 row(s) read, 0 blocking, 0 allowed."];
          else if (aktor === "dependabot[bot]") ventet = [0, 0, 1, "[db-advisor] skipped — Dependabot started this run"];
          else ventet = [1, 0, 2, "::error title=Supabase DB advisor::SUPABASE_ACCESS_TOKEN is empty, so the database was not checked, and this check is red (fail closed)."];
          if (ventet[3].includes("Dependabot started")) hoppet++;
          const tokenNevnt = harRef || !bruker || ut.linjer[0].includes("`SUPABASE_ACCESS_TOKEN` repo secret") === !harToken;
          if (!(ut.kode === ventet[0] && ut.kall.length === ventet[1] && ut.linjer.length === ventet[2] && ut.linjer[0].startsWith(ventet[3]) && tokenNevnt) && avvik++ < 5) {
            feil.push(`A4: ${JSON.stringify({ token, ref, aktor, bruker })}: exit ${ut.kode}, ${ut.kall.length} kall, ${ut.linjer.length} linjer: ${ut.linjer[0]}`);
          }
        }
      }
    }
  }
  sjekk("A4", avvik === 0 && n === 2100 && hoppet === 80, `${avvik} avvik av ${n}, ${hoppet} hoppet over; ventet 0 av 2100 og 80`);
  // Roten er en fil: da feiler begge lesingene (ENOTDIR på Linux), og uten ref er det fortsatt bare «vet ikke».
  const filrot = await kjorMed({ env: { SUPABASE_PROJECT_REF: "" }, rot: join(mappe("filrot", { f: "x" }), "f"), sec: UTFALL.ren });
  sjekk("A4", filrot.kode === 0 && filrot.kall.length === 0 && filrot.linjer[0].startsWith("[db-advisor] skipped — no Supabase usage detected"), `roten er en fil: exit ${filrot.kode}: ${filrot.linjer[0]}`);
  tall.A4 = `${n + 1} tilfeller`;
}

// ── A5: performance gjør ikke jobben rød, og prøves én gang ────────────────────
{
  const PERFUTFALL = { ...UTFALL, ikkeVurdert: () => json({ lints: [{ name: "advisor_check_unavailable", level: "ERROR" }] }) };
  let n = 0;
  for (const [navn, perf] of Object.entries(PERFUTFALL)) {
    for (const [sec, kode] of [["ren", 0], ["brudd", 1]]) {
      n++;
      const ut = await kjorMed({ sec: UTFALL[sec], perf });
      sjekkKall("A5", ut);
      const ikke = !["ren", "brudd"].includes(navn);
      sjekk("A5", ut.kode === kode && ut.nPerf === 1 && ut.pauser.length === 0, `${sec}/${navn}: exit ${ut.kode}, ${ut.nPerf} kall`);
      sjekk("A5", ut.linjer.some((l) => l.startsWith("[db-advisor] performance: not assessed (")) === ikke, `${sec}/${navn}: ${ut.linjer.join(" | ")}`);
    }
  }
  // Er security ikke vurdert, er dommen klar, og performance hentes ikke.
  const ut = await kjorMed({ sec: UTFALL[401] });
  sjekkKall("A5", ut);
  sjekk("A5", ut.kode === 1 && ut.nPerf === 0, `performance hentet etter 401: ${ut.nPerf}`);
  sjekk("A5", n === 26, `${n} tilfeller, ventet 26`);
  // Hele utskriften av ett blandet svar: synlige, tillatte og blokkerende rader i begge deler, en rad med bare `title`, en
  // `detail` som ikke er tekst, og en synlig ERROR i performance som ikke teller i dommen.
  const blandet = await kjorMed({
    rot: MED_ALLOW,
    sec: () => json({ lints: [
      { name: "rls_disabled_in_public", level: "ERROR", detail: "tabell a", remediation: "::warning::les mer ##[error]x", cache_key: "a" },
      { name: "rls_enabled_no_policy", level: "INFO", detail: "tabell b", title: "ikke denne", cache_key: "b" },
      { name: "rls_policy_always_true", level: "WARN", title: "bare tittel" },
      { name: "security_definer_view", level: "ERROR", detail: "tillatt rad", cache_key: "tillatt" },
      { name: "extension_in_public", level: "WARN", detail: 5, title: "tittel c" },
    ] }),
    perf: () => json({ lints: [
      { name: "unindexed_foreign_keys", level: "INFO", detail: "fk d", cache_key: "d" },
      { name: "unused_index", level: "INFO", detail: "tillatt rad", cache_key: "5" },
      { name: "auth_rls_initplan", level: "ERROR", title: "bare tittel e" },
      { name: "duplicate_index", level: "WARN", detail: {}, title: "tittel f" },
    ] }),
  });
  sjekkKall("A5", blandet);
  const VENTET = [
    "[db-advisor] security: 5 row(s) read, 2 blocking, 1 allowed.",
    "",
    "[db-advisor] security: 2 advisory finding(s) (not blocking — review per §1.6):",
    "  · INFO rls_enabled_no_policy: tabell b",
    "  · WARN extension_in_public: tittel c",
    "",
    "[db-advisor] performance: 3 advisory finding(s) (not blocking — index/RLS hygiene):",
    "  · INFO unindexed_foreign_keys: fk d",
    "  · ERROR auth_rls_initplan: bare tittel e",
    "  · WARN duplicate_index: tittel f",
    "",
    "[db-advisor] 2 BLOCKING security finding(s):",
    "  ✗ ERROR rls_disabled_in_public: tabell a",
    "    → ::warning::les mer # #[error]x",
    "  ✗ WARN rls_policy_always_true: bare tittel",
    "",
    "Fix these, or — if verified safe — add the finding's cache_key to .guardrails-db-allow.",
  ];
  const ulik = VENTET.findIndex((l, i) => l !== blandet.linjer[i]);
  sjekk("A5-utskrift", blandet.kode === 1 && blandet.linjer.length === VENTET.length && ulik === -1, `exit ${blandet.kode}, ${blandet.linjer.length} linjer, linje ${ulik + 1}: ${JSON.stringify(blandet.linjer[ulik])}`);
  tall.A5 = `${n + 2} tilfeller`;
}

// ── A6: unntak, allow-fila og teksten ──────────────────────────────────────────
{
  // Et unntak som ikke er navngitt, kastes videre med samme identitet fra begge deler, også en TypeError uten `cause` (en feil
  // i koden).
  let n = 0;
  const jsonKaster = (v) => ({ status: 200, json: async () => kast(v) });
  const avbryterKaster = (v) => ({ status: 401, body: { cancel: async () => kast(v) } });
  for (const [id, lag] of [
    ["hent", (v) => ({ sec: () => kast(v) })],
    ["json", (v) => ({ sec: () => jsonKaster(v) })],
    ["cancel", (v) => ({ sec: () => avbryterKaster(v) })],
    ["hent i performance", (v) => ({ sec: UTFALL.ren, perf: () => kast(v) })],
    ["json i performance", (v) => ({ sec: UTFALL.ren, perf: () => jsonKaster(v) })],
  ]) {
    for (const v of [new Error("vaktpost"), new TypeError("x is not a function"), new RangeError("r")]) {
      n++;
      let kastet = null;
      try {
        await kjorMed(lag(v));
      } catch (e) {
        kastet = e;
      }
      sjekk("A6", kastet === v, `${id}: ventet at ${v.name} ble kastet videre, fikk ${kastet}`);
    }
  }
  // En kropp som ikke leses, slippes og ventes på, og en nettfeil eller frist derfra bytter ikke ut grunnen (E225).
  for (const v of [null, nettfeil(), frist()]) {
    n++;
    let sluppet = false;
    const cancel = async () => {
      await new Promise((videre) => setImmediate(videre));
      sluppet = true;
      if (v) throw v;
    };
    const ut = await kjorMed({ sec: () => ({ status: 401, body: { cancel } }) });
    sjekkKall("A6", ut);
    sjekk("A6", sluppet && ut.kode === 1 && IKKE_SVAR.exec(ut.linjer[0])?.[1] === "HTTP 401", `uferdig kropp, cancel ga ${v?.name ?? "ok"}: sluppet ${sluppet}: ${ut.linjer[0]}`);
  }
  // En allow-fil som finnes, men ikke kan leses, er ikke «ingen allow-fil».
  const rot = mappe("allow-mappe");
  mkdirSync(join(rot, ".guardrails-db-allow"));
  let kode = null;
  try {
    await kjorMed({ rot, sec: UTFALL.ren });
  } catch (e) {
    kode = e?.code;
  }
  sjekk("A6", kode === "EISDIR", `allow-fila er en mappe: ventet EISDIR, fikk ${kode}`);
  // Tekst fra API-et kommer på én linje, og et felt som ikke er tekst, skrives ikke.
  const ond = "::debug::a\n::error::b\r\n::warning::c\r::notice::d ##[error]e ###[add-mask]f";
  const ut = await kjorMed({ sec: () => json({ lints: [{ name: ond, level: "ERROR", detail: ond, remediation: ond }, { name: "n", level: "ERROR", detail: 5, title: ond, remediation: {} }, { name: ond, level: "INFO", title: ond }] }), perf: () => json({ lints: [{ name: ond, level: "INFO", detail: ond }] }) });
  sjekkKall("A6", ut);
  sjekk("A6", ut.kode === 1 && ut.linjer.filter((l) => l.startsWith("  ✗ ")).length === 2 && ut.linjer.filter((l) => l.startsWith("    → ")).length === 1, `bruddene: ${JSON.stringify(ut.linjer)}`);
  const kodeUt = await kjorMed({ sec: () => kast(nettfeil("X\n::error::y")) });
  sjekkKall("A6", kodeUt);
  sjekk("A6", IKKE_SVAR.exec(kodeUt.linjer[0])?.[1] === "network error", `en feilkode uten formen skrives ikke: ${kodeUt.linjer[0]}`);
  sjekk("A6", n === 18, `${n} tilfeller, ventet 18`);
  tall.A6 = `${n + 3} tilfeller`;
}

// ── A7: CLI-en ─────────────────────────────────────────────────────────────────
{
  const falsk = pathToFileURL(join(HER, "falsk-advisor-fetch.mjs")).href;
  let kjoringer = 0;
  const kjorCli = (skript, env, cwd, rot = ".") => {
    kjoringer++;
    try {
      return { kode: 0, ut: execFileSync(process.execPath, ["--import", falsk, skript, rot], { encoding: "utf8", cwd, env: { PATH: process.env.PATH, SUPABASE_PROJECT_REF: REF, SUPABASE_ACCESS_TOKEN: "tok", ...env } }) };
    } catch (e) {
      if (typeof e.status === "number") return { kode: e.status, ut: (e.stdout ?? "") + (e.stderr ?? "") };
      throw e;
    }
  };
  // Kallerens layout: begge filene under `.guardrails`, cwd er kallerens mappe, og argumentene er ordrett som i check.yml.
  const kaller = mappe("kaller");
  mkdirSync(join(kaller, ".guardrails"));
  for (const f of ["db-advisor.mjs", "db-advisor-lib.mjs"]) copyFileSync(join(HER, "..", f), join(kaller, ".guardrails", f));
  for (const [hvor, skript] of [["repoet", join(HER, "..", "db-advisor.mjs")], ["kallerens layout", ".guardrails/db-advisor.mjs"]]) {
    const gronn = kjorCli(skript, { ADVISOR_A7: "gronn" }, kaller);
    sjekk("A7", gronn.kode === 0 && gronn.ut.startsWith("[db-advisor] security: 1 row(s) read, 0 blocking, 0 allowed.\n") && gronn.ut.endsWith("[db-advisor] OK — no blocking security advisor findings.\n"), `${hvor}, grønn: exit ${gronn.kode}: ${gronn.ut}`);
    const rod = kjorCli(skript, { ADVISOR_A7: "rod" }, kaller);
    sjekk("A7", rod.kode === 1 && rod.ut.includes("  ✗ ERROR rls_disabled_in_public: d\n"), `${hvor}, rød: exit ${rod.kode}: ${rod.ut}`);
    const uten = kjorCli(skript, { SUPABASE_ACCESS_TOKEN: "" }, kaller);
    sjekk("A7", uten.kode === 1 && uten.ut.startsWith("::error title=Supabase DB advisor::SUPABASE_ACCESS_TOKEN is empty"), `${hvor}, uten token: exit ${uten.kode}: ${uten.ut}`);
  }
  // Argumentet er kallerens rot: allow-fila der leses.
  writeFileSync(join(kaller, ".guardrails-db-allow"), "k\n");
  const tillatt = kjorCli(".guardrails/db-advisor.mjs", { ADVISOR_A7: "rod" }, kaller);
  sjekk("A7", tillatt.kode === 0 && tillatt.ut.startsWith("[db-advisor] security: 1 row(s) read, 0 blocking, 1 allowed.\n"), `allow-fila: exit ${tillatt.kode}: ${tillatt.ut}`);
  // Roten er en annen mappe enn cwd: allow-fila i roten gjelder, ikke den i cwd.
  const annen = mappe("annen-rot", { ".guardrails-db-allow": "noe-annet\n" });
  const ikkeTillatt = kjorCli(".guardrails/db-advisor.mjs", { ADVISOR_A7: "rod" }, kaller, annen);
  sjekk("A7", ikkeTillatt.kode === 1 && ikkeTillatt.ut.startsWith("[db-advisor] security: 1 row(s) read, 1 blocking, 0 allowed.\n"), `annen rot: exit ${ikkeTillatt.kode}: ${ikkeTillatt.ut}`);
  const tillattRot = kjorCli(join(kaller, ".guardrails", "db-advisor.mjs"), { ADVISOR_A7: "rod" }, annen, kaller);
  sjekk("A7", tillattRot.kode === 0 && tillattRot.ut.startsWith("[db-advisor] security: 1 row(s) read, 0 blocking, 1 allowed.\n"), `annen cwd: exit ${tillattRot.kode}: ${tillattRot.ut}`);
  sjekk("A7", kjoringer === 9, `${kjoringer} kjøringer, ventet 9`);
  tall.A7 = `${kjoringer} kjøringer`;
}

// ── A8: ekte undici mot en lokal server ────────────────────────────────────────
// De falske nettfeilene i A3 er bare riktige så lenge ekte fetch feiler med de samme formene. Fasene kallet gikk gjennom, er
// låst, så en brutt forbindelse ikke kan stå for en avbrutt kropp. Navnet og årsakskoden skrives ut: CI kjører Node 20 (E230).
{
  const begynt = (status) => (req, res) => (res.writeHead(status, { "content-type": "application/json", "content-length": "100" }), void res.write('{"lints":['));
  // [serveren, fristen i ms, grunnen, antall forsøk, fasene i hvert forsøk]
  const FORMER = {
    brutt: [(req) => req.socket.destroy(), 5000, /^network error( \([A-Z0-9_]+\))?$/, 3, /^fetch kastet TypeError\/[A-Z0-9_]+$/],
    kropp: [(req, res) => (begynt(200)(req, res), setTimeout(() => res.destroy(), 50)), 5000, /^network error( \([A-Z0-9_]+\))?$/, 3, /^svar 200, json, json kastet TypeError\/[A-Z0-9_]+$/],
    frist: [() => {}, 300, /^no answer within 15 s$/, 3, /^fetch kastet TimeoutError$/],
    stanset: [begynt(200), 300, /^no answer within 15 s$/, 3, /^svar 200, json, json kastet TimeoutError$/],
    videre: [(req, res) => res.writeHead(302, { location: "/annet" }).end(), 5000, /^HTTP 302$/, 1, /^svar 302$/],
    uferdig: [begynt(401), 5000, /^HTTP 401$/, 1, /^svar 401$/],
  };
  const stier = [];
  const tjener = createServer((req, res) => {
    const navn = req.url.split("/").pop();
    stier.push(req.url);
    (FORMER[navn]?.[0] ?? (() => res.writeHead(404).end()))(req, res);
  });
  await new Promise((klar) => tjener.listen(0, "127.0.0.1", klar));
  const { port } = tjener.address();
  const ekteTimeout = AbortSignal.timeout.bind(AbortSignal);
  const vis = (e) => `${e?.name}${e?.cause?.code ? `/${e.cause.code}` : ""}`;
  const sett = [];
  for (const [navn, [, frist, grunn, forsok, fasene]] of Object.entries(FORMER)) {
    AbortSignal.timeout = () => ekteTimeout(frist);
    const faser = [];
    const hent = async (url, valg) => {
      const f = [];
      faser.push(f);
      const medSpor = async (kall) => {
        try {
          return await kall();
        } catch (e) {
          f.push(`${f.at(-1) === "json" ? "json" : "fetch"} kastet ${vis(e)}`);
          throw e;
        }
      };
      const res = await medSpor(() => fetch(`http://127.0.0.1:${port}/${navn}`, valg));
      f.push(`svar ${res.status}`);
      const json = res.json.bind(res);
      res.json = () => (f.push("json"), medSpor(json));
      return res;
    };
    const ut = await kjor({ env: { SUPABASE_ACCESS_TOKEN: "tok", SUPABASE_PROJECT_REF: REF }, rot: TOM, hent, vent: async () => {} });
    const m = IKKE_SVAR.exec(ut.linjer[0]);
    const spor = faser.map((f) => f.join(", "));
    sjekk("A8", ut.kode === 1 && grunn.test(m?.[1] ?? "") && m[2] === String(forsok), `${navn}: exit ${ut.kode}: ${ut.linjer[0]}`);
    sjekk("A8", spor.length === forsok && spor.every((s) => fasene.test(s)), `${navn}: fasene ${spor.join(" | ")}`);
    sett.push(`${navn} (${[...new Set(spor)].join(" | ")})`);
  }
  AbortSignal.timeout = ekteTimeout;
  // CLI-en mot en uferdig 401-kropp: kroppen slippes, så prosessen er ute lenge før fristen på 15 s (E225).
  stier.length = 0;
  const lokal = pathToFileURL(join(HER, "lokal-advisor-fetch.mjs")).href;
  const fra = performance.now();
  const ut = await new Promise((ferdig) => {
    execFile(process.execPath, ["--import", lokal, join(HER, "..", "db-advisor.mjs"), TOM], { encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, SUPABASE_PROJECT_REF: REF, SUPABASE_ACCESS_TOKEN: "tok", ADVISOR_A8_PORT: String(port) } }, (e, inn, feilut) => ferdig({ kode: e ? e.code : 0, ut: inn + feilut }));
  });
  const ms = performance.now() - fra;
  sjekk("A8-prosess", ut.kode === 1 && ut.ut.includes("gave no usable answer (HTTP 401, 1 attempt(s))") && stier.join() === "/uferdig", `exit ${ut.kode}, ${stier}: ${ut.ut}`);
  sjekk("A8-prosess", ms < 5000, `prosessen brukte ${Math.round(ms)} ms, ventet under 5000`);
  tjener.closeAllConnections();
  await new Promise((lukket) => tjener.close(lukket));
  tall.A8 = `${sett.length + 1} former på Node ${process.versions.node}: ${sett.join("; ")}`;
}

// ── A9: registreringen ─────────────────────────────────────────────────────────
{
  // Den samme påstanden står i de to andre testene, så hver av de tre fanger at en av de andre mangler (Codex r1, 20.12).
  const pakke = JSON.parse(readFileSync(join(HER, "..", "package.json"), "utf8"));
  sjekk("A9-registrering", pakke.scripts?.test === "node test/run.mjs && node test/basevakt.mjs && node test/db-advisor.mjs", `scripts.test er ${JSON.stringify(pakke.scripts?.test)}`);
}

rmSync(tmp, { recursive: true }); // bare mappa denne testen laget med mkdtemp, uten koblinger
tall.kall = kallTotalt;

if (feil.length) {
  console.error("✗ db-advisor-selvtesten FEILET:");
  for (const f of feil) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ db-advisor-selvtesten bestått: ${Object.entries(tall).map(([k, v]) => `${k} ${v}`).join("; ")}.`);
