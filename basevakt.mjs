#!/usr/bin/env node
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
 * Regel V' (Fable 19.12, E10 og E11, ordrett):
 *   «Siste push er `timestamp` for den eldste oppføringen i `repos/{o}/{r}/activity` på hodegrenen der `after` er
 *   hode-SHA-en. Et basebytte er hver hendelse i timeline der `event` inneholder `base`, unntatt
 *   `automatic_base_change_failed`, `base_ref_force_pushed` og `base_ref_deleted`. Grønt bare når siste push er strengt
 *   senere enn `created_at` for hvert basebytte. Alt annet er rødt: likhet, ingen oppføring, en tid som ikke kan tolkes.»
 *   «Er hendelsen `pull_request` med `action == "edited"` og `changes.base` til stede, er det rødt, uansett hva timeline
 *   viser.»
 * Et automatisk bytte er målt både med `automatic_base_change_succeeded` alene og sammen med `base_ref_changed`; et manuelt
 * med `base_ref_changed`. Derfor teller hvert navn med `base`, og unntakene er navngitt, så et nytt navn ikke arver et unntak.
 *
 * Rot F (Fable r5, E44, ordrett): «Hver verdi vakten sammenligner, filtrerer på eller setter inn i en URL, formsjekkes
 * først. En rad eller et felt uten formen er Feil. To manglende verdier er aldri like.»
 *
 * Feil lukker (CLAUDE.md § 8 regel 20): en hendelse som verken er `pull_request` eller `push`, et HTTP-svar som ikke er 200,
 * et svar som ikke er JSON eller ikke en liste, en rad eller et felt uten formen, en Link-header vakten ikke kan lese, en
 * neste side som feiler, peker bort fra api.github.com eller er en annen ressurs, mer enn MAKS_SIDER sider, en fork, en
 * manglende hode-SHA eller token, en tid som ikke kan tolkes, ingen oppføring for hode-SHA-en (utløpt logg), og en hode-SHA
 * i hendelsen som ikke er PR-ens hode nå (omkjøring av en eldre kjøring). Alt dette er rødt, og bare den faste teksten om
 * basebytte rettes av én push.
 *
 * Trusselmodellen er ærlige feil (økter som merger stablede PR-er raskt), ikke en angriper med skrivetilgang. Vinduet fra
 * byttet til at den nye sjekken står i kø er målt to ganger: en merge 3 s etter byttet gikk gjennom (S2), og en merge 4 s
 * etter ble avvist med sjekken i kø (S4). Det er ingen øvre grense. Ingen `if` på jobben eller steget: en hoppet jobb er
 * bestått.
 *
 *   GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_REPOSITORY og GITHUB_TOKEN (contents: read og pull-requests: read).
 *   Ingen avhengigheter. exit 0 = grønn eller push, 1 = rød.
 */
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const FAST_ROD = "Basen ble byttet etter siste push, så de påkrevde sjekkene kjørte mot den gamle basen. Push (eller Update branch) for å kjøre dem mot den nye.";
export const UNNTAK = Object.freeze(["automatic_base_change_failed", "base_ref_force_pushed", "base_ref_deleted"]);
export const API = "https://api.github.com";
export const MAKS_SIDER = 50;

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// E45 (Fable r5, ordrett): «En tid er gyldig bare når strengen har formen `YYYY-MM-DDTHH:MM:SSZ` og
// `new Date(Date.parse(s)).toISOString()` er strengen med `.000` foran `Z`. Alt annet er NaN.»
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
// E46 (Fable r5, ordrett): «Mangler `Link`, er det ingen flere sider. Ellers må hver del (skilt med komma) ha formen
// `<URL>; rel="navn"` uten `<` eller `>` i URL-en, og navnet må være nøyaktig `next`, `prev`, `first` eller `last`. Mer enn
// én `next` er Feil. Alt annet er Feil.»
const LINK_DEL = /^<([^<>]*)>; rel="(next|prev|first|last)"$/;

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

/** Regel V' og E11 på data som alt er lest. { gronn, fast, grunn }: fast = rød med FAST_ROD, ellers feil lukker. */
export function dom({ hendelse, hodeNa, aktivitet, tidslinje }) {
  const hodeSha = hendelse?.pull_request?.head?.sha;
  if (typeof hodeSha !== "string" || !SHA.test(hodeSha)) return { gronn: false, fast: false, grunn: "hode-SHA-en mangler i hendelsen" };
  const endringer = hendelse.changes;
  if (hendelse.action === "edited" && endringer !== null && typeof endringer === "object" && Object.hasOwn(endringer, "base")) {
    return { gronn: false, fast: true, grunn: "kjøringen ble startet av selve basebyttet (edited med changes.base)" };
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

/** Neste side fra Link (E46), eller null. Opprinnelsen sjekkes her; ressursen sjekkes i hentAlle (E47). */
function nesteSide(link) {
  if (link === null) return null;
  const neste = [];
  for (const del of link.split(",")) {
    const m = LINK_DEL.exec(del.trimStart());
    if (!m) throw new Feil("Link har en del vakten ikke kan lese");
    if (m[2] === "next") neste.push(m[1]);
  }
  if (neste.length > 1) throw new Feil("Link har mer enn én neste-lenke");
  if (neste.length === 0) return null;
  let url;
  try {
    url = new URL(neste[0]);
  } catch (e) {
    if (e instanceof TypeError) throw new Feil("neste side i Link kan ikke tolkes");
    throw e;
  }
  if (url.origin !== API) throw new Feil("neste side i Link peker bort fra api.github.com");
  return url;
}

async function hentSide(url, token, hent) {
  const svar = await hent(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    redirect: "error",
  });
  const sti = new URL(url).pathname;
  if (svar.status !== 200) throw new Feil(`HTTP ${svar.status} fra ${sti}`);
  let data;
  try {
    data = await svar.json();
  } catch (e) {
    if (e instanceof SyntaxError) throw new Feil(`svaret fra ${sti} er ikke JSON`);
    throw e;
  }
  return { data, sti, neste: nesteSide(svar.headers.get("link")) };
}

async function hentEn(sti, token, hent) {
  const { data } = await hentSide(API + sti, token, hent);
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Feil(`svaret fra ${sti} er ikke et objekt`);
  return data;
}

/**
 * Alle sidene. E47 (I3): en neste side må ha en av stiene i `egne.stier` (stien vakten spurte på, eller
 * `/repositories/{base.repo.id}/…`), og for aktiviteten nøyaktig én `ref`, dekodet lik hodegrenen.
 */
async function hentAlle(sti, token, hent, egne) {
  const alle = [];
  let url = API + sti;
  for (let side = 1; url; side++) {
    if (side > MAKS_SIDER) throw new Feil(`mer enn ${MAKS_SIDER} sider fra ${new URL(API + sti).pathname}`);
    const svar = await hentSide(url, token, hent);
    if (!Array.isArray(svar.data)) throw new Feil(`svaret fra ${svar.sti} er ikke en liste`);
    alle.push(...svar.data);
    url = null;
    if (svar.neste !== null) {
      if (!egne.stier.includes(svar.neste.pathname)) throw new Feil(`neste side fra ${svar.sti} er en annen ressurs`);
      const refer = svar.neste.searchParams.getAll("ref");
      if (egne.ref !== undefined && !(refer.length === 1 && refer[0] === egne.ref)) throw new Feil(`neste side fra ${svar.sti} har en annen ref`);
      url = svar.neste.href;
    }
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
  if (navn === "push") return { kode: 0, linjer: ["basevakt: hendelsen er push, ikke pull_request; ingenting å dømme."] };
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
      throw e;
    }
    const pr = hendelse?.pull_request;
    if (!Number.isInteger(pr?.number) || pr.number < 1) throw new Feil("PR-nummeret mangler i hendelsen");
    if (typeof pr.head?.ref !== "string" || pr.head.ref === "") throw new Feil("hodegrenen mangler i hendelsen");
    const pull = pullForm(await hentEn(`/repos/${repo}/pulls/${pr.number}`, token, hent), pr.head.ref);
    const ref = `refs/heads/${pull.ref}`;
    const aktivitet = await hentAlle(`/repos/${repo}/activity?ref=${encodeURIComponent(ref)}&per_page=100`, token, hent, {
      stier: [`/repos/${repo}/activity`, `/repositories/${pull.baseId}/activity`],
      ref,
    });
    const tidslinje = await hentAlle(`/repos/${repo}/issues/${pr.number}/timeline?per_page=100`, token, hent, {
      stier: [`/repos/${repo}/issues/${pr.number}/timeline`, `/repositories/${pull.baseId}/issues/${pr.number}/timeline`],
    });
    const d = dom({ hendelse, hodeNa: pull.sha, aktivitet, tidslinje });
    if (!d.gronn) return rod(d.grunn, d.fast);
    return { kode: 0, linjer: [`basevakt: grønn: ${d.grunn}.`] };
  } catch (e) {
    if (e instanceof Feil) return rod(e.message, false);
    throw e;
  }
}

// E48 (Fable r5): inngangen kan ikke gå ut med 0 uten å ha kjørt kjor(). Stiene sammenlignes oppløst på begge sider, så en
// lenket sti (symlenke eller katalogkobling) kjører vakten som en direkte sti.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const { kode, linjer } = await kjor();
  for (const l of linjer) console.log(l);
  process.exitCode = kode;
}
