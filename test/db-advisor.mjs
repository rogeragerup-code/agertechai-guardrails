#!/usr/bin/env node
/**
 * Selvtest for db-advisor.mjs (Fable 20.12.2026, E209–E211, E218–E220). Kjør: node test/db-advisor.mjs (eller npm test).
 *
 * A1 hver status 200–599 mot hver kropp. A2 genererte former av svaret med status 200: konvolutten, og lister med opptil to
 * rader over navn, nivå og cache_key, med og uten allow-fil. A3 alle rekker på tre utfall: antall forsøk og pausene. A4 token,
 * ref og hvem som startet kjøringen. A5 performance gjør aldri jobben rød. A6 uventede unntak, allow-fila og teksten på én
 * linje. A7 CLI-en som barneprosess mot et falskt API (test/falsk-advisor-fetch.mjs), også i kallerens layout. A8 ekte undici
 * mot en lokal server: brutt forbindelse, avbrutt kropp og frist.
 *
 * Fasiten er skrevet for seg og importerer ingenting fra skriptet. Hver generert kjøring krever sitt eksakte antall.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

/** Kjører med en falsk fetch. `sec(n)` gir svaret på security-forsøk n (fra 1), og `perf(n)` på performance. */
async function kjorMed({ env = {}, rot = TOM, sec, perf = perfTom }) {
  const kall = [];
  const pauser = [];
  const frister = [];
  const ekteTimeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => (frister.push(ms), new AbortController().signal);
  const hent = async (url, valg) => {
    kall.push({ url, metode: valg?.method ?? "GET", kropp: valg?.body ?? null, auth: valg?.headers?.Authorization, redirect: valg?.redirect, signal: valg?.signal instanceof AbortSignal });
    const n = kall.filter((k) => k.url === url).length;
    if (url === SEC) return sec(n);
    if (url === PERF) return perf(n);
    return json("ukjent adresse", 404);
  };
  const full = { SUPABASE_ACCESS_TOKEN: "tok", SUPABASE_PROJECT_REF: REF, GITHUB_ACTOR: "eier", ...env };
  for (const k of Object.keys(full)) if (full[k] === undefined) delete full[k];
  try {
    const ut = await kjor({ env: full, rot, hent, vent: async (ms) => void pauser.push(ms) });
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
  // Ingen linje fra API-et kan starte en egen arbeidsflytkommando: bare første linje kan begynne med «::».
  sjekk("A-kall", ut.linjer.every((l, i) => !/[\r\n]/.test(l) && (i === 0 || !l.trimStart().startsWith("::"))), `${id}: en linje har linjeskift eller kommando: ${JSON.stringify(ut.linjer)}`);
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
  const NOKLER = ["tillatt", "annen", 5, MANGLER];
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
    for (const [rot, tillatte] of [[TOM, []], [MED_ALLOW, ["tillatt"]]]) {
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
  sjekk("A2", n === 2006 && gronne === 124 && bareAllow === 24, `${n} / ${gronne} / ${bareAllow}, ventet 2006 / 124 / 24`);
  // Telleren i første linje er det E211 leser.
  const ut = await kjorMed({ rot: MED_ALLOW, sec: () => json({ lints: [gyldig, { name: "y", level: "ERROR", cache_key: "tillatt" }, { name: "z", level: "ERROR" }] }) });
  sjekkKall("A2", ut);
  sjekk("A2", ut.linjer[0] === "[db-advisor] security: 3 row(s) read, 1 blocking, 1 allowed.", `telleren: ${ut.linjer[0]}`);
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
  kropp: () => ({ status: 200, json: async () => kast(Object.assign(new TypeError("terminated"), { cause: new Error("other side closed") })) }),
  401: () => json("feil", 401),
  form: () => json({}),
  tekst: () => json("<html>"),
};
{
  const FORBIGAAENDE = ["502", "429", "nett", "frist", "kropp"];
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
  sjekk("A3", avvik === 0 && n === 1000 && gronne === 175, `${avvik} avvik av ${n}, ${gronne} grønne; ventet 0 av 1000 og 175`);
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
          if (!harRef) ventet = bruker ? [0, 0, "::warning title=Supabase DB advisor gate not wired::"] : [0, 0, "[db-advisor] skipped — no Supabase usage detected"];
          else if (harToken) ventet = [0, 2, "[db-advisor] security: 0 row(s) read, 0 blocking, 0 allowed."];
          else if (aktor === "dependabot[bot]") ventet = [0, 0, "[db-advisor] skipped — Dependabot started this run"];
          else ventet = [1, 0, "::error title=Supabase DB advisor::SUPABASE_ACCESS_TOKEN is empty, so the database was not checked, and this check is red (fail closed)."];
          if (ventet[2].includes("Dependabot started")) hoppet++;
          const tokenNevnt = harRef || !bruker || ut.linjer[0].includes("`SUPABASE_ACCESS_TOKEN` repo secret") === !harToken;
          if (!(ut.kode === ventet[0] && ut.kall.length === ventet[1] && ut.linjer[0].startsWith(ventet[2]) && tokenNevnt) && avvik++ < 5) {
            feil.push(`A4: ${JSON.stringify({ token, ref, aktor, bruker })}: exit ${ut.kode}, ${ut.kall.length} kall: ${ut.linjer[0]}`);
          }
        }
      }
    }
  }
  sjekk("A4", avvik === 0 && n === 1680 && hoppet === 64, `${avvik} avvik av ${n}, ${hoppet} hoppet over; ventet 0 av 1680 og 64`);
  tall.A4 = `${n} tilfeller`;
}

// ── A5: performance gjør aldri jobben rød, og prøves én gang ───────────────────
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
  sjekk("A5", n === 22, `${n} tilfeller, ventet 22`);
  tall.A5 = `${n + 1} tilfeller`;
}

// ── A6: unntak, allow-fila og teksten ──────────────────────────────────────────
{
  // Et unntak som ikke er navngitt, kastes videre med samme identitet, også en TypeError uten `cause` (en feil i koden).
  for (const [id, lag] of [
    ["hent", (v) => ({ sec: () => kast(v) })],
    ["json", (v) => ({ sec: () => ({ status: 200, json: async () => kast(v) }) })],
  ]) {
    for (const v of [new Error("vaktpost"), new TypeError("x is not a function"), new RangeError("r")]) {
      let kastet = null;
      try {
        await kjorMed(lag(v));
      } catch (e) {
        kastet = e;
      }
      sjekk("A6", kastet === v, `${id}: ventet at ${v.name} ble kastet videre, fikk ${kastet}`);
    }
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
  const ond = "a\n::error::b\r\n::warning::c\r::notice::d";
  const ut = await kjorMed({ sec: () => json({ lints: [{ name: ond, level: "ERROR", detail: ond, remediation: ond }, { name: "n", level: "ERROR", detail: 5, title: ond, remediation: {} }, { name: ond, level: "INFO", title: ond }] }), perf: () => json({ lints: [{ name: ond, level: "INFO", detail: ond }] }) });
  sjekkKall("A6", ut);
  sjekk("A6", ut.kode === 1 && ut.linjer.filter((l) => l.startsWith("  ✗ ")).length === 2 && ut.linjer.filter((l) => l.startsWith("      ")).length === 1, `bruddene: ${JSON.stringify(ut.linjer)}`);
  const kodeUt = await kjorMed({ sec: () => kast(nettfeil("X\n::error::y")) });
  sjekkKall("A6", kodeUt);
  sjekk("A6", IKKE_SVAR.exec(kodeUt.linjer[0])?.[1] === "network error", `en feilkode uten formen skrives ikke: ${kodeUt.linjer[0]}`);
  tall.A6 = "10 tilfeller";
}

// ── A7: CLI-en ─────────────────────────────────────────────────────────────────
{
  const falsk = pathToFileURL(join(HER, "falsk-advisor-fetch.mjs")).href;
  const kjorCli = (skript, env, cwd) => {
    try {
      return { kode: 0, ut: execFileSync(process.execPath, ["--import", falsk, skript, "."], { encoding: "utf8", cwd, env: { PATH: process.env.PATH, SUPABASE_PROJECT_REF: REF, SUPABASE_ACCESS_TOKEN: "tok", ...env } }) };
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
  tall.A7 = "7 kjøringer";
}

// ── A8: ekte undici mot en lokal server ────────────────────────────────────────
// De falske nettfeilene i A3 er bare riktige så lenge ekte fetch feiler med de samme formene.
{
  const FORMER = {
    brutt: [(req) => req.socket.destroy(), "network error"],
    kropp: [(req, res) => { res.writeHead(200, { "content-length": "100" }); res.write('{"lints":['); setTimeout(() => res.destroy(), 20); }, "network error"],
    frist: [() => {}, "no answer within 15 s"],
    videre: [(req, res) => res.writeHead(302, { location: "/annet" }).end(), "HTTP 302"],
  };
  const tjener = createServer((req, res) => (FORMER[req.url.slice(1)]?.[0] ?? (() => res.writeHead(404).end()))(req, res));
  await new Promise((klar) => tjener.listen(0, "127.0.0.1", klar));
  const { port } = tjener.address();
  const ekteTimeout = AbortSignal.timeout.bind(AbortSignal);
  for (const [navn, [, grunn]] of Object.entries(FORMER)) {
    AbortSignal.timeout = () => ekteTimeout(navn === "frist" ? 100 : 5000);
    const pauser = [];
    const ut = await kjor({ env: { SUPABASE_ACCESS_TOKEN: "tok", SUPABASE_PROJECT_REF: REF }, rot: TOM, hent: (url, valg) => fetch(`http://127.0.0.1:${port}/${navn}`, valg), vent: async (ms) => void pauser.push(ms) });
    const sett = IKKE_SVAR.exec(ut.linjer[0]);
    const forsok = navn === "videre" ? "1" : "3";
    sjekk("A8", ut.kode === 1 && sett?.[1].startsWith(grunn) && sett[2] === forsok, `${navn}: exit ${ut.kode}: ${ut.linjer[0]}`);
  }
  AbortSignal.timeout = ekteTimeout;
  tjener.closeAllConnections();
  await new Promise((lukket) => tjener.close(lukket));
  tall.A8 = `${Object.keys(FORMER).length} former`;
}

rmSync(tmp, { recursive: true }); // bare mappa denne testen laget med mkdtemp, uten koblinger
tall.kall = kallTotalt;

if (feil.length) {
  console.error("✗ db-advisor-selvtesten FEILET:");
  for (const f of feil) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ db-advisor-selvtesten bestått: ${Object.entries(tall).map(([k, v]) => `${k} ${v}`).join("; ")}.`);
