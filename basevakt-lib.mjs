/**
 * Basevakten: en PR kan ikke merges med påkrevde sjekker som kjørte mot en annen base enn den PR-en har ved merge.
 *
 * Klassen (19.12.2026, målt i et privat repo 2026-10-25 og i et testrepo): når forelderen i en stablet PR merges og grenen slettes, flytter
 * GitHub barnet til main («automatisk basebytte»). Byttet er hendelsen `pull_request` `edited`, og den kjører ikke en
 * arbeidsflyt uten `edited` i `types`. Sjekkene som står grønt, kjørte da mot den gamle basen, og barnet kan merges på dem.
 * Denne vakten er første steg i guardrails-jobben, som er påkrevd i hvert repo med grenvern. Kalleren legger til `edited`, så
 * byttet gir en ny kjøring der vakten er rød til en ny push. Pushen kjører de påkrevde sjekkene som starter for den nye
 * SHA-en. En påkrevd arbeidsflyt med stifilter som ikke treffer, starter ikke; sjekken står da «pending» og blokkerer merge.
 *
 * Regel V' (Fable 19.12, E10, ordrett):
 *   «Siste push er `timestamp` for den eldste oppføringen i `repos/{o}/{r}/activity` på hodegrenen der `after` er
 *   hode-SHA-en. Et basebytte er hver hendelse i timeline der `event` inneholder `base`, unntatt
 *   `automatic_base_change_failed`, `base_ref_force_pushed` og `base_ref_deleted`. Grønt bare når siste push er strengt
 *   senere enn `created_at` for hvert basebytte. Alt annet er rødt: likhet, ingen oppføring, en tid som ikke kan tolkes.»
 * E11′ (Fable r7, E66, ordrett): «Har hendelsen nøkkelen `changes`, må verdien være et objekt, ikke `null` og ikke en liste;
 *   ellers Feil. Har objektet nøkkelen `base`, er det rødt med den faste teksten, uansett `action` og uansett hva tidslinjen
 *   viser.» Vakten leser ikke `action`.
 * Et automatisk bytte er målt både med `automatic_base_change_succeeded` alene og sammen med `base_ref_changed`; et manuelt
 * med `base_ref_changed`. Derfor teller hvert navn med `base`, og unntakene er navngitt, så et nytt navn ikke arver et unntak.
 * «Eldste oppføring» er den eldste API-et gir (K, Fable r7 E70).
 *
 * Rot F (Fable r5, E44, ordrett): «Hver verdi vakten sammenligner, filtrerer på eller setter inn i en URL, formsjekkes
 * først. En rad eller et felt uten formen er Feil. To manglende verdier er aldri like.»
 *
 * Feil lukker (CLAUDE.md § 8 regel 20): en hendelse som verken er `pull_request` eller `push`, et HTTP-svar som ikke er 200,
 * et svar som ikke er JSON eller ikke en liste, en rad eller et felt uten formen, `changes` som ikke er et objekt, en
 * Link-header på tidslinjen utenfor tabellen i E233, en Link-header på aktiviteten (E65), mer enn MAKS_SIDER sider, en tom side
 * etter side 1, en fork,
 * en manglende hode-SHA eller token, en tid som ikke kan tolkes, ingen oppføring for hode-SHA-en (utløpt logg), og en
 * hode-SHA i hendelsen som ikke er PR-ens hode nå (omkjøring av en eldre kjøring). Alt dette er rødt, og bare den faste
 * teksten om basebytte rettes av én push.
 *
 * Trusselmodellen er ærlige feil (økter som merger stablede PR-er raskt), ikke en angriper med skrivetilgang. Vinduet fra
 * byttet til at den nye sjekken står i kø er målt to ganger: en merge 3 s etter byttet gikk gjennom (S2), og en merge 4 s
 * etter ble avvist med sjekken i kø (S4). Det er ingen øvre grense. Ingen `if` på jobben eller steget: en hoppet jobb er
 * bestått.
 *
 * Inngangen er basevakt.mjs (Fable r7, E68): den importerer kjor() herfra, kaller den og har ingen betingelse. Testene og
 * bevaringen importerer denne fila.
 *
 *   GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_REPOSITORY og GITHUB_TOKEN (contents: read og pull-requests: read).
 *   Ingen avhengigheter. exit 0 = grønn eller push, 1 = rød.
 */
import { readFileSync } from "node:fs";

export const FAST_ROD = "Basen ble byttet etter siste push, så de påkrevde sjekkene kjørte mot den gamle basen. Push (eller Update branch) for å kjøre dem mot den nye.";
export const UNNTAK = Object.freeze(["automatic_base_change_failed", "base_ref_force_pushed", "base_ref_deleted"]);
export const API = "https://api.github.com";
export const MAKS_SIDER = 50;

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// E45 (Fable r5, ordrett): «En tid er gyldig bare når strengen har formen `YYYY-MM-DDTHH:MM:SSZ` og
// `new Date(Date.parse(s)).toISOString()` er strengen med `.000` foran `Z`. Alt annet er NaN.»
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
// E46 (Fable r5): hver del (skilt med komma) har formen `<URL>; rel="navn"` uten `<` eller `>` i URL-en, og navnet er
// nøyaktig `next`, `prev`, `first` eller `last`. Hva delene må si, står i E64 og E233 over nesteSide.
const LINK_DEL = /^<([^<>]*)>; rel="(next|prev|first|last)"$/;
// p i U(p) er et heltall uten ledende null (E64).
const SIDETALL = /^[1-9][0-9]*$/;

export class Feil extends Error {}

/** Millisekunder, eller NaN for alt som ikke er en tid på GitHubs form (E45). */
export function tid(s) {
  if (typeof s !== "string" || !ISO.test(s)) return NaN;
  const ms = Date.parse(s);
  if (Number.isNaN(ms) || new Date(ms).toISOString() !== `${s.slice(0, -1)}.000Z`) return NaN;
  return ms;
}

export function erBasebytte(e) {
  return typeof e?.event === "string" && e.event.includes("base") && !UNNTAK.includes(e.event);
}

/** Regel V' og E11′ på data som alt er lest. { gronn, fast, grunn }: fast = rød med FAST_ROD, ellers feil lukker. */
export function dom({ hendelse, hodeNa, aktivitet, tidslinje }) {
  const hodeSha = hendelse?.pull_request?.head?.sha;
  if (typeof hodeSha !== "string" || !SHA.test(hodeSha)) return { gronn: false, fast: false, grunn: "hode-SHA-en mangler i hendelsen" };
  if (Object.hasOwn(hendelse, "changes")) {
    const endringer = hendelse.changes;
    if (endringer === null || typeof endringer !== "object" || Array.isArray(endringer)) return { gronn: false, fast: false, grunn: "changes i hendelsen er ikke et objekt" };
    if (Object.hasOwn(endringer, "base")) {
      return { gronn: false, fast: true, grunn: "kjøringen ble startet av selve basebyttet (changes.base)" };
    }
  }
  if (hodeNa !== hodeSha) {
    return { gronn: false, fast: false, grunn: "hode-SHA-en i hendelsen er ikke PR-ens hode nå (omkjøring av en eldre kjøring)" };
  }
  const hodegren = hendelse.pull_request.head.ref;
  if (typeof hodegren !== "string" || hodegren === "") return { gronn: false, fast: false, grunn: "hodegrenen mangler i hendelsen" };
  if (!Array.isArray(aktivitet) || !Array.isArray(tidslinje)) return { gronn: false, fast: false, grunn: "aktivitet eller tidslinje er ikke en liste" };
  // E44: hver rad formsjekkes før den filtreres, så en rad uten formen aldri hoppes over.
  const ref = `refs/heads/${hodegren}`;
  for (const a of aktivitet) {
    const form = a !== null && typeof a === "object" && typeof a.after === "string" && SHA.test(a.after) && a.ref === ref;
    if (!form) return { gronn: false, fast: false, grunn: "en rad i aktivitetsloggen mangler formen (after som SHA og ref lik hodegrenen)" };
  }
  for (const e of tidslinje) {
    const form = e !== null && typeof e === "object" && typeof e.event === "string" && e.event !== "";
    if (!form) return { gronn: false, fast: false, grunn: "en rad i tidslinjen mangler event" };
  }
  const egne = aktivitet.filter((a) => a.after === hodeSha);
  if (egne.length === 0) {
    return { gronn: false, fast: false, grunn: "ingen oppføring i aktivitetsloggen for hode-SHA-en (utløpt logg)" };
  }
  let push = Infinity;
  for (const a of egne) {
    const t = tid(a.timestamp);
    if (Number.isNaN(t)) return { gronn: false, fast: false, grunn: "en tid i aktivitetsloggen kan ikke tolkes" };
    if (t < push) push = t;
  }
  let bytter = 0;
  for (const e of tidslinje) {
    if (!erBasebytte(e)) continue;
    bytter++;
    const t = tid(e.created_at);
    if (Number.isNaN(t)) return { gronn: false, fast: false, grunn: "tiden for et basebytte kan ikke tolkes" };
    if (!(push > t)) {
      return { gronn: false, fast: true, grunn: `basebyttet ${e.created_at} er ikke eldre enn siste push ${new Date(push).toISOString()}` };
    }
  }
  return { gronn: true, fast: false, grunn: `siste push ${new Date(push).toISOString()} er senere enn ${bytter} basebytte(r)` };
}

/**
 * Leser `Link` på side k av tidslinjen og gir { url, storste }: URL-en til neste side (null når side k er siste) og det største
 * tallet vakten har sett i `last`. E64 (Fable r7, ordrett): «La U(p) være
 * `https://api.github.com/repositories/{base.repo.id}/issues/{n}/timeline?per_page=100&page={p}`, der p er et heltall uten
 * ledende null. Hver URL i `Link` må være U(p) for en p, og hvert navn står høyst én gang. På side k godtas bare fire former:
 * (1) ingen `Link`, bare når k = 1: slutt. (2) nøyaktig `next` og `last`, bare når k = 1. (3) nøyaktig `prev`, `next`, `last`
 * og `first`, bare når k > 1. (4) nøyaktig `prev` og `first`, bare når k > 1: slutt. I (2) og (3) må `next` være U(k+1), og
 * neste kall går til den. Alt annet er Feil.» URL-ene sammenlignes som tekst; `prefiks` er U(p) uten p.
 *
 * E233 (Fable 20.12.2026, ordrett; strammer E64): «La n være tallet i `last`, og N største n vakten har sett (0 før side 1).
 * På side k godtas de fire formene i E64, og hver URL har én lovlig verdi: `first` er U(1), `prev` er U(k−1), `next` er
 * U(k+1), og `last` er U(n) med max(k+1, N) ≤ n ≤ 50. Form (1) og (4) er slutt, og form (4) godtas bare når k ≥ N. En side
 * etter side 1 uten rader er Feil. Alt annet er Feil, på den siden det sees. n kan vokse mellom sidene.» Uten N stoppet
 * lesingen på side 2 selv om side 1 sa at siste side var 3, uten n ≥ N var 4, 3, 4 grønn, og en annonsert side uten rader var
 * grønn (Codex r1 på Aktsoms kaller, r1 og r2 på guardrails#8, 20.12). Den tomme siden avvises i hentTidslinje.
 */
function nesteSide(link, k, prefiks, storste) {
  if (link === null) {
    if (k === 1) return { url: null, storste };
    throw new Feil(`side ${k} av tidslinjen har ingen Link`);
  }
  const lenker = new Map();
  for (const del of link.split(",")) {
    const m = LINK_DEL.exec(del.trimStart());
    if (!m) throw new Feil("Link har en del vakten ikke kan lese");
    if (lenker.has(m[2])) throw new Feil(`Link har ${m[2]} to ganger`);
    if (!m[1].startsWith(prefiks) || !SIDETALL.test(m[1].slice(prefiks.length))) throw new Feil(`${m[2]} i Link er ikke en side av denne tidslinjen`);
    lenker.set(m[2], m[1]);
  }
  const navn = [...lenker.keys()].sort().join(",");
  const slutt = k > 1 && navn === "first,prev";
  const forste = k === 1 && navn === "last,next";
  const midt = k > 1 && navn === "first,last,next,prev";
  if (!slutt && !forste && !midt) throw new Feil(`Link på side ${k} av tidslinjen har ikke en av de fire formene`);
  for (const [rel, p] of [["first", 1], ["prev", k - 1], ["next", k + 1]]) {
    if (lenker.has(rel) && lenker.get(rel) !== prefiks + p) throw new Feil(`${rel} i Link er ikke side ${p}`);
  }
  if (slutt) {
    if (k < storste) throw new Feil(`tidslinjen slutter på side ${k}, men en side før sa at siste side er ${storste}`);
    return { url: null, storste };
  }
  // Number() er eksakt opp til taket, og alt over taket blir større enn det, også 2^53+1 og 400 sifre.
  const siste = Number(lenker.get("last").slice(prefiks.length));
  if (siste > MAKS_SIDER) throw new Feil(`last i Link er over taket på ${MAKS_SIDER} sider`);
  if (siste < k + 1) throw new Feil(`last i Link er side ${siste}, men next er side ${k + 1}`);
  if (siste < storste) throw new Feil(`last i Link er side ${siste}, men en side før sa at siste side er ${storste}`);
  return { url: lenker.get("next"), storste: siste };
}

/** Én side: status, JSON og Link-headeren. `sti` er stien som står i meldingene. */
async function hentSide(url, sti, token, hent) {
  const svar = await hent(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    redirect: "error",
  });
  if (svar.status !== 200) throw new Feil(`HTTP ${svar.status} fra ${sti}`);
  let data;
  try {
    data = await svar.json();
  } catch (e) {
    if (e instanceof SyntaxError) throw new Feil(`svaret fra ${sti} er ikke JSON`);
    throw e; // et annet unntak fra json() kastes videre med samme identitet (E69, F12)
  }
  return { data, link: svar.headers.get("link") };
}

async function hentEn(sti, token, hent) {
  const { data } = await hentSide(API + sti, sti, token, hent);
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Feil(`svaret fra ${sti} er ikke et objekt`);
  return data;
}

/** E65 (Fable r7, ordrett): «Har svaret fra aktiviteten en `Link`-header, er det Feil: aktivitetsloggen for hodegrenen har mer enn én side.» */
async function hentAktivitet(sti, sporring, token, hent) {
  const { data, link } = await hentSide(API + sti + sporring, sti, token, hent);
  if (link !== null) throw new Feil("aktivitetsloggen for hodegrenen har mer enn én side");
  if (!Array.isArray(data)) throw new Feil(`svaret fra ${sti} er ikke en liste`);
  return data;
}

/** Tidslinjen side for side. Første kall går til vaktens egen sti, de neste til U(k+1) etter E233. */
async function hentTidslinje(repo, nr, baseId, token, hent) {
  const sti = `/repos/${repo}/issues/${nr}/timeline`;
  const idSti = `/repositories/${baseId}/issues/${nr}/timeline`;
  const prefiks = `${API}${idSti}?per_page=100&page=`;
  const alle = [];
  let url = `${API}${sti}?per_page=100`;
  let fra = sti;
  let storste = 0;
  for (let side = 1; url !== null; side++) {
    // Kan ikke nås så lenge nesteSide holder taket: en side som ikke er slutt, krever side+1 ≤ n ≤ 50. Linja er et ekstra vern.
    if (side > MAKS_SIDER) throw new Feil(`mer enn ${MAKS_SIDER} sider fra ${sti}`);
    const svar = await hentSide(url, fra, token, hent);
    if (!Array.isArray(svar.data)) throw new Feil(`svaret fra ${fra} er ikke en liste`);
    if (side > 1 && svar.data.length === 0) throw new Feil(`side ${side} av tidslinjen er tom, men siden før annonserte den`);
    alle.push(...svar.data);
    ({ url, storste } = nesteSide(svar.link, side, prefiks, storste));
    fra = idSti;
  }
  return alle;
}

/** E44 og E47 (I1, I2): PR-en fra API-et formsjekkes før verdiene brukes. */
function pullForm(pull, hendelsesgren) {
  const sha = pull.head?.sha;
  const ref = pull.head?.ref;
  const hodeId = pull.head?.repo?.id;
  const baseId = pull.base?.repo?.id;
  if (typeof sha !== "string" || !SHA.test(sha)) throw new Feil("head.sha mangler i PR-en fra API-et");
  if (typeof ref !== "string" || ref === "") throw new Feil("head.ref mangler i PR-en fra API-et");
  if (!Number.isInteger(hodeId) || !Number.isInteger(baseId)) throw new Feil("head.repo.id eller base.repo.id er ikke et heltall");
  if (hodeId !== baseId) throw new Feil("PR-en kommer fra en fork; vakten dømmer bare grener i samme repo");
  if (ref !== hendelsesgren) throw new Feil("hodegrenen i API-et er ikke hodegrenen i hendelsen");
  return { sha, ref, baseId };
}

function rod(grunn, fast) {
  const tekst = fast ? FAST_ROD : `Basevakten kunne ikke dømme PR-en, og da er den rød (feil lukker): ${grunn}.`;
  return { kode: 1, linjer: [`::error title=basevakt::${tekst}`, `basevakt: rød: ${grunn}`] };
}

/** Hele vakten. env, les og hent kan byttes i testene; standard er prosessen, fila og fetch. */
export async function kjor({ env = process.env, les = (sti) => readFileSync(sti, "utf8"), hent = globalThis.fetch } = {}) {
  const navn = env.GITHUB_EVENT_NAME;
  // `dom` er navnet på det grønne utfallet, og inngangen beviser det: `kode: 0` uten navn er rødt (bevis.mjs).
  if (navn === "push") return { kode: 0, dom: "push", linjer: ["basevakt: hendelsen er push, ikke pull_request; ingenting å dømme."] };
  try {
    // F2 (Fable r5, E44): `pull_request` dømmes, `push` er grønn over, alt annet er rødt, også et manglende navn.
    const vist = /^[a-z_]{1,40}$/.test(navn ?? "") ? navn : "ukjent";
    if (navn !== "pull_request") throw new Feil(`hendelsen ${vist} er verken pull_request eller push`);
    const repo = env.GITHUB_REPOSITORY;
    if (typeof repo !== "string" || !REPO.test(repo)) throw new Feil("GITHUB_REPOSITORY mangler eller har feil form");
    const token = env.GITHUB_TOKEN;
    if (typeof token !== "string" || token === "") throw new Feil("GITHUB_TOKEN mangler");
    if (typeof env.GITHUB_EVENT_PATH !== "string" || env.GITHUB_EVENT_PATH === "") throw new Feil("GITHUB_EVENT_PATH mangler");
    let hendelse;
    try {
      hendelse = JSON.parse(les(env.GITHUB_EVENT_PATH));
    } catch (e) {
      if (e instanceof SyntaxError) throw new Feil("hendelsen er ikke JSON");
      throw e; // et annet unntak fra lesingen av hendelsen kastes videre med samme identitet
    }
    const pr = hendelse?.pull_request;
    if (!Number.isInteger(pr?.number) || pr.number < 1) throw new Feil("PR-nummeret mangler i hendelsen");
    if (typeof pr.head?.ref !== "string" || pr.head.ref === "") throw new Feil("hodegrenen mangler i hendelsen");
    const pull = pullForm(await hentEn(`/repos/${repo}/pulls/${pr.number}`, token, hent), pr.head.ref);
    const ref = `refs/heads/${pull.ref}`;
    const aktivitet = await hentAktivitet(`/repos/${repo}/activity`, `?ref=${encodeURIComponent(ref)}&per_page=100`, token, hent);
    const tidslinje = await hentTidslinje(repo, pr.number, pull.baseId, token, hent);
    const d = dom({ hendelse, hodeNa: pull.sha, aktivitet, tidslinje });
    if (!d.gronn) return rod(d.grunn, d.fast);
    return { kode: 0, dom: "dømt", linjer: [`basevakt: grønn: ${d.grunn}.`] };
  } catch (e) {
    if (e instanceof Feil) return rod(e.message, false);
    throw e; // et unntak som ikke er Feil, kastes videre med samme identitet
  }
}
