#!/usr/bin/env node
/**
 * Selvtest for basevakt.mjs. Kjør: node test/basevakt.mjs
 *
 * T1 invarianttest mot en egen fasit for regel V': genererte tidslinjer med opptil to aktivitetsoppføringer og to hendelser
 * på et bredt alfabet, og tre oppføringer med tre og fire hendelser på et lite alfabet (E18). T2 E11 og hode nå, på et
 * mindre utvalg. T3 de fire målte tidslinjene (anonymisert, test/fixtures-basevakt) er røde, og en kontroll laget her (en
 * ny push etter byttet) er grønn. T4 hele vakten med ekte Response-objekter og en falsk fetch: paginering, Link-formene,
 * taket på sider, feil lukker, PR-nummeret og grenen i URL-en, tokenet og `redirect: "error"`. T5 CLI-en som barneprosess.
 * T6 check.yml: steget står før kodeskanningen, uten `if`, og jobben har `pull-requests: read`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { API, FAST_ROD, dom, kjor } from "../basevakt.mjs";

const HER = dirname(fileURLToPath(import.meta.url));
const feil = [];
const tall = {};
function sjekk(id, ok, tekst) {
  if (!ok) feil.push(`${id}: ${tekst}`);
}

// ── Fasiten, skrevet for seg (ingen import fra vakten) ─────────────────────────
const FASIT_UNNTAK = ["automatic_base_change_failed", "base_ref_force_pushed", "base_ref_deleted"];
function fasitTid(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s) ? Date.parse(s) : NaN;
}
function fasit({ action, medBase, hodeSha, hodeNa, aktivitet, tidslinje }) {
  if (action === "edited" && medBase) return false;
  if (hodeNa !== hodeSha) return false;
  const tider = aktivitet.filter((a) => a.after === hodeSha).map((a) => fasitTid(a.timestamp));
  if (tider.length === 0 || tider.some(Number.isNaN)) return false;
  const push = Math.min(...tider);
  return tidslinje.every((e) => {
    if (!(typeof e.event === "string" && e.event.includes("base") && !FASIT_UNNTAK.includes(e.event))) return true;
    const t = fasitTid(e.created_at);
    return !Number.isNaN(t) && push > t;
  });
}

const H = "a".repeat(40);
const ANNEN = "b".repeat(40);
const T = ["2026-01-01T00:00:01Z", "2026-01-01T00:00:02Z", "2026-01-01T00:00:03Z", "ikke-en-tid"];
const NAVN = ["base_ref_changed", "automatic_base_change_succeeded", "base_xyz", ...FASIT_UNNTAK, "committed", "commented"];
const AKT = [];
for (const after of [H, ANNEN]) for (const activity_type of ["push", "force_push"]) for (const timestamp of T) AKT.push({ after, activity_type, timestamp });
AKT.push({ after: H, activity_type: "branch_creation", timestamp: T[0] });
const TL = [];
for (const event of NAVN) for (const t of [...T, undefined]) TL.push(t === undefined ? { event } : { event, created_at: t });
const lister = (valg) => [[], ...valg.map((a) => [a]), ...valg.flatMap((a) => valg.map((b) => [a, b]))];

function hendelse(action, medBase, sha = H) {
  const h = { action, pull_request: { number: 1, head: { sha, ref: "gren1" } } };
  if (medBase) h.changes = { base: { ref: { from: "gren2" }, sha: { from: ANNEN } } };
  return h;
}

// ── T1: invarianttesten ────────────────────────────────────────────────────────
{
  const synk = hendelse("synchronize", false);
  const kjoring = (navn, akter, tidslinjer) => {
    let n = 0, gronne = 0, avvik = 0, gronnMedBytte = 0;
    for (const aktivitet of akter) {
      for (const tidslinje of tidslinjer) {
        n++;
        const ventet = fasit({ action: "synchronize", medBase: false, hodeSha: H, hodeNa: H, aktivitet, tidslinje });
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
    return `${n} tilfeller, ${gronne} grønne (${gronnMedBytte} med et bytte før push)`;
  };
  const bred = kjoring("opptil to", lister(AKT), lister(TL));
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
    { after: H, activity_type: "push", timestamp: tider[0] },
    { after: H, activity_type: "force_push", timestamp: tider[1] },
    { after: H, activity_type: "push", timestamp: tider[2] },
    { after: ANNEN, activity_type: "push", timestamp: tider[0] },
  ];
  const lang = kjoring("tre og fire", tupler(liteAkt, 3), [...tupler(liteTl, 3), ...tupler(liteTl, 4)]);
  tall.T1 = `opptil to: ${bred}; tre og fire: ${lang}`;
}

// ── T2: E11 og hode nå ─────────────────────────────────────────────────────────
{
  let n = 0, avvik = 0;
  const små = (valg) => [[], ...valg.map((a) => [a])];
  for (const [action, medBase] of [["synchronize", false], ["edited", true], ["edited", false], ["synchronize", true], ["opened", false]]) {
    for (const hodeNa of [H, ANNEN]) {
      for (const aktivitet of små(AKT)) {
        for (const tidslinje of små(TL)) {
          n++;
          const ventet = fasit({ action, medBase, hodeSha: H, hodeNa, aktivitet, tidslinje });
          const d = dom({ hendelse: hendelse(action, medBase), hodeNa, aktivitet, tidslinje });
          if (d.gronn !== ventet && avvik++ < 5) feil.push(`T2: ${action} medBase=${medBase} hodeNa=${hodeNa === H ? "H" : "annen"}: ventet ${ventet}, fikk ${d.gronn}`);
          if (action === "edited" && medBase && d.gronn === false && !d.fast) {
            if (avvik++ < 5) feil.push("T2: E11 ga ikke den faste røde teksten");
          }
        }
      }
    }
  }
  sjekk("T2", avvik === 0, `${avvik} av ${n} avvik`);
  tall.T2 = `${n} tilfeller`;
}

// ── T3: de målte tidslinjene ───────────────────────────────────────────────────
{
  const mappe = join(HER, "fixtures-basevakt");
  const filer = readdirSync(mappe).filter((f) => f.endsWith(".json")).sort();
  sjekk("T3", filer.length === 4, `ventet 4 målte tidslinjer, fant ${filer.length}`);
  for (const f of filer) {
    const fx = JSON.parse(readFileSync(join(mappe, f), "utf8"));
    const synk = hendelse("synchronize", false, fx.hodeNa);
    const d = dom({ hendelse: synk, hodeNa: fx.hodeNa, aktivitet: fx.aktivitet, tidslinje: fx.tidslinje });
    sjekk("T3", d.gronn === false && d.fast === true, `${f}: regel V' skulle gi fast rødt, fikk ${JSON.stringify(d)}`);
    if (fx.hendelse) {
      const e = dom({ hendelse: fx.hendelse, hodeNa: fx.hodeNa, aktivitet: [], tidslinje: [] });
      sjekk("T3", e.gronn === false && e.fast === true, `${f}: den målte edited-hendelsen med tom tidslinje skulle gi fast rødt (E11)`);
    }
    // Kontroll laget her, ikke målt: en push etter siste bytte gjør den grønn.
    const siste = Math.max(...fx.tidslinje.filter((e) => e.event.includes("base")).map((e) => Date.parse(e.created_at)));
    const ny = "c".repeat(40);
    const etter = { after: ny, activity_type: "push", timestamp: new Date(siste + 60_000).toISOString().replace(".000Z", "Z") };
    const k = dom({ hendelse: hendelse("synchronize", false, ny), hodeNa: ny, aktivitet: [...fx.aktivitet, etter], tidslinje: fx.tidslinje });
    sjekk("T3", k.gronn === true, `${f}: kontrollen med en push etter byttet skulle være grønn, fikk ${JSON.stringify(k)}`);
  }
  tall.T3 = `${filer.length} målte tidslinjer røde, kontrollene grønne`;
}

// ── T4: hele vakten med en falsk fetch ─────────────────────────────────────────
const REPO = "eier/repo";
const T_FOR = "2026-01-01T00:00:01Z";
const T_PUSH = "2026-01-01T00:00:02Z";
const T_ETTER = "2026-01-01T00:00:03Z";

function svar(status, kropp, link) {
  const headers = link ? { link } : {};
  return new Response(typeof kropp === "string" ? kropp : JSON.stringify(kropp), { status, headers });
}

async function kjorMed({ navn = "pull_request", hend = hendelse("synchronize", false), env = {}, ruter }) {
  const kall = [];
  const hent = async (url, valg) => {
    kall.push({ url, auth: valg?.headers?.Authorization, redirect: valg?.redirect });
    const r = ruter(url);
    return r ?? svar(404, { message: "Not Found" });
  };
  const full = { GITHUB_EVENT_NAME: navn, GITHUB_EVENT_PATH: "/hendelse.json", GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: "tok", ...env };
  for (const k of Object.keys(full)) if (full[k] === undefined) delete full[k];
  const les = (sti) => {
    if (sti !== "/hendelse.json") throw new Error(`uventet sti ${sti}`);
    return typeof hend === "string" ? hend : JSON.stringify(hend);
  };
  const ut = await kjor({ env: full, les, hent });
  return { ...ut, kall };
}

function standard({ pull = H, aktivitet = [{ after: H, activity_type: "push", timestamp: T_PUSH }], tidslinje = [{ event: "base_ref_changed", created_at: T_FOR }], nr = 1 } = {}) {
  return (url) => {
    const u = new URL(url);
    if (u.pathname === `/repos/${REPO}/pulls/${nr}`) return svar(200, { number: nr, head: { sha: pull } });
    if (u.pathname === `/repos/${REPO}/activity`) return svar(200, aktivitet);
    if (u.pathname === `/repos/${REPO}/issues/${nr}/timeline`) return svar(200, tidslinje);
    return null;
  };
}

const TILFELLER = [
  ["T4-gronn", { ruter: standard() }, 0],
  ["T4-push", { navn: "push", ruter: () => svar(599, "push skal ikke kalle API-et") }, 0],
  ["T4-bytte-etter", { ruter: standard({ tidslinje: [{ event: "automatic_base_change_succeeded", created_at: T_ETTER }] }) }, 1, true],
  ["T4-E11", { hend: hendelse("edited", true), ruter: standard() }, 1, true],
  ["T4-404", { ruter: (url) => (new URL(url).pathname.endsWith("/timeline") ? svar(404, { message: "Not Found" }) : standard()(url)) }, 1],
  ["T4-403", { ruter: (url) => (new URL(url).pathname.endsWith("/activity") ? svar(403, { message: "Resource not accessible by integration" }) : standard()(url)) }, 1],
  ["T4-500-pull", { ruter: (url) => (new URL(url).pathname.includes("/pulls/") ? svar(500, "feil") : standard()(url)) }, 1],
  ["T4-ikke-json", { ruter: (url) => (new URL(url).pathname.endsWith("/timeline") ? svar(200, "<html>") : standard()(url)) }, 1],
  ["T4-objekt", { ruter: (url) => (new URL(url).pathname.endsWith("/timeline") ? svar(200, { items: [] }) : standard()(url)) }, 1],
  ["T4-pull-liste", { ruter: (url) => (new URL(url).pathname.includes("/pulls/") ? svar(200, []) : standard()(url)) }, 1],
  ["T4-hode-na", { ruter: standard({ pull: ANNEN }) }, 1],
  ["T4-ingen-oppforing", { ruter: standard({ aktivitet: [{ after: ANNEN, activity_type: "push", timestamp: T_PUSH }] }) }, 1],
  ["T4-token", { env: { GITHUB_TOKEN: undefined }, ruter: standard() }, 1],
  ["T4-tom-token", { env: { GITHUB_TOKEN: "" }, ruter: standard() }, 1],
  ["T4-repo", { env: { GITHUB_REPOSITORY: "eier/repo\n::error::x" }, ruter: standard() }, 1],
  ["T4-hendelse-ikke-json", { hend: "{", ruter: standard() }, 1],
  ["T4-uten-pr", { hend: { action: "synchronize" }, ruter: standard() }, 1],
  ["T4-uten-sha", { hend: { action: "synchronize", pull_request: { number: 1, head: { ref: "gren1" } } }, ruter: standard() }, 1],
];

const sider = (forste, andre, andreStatus = 200, lenke = `${API}/repos/${REPO}/issues/1/timeline?per_page=100&page=2`) => (url) => {
  const u = new URL(url);
  if (u.pathname === `/repos/${REPO}/issues/1/timeline`) {
    if (u.searchParams.get("page") === "2") return svar(andreStatus, andre);
    return svar(200, forste, `<${lenke}>; rel="next", <${lenke}>; rel="last"`);
  }
  return standard()(url);
};
TILFELLER.push(
  ["T4-side2-bytte", { ruter: sider([{ event: "committed" }], [{ event: "base_ref_changed", created_at: T_ETTER }]) }, 1, true],
  ["T4-side2-gronn", { ruter: sider([{ event: "committed" }], [{ event: "base_ref_changed", created_at: T_FOR }]) }, 0],
  ["T4-side2-feiler", { ruter: sider([{ event: "committed" }], { message: "boom" }, 502) }, 1],
  ["T4-lenke-ut", { ruter: sider([], [], 200, "https://evil.example/repos/eier/repo/issues/1/timeline?page=2") }, 1],
);
for (const vert of ["http://api.github.com", "https://api.github.com:8443", "https://api.github.com.evil.example", "https://api.github.com@evil.example"]) {
  TILFELLER.push(["T4-lenke-ut", { form: vert, ruter: sider([], [], 200, `${vert}/repos/${REPO}/issues/1/timeline?per_page=100&page=2`) }, 1]);
}

// E15: en neste-lenke vakten ikke kan lese, er rød (feil lukker), ikke «ingen flere sider». Formene er Fables (r4).
const TL_STI = `/repos/${REPO}/issues/1/timeline`;
const AKT_STI = `/repos/${REPO}/activity`;
const L2 = `${API}${TL_STI}?per_page=100&page=2`;
const aktLenke = (ref, side) => `${API}${AKT_STI}?ref=${ref}&per_page=100&page=${side}`;
const medLink = (sti, link) => (url) => {
  const r = standard()(url);
  if (r && new URL(url).pathname === sti) r.headers.set("link", link);
  return r;
};
for (const [sti, link] of [
  [TL_STI, `<${L2}>; rel=next`],
  [TL_STI, `<${L2}>; rel="next"; title="x"`],
  [TL_STI, `<${L2}>; rel="next last"`],
  [TL_STI, `<${L2}>; REL="next"`],
  [TL_STI, `<${L2}>; rel='next'`],
  [AKT_STI, `<${aktLenke("refs%2Fheads%2Fa,b", 2)}>; rel="next"`],
]) {
  TILFELLER.push(["T4-lenke-ulesbar", { form: link, ruter: medLink(sti, link) }, 1]);
}
// Kostnadskontrollen: siste side, der grennavnet next-16 bare står inne i URL-ene.
const prev = `<${aktLenke("refs%2Fheads%2Fnext-16", 1)}>; rel="prev", <${aktLenke("refs%2Fheads%2Fnext-16", 1)}>; rel="first"`;
TILFELLER.push(["T4-lenke-prev", { form: prev, ruter: medLink(AKT_STI, prev) }, 0]);

for (const [id, { form, ...oppsett }, kode, fast] of TILFELLER) {
  const ut = await kjorMed(oppsett);
  sjekk(id, ut.kode === kode, `${form ? `(${form}) ` : ""}ventet exit ${kode}, fikk ${ut.kode}: ${ut.linjer.join(" | ")}`);
  sjekk(id, ut.kall.every((k) => k.url.startsWith(`${API}/repos/${REPO}/`)), `kall utenfor ${API}/repos/${REPO}/: ${ut.kall.map((k) => k.url).join(", ")}`);
  if (kode === 1) {
    sjekk(id, ut.linjer[0]?.startsWith("::error title=basevakt::"), `første linje er ikke en ::error: ${ut.linjer[0]}`);
    if (fast) sjekk(id, ut.linjer[0] === `::error title=basevakt::${FAST_ROD}`, `ventet den faste teksten, fikk ${ut.linjer[0]}`);
    else sjekk(id, ut.linjer[0] !== `::error title=basevakt::${FAST_ROD}`, "feil lukker skal ikke gi teksten om basebytte");
  }
  if (id === "T4-push") sjekk(id, ut.kall.length === 0 && ut.linjer.length === 1, "push skal gi én linje og ingen kall");
}

{
  // PR-nummeret og grenen i URL-ene (m6), og at bare én side leses når det ikke finnes flere.
  const hend = { action: "synchronize", pull_request: { number: 7, head: { sha: H, ref: "x/y#z&ref=refs/heads/main" } } };
  const ut = await kjorMed({ hend, ruter: standard({ nr: 7 }) });
  sjekk("T4-nummer", ut.kode === 0, `PR 7 skulle være grønn: ${ut.linjer.join(" | ")}`);
  const urler = ut.kall.map((k) => k.url);
  sjekk("T4-nummer", urler.includes(`${API}/repos/${REPO}/pulls/7`) && urler.includes(`${API}/repos/${REPO}/issues/7/timeline?per_page=100`), `URL-ene: ${urler.join(", ")}`);
  const akt = urler.find((u) => new URL(u).pathname === `/repos/${REPO}/activity`);
  sjekk("T4-gren", akt !== undefined && new URL(akt).searchParams.getAll("ref").length === 1 && new URL(akt).searchParams.get("ref") === "refs/heads/x/y#z&ref=refs/heads/main", `aktivitets-URL-en: ${akt}`);
  sjekk("T4-token-sendt", ut.kall.every((k) => k.auth === "Bearer tok"), "tokenet ble ikke sendt som Bearer");
  // E17: en omdirigering kunne sendt tokenet videre; hvert kall skal be fetch feile på den.
  sjekk("T4-token-sendt", ut.kall.every((k) => k.redirect === "error"), `redirect er ikke "error" i hvert kall: ${ut.kall.map((k) => k.redirect).join(", ")}`);
}
{
  // En Link som peker på seg selv: vakten gir opp etter 50 sider og er rød. Tallet står her og importeres ikke (E16), og
  // ruteren svarer 599 fra kall 60 til tidslinjen, så en vakt uten tak ender også.
  const TAK = 50;
  const lenke = `${API}/repos/${REPO}/issues/1/timeline?per_page=100&page=2`;
  let tlKall = 0;
  const ut = await kjorMed({
    ruter: (url) => {
      if (!new URL(url).pathname.endsWith("/timeline")) return standard()(url);
      tlKall++;
      return tlKall >= 60 ? svar(599, "for mange kall") : svar(200, [], `<${lenke}>; rel="next"`);
    },
  });
  sjekk("T4-maks", ut.kode === 1 && tlKall === TAK && ut.linjer[1] === `basevakt: rød: mer enn ${TAK} sider fra /repos/${REPO}/issues/1/timeline`, `ventet rødt etter ${TAK} sider, fikk exit ${ut.kode} etter ${tlKall}: ${ut.linjer.join(" | ")}`);
}
tall.T4 = `${TILFELLER.length + 2} tilfeller`;

// ── T5: CLI-en ─────────────────────────────────────────────────────────────────
{
  const skript = join(HER, "..", "basevakt.mjs");
  const kjorCli = (env) => {
    try {
      return { kode: 0, ut: execFileSync("node", [skript], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } }) };
    } catch (e) {
      if (typeof e.status === "number") return { kode: e.status, ut: (e.stdout ?? "") + (e.stderr ?? "") };
      throw e;
    }
  };
  const push = kjorCli({ GITHUB_EVENT_NAME: "push" });
  sjekk("T5", push.kode === 0 && /ikke pull_request; ingenting å dømme/.test(push.ut), `push: exit ${push.kode}: ${push.ut}`);
  const utenToken = kjorCli({ GITHUB_EVENT_NAME: "pull_request", GITHUB_REPOSITORY: REPO, GITHUB_EVENT_PATH: join(HER, "ingen-slik-fil.json") });
  sjekk("T5", utenToken.kode === 1 && utenToken.ut.startsWith("::error title=basevakt::"), `uten token: exit ${utenToken.kode}: ${utenToken.ut}`);
  tall.T5 = "2 kjøringer";
}

// ── T6: check.yml ──────────────────────────────────────────────────────────────
{
  const yml = readFileSync(join(HER, "..", ".github", "workflows", "check.yml"), "utf8").replace(/\r\n/g, "\n");
  const linjer = yml.split("\n");
  const kode = linjer.filter((l) => !/^\s*#/.test(l));
  sjekk("T6", !kode.some((l) => /^\s*-?\s*if:/.test(l)), "check.yml har en `if:` (en hoppet jobb eller et hoppet steg er bestått)");
  const vakt = kode.findIndex((l) => l.trim() === "run: node .guardrails/basevakt.mjs");
  const skann = kode.findIndex((l) => l.trim() === "run: node .guardrails/guardrails.mjs .");
  sjekk("T6", vakt !== -1 && kode.filter((l) => l.trim() === "run: node .guardrails/basevakt.mjs").length === 1, "steget `run: node .guardrails/basevakt.mjs` står ikke nøyaktig én gang");
  sjekk("T6", vakt !== -1 && skann !== -1 && vakt < skann, "basevakten står ikke før kodeskanningen");
  sjekk("T6", kode.some((l) => l.trim() === "GITHUB_TOKEN: ${{ github.token }}"), "steget får ikke GITHUB_TOKEN");
  sjekk("T6", kode.some((l) => l.trim() === "pull-requests: read") && kode.some((l) => l.trim() === "contents: read"), "jobben mangler `pull-requests: read` eller `contents: read`");
  sjekk("T6", !kode.some((l) => /:\s*write\s*$/.test(l)), "check.yml gir en skrivetilgang");
  tall.T6 = "check.yml";
}

if (feil.length) {
  console.error("✗ basevakt-selvtesten FEILET:");
  for (const f of feil) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ basevakt-selvtesten bestått: ${Object.entries(tall).map(([k, v]) => `${k} ${v}`).join("; ")}.`);
