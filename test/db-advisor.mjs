#!/usr/bin/env node
/**
 * Selvtest for db-advisor.mjs (Fable 20.12.2026, E209–E211, E218–E220, E232–E236). Kjør: node test/db-advisor.mjs (eller npm
 * test).
 *
 * A1 hver status 200–599 mot hver kropp. A2 genererte former av svaret med status 200: konvolutten, hver radform over navn,
 * nivå og cache_key alene, som nummer én og to av to og som nummer tre av tre, med og uten allow-fil, og det avgjørende i en
 * liste på 250. A3 alle rekker på tre utfall: antall forsøk, grunnen og pausene. A4 token, ref, svaret fra API-et og hvem som
 * startet kjøringen. A5 hvert utfall i performance mot fire rekker i security, og hele utskriften av ett blandet svar, rød og
 * grønn. A6 uventede unntak fra hvert sted i begge deler, kroppen som slippes, lesefeil, allow-fila, og teksten på én linje.
 * A7 CLI-en som barneprosess mot et falskt API (test/falsk-advisor-fetch.mjs), også i kallerens layout og med andre røtter enn
 * cwd. A8 ekte undici mot en lokal server, med fasene kallet gikk gjennom, og CLI-en mot en uferdig 401-kropp
 * (test/lokal-advisor-fetch.mjs). A9 registreringen.
 *
 * Fasiten er skrevet for seg og importerer ingenting fra skriptet. Hver generert kjøring krever sitt eksakte antall, og hver
 * dom er nøyaktig 0 eller 1: `undefined` fra en rød gren var grønt i prosessen (Codex r2 på G, 20.12).
 */
import { execFile, execFileSync } from "node:child_process";
import fs, { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bevist } from "../bevis.mjs";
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
  AbortSignal.timeout = (ms) => {
    const { signal } = new AbortController();
    frister.push({ ms, signal });
    return signal;
  };
  const hent = async (url, valg) => {
    kall.push({ url, metode: valg?.method === undefined ? "GET" : valg.method, kropp: valg?.body ?? null, auth: valg?.headers?.Authorization, redirect: valg?.redirect, signal: valg?.signal });
    const n = kall.filter((k) => k.url === url).length;
    if (url === SEC) return sec(n);
    if (url === PERF) return perf(n);
    return json("ukjent adresse", 404);
  };
  const full = { SUPABASE_ACCESS_TOKEN: "tok", SUPABASE_PROJECT_REF: REF, GITHUB_ACTOR: "eier", ...env };
  for (const k of Object.keys(full)) if (full[k] === undefined) delete full[k];
  try {
    const ut = await kjor({ env: full, rot, hent, vent: "vent" in resten ? resten.vent : async (ms) => void pauser.push(ms) });
    // Hvert grønne utfall har sitt navn, og et rødt har ikke noe: inngangen beviser navnet. Første linje sier hvilket det er, og den
    // dømmes mot inngangen i A1–A7.
    const [, ventet] = ut.kode === 0 ? DOM.find(([start]) => ut.linjer[0].startsWith(start)) ?? [] : [];
    sjekk("A-dom", ut.dom === ventet && (ut.kode === 0) === (ventet !== undefined), `exit ${ut.kode} har navnet ${JSON.stringify(ut.dom)}, ventet ${JSON.stringify(ventet)}: ${ut.linjer[0]}`);
    if (ut.dom !== undefined) domNavn.add(ut.dom);
    return { ...ut, kall, pauser, frister, nSec: kall.filter((k) => k.url === SEC).length, nPerf: kall.filter((k) => k.url === PERF).length };
  } finally {
    AbortSignal.timeout = ekteTimeout;
  }
}
const DOM = [
  ["[db-advisor] security: ", "judged"],
  ["[db-advisor] skipped — Dependabot started this run", "Dependabot"],
  ["[db-advisor] skipped — no Supabase usage detected", "no Supabase"],
  ["::warning title=Supabase DB advisor gate not wired::", "not wired"],
];
const domNavn = new Set();
// Hvert kall i hele testen: GET uten kropp, tokenet som Bearer, `redirect: "manual"`, og signalet fra en frist på 15 s.
let kallTotalt = 0;
function sjekkKall(id, ut) {
  kallTotalt += ut.kall.length;
  sjekk("A-kall", ut.kall.every((k) => k.metode === "GET" && k.kropp === null && k.auth === "Bearer tok" && k.redirect === "manual"), `${id}: ${JSON.stringify(ut.kall)}`);
  sjekk("A-kall", ut.frister.length === ut.kall.length && ut.frister.every(({ ms, signal }, i) => ms === 15000 && ut.kall[i].signal === signal), `${id}: frister ${ut.frister.map((f) => f.ms).join(", ")}, eller kallet fikk et annet signal`);
  // Ingen tekst fra API-et blir en arbeidsflytkommando (E231). Runneren leser to former: «::» først i linja etter trim, som
  // bare den første linja kan ha, med en av våre to faste forstavelser, og «##[» hvor som helst. Bundet til utskriften, ikke
  // til stedene som skriver.
  sjekk("A-kall", ut.linjer.every((l, i) => !/[\r\n]/.test(l) && !l.includes("##[") && (!l.trimStart().startsWith("::") || (i === 0 && /^::(error title=Supabase DB advisor|warning title=Supabase DB advisor gate not wired)::/.test(l)))), `${id}: en linje har linjeskift eller en kommando: ${JSON.stringify(ut.linjer)}`);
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
  // Tallet 5 er ikke teksten «5», som står i allow-fila, og en kommentarlinje eller en tom linje der tillater ingenting.
  const NOKLER = ["tillatt", "annen", 5, "5", "# kommentar", "", MANGLER];
  const rader = [];
  for (const name of NAVN) for (const level of NIVA) for (const cache_key of NOKLER) {
    rader.push(Object.fromEntries(Object.entries({ name, level, cache_key, detail: "d" }).filter(([, v]) => v !== MANGLER)));
  }
  const IKKE_RADER = [null, "rad", 5, [], [{ name: "x", level: "INFO" }]];
  const gyldig = { name: "x", level: "INFO", cache_key: "annen" };
  const KONVOLUTTER = [null, [], [gyldig], "lints", 5, true, {}, { lints: null }, { lints: {} }, { lints: { 0: gyldig, length: 1 } }, { lints: "x" }, { result: { lints: [] } }, { result: { lints: [gyldig] } }, { Lints: [] }, { lints: [] }, { lints: [gyldig], result: 5 }];
  const alle = [...rader, ...IKKE_RADER];
  const kropper = [...KONVOLUTTER, ...alle.map((r) => ({ lints: [r] })), ...alle.flatMap((r) => [{ lints: [gyldig, r] }, { lints: [r, gyldig] }, { lints: [gyldig, gyldig, r] }])];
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
      if (ut.kode !== (ventet ? 0 : 1) || ut.nSec !== 1 || ut.pauser.length !== 0) if (avvik++ < 5) feil.push(`A2: ${JSON.stringify(kropp)} (allow: ${tillatte}): ventet ${ventet}, fikk exit ${ut.kode}: ${ut.linjer[0]}`);
      if (ut.kode === 0) gronne++;
    }
    if (dommer[1] && !dommer[0]) bareAllow++;
  }
  sjekk("A2", avvik === 0, `${avvik} av ${n} avvik fra fasiten`);
  sjekk("A2", n === 4608 && gronne === 292 && bareAllow === 64, `${n} / ${gronne} / ${bareAllow}, ventet 4608 / 292 / 64`);
  // Hver rad leses, uansett hvor i lista den står.
  for (const [hva, rad] of [["uten nivå", { name: "x" }], ["ikke vurdert", { name: "advisor_check_unavailable", level: "INFO" }], ["brudd", { name: "x", level: "ERROR" }], ["kontroll", gyldig]]) {
    for (const plass of [0, 124, 249]) {
      const ut = await kjorMed({ sec: () => json({ lints: Array.from({ length: 250 }, (_, i) => (i === plass ? rad : gyldig)) }) });
      sjekkKall("A2", ut);
      sjekk("A2", ut.kode === (hva === "kontroll" ? 0 : 1), `250 rader, ${hva} på plass ${plass}: exit ${ut.kode}: ${ut.linjer[0]}`);
    }
  }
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
const avbrutt = () => new DOMException("This operation was aborted", "AbortError");
const kast = (e) => { throw e; };
const UTFALL = {
  ren: () => json({ lints: [] }),
  brudd: () => json({ lints: [{ name: "x", level: "ERROR" }] }),
  502: () => json("feil", 502),
  429: () => json("feil", 429),
  nett: () => kast(nettfeil()),
  frist: () => kast(frist()),
  avbrutt: () => kast(avbrutt()),
  fristnavn: () => kast(Object.assign(new Error("x"), { name: "TimeoutError" })), // navnet avgjør, ikke klassen (E228)
  kropp: () => ({ status: 200, json: async () => kast(Object.assign(new TypeError("terminated"), { cause: new Error("other side closed") })) }),
  401: () => json("feil", 401),
  form: () => json({}),
  tekst: () => json("<html>"),
};
// Grunnen hvert utfall uten svar skal gi, i begge deler.
const GRUNN = {
  502: "HTTP 502",
  429: "HTTP 429",
  nett: "network error (ECONNRESET)",
  frist: "no answer within 15 s",
  avbrutt: "no answer within 15 s",
  fristnavn: "no answer within 15 s",
  kropp: "network error",
  401: "HTTP 401",
  form: "the answer has no list under `lints`",
  tekst: "the answer is not JSON",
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
    const sist = rekke[siste - 1];
    const grunn = GRUNN[sist] === undefined ? !IKKE_SVAR.test(ut.linjer[0]) : IKKE_SVAR.exec(ut.linjer[0])?.slice(1, 3).join() === `${GRUNN[sist]},${siste}`;
    if (ut.kode !== (sist === "ren" ? 0 : 1) || !grunn || ut.nSec !== siste || ut.pauser.join() !== [2000, 5000].slice(0, siste - 1).join()) {
      if (avvik++ < 5) feil.push(`A3: ${rekke}: exit ${ut.kode}, ${ut.nSec} kall, pauser ${ut.pauser}: ${ut.linjer[0]}`);
    }
    if (ut.kode === 0) gronne++;
  }
  sjekk("A3", avvik === 0 && n === 1728 && gronne === 277, `${avvik} avvik av ${n}, ${gronne} grønne; ventet 0 av 1728 og 277`);
  // Pausen er ventet på: testen slipper den selv, og til da kommer det ikke noe nytt kall. Det gjelder den innsatte pausen og
  // standardpausen, der tidsuret holder på tilbakekallet til testen slipper det (Codex r2 på G, 20.12).
  const tikk = () => new Promise((videre) => setImmediate(videre));
  const ekteTidsur = globalThis.setTimeout;
  for (const standardpause of [false, true]) {
    for (const [rekke, ventet] of [
      [["502", "ren"], "security, pause 2000, sluppet, security, performance"],
      [["502", "nett", "ren"], "security, pause 2000, sluppet, security, pause 5000, sluppet, security, performance"],
    ]) {
      const hendt = [];
      const slipp = [];
      const hold = (videre, ms) => (hendt.push(`pause ${ms}`), slipp.push(() => (hendt.push("sluppet"), videre())));
      let ferdig = false;
      if (standardpause) globalThis.setTimeout = hold;
      try {
        const lopet = kjorMed({
          sec: (i) => (hendt.push("security"), UTFALL[rekke[i - 1]]()),
          perf: () => (hendt.push("performance"), perfTom()),
          vent: standardpause ? undefined : (ms) => new Promise((videre) => hold(videre, ms)),
        }).finally(() => (ferdig = true));
        for (let i = 1; i <= 200 && !ferdig; i++) {
          await tikk();
          if (i % 20 === 0) slipp.shift()?.();
        }
        sjekk("A3-pause", ferdig && hendt.join(", ") === ventet, `${standardpause ? "standardpausen" : "innsatt pause"}, ${rekke}: ${ferdig ? "" : "ikke ferdig, "}${hendt.join(", ")}`);
        if (ferdig) sjekkKall("A3", await lopet);
      } finally {
        globalThis.setTimeout = ekteTidsur;
      }
    }
  }
  tall.A3 = `${n} rekker, ${gronne} grønne`;
}

// ── A4: token, ref, svaret fra API-et og hvem som startet kjøringen ────────────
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
        for (const [rot, bruker] of ROTTER) for (const api of ["ren", "401"]) {
          n++;
          const ut = await kjorMed({ env: { SUPABASE_ACCESS_TOKEN: token, SUPABASE_PROJECT_REF: ref, GITHUB_ACTOR: aktor }, rot, sec: UTFALL[api] });
          sjekkKall("A4", ut);
          const harToken = token !== undefined && token.includes("tok");
          const harRef = ref !== undefined && ref.includes(REF);
          let ventet;
          // [exit, kall, linjer, starten på første linje]
          if (!harRef) ventet = bruker ? [0, 0, 2, "::warning title=Supabase DB advisor gate not wired::"] : [0, 0, 1, "[db-advisor] skipped — no Supabase usage detected"];
          else if (harToken && api === "401") ventet = [1, 1, 2, "::error title=Supabase DB advisor::The Supabase Security Advisor gave no usable answer (HTTP 401, 1 attempt(s)), "];
          else if (harToken) ventet = [0, 2, 3, "[db-advisor] security: 0 row(s) read, 0 blocking, 0 allowed."];
          else if (aktor === "dependabot[bot]") ventet = [0, 0, 1, "[db-advisor] skipped — Dependabot started this run"];
          else ventet = [1, 0, 2, "::error title=Supabase DB advisor::SUPABASE_ACCESS_TOKEN is empty, so the database was not checked, and this check is red (fail closed)."];
          if (ventet[3].includes("Dependabot started")) hoppet++;
          const tokenNevnt = harRef || !bruker || ut.linjer[0].includes("`SUPABASE_ACCESS_TOKEN` repo secret") === !harToken;
          if (!(ut.kode === ventet[0] && ut.kall.length === ventet[1] && ut.linjer.length === ventet[2] && ut.linjer[0].startsWith(ventet[3]) && tokenNevnt) && avvik++ < 5) {
            feil.push(`A4: ${JSON.stringify({ token, ref, aktor, bruker, api })}: exit ${ut.kode}, ${ut.kall.length} kall, ${ut.linjer.length} linjer: ${ut.linjer[0]}`);
          }
        }
      }
    }
  }
  sjekk("A4", avvik === 0 && n === 4200 && hoppet === 160, `${avvik} avvik av ${n}, ${hoppet} hoppet over; ventet 0 av 4200 og 160`);
  // Roten er en fil: da feiler begge lesingene (ENOTDIR på Linux), og uten ref er det fortsatt bare «vet ikke».
  const filrot = await kjorMed({ env: { SUPABASE_PROJECT_REF: "" }, rot: join(mappe("filrot", { f: "x" }), "f"), sec: UTFALL.ren });
  sjekk("A4", filrot.kode === 0 && filrot.kall.length === 0 && filrot.linjer[0].startsWith("[db-advisor] skipped — no Supabase usage detected"), `roten er en fil: exit ${filrot.kode}: ${filrot.linjer[0]}`);
  tall.A4 = `${n + 1} tilfeller`;
}

// ── A5: performance gjør ikke jobben rød, og prøves én gang ────────────────────
{
  const PERFUTFALL = { ...UTFALL, ikkeVurdert: () => json({ lints: [{ name: "advisor_check_unavailable", level: "ERROR" }] }) };
  const PERFGRUNN = { ...GRUNN, ikkeVurdert: "Supabase answered `advisor_check_unavailable`" };
  let n = 0;
  for (const [navn, perf] of Object.entries(PERFUTFALL)) {
    for (const rekke of [["ren"], ["brudd"], ["502", "ren"], ["502", "brudd"]]) {
      n++;
      const ut = await kjorMed({ sec: (i) => UTFALL[rekke[i - 1]](), perf });
      sjekkKall("A5", ut);
      const brudd = rekke.at(-1) === "brudd";
      sjekk("A5", ut.kode === (brudd ? 1 : 0) && ut.nSec === rekke.length && ut.nPerf === 1 && ut.pauser.length === rekke.length - 1, `${rekke}/${navn}: exit ${ut.kode}, ${ut.nSec} og ${ut.nPerf} kall`);
      sjekk("A5", ut.linjer.includes("[db-advisor] 1 BLOCKING security finding(s):") === brudd, `${rekke}/${navn}: ${ut.linjer.join(" | ")}`);
      const ikke = ut.linjer.filter((l) => l.startsWith("[db-advisor] performance: not assessed ("));
      const ventet = PERFGRUNN[navn] === undefined ? [] : [`[db-advisor] performance: not assessed (${PERFGRUNN[navn]}) — advisory lane, not blocking.`];
      sjekk("A5", ikke.join() === ventet.join(), `${rekke}/${navn}: ${ut.linjer.join(" | ")}`);
    }
  }
  // Er security ikke vurdert, er dommen klar, og performance hentes ikke.
  const ut = await kjorMed({ sec: UTFALL[401] });
  sjekkKall("A5", ut);
  sjekk("A5", ut.kode === 1 && ut.nPerf === 0, `performance hentet etter 401: ${ut.nPerf}`);
  sjekk("A5", n === 52, `${n} tilfeller, ventet 52`);
  // Hele utskriften av ett blandet svar, med og uten de blokkerende radene: synlige, tillatte og blokkerende rader i begge
  // deler, en rad med bare `title`, en `detail` som ikke er tekst, og en synlig ERROR i performance som ikke teller i dommen.
  const BLOKKERER = [
    { name: "rls_disabled_in_public", level: "ERROR", detail: "tabell a", remediation: "::warning::les mer ##[error]x", cache_key: "a" },
    { name: "rls_policy_always_true", level: "WARN", title: "bare tittel" },
  ];
  const RESTEN = [
    { name: "rls_enabled_no_policy", level: "INFO", detail: "tabell b", title: "ikke denne", cache_key: "b" },
    { name: "security_definer_view", level: "ERROR", detail: "tillatt rad", cache_key: "tillatt" },
    { name: "extension_in_public", level: "WARN", detail: 5, title: "tittel c" },
  ];
  const perf = () => json({ lints: [
    { name: "unindexed_foreign_keys", level: "INFO", detail: "fk d", cache_key: "d" },
    { name: "unused_index", level: "INFO", detail: "tillatt rad", cache_key: "5" },
    { name: "auth_rls_initplan", level: "ERROR", title: "bare tittel e" },
    { name: "duplicate_index", level: "WARN", detail: {}, title: "tittel f" },
  ] });
  const MIDTEN = [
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
  ];
  for (const [hva, lints, kode, ventet] of [
    ["rød", [BLOKKERER[0], RESTEN[0], BLOKKERER[1], RESTEN[1], RESTEN[2]], 1, [
      "[db-advisor] security: 5 row(s) read, 2 blocking, 1 allowed.",
      ...MIDTEN,
      "[db-advisor] 2 BLOCKING security finding(s):",
      "  ✗ ERROR rls_disabled_in_public: tabell a",
      "    → ::warning::les mer # #[error]x",
      "  ✗ WARN rls_policy_always_true: bare tittel",
      "",
      "Fix these, or — if verified safe — add the finding's cache_key to .guardrails-db-allow.",
    ]],
    ["grønn", RESTEN, 0, [
      "[db-advisor] security: 3 row(s) read, 0 blocking, 1 allowed.",
      ...MIDTEN,
      "[db-advisor] OK — no blocking security advisor findings.",
    ]],
  ]) {
    const blandet = await kjorMed({ rot: MED_ALLOW, sec: () => json({ lints }), perf });
    sjekkKall("A5", blandet);
    const ulik = ventet.findIndex((l, i) => l !== blandet.linjer[i]);
    sjekk("A5-utskrift", blandet.kode === kode && blandet.linjer.length === ventet.length && ulik === -1, `${hva}: exit ${blandet.kode}, ${blandet.linjer.length} linjer, linje ${ulik + 1}: ${JSON.stringify(blandet.linjer[ulik])}`);
  }
  tall.A5 = `${n + 3} tilfeller`;
}

// ── A6: unntak, allow-fila og teksten ──────────────────────────────────────────
{
  // Et unntak som ikke er navngitt, kastes videre med samme identitet, fra hvert sted i begge deler: også en TypeError uten
  // `cause` (en feil i koden), og en SyntaxError fra et annet sted enn json() (E232). Fra json() er den «ikke JSON» (A3, A5).
  let n = 0;
  const STEDER = {
    fetch: (v) => kast(v),
    json: (v) => ({ status: 200, json: async () => kast(v) }),
    "cancel på 401": (v) => ({ status: 401, body: { cancel: async () => kast(v) } }),
    "cancel på 503": (v) => ({ status: 503, body: { cancel: async () => kast(v) } }),
  };
  const fra = (del, gi, resten = {}) => ({ ...(del === "security" ? { sec: gi } : { sec: UTFALL.ren, perf: gi }), ...resten });
  for (const [sted, gi] of Object.entries(STEDER)) for (const del of ["security", "performance"]) {
    for (const v of [new Error("vaktpost"), new TypeError("x is not a function"), new RangeError("r"), new SyntaxError("s")]) {
      if (sted === "json" && v instanceof SyntaxError) continue;
      n++;
      let kastet = null;
      try {
        await kjorMed(fra(del, () => gi(v)));
      } catch (e) {
        kastet = e;
      }
      sjekk("A6", kastet === v, `${sted} i ${del}: ventet at ${v.name} ble kastet videre, fikk ${kastet}`);
    }
  }
  // En kropp som ikke leses, slippes, og den er sluppet før neste forsøk og før svaret. En nettfeil eller frist derfra bytter
  // ikke ut grunnen (E225).
  for (const del of ["security", "performance"]) for (const status of [401, 503]) for (const v of [null, nettfeil(), frist(), avbrutt()]) {
    n++;
    const hendt = [];
    const cancel = async () => {
      await new Promise((videre) => setImmediate(videre));
      hendt.push("sluppet");
      if (v) throw v;
    };
    let ut;
    try {
      ut = await kjorMed(fra(del, () => (hendt.push("kall"), { status, body: { cancel } }), { vent: async () => void hendt.push("pause") }));
    } catch (e) {
      feil.push(`A6: uferdig ${status} i ${del}, cancel ga ${v?.name ?? "ok"}: kastet ${e?.name}: ${e?.message}`);
      continue;
    }
    hendt.push("svar");
    sjekkKall("A6", ut);
    const forsok = del === "security" && status === 503 ? 3 : 1;
    const ventet = [...Array(forsok - 1).fill("kall, sluppet, pause"), "kall, sluppet, svar"].join(", ");
    const grunn = del === "security" ? IKKE_SVAR.exec(ut.linjer[0])?.[1] : /^\[db-advisor\] performance: not assessed \((.+)\) — advisory lane/m.exec(ut.linjer.join("\n"))?.[1];
    sjekk("A6", hendt.join(", ") === ventet && grunn === `HTTP ${status}` && ut.kode === (del === "security" ? 1 : 0), `uferdig ${status} i ${del}, cancel ga ${v?.name ?? "ok"}: ${hendt.join(", ")}; ${grunn}, exit ${ut.kode}`);
  }
  // E234: en lesefeil er en ren Error med `code` og `syscall` som tekst. Alt annet kastes videre fra begge lesingene.
  const BEGGE = { code: "EINVAL", syscall: "read" };
  for (const [funksjon, sti] of [["readFileSync", "/package.json"], ["statSync", "/supabase"]]) {
    for (const [e, felt, svelges] of [
      [new Error("a"), BEGGE, true],
      [new Error("b"), { code: "EINVAL" }, false],
      [new Error("c"), { syscall: "read" }, false],
      [new Error("d"), { ...BEGGE, code: 5 }, false],
      [new Error("e"), { ...BEGGE, syscall: 5 }, false],
      [new TypeError("f"), BEGGE, false],
      [new RangeError("g"), BEGGE, false],
      [new SyntaxError("h"), BEGGE, false],
      [new SyntaxError("i"), {}, false],
    ]) {
      n++;
      Object.assign(e, felt);
      const ekte = fs[funksjon];
      fs[funksjon] = (s, ...resten) => (String(s).endsWith(sti) ? kast(e) : ekte(s, ...resten));
      syncBuiltinESMExports();
      let kastet = null;
      let ut = null;
      try {
        ut = await kjorMed({ env: { SUPABASE_PROJECT_REF: "" }, sec: UTFALL.ren });
      } catch (x) {
        kastet = x;
      } finally {
        fs[funksjon] = ekte;
        syncBuiltinESMExports();
      }
      sjekk("A6-lesefeil", svelges ? ut?.linjer[0].startsWith("[db-advisor] skipped — no Supabase usage detected") : kastet === e, `${funksjon} kastet ${e.name} med ${JSON.stringify(felt)}: ${kastet ? `kastet ${kastet}` : `exit ${ut?.kode}`}`);
    }
  }
  // Ekte fs gir den formen regelen bygger på, også på Node 20 i CI.
  const former = [TOM, join(TOM, "finnes-ikke")].map((sti) => {
    try {
      readFileSync(sti, "utf8");
      return "lest";
    } catch (e) {
      return `${e.code} ${typeof e.syscall} ${Object.getPrototypeOf(e) === Error.prototype ? "ren Error" : e.name}`;
    }
  });
  sjekk("A6-lesefeil", former.join() === "EISDIR string ren Error,ENOENT string ren Error", `ekte fs: ${former.join(", ")}`);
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
  sjekk("A6", n === 64, `${n} tilfeller, ventet 64`);
  tall.A6 = `${n + 4} tilfeller`;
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
  // Hele utskriften er låst, så et kall som bare er feil i CLI-en, også i performance, er rødt her.
  const linjer = (...l) => `${l.join("\n")}\n`;
  const PERFLINJER = ["", "[db-advisor] performance: 1 advisory finding(s) (not blocking — index/RLS hygiene):", "  · INFO unused_index: p", ""];
  const OK = "[db-advisor] OK — no blocking security advisor findings.";
  const GRONN = linjer("[db-advisor] security: 1 row(s) read, 0 blocking, 0 allowed.", "", "[db-advisor] security: 1 advisory finding(s) (not blocking — review per §1.6):", "  · INFO rls_enabled_no_policy: d", ...PERFLINJER, OK);
  const ROD = linjer("[db-advisor] security: 1 row(s) read, 1 blocking, 0 allowed.", ...PERFLINJER, "[db-advisor] 1 BLOCKING security finding(s):", "  ✗ ERROR rls_disabled_in_public: d", "", "Fix these, or — if verified safe — add the finding's cache_key to .guardrails-db-allow.");
  const TILLATT = linjer("[db-advisor] security: 1 row(s) read, 0 blocking, 1 allowed.", ...PERFLINJER, OK);
  // Kallerens layout: de tre filene under `.guardrails`, cwd er kallerens mappe, og argumentene er ordrett som i check.yml.
  const kaller = mappe("kaller");
  mkdirSync(join(kaller, ".guardrails"));
  for (const f of ["db-advisor.mjs", "db-advisor-lib.mjs", "bevis.mjs"]) copyFileSync(join(HER, "..", f), join(kaller, ".guardrails", f));
  for (const [hvor, skript] of [["repoet", join(HER, "..", "db-advisor.mjs")], ["kallerens layout", ".guardrails/db-advisor.mjs"]]) {
    const gronn = kjorCli(skript, { ADVISOR_A7: "gronn" }, kaller);
    sjekk("A7", gronn.kode === 0 && gronn.ut === GRONN, `${hvor}, grønn: exit ${gronn.kode}: ${gronn.ut}`);
    const rod = kjorCli(skript, { ADVISOR_A7: "rod" }, kaller);
    sjekk("A7", rod.kode === 1 && rod.ut === ROD, `${hvor}, rød: exit ${rod.kode}: ${rod.ut}`);
    // Et svar av en annen form: den ekte exit-koden fra prosessen, ikke bare teksten (Codex r2 på G, 20.12).
    const form = kjorCli(skript, { ADVISOR_A7: "form" }, kaller);
    sjekk("A7", form.kode === 1 && IKKE_SVAR.exec(form.ut)?.[1] === "a row has no `name`, or a `level` other than ERROR, WARN or INFO", `${hvor}, feil form: exit ${form.kode}: ${form.ut}`);
    const uten = kjorCli(skript, { SUPABASE_ACCESS_TOKEN: "" }, kaller);
    sjekk("A7", uten.kode === 1 && uten.ut.startsWith("::error title=Supabase DB advisor::SUPABASE_ACCESS_TOKEN is empty"), `${hvor}, uten token: exit ${uten.kode}: ${uten.ut}`);
  }
  // Argumentet er kallerens rot, og allow-fila der gjelder, ikke den i cwd. Roten er «.», en full sti og to relative stier.
  writeFileSync(join(kaller, ".guardrails-db-allow"), "k\n");
  mkdirSync(join(kaller, "under"));
  writeFileSync(join(kaller, "under", ".guardrails-db-allow"), "noe-annet\n");
  const annen = mappe("annen-rot", { ".guardrails-db-allow": "noe-annet\n" });
  const skript = join(kaller, ".guardrails", "db-advisor.mjs");
  for (const [hva, cwd, rot, kode, ventet] of [
    ["allow-fila i «.»", kaller, ".", 0, TILLATT],
    ["full sti, cwd har allow-fila", kaller, annen, 1, ROD],
    ["full sti, roten har allow-fila", annen, kaller, 0, TILLATT],
    ["relativ sti, cwd har allow-fila", kaller, "under", 1, ROD],
    ["relativ sti, roten har allow-fila", join(kaller, "under"), "..", 0, TILLATT],
  ]) {
    const ut = kjorCli(skript, { ADVISOR_A7: "rod" }, cwd, rot);
    sjekk("A7", ut.kode === kode && ut.ut === ventet, `${hva}: exit ${ut.kode}: ${ut.ut}`);
  }
  sjekk("A7", kjoringer === 13, `${kjoringer} kjøringer, ventet 13`);
  tall.A7 = `${kjoringer} kjøringer`;
}

// ── A8: ekte undici mot en lokal server ────────────────────────────────────────
// De falske nettfeilene i A3 er bare riktige så lenge ekte fetch feiler med de samme formene. Fasene kallet gikk gjennom, er
// låst, så en brutt forbindelse ikke kan stå for en avbrutt kropp. Navnet og årsakskoden skrives ut: CI kjører Node 20 (E230).
// Det som skal skje etter at json() er startet, utløses av testen når den er det, ikke av et tidsur ved siden av, og hver
// form har en vaktbikkje, så et kall uten frist gir et navngitt brudd og ikke en test som henger (Codex r2 på G, 20.12).
{
  const VAKTBIKKJE_MS = 20000;
  const innen = (lopet) => {
    let ur;
    const bikkja = new Promise((gitt) => (ur = setTimeout(() => gitt(null), VAKTBIKKJE_MS)));
    return Promise.race([lopet, bikkja]).finally(() => clearTimeout(ur));
  };
  const ekteTimeout = AbortSignal.timeout;
  const lagFrist = (ms) => ekteTimeout.call(AbortSignal, ms);
  const svarene = []; // serverens svar, så testen kan bryte det siste
  let styring = null; // bak signalet kallet fikk i «stanset»; testen avbryter det med grunnen fra en ekte frist
  const brytKroppen = () => svarene.at(-1).destroy();
  const avbrytMedEkteFrist = () => {
    const denne = styring;
    const signal = lagFrist(1);
    signal.addEventListener("abort", () => denne.abort(signal.reason), { once: true });
  };
  const begynt = (status) => (req, res) => (res.writeHead(status, { "content-type": "application/json", "content-length": "100" }), void res.write('{"lints":['));
  // [serveren, grunnen, antall forsøk, fasene i hvert forsøk, det testen gjør når json() er startet]
  const FORMER = {
    brutt: [(req) => req.socket.destroy(), /^network error( \([A-Z0-9_]+\))?$/, 3, /^fetch kastet TypeError\/[A-Z0-9_]+$/],
    kropp: [begynt(200), /^network error( \([A-Z0-9_]+\))?$/, 3, /^svar 200, json, json kastet TypeError\/[A-Z0-9_]+$/, brytKroppen],
    frist: [() => {}, /^no answer within 15 s$/, 3, /^fetch kastet TimeoutError$/],
    stanset: [begynt(200), /^no answer within 15 s$/, 3, /^svar 200, json, json kastet TimeoutError$/, avbrytMedEkteFrist],
    videre: [(req, res) => res.writeHead(302, { location: "/annet" }).end(), /^HTTP 302$/, 1, /^svar 302$/],
    uferdig: [begynt(401), /^HTTP 401$/, 1, /^svar 401$/],
  };
  const stier = [];
  const tjener = createServer((req, res) => {
    const navn = req.url.split("/").pop();
    stier.push(req.url);
    svarene.push(res);
    (FORMER[navn]?.[0] ?? (() => res.writeHead(404).end()))(req, res);
  });
  await new Promise((klar) => tjener.listen(0, "127.0.0.1", klar));
  try {
    const { port } = tjener.address();
    const vis = (e) => `${e?.name}${e?.cause?.code ? `/${e.cause.code}` : ""}`;
    const sett = [];
    for (const [navn, [, grunn, forsok, fasene, vedJson]] of Object.entries(FORMER)) {
      AbortSignal.timeout = (ms) => {
        if (navn === "frist") return lagFrist(300);
        if (navn !== "stanset") return lagFrist(ms);
        styring = new AbortController();
        return styring.signal;
      };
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
        res.json = () => {
          f.push("json");
          return medSpor(() => {
            const lopet = json();
            vedJson?.();
            return lopet;
          });
        };
        return res;
      };
      const ut = await innen(kjor({ env: { SUPABASE_ACCESS_TOKEN: "tok", SUPABASE_PROJECT_REF: REF }, rot: TOM, hent, vent: async () => {} }));
      const spor = faser.map((f) => f.join(", "));
      if (ut === null) {
        feil.push(`A8: ${navn}: ikke ferdig etter ${VAKTBIKKJE_MS} ms, fasene ${spor.join(" | ")}`);
        break; // serveren lukkes under
      }
      const m = IKKE_SVAR.exec(ut.linjer[0]);
      sjekk("A8", ut.kode === 1 && grunn.test(m?.[1] ?? "") && m[2] === String(forsok), `${navn}: exit ${ut.kode}: ${ut.linjer[0]}`);
      sjekk("A8", spor.length === forsok && spor.every((s) => fasene.test(s)), `${navn}: fasene ${spor.join(" | ")}`);
      sett.push(`${navn} (${[...new Set(spor)].join(" | ")})`);
    }
    AbortSignal.timeout = ekteTimeout;
    sjekk("A8", sett.length === 6, `${sett.length} former ble dømt, ventet 6`);
    // CLI-en mot en uferdig 401-kropp: kroppen slippes, så prosessen er ute før fristen på 15 s (E225). Grensen på 10 s er
    // romslig med vilje: den skiller bare de to.
    stier.length = 0;
    const lokal = pathToFileURL(join(HER, "lokal-advisor-fetch.mjs")).href;
    const fra = performance.now();
    const ut = await new Promise((ferdig) => {
      execFile(process.execPath, ["--import", lokal, join(HER, "..", "db-advisor.mjs"), TOM], { encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, SUPABASE_PROJECT_REF: REF, SUPABASE_ACCESS_TOKEN: "tok", ADVISOR_A8_PORT: String(port) } }, (e, inn, feilut) => ferdig({ kode: e ? e.code : 0, ut: inn + feilut }));
    });
    const ms = performance.now() - fra;
    sjekk("A8-prosess", ut.kode === 1 && ut.ut.includes("gave no usable answer (HTTP 401, 1 attempt(s))") && stier.join() === "/uferdig", `exit ${ut.kode}, ${stier}: ${ut.ut}`);
    sjekk("A8-prosess", ms < 10000, `prosessen brukte ${Math.round(ms)} ms, ventet under 10000`);
    tall.A8 = `${sett.length + 1} former på Node ${process.versions.node}: ${sett.join("; ")}`;
  } finally {
    AbortSignal.timeout = ekteTimeout;
    tjener.closeAllConnections();
    await new Promise((lukket) => tjener.close(lukket));
  }
}

// ── A9: registreringen ─────────────────────────────────────────────────────────
{
  // Den samme påstanden står i de to andre testene, så hver av de tre fanger at en av de andre mangler (Codex r1, 20.12).
  const pakke = JSON.parse(readFileSync(join(HER, "..", "package.json"), "utf8"));
  sjekk("A9-registrering", pakke.scripts?.test === "node test/run.mjs && node test/basevakt.mjs && node test/db-advisor.mjs && node test/bevis.mjs", `scripts.test er ${JSON.stringify(pakke.scripts?.test)}`);
  tall.A9 = "scripts.test";
}

sjekk("A-dom", domNavn.size === 4, `navnene på de grønne utfallene er ${[...domNavn].join(", ")}, ventet fire`);
rmSync(tmp, { recursive: true }); // bare mappa denne testen laget med mkdtemp, uten koblinger
tall.kall = kallTotalt;

if (feil.length) {
  console.error("✗ db-advisor-selvtesten FEILET:");
  // Høyst fem linjer per vakt. En feil i hvert kall gir tusenvis, og da kan resten av utskriften gå tapt når prosessen avslutter.
  const antall = {};
  for (const f of feil) {
    const id = f.slice(0, f.indexOf(":"));
    antall[id] = (antall[id] ?? 0) + 1;
    if (antall[id] <= 5) console.error(`  - ${f}`);
  }
  for (const [id, n] of Object.entries(antall)) if (n > 5) console.error(`  … og ${n - 5} til fra ${id}`);
  process.exit(1);
}
console.log(`✓ db-advisor-selvtesten bestått: ${Object.entries(tall).map(([k, v]) => `${k} ${v}`).join("; ")}.`);
bevist("test_db_advisor", Object.keys(tall), 10);
