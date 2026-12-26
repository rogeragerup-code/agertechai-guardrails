#!/usr/bin/env node
/**
 * Selvtest for basevakt.mjs. Kjør: node test/basevakt.mjs (eller npm test, som CI gjør)
 *
 * T1 invarianttest mot en egen fasit for regel V': genererte tidslinjer med opptil to aktivitetsoppføringer og to hendelser
 * på et bredt alfabet, og tre oppføringer med tre og fire hendelser på et lite alfabet (E18). T1-tid tidene fra E45 mot en
 * tabell, ikke Date.parse. T1-rader rader uten formen (E44). T2 E11′ (E66), ekte tekstendringer og hode nå, med `action` og
 * `changes` også utenfor de gyldige verdiene. Hver generert kjøring krever sitt eksakte antall (F11, Fable r7 E69).
 * T3 de fire målte tidslinjene (anonymisert, test/fixtures-basevakt, låst med sha256) er røde, og en kontroll laget her
 * (en ny push etter byttet) er grønn. T4 hele vakten med ekte Response-objekter og en falsk fetch: hendelsesnavnet, feltene i
 * PR-en, fork, radene, tabellen for tidslinjens Link (E64 og E233) med en form og en mutant per betingelse, aktiviteten på én
 * side (E65), det avgjørende på side 2 av 3, side 3 og side 50, tittel- og tekstendringer gjennom hele vakten, taket på sider,
 * tomme sider, feil lukker med grunnen ordrett, uventede unntak (også fra json()), PR-nummeret og grenen i URL-en, tokenet og
 * `redirect: "error"`. T4-rader hver rad på 1–5 fulle sider, og T4-rekker alle rekker av `last` mot en fasit for E233. T5
 * CLI-en som barneprosess, også mot et falskt API (test/falsk-fetch.mjs), i kallerens layout under `.guardrails` og gjennom en
 * lenket sti. T6 check.yml og T6-selftest selftest.yml og `scripts.test` er låst tekst (E50), T6-inngang inngangsfilene (E68),
 * og T6-kode at bare nøyaktig 0 med et navn på utfallet er grønt fra dem (E235).
 *
 * Testen holder sine egne konstanter (Fable r5, T1): API-adressen og den faste teksten står her, ikke importert fra vakten.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dom, kjor, tid } from "../basevakt-lib.mjs";
import { bevist } from "../bevis.mjs";

const HER = dirname(fileURLToPath(import.meta.url));
const API = "https://api.github.com";
const FAST_ROD =
  "Basen ble byttet etter siste push, så de påkrevde sjekkene kjørte mot den gamle basen. Push (eller Update branch) for å kjøre dem mot den nye.";
const FEIL_LUKKER = "Basevakten kunne ikke dømme PR-en, og da er den rød (feil lukker): ";
const feil = [];
const tall = {};
function sjekk(id, ok, tekst) {
  if (!ok) feil.push(`${id}: ${tekst}`);
}

// ── Fasiten, skrevet for seg (ingen import fra vakten) ─────────────────────────
const FASIT_UNNTAK = ["automatic_base_change_failed", "base_ref_force_pushed", "base_ref_deleted"];
// E45: fasiten for tid er en tabell over de gyldige strengene og tallene deres, ikke Date.parse.
const FASIT_TIDER = new Map([
  ["2020-01-01T00:00:00Z", 1577836800000],
  ["2024-02-29T12:00:00Z", 1709208000000],
  ["2026-01-01T00:00:01Z", 1767225601000],
  ["2026-01-01T00:00:02Z", 1767225602000],
  ["2026-01-01T00:00:03Z", 1767225603000],
  ["2030-01-01T00:00:00Z", 1893456000000],
]);
const fasitTid = (s) => (FASIT_TIDER.has(s) ? FASIT_TIDER.get(s) : NaN);
const erSha = (v) => typeof v === "string" && /^[0-9a-f]{40}$/.test(v);
// E11′ (Fable r7 E66), skrevet fra setningen og ikke fra vakten: har hendelsen `changes`, må verdien være et objekt (ikke
// null, ikke en liste); har objektet `base`, er det rødt. `action` leses ikke. `changes: undefined` betyr at nøkkelen mangler.
const changesFeil = (changes) => changes !== undefined && (changes === null || typeof changes !== "object" || Array.isArray(changes));
const changesBase = (changes) => changes !== undefined && !changesFeil(changes) && Object.keys(changes).includes("base");
function fasit({ changes, hodeSha, hodeNa, hodegren, aktivitet, tidslinje }) {
  if (changesFeil(changes) || changesBase(changes)) return false;
  if (hodeNa !== hodeSha) return false;
  const ref = `refs/heads/${hodegren}`;
  if (!aktivitet.every((a) => a !== null && typeof a === "object" && erSha(a.after) && a.ref === ref)) return false;
  if (!tidslinje.every((e) => e !== null && typeof e === "object" && typeof e.event === "string" && e.event.length > 0)) return false;
  const tider = aktivitet.filter((a) => a.after === hodeSha).map((a) => fasitTid(a.timestamp));
  if (tider.length === 0 || tider.some(Number.isNaN)) return false;
  const push = Math.min(...tider);
  return tidslinje.every((e) => {
    if (!(e.event.includes("base") && !FASIT_UNNTAK.includes(e.event))) return true;
    const t = fasitTid(e.created_at);
    return !Number.isNaN(t) && push > t;
  });
}

const H = "a".repeat(40);
const ANNEN = "b".repeat(40);
const GREN = "gren1";
const REF = `refs/heads/${GREN}`;
const T = ["2026-01-01T00:00:01Z", "2026-01-01T00:00:02Z", "2026-01-01T00:00:03Z", "ikke-en-tid"];
const NAVN = ["base_ref_changed", "automatic_base_change_succeeded", "base_xyz", "xbasex", "endbase", "base", ...FASIT_UNNTAK, "committed", "commented"];
const AKT = [];
for (const after of [H, ANNEN]) for (const activity_type of ["push", "force_push"]) for (const timestamp of T) AKT.push({ after, ref: REF, activity_type, timestamp });
AKT.push({ after: H, ref: REF, activity_type: "branch_creation", timestamp: T[0] });
const TL = [];
for (const event of NAVN) for (const t of [...T, undefined]) TL.push(t === undefined ? { event } : { event, created_at: t });
const lister = (valg) => [[], ...valg.map((a) => [a]), ...valg.flatMap((a) => valg.map((b) => [a, b]))];

function hendelse(action, changes, sha = H, gren = GREN) {
  const h = { action, pull_request: { number: 1, head: { sha, ref: gren } } };
  if (changes !== undefined) h.changes = changes;
  return h;
}
const BASE_ENDRET = { base: { ref: { from: "gren2" }, sha: { from: ANNEN } } };

// ── T1: invarianttesten ────────────────────────────────────────────────────────
{
  const synk = hendelse("synchronize");
  const kjoring = (navn, akter, tidslinjer, ventetTall) => {
    let n = 0, gronne = 0, avvik = 0, gronnMedBytte = 0;
    for (const aktivitet of akter) {
      for (const tidslinje of tidslinjer) {
        n++;
        const ventet = fasit({ changes: undefined,hodeSha: H, hodeNa: H, hodegren: GREN, aktivitet, tidslinje });
        const d = dom({ hendelse: synk, hodeNa: H, aktivitet, tidslinje });
        if (d.gronn !== ventet) {
          if (avvik++ < 5) feil.push(`T1: ${navn}: ${JSON.stringify({ aktivitet, tidslinje })}: ventet ${ventet}, fikk ${d.gronn} (${d.grunn})`);
        }
        if (ventet) gronne++;
        if (ventet && tidslinje.some((e) => e.event.includes("base") && !FASIT_UNNTAK.includes(e.event))) gronnMedBytte++;
      }
    }
    sjekk("T1", avvik === 0, `${navn}: ${avvik} av ${n} avvik fra fasiten`);
    sjekk("T1", gronne > 0 && gronne < n && gronnMedBytte > 0, `${navn}: utvalget er skjevt: ${gronne} grønne, ${gronnMedBytte} med bytte, av ${n}`);
    // F11 (Fable r7 E69): antallet, antallet grønne og antallet grønne med bytte er literaler, så en mindre generator er rød.
    sjekk("T1", n === ventetTall[0] && gronne === ventetTall[1] && gronnMedBytte === ventetTall[2], `${navn}: ${n} / ${gronne} / ${gronnMedBytte}, ventet ${ventetTall.join(" / ")}`);
    return `${n} tilfeller, ${gronne} grønne (${gronnMedBytte} med et bytte før push)`;
  };
  const bred = kjoring("opptil to", lister(AKT), lister(TL), [945867, 153828, 44460]);
  // E18: tre og fire hendelser fra to navn, ett unntak og `committed` med tre tider, og tre oppføringer fra hode-SHA-en
  // med tre tider pluss én annen SHA (fire valg, målt til ca. 3 s for dom() alene; seks valg ga 9 s).
  const tupler = (valg, k) => {
    let ut = [[]];
    for (let i = 0; i < k; i++) ut = ut.flatMap((l) => valg.map((v) => [...l, v]));
    return ut;
  };
  const tider = T.slice(0, 3);
  const liteTl = ["base_ref_changed", "automatic_base_change_succeeded", "automatic_base_change_failed", "committed"].flatMap((event) => tider.map((created_at) => ({ event, created_at })));
  const liteAkt = [
    { after: H, ref: REF, activity_type: "push", timestamp: tider[0] },
    { after: H, ref: REF, activity_type: "force_push", timestamp: tider[1] },
    { after: H, ref: REF, activity_type: "push", timestamp: tider[2] },
    { after: ANNEN, ref: REF, activity_type: "push", timestamp: tider[0] },
  ];
  const lang = kjoring("tre og fire", tupler(liteAkt, 3), [...tupler(liteTl, 3), ...tupler(liteTl, 4)], [1437696, 220496, 125240]);
  tall.T1 = `opptil to: ${bred}; tre og fire: ${lang}`;
}

// ── T1-tid: tidene fra E45 (og `z`, som bare formsjekken stopper) ──────────────
{
  const NYE = [
    "2026-02-30T12:00:00Z", "2026-02-29T00:00:00Z", "2024-02-29T12:00:00Z", "2026-04-31T00:00:00Z", "2026-01-01T24:00:00Z",
    "2026-01-01T00:00:01+00:00", "2026-01-01T00:00:01.000Z", "2026-01-01T00:00:01z",
  ];
  const TIDLIG = "2020-01-01T00:00:00Z";
  const SEN = "2030-01-01T00:00:00Z";
  let n = 0;
  for (const s of [...NYE, ...FASIT_TIDER.keys()]) {
    const v = tid(s);
    sjekk("T1-tid", Object.is(v, fasitTid(s)), `tid(${JSON.stringify(s)}) ga ${v}, fasiten ${fasitTid(s)}`);
    for (const [aktivitet, tidslinje] of [
      [[{ after: H, ref: REF, activity_type: "push", timestamp: s }], [{ event: "base_ref_changed", created_at: TIDLIG }]],
      [[{ after: H, ref: REF, activity_type: "push", timestamp: SEN }], [{ event: "base_ref_changed", created_at: s }]],
    ]) {
      n++;
      const ventet = fasit({ changes: undefined,hodeSha: H, hodeNa: H, hodegren: GREN, aktivitet, tidslinje });
      const d = dom({ hendelse: hendelse("synchronize"), hodeNa: H, aktivitet, tidslinje });
      sjekk("T1-tid", d.gronn === ventet, `${JSON.stringify(s)}: ventet ${ventet}, fikk ${d.gronn} (${d.grunn})`);
    }
  }
  sjekk("T1-tid", fasitTid("2024-02-29T12:00:00Z") === 1709208000000 && Number.isNaN(fasitTid("2026-02-29T00:00:00Z")), "fasittabellen er endret");
  sjekk("T1-tid", n === 28, `${n} tilfeller, ventet 28 (F11)`);
  tall["T1-tid"] = `${n} tilfeller`;
}

// ── T1-rader: rader uten formen (E44) ──────────────────────────────────────────
{
  const aktValg = [
    { after: H, ref: REF, activity_type: "push", timestamp: T[1] },
    { after: ANNEN, ref: REF, activity_type: "push", timestamp: T[0] },
    null, {}, "streng", [], { ref: REF, timestamp: T[0] }, { after: H, ref: "refs/heads/annen", timestamp: T[0] },
    { after: "kort", ref: REF, timestamp: T[0] }, { after: [H], ref: REF, timestamp: T[0] }, { after: H, timestamp: T[0] },
  ];
  const tlValg = [
    { event: "base_ref_changed", created_at: T[0] }, { event: "committed" },
    null, {}, "streng", [], { event: "" }, { event: 5 }, { created_at: T[2] }, { event: ["base"] },
  ];
  let n = 0, avvik = 0, gronne = 0;
  for (const aktivitet of lister(aktValg)) {
    for (const tidslinje of lister(tlValg)) {
      n++;
      const ventet = fasit({ changes: undefined,hodeSha: H, hodeNa: H, hodegren: GREN, aktivitet, tidslinje });
      const d = dom({ hendelse: hendelse("synchronize"), hodeNa: H, aktivitet, tidslinje });
      if (ventet) gronne++;
      if (d.gronn !== ventet && avvik++ < 5) feil.push(`T1-rader: ${JSON.stringify({ aktivitet, tidslinje })}: ventet ${ventet}, fikk ${d.gronn} (${d.grunn})`);
    }
  }
  sjekk("T1-rader", avvik === 0 && gronne > 0 && gronne < n, `${avvik} av ${n} avvik, ${gronne} grønne`);
  sjekk("T1-rader", n === 14763 && gronne === 28, `${n} tilfeller og ${gronne} grønne, ventet 14763 og 28 (F11)`);
  tall["T1-rader"] = `${n} tilfeller, ${gronne} grønne`;
}

// ── T2: E11, ekte tekstendringer og hode nå ────────────────────────────────────
{
  let n = 0, avvik = 0;
  const små = (valg) => [[], ...valg.map((a) => [a])];
  // Ekte former for `edited` (Codex r1): bare tittel, bare tekst, begge, og `base: null`, som er «til stede» etter E11.
  // E66: `action` fra gyldige og ugyldige verdier (også manglende), og `changes` også når den ikke er et objekt.
  const MANGLER = Symbol("mangler");
  const ACTIONS = ["synchronize", "edited", "opened", "reopened", MANGLER, 5, "Edited"];
  const ENDRINGER = [undefined, BASE_ENDRET, { title: { from: "x" } }, { body: { from: "y" } }, { title: { from: "x" }, body: { from: "y" } }, { base: null },
    null, "base", ["base"], 5, {}];
  for (const action of ACTIONS) {
    for (const changes of ENDRINGER) {
      for (const hodeNa of [H, ANNEN]) {
        for (const aktivitet of små(AKT)) {
          for (const tidslinje of små(TL)) {
            n++;
            const h = hendelse(action, changes);
            if (action === MANGLER) delete h.action;
            const ventet = fasit({ changes, hodeSha: H, hodeNa, hodegren: GREN, aktivitet, tidslinje });
            const d = dom({ hendelse: h, hodeNa, aktivitet, tidslinje });
            const vis = `${String(action)} ${JSON.stringify(changes)} hodeNa=${hodeNa === H ? "H" : "annen"}`;
            if (d.gronn !== ventet && avvik++ < 5) feil.push(`T2: ${vis}: ventet ${ventet}, fikk ${d.gronn}`);
            if (changesBase(changes) && !(d.gronn === false && d.fast === true) && avvik++ < 5) feil.push(`T2: E11′ ga ikke den faste røde (${vis})`);
            if (changesFeil(changes) && !(d.gronn === false && d.fast === false && d.grunn === "changes i hendelsen er ikke et objekt") && avvik++ < 5) {
              feil.push(`T2: changes uten objektformen ga ${JSON.stringify(d)} (${vis})`);
            }
          }
        }
      }
    }
  }
  // Formen dom() selv krever (E44), med grunnen ordrett (E59): to steder `kjor` aldri når.
  for (const [navn, inn, grunn] of [
    ["uten hodegren", { hendelse: { action: "synchronize", pull_request: { number: 1, head: { sha: H } } }, hodeNa: H, aktivitet: [AKT[1]], tidslinje: [] }, "hodegrenen mangler i hendelsen"],
    ["tom hodegren", { hendelse: hendelse("synchronize", undefined, H, ""), hodeNa: H, aktivitet: [AKT[1]], tidslinje: [] }, "hodegrenen mangler i hendelsen"],
    ["aktivitet er ikke en liste", { hendelse: hendelse("synchronize"), hodeNa: H, aktivitet: { 0: AKT[1] }, tidslinje: [] }, "aktivitet eller tidslinje er ikke en liste"],
    ["tidslinjen er ikke en liste", { hendelse: hendelse("synchronize"), hodeNa: H, aktivitet: [AKT[1]], tidslinje: null }, "aktivitet eller tidslinje er ikke en liste"],
  ]) {
    n++;
    const d = dom(inn);
    sjekk("T2-form", d.gronn === false && d.fast === false && d.grunn === grunn, `${navn}: ventet rødt (feil lukker) med grunnen «${grunn}», fikk ${JSON.stringify(d)}`);
  }
  sjekk("T2", avvik === 0, `${avvik} av ${n} avvik`);
  sjekk("T2", n === 155236, `${n} tilfeller, ventet 155236 (F11)`);
  tall.T2 = `${n} tilfeller`;
}

// ── T3: de målte tidslinjene ───────────────────────────────────────────────────
{
  // E51: fiksturene er låst med sha256 (etter CRLF → LF, så Windows og Linux gir samme sum), ikke bare antallet.
  const FIKSTURER = {
    "a-automatisk.json": "b940411cd931a77458b94bec44f873d5eed8618f65aa6630959ba1847861440a",
    "b-manuelt.json": "783931f197a77fc9686b6b459192e31538b2881312a6258cbadbab88c123037e",
    "c-begge-navn.json": "d34c5e843e56994ee7d0f66db53c17ee7618f657e08587938759c16286c46787",
    "d-to-sekunder.json": "b49d625b0f6d50cc4152a7693ece8f858ea66ca8c483aadf8de1a28836b1d9a3",
  };
  const mappe = join(HER, "fixtures-basevakt");
  const filer = readdirSync(mappe).sort();
  sjekk("T3", JSON.stringify(filer) === JSON.stringify(Object.keys(FIKSTURER)), `fiksturene er ${filer.join(", ")}`);
  const domt = [];
  for (const f of filer) {
    const tekst = readFileSync(join(mappe, f), "utf8").replace(/\r\n/g, "\n");
    const sum = createHash("sha256").update(tekst).digest("hex");
    sjekk("T3", sum === FIKSTURER[f], `${f}: sha256 ${sum}`);
    const fx = JSON.parse(tekst);
    // E44: hodegrenen er grenen i fiksturens egne aktivitetsrader, og alle radene har den samme.
    const refer = [...new Set(fx.aktivitet.map((a) => a.ref))];
    sjekk("T3", refer.length === 1 && /^refs\/heads\/./.test(refer[0]), `${f}: aktivitetsradene har ${refer.length} ref-er`);
    const gren = String(refer[0]).replace(/^refs\/heads\//, "");
    const synk = hendelse("synchronize", undefined, fx.hodeNa, gren);
    const d = dom({ hendelse: synk, hodeNa: fx.hodeNa, aktivitet: fx.aktivitet, tidslinje: fx.tidslinje });
    sjekk("T3", d.gronn === false && d.fast === true, `${f}: regel V' skulle gi fast rødt, fikk ${JSON.stringify(d)}`);
    if (f === "a-automatisk.json") {
      sjekk("T3", fx.hendelse?.action === "edited", `${f}: den målte edited-hendelsen mangler`);
      const e = dom({ hendelse: fx.hendelse, hodeNa: fx.hodeNa, aktivitet: [], tidslinje: [] });
      sjekk("T3", e.gronn === false && e.fast === true, `${f}: den målte edited-hendelsen med tom tidslinje skulle gi fast rødt (E11)`);
    }
    // Kontroll laget her, ikke målt: en push etter siste bytte gjør den grønn.
    const siste = Math.max(...fx.tidslinje.filter((e) => e.event.includes("base")).map((e) => Date.parse(e.created_at)));
    const ny = "c".repeat(40);
    const etter = { after: ny, ref: refer[0], activity_type: "push", timestamp: new Date(siste + 60_000).toISOString().replace(".000Z", "Z") };
    const k = dom({ hendelse: hendelse("synchronize", undefined, ny, gren), hodeNa: ny, aktivitet: [...fx.aktivitet, etter], tidslinje: fx.tidslinje });
    sjekk("T3", k.gronn === true, `${f}: kontrollen med en push etter byttet skulle være grønn, fikk ${JSON.stringify(k)}`);
    domt.push(f);
  }
  sjekk("T3", JSON.stringify(domt) === JSON.stringify(Object.keys(FIKSTURER)), `dømt er ${domt.join(", ")}`);
  tall.T3 = `${domt.length} målte tidslinjer røde, kontrollene grønne`;
}

// ── T4: hele vakten med en falsk fetch ─────────────────────────────────────────
const REPO = "eier/repo";
const REPO_ID = 4242;
const T_FOR = "2026-01-01T00:00:01Z";
const T_PUSH = "2026-01-01T00:00:02Z";
const T_ETTER = "2026-01-01T00:00:03Z";
const TL_STI = `/repos/${REPO}/issues/1/timeline`;
const AKT_STI = `/repos/${REPO}/activity`;
const TL_ID = `/repositories/${REPO_ID}/issues/1/timeline`;
const AKT_ID = `/repositories/${REPO_ID}/activity`;
// Markøren har formen som er målt 19.12 (64 tegn fra A-Za-z0-9), men er laget her: repoet er offentlig.
const MARKOR = "Y3Vyc29yOnYyOpK0" + "Zm9vYmFy".repeat(6);

function svar(status, kropp, link) {
  const headers = link === undefined ? {} : { link };
  return new Response(typeof kropp === "string" ? kropp : JSON.stringify(kropp), { status, headers });
}
const aktRad = (after, timestamp, ref = REF) => ({ after, ref, activity_type: "push", timestamp });

async function kjorMed({ navn = "pull_request", hend = hendelse("synchronize"), env = {}, ruter, les: lesUt }) {
  const kall = [];
  const hent = async (url, valg) => {
    kall.push({ url, auth: valg?.headers?.Authorization, redirect: valg?.redirect });
    // Vakten leser bare (Codex r1, 20.12): en annen metode enn GET, eller en kropp, får 599.
    if (![undefined, "GET"].includes(valg?.method) || (valg?.body ?? null) !== null) return svar(599, "vakten skal bare gjøre GET uten kropp");
    const r = ruter(url);
    return r ?? svar(404, { message: "Not Found" });
  };
  const full = { GITHUB_EVENT_NAME: navn, GITHUB_EVENT_PATH: "/hendelse.json", GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: "tok", ...env };
  for (const k of Object.keys(full)) if (full[k] === undefined) delete full[k];
  const les =
    lesUt ??
    ((sti) => {
      if (sti !== "/hendelse.json") throw new Error(`uventet sti ${sti}`);
      return typeof hend === "string" ? hend : JSON.stringify(hend);
    });
  const ut = await kjor({ env: full, les, hent });
  // Hvert grønne utfall har sitt navn, og et rødt har ikke noe: inngangen beviser navnet.
  const ventet = ut.kode !== 0 ? undefined : navn === "push" ? "push" : "dømt";
  sjekk("T4-dom", ut.dom === ventet, `exit ${ut.kode} har navnet ${JSON.stringify(ut.dom)}, ventet ${JSON.stringify(ventet)}`);
  if (ut.dom !== undefined) domNavn.add(ut.dom);
  return { ...ut, kall };
}
const domNavn = new Set();

function standard({ pull, aktivitet = [aktRad(H, T_PUSH)], tidslinje = [{ event: "base_ref_changed", created_at: T_FOR }], nr = 1, gren = GREN } = {}) {
  const p = pull ?? { number: nr, head: { sha: H, ref: gren, repo: { id: REPO_ID } }, base: { repo: { id: REPO_ID } } };
  // Hele URL-en, også `per_page=100` (Codex r2 på G, 20.12): et kall til en annen adresse får 404.
  return (url) => {
    if (url === `${API}/repos/${REPO}/pulls/${nr}`) return svar(200, p);
    if (url === `${API}${AKT_STI}?ref=${encodeURIComponent(`refs/heads/${gren}`)}&per_page=100`) return svar(200, aktivitet);
    if (url === `${API}/repos/${REPO}/issues/${nr}/timeline?per_page=100`) return svar(200, tidslinje);
    return null;
  };
}
const medPull = (endre) => {
  const p = { number: 1, head: { sha: H, ref: GREN, repo: { id: REPO_ID } }, base: { repo: { id: REPO_ID } } };
  endre(p);
  return standard({ pull: p });
};
const bytt = (sti, r) => (url) => {
  const vanlig = standard()(url);
  return vanlig !== null && new URL(url).pathname === sti ? r : vanlig;
};

// [id, oppsett, exit, grunn (streng ordrett eller RegExp), fast]
const SEN_BYTTE = /^basebyttet 2026-01-01T00:00:03Z er ikke eldre enn siste push 2026-01-01T00:00:0[12]\.000Z$/;
const TILFELLER = [
  ["T4-gronn", { ruter: standard() }, 0],
  ["T4-push", { navn: "push", ruter: () => svar(599, "push skal ikke kalle API-et") }, 0],
  ["T4-navn-mangler", { env: { GITHUB_EVENT_NAME: undefined }, ruter: standard() }, 1, "hendelsen ukjent er verken pull_request eller push"],
  ["T4-navn-ukjent", { navn: "workflow_dispatch", ruter: standard() }, 1, "hendelsen workflow_dispatch er verken pull_request eller push"],
  ["T4-bytte-etter", { ruter: standard({ tidslinje: [{ event: "automatic_base_change_succeeded", created_at: T_ETTER }] }) }, 1, SEN_BYTTE, true],
  ["T4-E11", { hend: hendelse("edited", BASE_ENDRET), ruter: standard() }, 1, "kjøringen ble startet av selve basebyttet (changes.base)", true],
  // E66: Codex' hendelse (F3: `action` mangler, `changes.base` til stede) er fast rød, og `changes` som tekst er Feil.
  ["T4-E11-codex", { hend: { changes: { base: null }, pull_request: { number: 1, head: { sha: H, ref: GREN } } }, ruter: standard() }, 1, "kjøringen ble startet av selve basebyttet (changes.base)", true],
  // Basebyttet sammen med en tittel- eller tekstendring er fortsatt basebyttet (Codex r2 på G, 20.12).
  ...[{ title: { from: "x" } }, { body: { from: "y" } }, { title: { from: "x" }, body: { from: "y" } }].map((resten) => [
    "T4-E11-sammen", { form: JSON.stringify(resten), hend: hendelse("edited", { ...resten, ...BASE_ENDRET }), ruter: standard() }, 1, "kjøringen ble startet av selve basebyttet (changes.base)", true,
  ]),
  ["T4-changes-tekst", { hend: hendelse("edited", "base"), ruter: standard() }, 1, "changes i hendelsen er ikke et objekt"],
  // Tittel- og tekstendringer gjennom hele vakten, ikke bare dom() (Codex r1, 20.12): tidslinjen avgjør, som ved en push.
  ...[{ title: { from: "x" } }, { body: { from: "y" } }, { title: { from: "x" }, body: { from: "y" } }].flatMap((changes) => [
    ["T4-tekst-gronn", { form: JSON.stringify(changes), hend: hendelse("edited", changes), ruter: standard(), sider: 3 }, 0],
    ["T4-tekst-rod", { form: JSON.stringify(changes), hend: hendelse("edited", changes), ruter: standard({ tidslinje: [{ event: "base_ref_changed", created_at: T_ETTER }] }), sider: 3 }, 1, SEN_BYTTE, true],
  ]),
  ["T4-reopened-gronn", { hend: hendelse("reopened"), ruter: standard(), sider: 3 }, 0],
  ["T4-reopened-rod", { hend: hendelse("reopened"), ruter: standard({ tidslinje: [{ event: "base_ref_changed", created_at: T_ETTER }] }), sider: 3 }, 1, SEN_BYTTE, true],
  ["T4-403-tidslinje", { ruter: bytt(TL_STI, svar(403, { message: "Resource not accessible by integration" })) }, 1, `HTTP 403 fra ${TL_STI}`],
  ["T4-404", { ruter: bytt(TL_STI, svar(404, { message: "Not Found" })) }, 1, `HTTP 404 fra ${TL_STI}`],
  ["T4-206", { ruter: bytt(TL_STI, svar(206, [])) }, 1, `HTTP 206 fra ${TL_STI}`],
  ["T4-403", { ruter: bytt(AKT_STI, svar(403, { message: "Resource not accessible by integration" })) }, 1, `HTTP 403 fra ${AKT_STI}`],
  ["T4-500-pull", { ruter: bytt(`/repos/${REPO}/pulls/1`, svar(500, "feil")) }, 1, `HTTP 500 fra /repos/${REPO}/pulls/1`],
  ["T4-ikke-json", { ruter: bytt(TL_STI, svar(200, "<html>")) }, 1, `svaret fra ${TL_STI} er ikke JSON`],
  ["T4-objekt", { ruter: bytt(TL_STI, svar(200, { items: [] })) }, 1, `svaret fra ${TL_STI} er ikke en liste`],
  ["T4-pull-liste", { ruter: bytt(`/repos/${REPO}/pulls/1`, svar(200, [])) }, 1, `svaret fra /repos/${REPO}/pulls/1 er ikke et objekt`],
  ["T4-hode-na", { ruter: medPull((p) => (p.head.sha = ANNEN)) }, 1, "hode-SHA-en i hendelsen er ikke PR-ens hode nå (omkjøring av en eldre kjøring)"],
  ["T4-ingen-oppforing", { ruter: standard({ aktivitet: [aktRad(ANNEN, T_PUSH)] }) }, 1, "ingen oppføring i aktivitetsloggen for hode-SHA-en (utløpt logg)"],
  ["T4-token", { env: { GITHUB_TOKEN: undefined }, ruter: standard() }, 1, "GITHUB_TOKEN mangler"],
  ["T4-tom-token", { env: { GITHUB_TOKEN: "" }, ruter: standard() }, 1, "GITHUB_TOKEN mangler"],
  ["T4-repo", { env: { GITHUB_REPOSITORY: "eier/repo\n::error::x" }, ruter: standard() }, 1, "GITHUB_REPOSITORY mangler eller har feil form"],
  ["T4-uten-sti", { env: { GITHUB_EVENT_PATH: undefined }, ruter: standard() }, 1, "GITHUB_EVENT_PATH mangler"],
  ["T4-hendelse-ikke-json", { hend: "{", ruter: standard() }, 1, "hendelsen er ikke JSON"],
  ["T4-uten-pr", { hend: { action: "synchronize" }, ruter: standard() }, 1, "PR-nummeret mangler i hendelsen"],
  ["T4-uten-gren", { hend: { action: "synchronize", pull_request: { number: 1, head: { sha: H } } }, ruter: standard() }, 1, "hodegrenen mangler i hendelsen"],
  ["T4-uten-sha", { hend: { action: "synchronize", pull_request: { number: 1, head: { ref: GREN } } }, ruter: standard() }, 1, "hode-SHA-en mangler i hendelsen"],
  // E44 og E47 (I1, I2): feltene i PR-en fra API-et.
  ["T4-pull-uten-sha", { ruter: medPull((p) => delete p.head.sha) }, 1, "head.sha mangler i PR-en fra API-et"],
  ["T4-pull-uten-ref", { ruter: medPull((p) => delete p.head.ref) }, 1, "head.ref mangler i PR-en fra API-et"],
  ["T4-pull-uten-id", { ruter: medPull((p) => { delete p.head.repo.id; delete p.base.repo.id; }) }, 1, "head.repo.id eller base.repo.id er ikke et heltall"],
  ["T4-pull-uten-hoderepo", { ruter: medPull((p) => (p.head.repo = null)) }, 1, "head.repo.id eller base.repo.id er ikke et heltall"],
  ["T4-pull-id-tekst", { ruter: medPull((p) => { p.head.repo.id = "4242"; p.base.repo.id = "4242"; }) }, 1, "head.repo.id eller base.repo.id er ikke et heltall"],
  ["T4-fork", { ruter: medPull((p) => (p.head.repo.id = 999)) }, 1, "PR-en kommer fra en fork; vakten dømmer bare grener i samme repo"],
  ["T4-annen-gren", { ruter: medPull((p) => (p.head.ref = "annen")) }, 1, "hodegrenen i API-et er ikke hodegrenen i hendelsen"],
  // E44: radene.
  ["T4-rad-uten-event", { ruter: standard({ tidslinje: [{ event: "base_ref_changed", created_at: T_FOR }, { created_at: T_ETTER }] }) }, 1, "en rad i tidslinjen mangler event"],
  ["T4-rad-null", { ruter: standard({ tidslinje: [{ event: "base_ref_changed", created_at: T_FOR }, null] }) }, 1, "en rad i tidslinjen mangler event"],
  ["T4-akt-uten-after", { ruter: standard({ aktivitet: [aktRad(H, T_PUSH), { ref: REF, activity_type: "push", timestamp: T_FOR }] }) }, 1, "en rad i aktivitetsloggen mangler formen (after som SHA og ref lik hodegrenen)"],
  ["T4-akt-annen-ref", { ruter: standard({ aktivitet: [aktRad(H, T_PUSH, "refs/heads/annen")] }) }, 1, "en rad i aktivitetsloggen mangler formen (after som SHA og ref lik hodegrenen)"],
  ["T4-akt-null", { ruter: standard({ aktivitet: [aktRad(H, T_PUSH), null] }) }, 1, "en rad i aktivitetsloggen mangler formen (after som SHA og ref lik hodegrenen)"],
  // Eldste oppføring teller (E65: på én side, nyeste først som GitHub gir dem).
  ["T4-akt-eldste", { ruter: standard({ aktivitet: [aktRad(H, T_ETTER), aktRad(H, T_FOR)] }) }, 1, /^basebyttet 2026-01-01T00:00:01Z er ikke eldre enn siste push 2026-01-01T00:00:01\.000Z$/, true],
  ["T4-akt-objekt", { ruter: standard({ aktivitet: { items: [] } }) }, 1, `svaret fra ${AKT_STI} er ikke en liste`],
];

// Sidene: U(p) er den målte formen (/repositories/{id}/…), og tabellen i E64 sier hvilke navn hver side har.
const U = (p) => `${API}${TL_ID}?per_page=100&page=${p}`;
const tlSide = U;
const aktSide = (markor, ref = "refs%2Fheads%2Fgren1") => `${API}${AKT_ID}?ref=${ref}&per_page=100&after=${markor}`;
const START = (siste) => `<${U(2)}>; rel="next", <${U(siste)}>; rel="last"`;
const MIDT = (k, siste) => `<${U(k - 1)}>; rel="prev", <${U(k + 1)}>; rel="next", <${U(siste)}>; rel="last", <${U(1)}>; rel="first"`;
const SLUTT = (k) => `<${U(k - 1)}>; rel="prev", <${U(1)}>; rel="first"`;
const IKKE_SIDE = (navn) => `${navn} i Link er ikke en side av denne tidslinjen`;
const FORMENE = (k) => `Link på side ${k} av tidslinjen har ikke en av de fire formene`;
/** Tidslinjen fra en tabell { side: [kropp, link, status] }: side 1 på vaktens egen sti, side p ≥ 2 på U(p). Ellers 599. */
const tlRuter = (sider) => (url) => {
  if (url === `${API}${TL_STI}?per_page=100`) return svar(200, sider[1][0], sider[1][1]);
  if (new URL(url).pathname === TL_ID) {
    const p = Object.keys(sider).find((k) => k !== "1" && url === U(k));
    return p === undefined ? svar(599, "siden finnes ikke i testen") : svar(sider[p][2] ?? 200, sider[p][0], sider[p][1]);
  }
  return standard()(url);
};
const C = [{ event: "committed" }];
const BYTTE_ETTER = [{ event: "base_ref_changed", created_at: T_ETTER }];
const BYTTE_FOR = [{ event: "base_ref_changed", created_at: T_FOR }];
TILFELLER.push(
  ["T4-side2-bytte", { ruter: tlRuter({ 1: [C, START(2)], 2: [BYTTE_ETTER, SLUTT(2)] }), sider: 4 }, 1, SEN_BYTTE, true],
  ["T4-side2-gronn", { ruter: tlRuter({ 1: [C, START(2)], 2: [BYTTE_FOR, SLUTT(2)] }), sider: 4 }, 0],
  ["T4-side1-bytte", { ruter: tlRuter({ 1: [BYTTE_ETTER, START(2)], 2: [C, SLUTT(2)] }) }, 1, SEN_BYTTE, true],
  ["T4-side2-feiler", { ruter: tlRuter({ 1: [C, START(2)], 2: [{ message: "boom" }, undefined, 502] }) }, 1, `HTTP 502 fra ${TL_ID}`],
  // F8 (Fable r7 E69): det avgjørende bare på side 3.
  ["T4-side3", { ruter: tlRuter({ 1: [C, START(3)], 2: [C, MIDT(2, 3)], 3: [BYTTE_ETTER, SLUTT(3)] }), sider: 5 }, 1, SEN_BYTTE, true],
  // Det avgjørende bare på side 2 av 3 (Codex r1, 20.12): en vakt som bare husker første og siste side, er grønn her.
  ["T4-side2av3", { ruter: tlRuter({ 1: [C, START(3)], 2: [BYTTE_ETTER, MIDT(2, 3)], 3: [C, SLUTT(3)] }), sider: 5 }, 1, SEN_BYTTE, true],
);
{
  // F8 (E69): 50 sider med byttet bare på side 50 er fast rød etter 52 kall (PR-en, aktiviteten og 50 sider).
  const femti = { 1: [C, START(50)] };
  for (let k = 2; k < 50; k++) femti[k] = [C, MIDT(k, 50)];
  femti[50] = [BYTTE_ETTER, SLUTT(50)];
  TILFELLER.push(["T4-side50", { ruter: tlRuter(femti), sider: 52 }, 1, SEN_BYTTE, true]);
  // Taket (E233): en `last` over 50 er rød på den siden den står, også et tall Number() ikke kan skille (2^53+1) eller ikke
  // rommer. Tallet 50 står her og importeres ikke (E16). Alle 60 sidene finnes, så en vakt uten tak er grønn.
  const TAK = "last i Link er over taket på 50 sider";
  const seksti = { 1: [C, START(60)] };
  for (let k = 2; k < 60; k++) seksti[k] = [C, MIDT(k, 60)];
  seksti[60] = [C, SLUTT(60)];
  TILFELLER.push(
    ["T4-maks", { ruter: tlRuter(seksti), sider: 3 }, 1, TAK],
    ["T4-tak-51", { ruter: tlRuter({ 1: [C, START(51)] }), sider: 3 }, 1, TAK],
    ["T4-tak-midt", { ruter: tlRuter({ 1: [C, START(2)], 2: [C, MIDT(2, 51)], 3: [C, SLUTT(3)] }), sider: 4 }, 1, TAK],
    ["T4-tak-side50", { ruter: tlRuter({ ...femti, 50: [C, MIDT(50, 51)], 51: [C, SLUTT(51)] }), sider: 52 }, 1, TAK],
    ["T4-last-2-53", { ruter: tlRuter({ 1: [C, START("9007199254740993")], 2: [C, MIDT(2, "9007199254740992")], 3: [C, SLUTT(3)] }), sider: 3 }, 1, TAK],
    ["T4-last-enorm", { ruter: tlRuter({ 1: [C, START("9".repeat(400))], 2: [C, SLUTT(2)] }), sider: 3 }, 1, TAK],
  );
  // En annonsert side uten rader (E233). Side 1 er ikke annonsert av noen, og kan være tom.
  const TOM_SIDE = (k) => `side ${k} av tidslinjen er tom, men siden før annonserte den`;
  TILFELLER.push(
    ["T4-tom-slutt", { ruter: tlRuter({ 1: [C, START(2)], 2: [[], SLUTT(2)] }), sider: 4 }, 1, TOM_SIDE(2)],
    ["T4-tom-midt", { ruter: tlRuter({ 1: [C, START(3)], 2: [[], MIDT(2, 3)], 3: [C, SLUTT(3)] }), sider: 4 }, 1, TOM_SIDE(2)],
    ["T4-tom-side1", { ruter: tlRuter({ 1: [[], START(2)], 2: [BYTTE_FOR, SLUTT(2)] }), sider: 4 }, 0],
    ["T4-tom-tidslinje", { ruter: standard({ tidslinje: [] }), sider: 3 }, 0],
  );
}
for (const vert of ["https://evil.example", "http://api.github.com", "https://api.github.com:8443", "https://api.github.com.evil.example", "https://api.github.com@evil.example"]) {
  TILFELLER.push(["T4-lenke-ut", { form: vert, ruter: tlRuter({ 1: [[], `<${vert}${TL_ID}?per_page=100&page=2>; rel="next"`] }) }, 1, IKKE_SIDE("next")]);
}
// E46: hver del må ha formen `<URL>; rel="navn"` med et kjent navn. E15s seks former, Codex' `<` uten `>`, `rel="NEXT"`,
// en tom header (bare en manglende header er «ingen flere sider»), og formene fra E60.
const L2 = U(2);
const medLink = (sti, link) => (url) => {
  const r = standard()(url);
  if (r !== null && new URL(url).pathname === sti) r.headers.set("link", link);
  return r;
};
for (const link of [
  `<${L2}>; rel=next`,
  `<${L2}>; rel="next"; title="x"`,
  `<${L2}>; rel="next last"`,
  `<${L2}>; REL="next"`,
  `<${L2}>; rel='next'`,
  `<${L2}; rel="next", <${U(3)}>; rel="last"`,
  `<${L2}>; rel="NEXT"`,
  `<${L2}>; rel="Next", <${U(3)}>; rel="last"`,
  "",
  // E60: hver betingelse i del-regexen har sin form.
  `<${L2}>;rel="next"`,
  `<${L2}> ; rel="next"`,
  // Mellomrom til slutt i en del: Headers fjerner det bare på slutten av hele verdien (målt 19.12), så det står før kommaet.
  `<${L2}>; rel="next" , <${U(3)}>; rel="last"`,
  `<${L2}&x=<y>; rel="next"`,
  // E69: et ukjent navn.
  `<${L2}>; rel="alternate"`,
]) {
  TILFELLER.push(["T4-lenke-ulesbar", { form: link, ruter: medLink(TL_STI, link) }, 1, "Link har en del vakten ikke kan lese"]);
}
// E64: hver betingelse i tabellen har sin form (Fable r7 E69).
TILFELLER.push(
  ["T4-lenke-to-next", { ruter: medLink(TL_STI, `<${L2}>; rel="next", <${U(3)}>; rel="next"`) }, 1, "Link har next to ganger"],
  ["T4-tabell-to-last", { ruter: tlRuter({ 1: [C, `<${U(2)}>; rel="next", <${U(2)}>; rel="last", <${U(3)}>; rel="last"`] }) }, 1, "Link har last to ganger"],
  ["T4-lenke-ikke-url", { ruter: medLink(TL_STI, `<ikke en url>; rel="next"`) }, 1, IKKE_SIDE("next")],
  ["T4-lenke-ressurs", { ruter: medLink(TL_STI, `<${aktSide(MARKOR)}>; rel="next"`) }, 1, IKKE_SIDE("next")],
  ["T4-lenke-pr", { ruter: medLink(TL_STI, `<${API}/repositories/${REPO_ID}/issues/2/timeline?per_page=100&page=2>; rel="next"`) }, 1, IKKE_SIDE("next")],
  ["T4-lenke-repo", { ruter: medLink(TL_STI, `<${API}/repositories/999/issues/1/timeline?per_page=100&page=2>; rel="next"`) }, 1, IKKE_SIDE("next")],
  ["T4-tabell-per-page", { ruter: tlRuter({ 1: [C, `<${API}${TL_ID}?per_page=50&page=2>; rel="next", <${U(2)}>; rel="last"`] }) }, 1, IKKE_SIDE("next")],
  ["T4-tabell-null-foran", { ruter: tlRuter({ 1: [C, `<${U("02")}>; rel="next", <${U(2)}>; rel="last"`] }) }, 1, IKKE_SIDE("next")],
  ["T4-tabell-to-page", { ruter: tlRuter({ 1: [C, `<${U(2)}&page=9>; rel="next", <${U(2)}>; rel="last"`] }) }, 1, IKKE_SIDE("next")],
  ["T4-tabell-n3", { ruter: tlRuter({ 1: [C, `<https://x:y@api.github.com${TL_ID}?per_page=100&page=2>; rel="next", <${U(2)}>; rel="last"`] }) }, 1, IKKE_SIDE("next")],
  ["T4-tabell-tom-last", { ruter: tlRuter({ 1: [C, `<${U(2)}>; rel="next", <>; rel="last"`] }) }, 1, IKKE_SIDE("last")],
  ["T4-tabell-ikke-url-prev", { ruter: tlRuter({ 1: [C, START(2)], 2: [C, `<ikke en URL>; rel="prev", <${U(1)}>; rel="first"`] }) }, 1, IKKE_SIDE("prev")],
  ["T4-tabell-hopp", { ruter: tlRuter({ 1: [C, `<${U(3)}>; rel="next", <${U(3)}>; rel="last"`] }) }, 1, "next i Link er ikke side 2"],
  ["T4-tabell-midt-hopp", { ruter: tlRuter({ 1: [C, START(4)], 2: [C, `<${U(1)}>; rel="prev", <${U(4)}>; rel="next", <${U(4)}>; rel="last", <${U(1)}>; rel="first"`] }) }, 1, "next i Link er ikke side 3"],
  ["T4-tabell-last-uten-next", { ruter: tlRuter({ 1: [C, `<${U(3)}>; rel="last"`] }) }, 1, FORMENE(1)],
  ["T4-tabell-bare-next", { ruter: tlRuter({ 1: [C, `<${U(2)}>; rel="next"`] }) }, 1, FORMENE(1)],
  ["T4-tabell-slutt-side1", { ruter: tlRuter({ 1: [C, SLUTT(2)] }) }, 1, FORMENE(1)],
  ["T4-tabell-alle-side1", { ruter: tlRuter({ 1: [C, MIDT(2, 3)] }) }, 1, FORMENE(1)],
  ["T4-tabell-start-side2", { ruter: tlRuter({ 1: [C, START(3)], 2: [C, `<${U(3)}>; rel="next", <${U(3)}>; rel="last"`] }) }, 1, FORMENE(2)],
  ["T4-tabell-uten-link-side2", { ruter: tlRuter({ 1: [C, START(2)], 2: [C] }) }, 1, "side 2 av tidslinjen har ingen Link"],
  // E233: hver URL har én lovlig verdi, og slutten kan ikke komme før den største siden som er sett. Headerne motsier
  // hverandre, og det er rødt alene. I de tre første står det også et sent bytte på siden som ikke leses.
  ["T4-slutt-for-tidlig", { ruter: tlRuter({ 1: [C, START(3)], 2: [C, SLUTT(2)], 3: [BYTTE_ETTER, SLUTT(3)] }), sider: 4 }, 1, "tidslinjen slutter på side 2, men en side før sa at siste side er 3"],
  ["T4-slutt-for-tidlig-midt", { ruter: tlRuter({ 1: [C, START(2)], 2: [C, MIDT(2, 4)], 3: [C, SLUTT(3)], 4: [BYTTE_ETTER, SLUTT(4)] }), sider: 5 }, 1, "tidslinjen slutter på side 3, men en side før sa at siste side er 4"],
  ["T4-last-synker", { ruter: tlRuter({ 1: [C, START(4)], 2: [C, MIDT(2, 3)], 3: [C, SLUTT(3)], 4: [BYTTE_ETTER, SLUTT(4)] }), sider: 4 }, 1, "last i Link er side 3, men en side før sa at siste side er 4"],
  // Synker og vokser igjen (Codex r1 på G, 20.12): ingen side er rød på slutten, så bare n ≥ N på hver side fanger det.
  ["T4-last-synker-vokser", { ruter: tlRuter({ 1: [C, START(4)], 2: [C, MIDT(2, 3)], 3: [C, MIDT(3, 4)], 4: [C, SLUTT(4)] }), sider: 4 }, 1, "last i Link er side 3, men en side før sa at siste side er 4"],
  ["T4-last-synker-midt", { ruter: tlRuter({ 1: [C, START(3)], 2: [C, MIDT(2, 5)], 3: [C, MIDT(3, 4)], 4: [C, MIDT(4, 5)], 5: [C, SLUTT(5)] }), sider: 5 }, 1, "last i Link er side 4, men en side før sa at siste side er 5"],
  ["T4-last-for-lav", { ruter: tlRuter({ 1: [C, START(1)], 2: [C, SLUTT(2)] }) }, 1, "last i Link er side 1, men next er side 2"],
  ["T4-last-for-lav-midt", { ruter: tlRuter({ 1: [C, START(3)], 2: [C, MIDT(2, 2)], 3: [C, SLUTT(3)] }) }, 1, "last i Link er side 2, men next er side 3"],
  ["T4-prev-slutt", { ruter: tlRuter({ 1: [C, START(2)], 2: [C, `<${U(2)}>; rel="prev", <${U(1)}>; rel="first"`] }) }, 1, "prev i Link er ikke side 1"],
  ["T4-first-slutt", { ruter: tlRuter({ 1: [C, START(2)], 2: [C, `<${U(1)}>; rel="prev", <${U(2)}>; rel="first"`] }) }, 1, "first i Link er ikke side 1"],
  ["T4-prev-midt", { ruter: tlRuter({ 1: [C, START(3)], 2: [C, MIDT(2, 3).replace(`<${U(1)}>; rel="prev"`, `<${U(3)}>; rel="prev"`)], 3: [C, SLUTT(3)] }) }, 1, "prev i Link er ikke side 1"],
  ["T4-first-midt", { ruter: tlRuter({ 1: [C, START(3)], 2: [C, MIDT(2, 3).replace(`<${U(1)}>; rel="first"`, `<${U(3)}>; rel="first"`)], 3: [C, SLUTT(3)] }) }, 1, "first i Link er ikke side 1"],
  // n kan vokse mens tidslinjen leses.
  ["T4-last-vokser", { ruter: tlRuter({ 1: [C, START(2)], 2: [BYTTE_FOR, MIDT(2, 3)], 3: [C, SLUTT(3)] }), sider: 5 }, 0],
  // E64 snur E61: vaktens egen /repos/-sti i neste-lenken er ikke U(p).
  ["T4-lenke-egen-sti", { ruter: medLink(TL_STI, `<${API}${TL_STI}?per_page=100&page=2>; rel="next", <${U(2)}>; rel="last"`), sider: 3 }, 1, IKKE_SIDE("next")],
);
// E65: aktiviteten er én side. Den målte neste-lenken (19.12, med byttet id og gren) og en tom header er Feil.
const medAktLink = (link) => medLink(AKT_STI, link);
TILFELLER.push(
  ["T4-akt-link", { ruter: medAktLink(`<${aktSide(MARKOR)}>; rel="next"`) }, 1, "aktivitetsloggen for hodegrenen har mer enn én side"],
  ["T4-akt-link-tom", { ruter: medAktLink("") }, 1, "aktivitetsloggen for hodegrenen har mer enn én side"],
);
// Kostnadskontrollen: de tre målte formene ordrett over tre sider (19.12, med byttet id, PR-nummer og gren). Én side uten
// Link er T4-gronn.
TILFELLER.push(["T4-lenke-maalt", { ruter: tlRuter({ 1: [C, START(3)], 2: [BYTTE_FOR, MIDT(2, 3)], 3: [[{ event: "commented" }], SLUTT(3)] }), sider: 1 + 1 + 3 }, 0]);

let kallTotalt = 0;
for (const [id, { form, sider: antall, ...oppsett }, kode, grunn, fast] of TILFELLER) {
  let ut;
  try {
    ut = await kjorMed(oppsett);
  } catch (e) {
    feil.push(`${id}: ${form ? `(${form}) ` : ""}kastet ${e?.name}: ${e?.message}`);
    continue;
  }
  kallTotalt += ut.kall.length;
  const vis = `${form !== undefined ? `(${form}) ` : ""}exit ${ut.kode}: ${ut.linjer.join(" | ")}`;
  sjekk(id, ut.kode === kode, `ventet exit ${kode}, fikk ${vis}`);
  if (antall !== undefined) sjekk(id, ut.kall.length === antall, `ventet ${antall} kall, fikk ${ut.kall.length}`);
  // T4-api: hvert kall går til den literale adressen, i dette repoet.
  sjekk("T4-api", ut.kall.every((k) => k.url.startsWith(`${API}/repos/${REPO}/`) || k.url.startsWith(`${API}/repositories/${REPO_ID}/`)), `${id}: kall utenfor repoet: ${ut.kall.map((k) => k.url).join(", ")}`);
  // T4-token-sendt (E17): tokenet som Bearer og `redirect: "error"` i hvert kall.
  sjekk("T4-token-sendt", ut.kall.every((k) => k.auth === "Bearer tok" && k.redirect === "error"), `${id}: auth/redirect: ${ut.kall.map((k) => `${k.auth}/${k.redirect}`).join(", ")}`);
  if (kode === 1) {
    const linje2 = ut.linjer[1] ?? "";
    const g = linje2.startsWith("basevakt: rød: ") ? linje2.slice("basevakt: rød: ".length) : null;
    sjekk(id, g !== null && (grunn instanceof RegExp ? grunn.test(g) : g === grunn), `ventet grunnen ${grunn}, fikk ${vis}`);
    if (fast) sjekk("T4-fast", ut.linjer[0] === `::error title=basevakt::${FAST_ROD}`, `${id}: ventet den faste teksten, fikk ${ut.linjer[0]}`);
    else sjekk(id, ut.linjer[0] === `::error title=basevakt::${FEIL_LUKKER}${g}.`, `første linje: ${ut.linjer[0]}`);
  }
  if (id === "T4-push") sjekk(id, ut.kall.length === 0 && ut.linjer.length === 1, "push skal gi én linje og ingen kall");
}

{
  // Et uventet unntak (ikke Feil) fra fetch, fra lesingen av hendelsen eller fra json() på et svar med status 200 (F12,
  // Fable r7 E69) kastes videre med samme identitet.
  const jsonKaster = (vakt) => ({ status: 200, headers: new Headers(), json: async () => { throw vakt; } });
  for (const [id, oppsett] of [
    ["T4-unntak-hent", (vakt) => ({ ruter: () => { throw vakt; } })],
    ["T4-unntak-les", (vakt) => ({ ruter: standard(), les: () => { throw vakt; } })],
    ["T4-unntak-json", (vakt) => ({ ruter: bytt(TL_STI, jsonKaster(vakt)) })],
  ]) {
    const vakt = new Error("vaktpost");
    let kastet = null;
    try {
      await kjorMed(oppsett(vakt));
    } catch (e) {
      kastet = e;
    }
    sjekk(id, kastet === vakt, `ventet at vaktposten ble kastet videre, fikk ${kastet === null ? "ingen" : kastet}`);
  }
}
{
  // PR-nummeret og grenen i URL-ene (m6), og at bare én side leses når det ikke finnes flere.
  const gren = "x/y#z&ref=refs/heads/main";
  const hend = { action: "synchronize", pull_request: { number: 7, head: { sha: H, ref: gren } } };
  const ut = await kjorMed({ hend, ruter: standard({ nr: 7, gren, aktivitet: [aktRad(H, T_PUSH, `refs/heads/${gren}`)] }) });
  sjekk("T4-nummer", ut.kode === 0, `PR 7 skulle være grønn: ${ut.linjer.join(" | ")}`);
  const urler = ut.kall.map((k) => k.url);
  sjekk("T4-nummer", urler.length === 3 && urler.includes(`${API}/repos/${REPO}/pulls/7`) && urler.includes(`${API}/repos/${REPO}/issues/7/timeline?per_page=100`), `URL-ene: ${urler.join(", ")}`);
  const akt = urler.find((u) => new URL(u).pathname === AKT_STI);
  sjekk("T4-gren", akt !== undefined && new URL(akt).searchParams.getAll("ref").length === 1 && new URL(akt).searchParams.get("ref") === `refs/heads/${gren}`, `aktivitets-URL-en: ${akt}`);
}
{
  // Hver rad på hver side når dommen (Codex r2 på G, 20.12): 1–5 sider med 100 rader, og basebyttet på hver side og rad 0, 50
  // eller 99, for hver hendelse som leser tidslinjen. Sent bytte er fast rødt. Tidlig er grønt, og utskriften sier at det ble
  // talt, så et bytte som mistes på veien, er rødt begge veier.
  const FULL = Array.from({ length: 100 }, () => ({ event: "committed" }));
  let n = 0, kall = 0, avvik = 0;
  for (const hend of [hendelse("opened"), hendelse("synchronize"), hendelse("reopened"), hendelse("edited", { title: { from: "x" } })]) {
    for (let siste = 1; siste <= 5; siste++) for (let p = 1; p <= siste; p++) for (const rad of [0, 50, 99]) for (const sent of [false, true]) {
      n++;
      const sider = {};
      for (let k = 1; k <= siste; k++) {
        const rader = k === p ? FULL.with(rad, { event: "base_ref_changed", created_at: sent ? T_ETTER : T_FOR }) : FULL;
        sider[k] = [rader, siste === 1 ? undefined : k === 1 ? START(siste) : k === siste ? SLUTT(k) : MIDT(k, siste)];
      }
      const ut = await kjorMed({ hend, ruter: tlRuter(sider) });
      kall += ut.kall.length;
      const ventet = sent
        ? [1, `::error title=basevakt::${FAST_ROD}`, `basevakt: rød: basebyttet ${T_ETTER} er ikke eldre enn siste push 2026-01-01T00:00:02.000Z`]
        : [0, "basevakt: grønn: siste push 2026-01-01T00:00:02.000Z er senere enn 1 basebytte(r)."];
      if (JSON.stringify([ut.kode, ...ut.linjer]) !== JSON.stringify(ventet) || ut.kall.length !== siste + 2) {
        if (avvik++ < 5) feil.push(`T4-rader: ${hend.action}, ${siste} sider, ${sent ? "sent" : "tidlig"} bytte på side ${p} rad ${rad}: exit ${ut.kode}, ${ut.kall.length} kall: ${ut.linjer.join(" | ")}`);
      }
    }
  }
  sjekk("T4-rader", avvik === 0 && n === 360 && kall === 2040, `${avvik} avvik av ${n} og ${kall} kall, ventet 0 av 360 og 2040`);
  tall["T4-rader"] = `${n} tilfeller`;
}
{
  // Alle rekker av `last` (1–7) med slutt på side 2–5, og hver av sidene 2 til slutten uten rader (slutt på side 2–4), mot en
  // fasit skrevet fra setningen i E233. Fasiten gir siden der det skal være rødt, eller 0 for grønt, og antallet kall binder
  // «på den siden det sees». Grønt er hver rekke der n ikke synker, k+1 ≤ n og n ≤ slutten: 1 + 2 + 5 + 14.
  const fasitRekke = (rekke, slutt, tom) => {
    let storst = 0;
    for (let k = 1; k <= slutt; k++) {
      if (k === tom) return k;
      if (k === slutt) return k >= storst ? 0 : k;
      const tallet = rekke[k - 1];
      if (tallet < k + 1 || tallet < storst) return k;
      storst = tallet;
    }
  };
  let n = 0, gronne = 0, avvik = 0;
  for (let slutt = 2; slutt <= 5; slutt++) for (let nr = 0; nr < 7 ** (slutt - 1); nr++) {
    const rekke = Array.from({ length: slutt - 1 }, (_, i) => 1 + (Math.floor(nr / 7 ** i) % 7));
    for (let tom = 1; tom <= (slutt < 5 ? slutt : 1); tom++) {
      n++;
      const sider = {};
      for (let k = 1; k <= slutt; k++) sider[k] = [tom > 1 && k === tom ? [] : C, k === 1 ? START(rekke[0]) : k === slutt ? SLUTT(k) : MIDT(k, rekke[k - 1])];
      const ut = await kjorMed({ ruter: tlRuter(sider) });
      const rod = fasitRekke(rekke, slutt, tom > 1 ? tom : null);
      if (ut.kode !== (rod === 0 ? 0 : 1) || ut.kall.length !== 2 + (rod || slutt)) {
        if (avvik++ < 5) feil.push(`T4-rekker: last ${rekke}, slutt på side ${slutt}, tom side ${tom > 1 ? tom : "ingen"}: ventet ${rod === 0 ? "grønt" : `rødt på side ${rod}`}, fikk exit ${ut.kode} etter ${ut.kall.length - 2} sider: ${ut.linjer.at(-1)}`);
      }
      if (ut.kode === 0) gronne++;
    }
  }
  sjekk("T4-rekker", avvik === 0 && n === 3934 && gronne === 22, `${avvik} avvik av ${n}, ${gronne} grønne; ventet 0 av 3934 og 22`);
  tall["T4-rekker"] = `${n} rekker, ${gronne} grønne`;
}
// F11 (E69): antallet tilfeller og kall i T4 er literaler. De fire utenfor TILFELLER er de tre unntakene og T4-nummer.
sjekk("T4-dom", domNavn.size === 2, `navnene på de grønne utfallene er ${[...domNavn].join(", ")}, ventet to`);
sjekk("T4-antall", TILFELLER.length === 123 && kallTotalt === 447, `${TILFELLER.length} tilfeller og ${kallTotalt} kall, ventet 123 og 447 (F11)`);
tall.T4 = `${TILFELLER.length + 4} tilfeller, ${kallTotalt} kall`;

// ── T5: CLI-en ─────────────────────────────────────────────────────────────────
{
  const skript = join(HER, "..", "basevakt.mjs");
  const falsk = pathToFileURL(join(HER, "falsk-fetch.mjs")).href;
  const tmp = mkdtempSync(join(tmpdir(), "basevakt-t5-"));
  const hendelsesfil = join(tmp, "hendelse.json");
  const skriv = (h) => writeFileSync(hendelsesfil, JSON.stringify(h));
  skriv(hendelse("synchronize"));
  let kjoringer = 0;
  const kjorCli = (args, env, cwd = undefined) => {
    kjoringer++;
    try {
      return { kode: 0, ut: execFileSync(process.execPath, args, { encoding: "utf8", cwd, env: { PATH: process.env.PATH, ...env } }) };
    } catch (e) {
      if (typeof e.status === "number") return { kode: e.status, ut: (e.stdout ?? "") + (e.stderr ?? "") };
      throw e;
    }
  };
  const pr = (scenario) => ({ GITHUB_EVENT_NAME: "pull_request", GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: "tok", GITHUB_EVENT_PATH: hendelsesfil, BASEVAKT_T5: scenario });
  const lenke = join(tmp, "lenke");
  const kaller = join(tmp, "kaller");
  const guardrails = join(kaller, ".guardrails");
  const kopier = ["basevakt.mjs", "basevakt-lib.mjs", "bevis.mjs"].map((f) => [join(HER, "..", f), join(guardrails, f)]);
  try {
    const push = kjorCli([skript], { GITHUB_EVENT_NAME: "push" });
    sjekk("T5", push.kode === 0 && push.ut === "basevakt: hendelsen er push, ikke pull_request; ingenting å dømme.\n", `push: exit ${push.kode}: ${push.ut}`);
    const utenToken = kjorCli([skript], { GITHUB_EVENT_NAME: "pull_request", GITHUB_REPOSITORY: REPO, GITHUB_EVENT_PATH: hendelsesfil });
    sjekk("T5", utenToken.kode === 1 && utenToken.ut.startsWith(`::error title=basevakt::${FEIL_LUKKER}GITHUB_TOKEN mangler.\n`), `uten token: exit ${utenToken.kode}: ${utenToken.ut}`);
    // E51: CLI-en mot et falskt API med grønn og rød dom, uten endring i vakten.
    const gronn = kjorCli(["--import", falsk, skript], pr("gronn"));
    sjekk("T5", gronn.kode === 0 && /^basevakt: grønn: siste push 2026-01-01T00:00:02\.000Z er senere enn 1 basebytte\(r\)\.\n$/.test(gronn.ut), `grønn: exit ${gronn.kode}: ${gronn.ut}`);
    const rod = kjorCli(["--import", falsk, skript], pr("rod"));
    sjekk("T5", rod.kode === 1 && rod.ut.startsWith(`::error title=basevakt::${FAST_ROD}\n`), `rød: exit ${rod.kode}: ${rod.ut}`);
    // Selve basebyttet er fast rødt mot det grønne API-et, så CLI-en leser hendelsen skriv() la i fila (Codex r1 på G, 20.12).
    for (const changes of [BASE_ENDRET, { title: { from: "x" }, body: { from: "y" }, ...BASE_ENDRET }]) {
      skriv(hendelse("edited", changes));
      const base = kjorCli(["--import", falsk, skript], pr("gronn"));
      sjekk("T5", base.kode === 1 && base.ut === `::error title=basevakt::${FAST_ROD}\nbasevakt: rød: kjøringen ble startet av selve basebyttet (changes.base)\n`, `basebyttet, ${Object.keys(changes)}: exit ${base.kode}: ${base.ut}`);
    }
    // Tekst- og tittelendringer og `reopened` gjennom CLI-en, grønn og rød.
    for (const h of [hendelse("edited", { body: { from: "y" } }), hendelse("edited", { title: { from: "x" } }), hendelse("edited", { title: { from: "x" }, body: { from: "y" } }), hendelse("reopened")]) {
      const vis = `${h.action} ${JSON.stringify(h.changes)}`;
      skriv(h);
      const g = kjorCli(["--import", falsk, skript], pr("gronn"));
      sjekk("T5", g.kode === 0 && g.ut.startsWith("basevakt: grønn: "), `${vis}, grønn: exit ${g.kode}: ${g.ut}`);
      const r = kjorCli(["--import", falsk, skript], pr("rod"));
      sjekk("T5", r.kode === 1 && r.ut.startsWith(`::error title=basevakt::${FAST_ROD}\n`), `${vis}, rød: exit ${r.kode}: ${r.ut}`);
    }
    // E48: gjennom en lenket sti (katalogkobling på Windows, symlenke ellers) kjører vakten og dømmer.
    symlinkSync(join(HER, ".."), lenke, "junction");
    const lenket = kjorCli(["--import", falsk, join(lenke, "basevakt.mjs")], pr("rod"));
    sjekk("T5", lenket.kode === 1 && lenket.ut.startsWith(`::error title=basevakt::${FAST_ROD}\n`), `lenket sti: exit ${lenket.kode}: ${lenket.ut}`);
    // E68: kallerens layout. De tre filene ligger under `.guardrails` i en egen mappe, cwd er den mappa, og argumentet er
    // ordrett `.guardrails/basevakt.mjs`, som i check.yml. Grønn og rød dom.
    mkdirSync(kaller);
    mkdirSync(guardrails);
    for (const [fra, til] of kopier) copyFileSync(fra, til);
    const kallerGronn = kjorCli(["--import", falsk, ".guardrails/basevakt.mjs"], pr("gronn"), kaller);
    sjekk("T5", kallerGronn.kode === 0 && /^basevakt: grønn: siste push 2026-01-01T00:00:02\.000Z er senere enn 1 basebytte\(r\)\.\n$/.test(kallerGronn.ut), `kallerens layout, grønn: exit ${kallerGronn.kode}: ${kallerGronn.ut}`);
    const kallerRod = kjorCli(["--import", falsk, ".guardrails/basevakt.mjs"], pr("rod"), kaller);
    sjekk("T5", kallerRod.kode === 1 && kallerRod.ut.startsWith(`::error title=basevakt::${FAST_ROD}\n`), `kallerens layout, rød: exit ${kallerRod.kode}: ${kallerRod.ut}`);
  } finally {
    // E62: bare koblingen og kopiene fjernes (unlinkSync, ikke det koblingen peker på), og så de tomme mappene. Aldri
    // `recursive` her.
    const fjern = (f, fn) => {
      try {
        fn(f);
      } catch (e) {
        if (e?.code !== "ENOENT") throw e;
      }
    };
    fjern(lenke, unlinkSync);
    for (const [, til] of kopier) fjern(til, unlinkSync);
    fjern(guardrails, rmdirSync);
    fjern(kaller, rmdirSync);
    unlinkSync(hendelsesfil);
    rmdirSync(tmp);
  }
  sjekk("T5", kjoringer === 17, `${kjoringer} kjøringer, ventet 17`);
  tall.T5 = `${kjoringer} kjøringer`;
}

// ── T6: arbeidsflytene er låst tekst (E50) ────────────────────────────────────
{
  // Fila uten rene kommentarlinjer og tomme linjer skal være lik teksten her, hele fila. En endring i fila (også en
  // pinne Dependabot flytter) er rød til teksten følger med (K, Fable r5 E50).
  const bare = (sti) => readFileSync(join(HER, "..", sti), "utf8").replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim() !== "" && !/^\s*#/.test(l));
  const lik = (id, sti, ventet) => {
    const fil = bare(sti);
    const i = fil.findIndex((l, n) => l !== ventet[n]);
    const forskjell = i === -1 && fil.length !== ventet.length ? Math.min(fil.length, ventet.length) : i;
    sjekk(id, forskjell === -1, `${sti} avviker fra den låste teksten ved kodelinje ${forskjell + 1}: ${JSON.stringify(fil[forskjell])} mot ${JSON.stringify(ventet[forskjell])}`);
  };
  lik("T6", ".github/workflows/check.yml", [
    "name: guardrails",
    "on:",
    "  workflow_call:",
    "    inputs:",
    "      ref:",
    "        description: \"Not needed: the scripts are always fetched from the commit in `uses:`. If it is set, it must be that same commit, and the check is red otherwise.\"",
    "        required: false",
    "        type: string",
    "      supabase_project_ref:",
    "        description: \"Supabase project ref — set it (plus the SUPABASE_ACCESS_TOKEN secret) to enable the database Security Advisor check. Leave empty to skip.\"",
    "        required: false",
    "        type: string",
    "        default: \"\"",
    "    secrets:",
    "      SUPABASE_ACCESS_TOKEN:",
    "        description: \"Supabase personal/management access token for the Advisor check. Required when supabase_project_ref is set: the check is red without it, except in runs started by Dependabot.\"",
    "        required: false",
    "jobs:",
    "  guardrails:",
    "    runs-on: ubuntu-latest",
    "    permissions:",
    "      contents: read",
    "      pull-requests: read",
    "    timeout-minutes: 10",
    "    steps:",
    "      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0",
    "        with:",
    "          node-version: 20",
    "      - name: Checkout calling repo",
    "        uses: actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5 # v4.3.1",
    "        with:",
    "          persist-credentials: false",
    "      - name: Fetch guardrails script",
    "        uses: actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5 # v4.3.1",
    "        with:",
    "          repository: rogeragerup-code/agertechai-guardrails",
    "          ref: ${{ job.workflow_sha }}",
    "          path: .guardrails",
    "          persist-credentials: false",
    "      - name: The scripts are from the same commit as this workflow",
    "        env:",
    "          SHA: ${{ job.workflow_sha }}",
    "          REF: ${{ inputs.ref }}",
    "        run: |",
    "          [[ \"$SHA\" =~ ^[0-9a-f]{40}$ ]] || { echo \"::error::job.workflow_sha is not a commit SHA, so it is not known which scripts this check runs.\"; exit 1; }",
    "          [ -z \"$REF\" ] || [ \"$REF\" = \"$SHA\" ] || { echo \"::error::ref: in the caller's guardrails.yml is not the commit in uses:. Remove ref:, the scripts are always fetched from the commit in uses:.\"; exit 1; }",
    "          [ \"$(git -C .guardrails rev-parse HEAD)\" = \"$SHA\" ] || { echo \"::error::The scripts in .guardrails are not from the commit in uses:.\"; exit 1; }",
    "          CHANGED=\"$(git -C .guardrails status --porcelain)\"",
    "          [ -z \"$CHANGED\" ] || { echo \"::error::A file in .guardrails is not as it is in the commit in uses:.\"; exit 1; }",
    "      - name: Basevakt (påkrevde sjekker mot dagens base)",
    "        env:",
    "          GITHUB_TOKEN: ${{ github.token }}",
    "        run: |",
    "          node .guardrails/basevakt.mjs",
    "          grep -qx \"basevakt_gronn=true\" \"$GITHUB_OUTPUT\" || { echo \"::error::This check is not proven to have run: basevakt.mjs exited 0 without writing basevakt_gronn=true. That is its last act, and it only happens when everything is judged green.\"; exit 1; }",
    "      - name: Run guardrails (code)",
    "        run: |",
    "          node .guardrails/guardrails.mjs .",
    "          grep -qx \"guardrails_gronn=true\" \"$GITHUB_OUTPUT\" || { echo \"::error::This check is not proven to have run: guardrails.mjs exited 0 without writing guardrails_gronn=true. That is its last act, and it only happens when everything is judged green.\"; exit 1; }",
    "      - name: Run Supabase Security Advisor (database)",
    "        env:",
    "          SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}",
    "          SUPABASE_PROJECT_REF: ${{ inputs.supabase_project_ref }}",
    "        run: |",
    "          node .guardrails/db-advisor.mjs .",
    "          grep -qx \"advisor_gronn=true\" \"$GITHUB_OUTPUT\" || { echo \"::error::This check is not proven to have run: db-advisor.mjs exited 0 without writing advisor_gronn=true. That is its last act, and it only happens when everything is judged green.\"; exit 1; }",
  ]);
  lik("T6-selftest", ".github/workflows/selftest.yml", [
    "name: selftest",
    "on:",
    "  push:",
    "    branches: [main]",
    "  pull_request:",
    "permissions:",
    "  contents: read",
    "jobs:",
    "  selftest:",
    "    runs-on: ubuntu-latest",
    "    timeout-minutes: 10",
    "    steps:",
    "      - uses: actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5 # v4.3.1",
    "        with:",
    "          persist-credentials: false",
    "      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0",
    "        with:",
    "          node-version: 20",
    "      - name: Selvtestene",
    "        run: |",
    "          npm test",
    "          grep -qx \"test_run_gronn=true\" \"$GITHUB_OUTPUT\" || { echo \"::error::This check is not proven to have run: test/run.mjs exited 0 without writing test_run_gronn=true. That is its last act, and it only happens when everything is judged green.\"; exit 1; }",
    "          grep -qx \"test_basevakt_gronn=true\" \"$GITHUB_OUTPUT\" || { echo \"::error::This check is not proven to have run: test/basevakt.mjs exited 0 without writing test_basevakt_gronn=true. That is its last act, and it only happens when everything is judged green.\"; exit 1; }",
    "          grep -qx \"test_db_advisor_gronn=true\" \"$GITHUB_OUTPUT\" || { echo \"::error::This check is not proven to have run: test/db-advisor.mjs exited 0 without writing test_db_advisor_gronn=true. That is its last act, and it only happens when everything is judged green.\"; exit 1; }",
    "          grep -qx \"test_bevis_gronn=true\" \"$GITHUB_OUTPUT\" || { echo \"::error::This check is not proven to have run: test/bevis.mjs exited 0 without writing test_bevis_gronn=true. That is its last act, and it only happens when everything is judged green.\"; exit 1; }",
  ]);
  // E68: inngangsfila uten kommentarlinjer og tomme linjer er lik teksten her, så en betingelse lagt til er rød. Det samme
  // gjelder inngangen til Advisor (E210).
  for (const [fil, lib, kall, navn] of [
    ["basevakt.mjs", "./basevakt-lib.mjs", "kjor()", "basevakt"],
    ["db-advisor.mjs", "./db-advisor-lib.mjs", 'kjor({ rot: process.argv[2] || "." })', "advisor"],
  ]) {
    const inngang = readFileSync(join(HER, "..", fil), "utf8").replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim() !== "" && !/^\s*\/\//.test(l));
    const INNGANG = [
      "#!/usr/bin/env node",
      'import { bevist } from "./bevis.mjs";',
      `import { kjor } from "${lib}";`,
      `const { kode, dom, linjer } = await ${kall};`,
      "for (const l of linjer) console.log(l);",
      "if (kode !== 0) process.exitCode = 1;",
      `if (kode === 0) bevist("${navn}", [dom], 1);`,
    ];
    sjekk("T6-inngang", JSON.stringify(inngang) === JSON.stringify(INNGANG), `${fil} uten kommentarer er ${JSON.stringify(inngang)}`);
  }
  // E235: bare nøyaktig 0 er grønt. De ekte inngangene kjøres mot et regelbibliotek som gir hver av disse kodene: en rød gren
  // som mister koden sin, skrev feilen og gikk ut med 0 (Codex r2 på G, 20.12), og Node godtar også teksten "0". Beviset
  // skrives for nøyaktig 0 med et navn på utfallet, og ellers aldri: `return { kode: 0 }` lagt inn et nytt sted må si hva som er dømt.
  const NAVN = 'dom: "utfallet"';
  const KODER = {
    null0: `kode: 0, ${NAVN}`, en: `kode: 1, ${NAVN}`, to: `kode: 2, ${NAVN}`, udefinert: `kode: undefined, ${NAVN}`, null: `kode: null, ${NAVN}`, tekst: `kode: "0", ${NAVN}`,
    kast: "kode: (() => { throw new Error('vaktpost'); })()", "uten navn": "kode: 0", "tomt navn": 'kode: 0, dom: ""', "navnet er et tall": "kode: 0, dom: 1",
    // Biblioteket har meldt en feil i exit-koden og gir så et grønt utfall: inngangen nullstiller den ikke (Codex r2 F5, 26.12).
    satt: `kode: (process.exitCode = 1, 0), ${NAVN}`,
  };
  const rot = mkdtempSync(join(tmpdir(), "basevakt-t6-"));
  let inngangskjoringer = 0;
  copyFileSync(join(HER, "..", "bevis.mjs"), join(rot, "bevis.mjs"));
  const bevisfil = join(rot, "output");
  for (const [inngangen, lib, bevis] of [["basevakt.mjs", "basevakt-lib.mjs", "basevakt"], ["db-advisor.mjs", "db-advisor-lib.mjs", "advisor"]]) {
    copyFileSync(join(HER, "..", inngangen), join(rot, inngangen));
    for (const [navn, kode] of Object.entries(KODER)) {
      inngangskjoringer++;
      writeFileSync(join(rot, lib), `export const kjor = async () => ({ ${kode}, linjer: ["linjen"] });\n`);
      writeFileSync(bevisfil, "");
      let exit = 0, ut = "";
      try {
        ut = execFileSync(process.execPath, [join(rot, inngangen)], { encoding: "utf8", stdio: "pipe", env: { PATH: process.env.PATH, GITHUB_OUTPUT: bevisfil } });
      } catch (e) {
        if (typeof e.status !== "number") throw e;
        exit = e.status;
        ut = (e.stdout + e.stderr).replaceAll("\r\n", "\n"); // Node skriver CRLF på Windows
      }
      // Linjene skrives før dommen, og en rød som kaster, sier hvorfor.
      // En kode som bare er rød, skriver linja og ingenting mer: et unntak etter den er noe annet enn dommen.
      const grunn = navn === "kast" ? "Error: vaktpost\n" : navn === "satt" ? `Error: proof ${bevis}: the exit code is already 1\n` : navn.includes("navn") ? `Error: proof ${bevis}: what is judged green is not a list of names\n` : null;
      sjekk("T6-grunn", grunn === null ? ut.replaceAll("\r\n", "\n") === "linjen\n" : ut.includes(grunn), `${inngangen} med ${kode} skrev ikke ${JSON.stringify(grunn ?? "linjen\n")}: ${ut}`);
      const skrevet = readFileSync(bevisfil, "utf8");
      sjekk("T6-bevis", skrevet === (navn === "null0" ? `${bevis}_gronn=true\n` : ""), `${inngangen} med ${kode} skrev ${JSON.stringify(skrevet)}`);
      sjekk("T6-kode", exit === (navn === "null0" ? 0 : 1), `${inngangen} med ${kode}: exit ${exit}`);
    }
  }
  rmSync(rot, { recursive: true }); // bare mappa denne testen laget med mkdtemp, uten koblinger
  sjekk("T6-kode", inngangskjoringer === 22, `${inngangskjoringer} kjøringer, ventet 22`);
  // Registreringen (Codex r1, rad 14): CI-steget er `npm test`, og `npm test` kjører alle testene.
  const pakke = JSON.parse(readFileSync(join(HER, "..", "package.json"), "utf8"));
  sjekk("T6-selftest", pakke.scripts?.test === "node test/run.mjs && node test/basevakt.mjs && node test/db-advisor.mjs && node test/bevis.mjs", `scripts.test er ${JSON.stringify(pakke.scripts?.test)}`);
  tall.T6 = `check.yml, selftest.yml, scripts.test og de to inngangsfilene med ${inngangskjoringer} koder`;
}

if (feil.length) {
  console.error("✗ basevakt-selvtesten FEILET:");
  for (const f of feil) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ basevakt-selvtesten bestått: ${Object.entries(tall).map(([k, v]) => `${k} ${v}`).join("; ")}.`);
bevist("test_basevakt", Object.keys(tall), 10);
