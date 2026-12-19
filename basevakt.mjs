#!/usr/bin/env node
/**
 * Basevakten: en PR kan ikke merges med påkrevde sjekker som kjørte mot en annen base enn den PR-en har ved merge.
 *
 * Klassen (19.12.2026, målt i et privat repo 2026-10-25 og i et testrepo): når forelderen i en stablet PR merges og grenen slettes, flytter
 * GitHub barnet til main («automatisk basebytte»). Byttet er hendelsen `pull_request` `edited`, og den kjører ikke en
 * arbeidsflyt uten `edited` i `types`. Sjekkene som står grønt, kjørte da mot den gamle basen, og barnet kan merges på dem.
 * Denne vakten er første steg i guardrails-jobben, som er påkrevd i hvert repo med grenvern. Kalleren legger til `edited`, så
 * byttet gir en ny kjøring der vakten er rød til en ny push kjører alle de påkrevde sjekkene mot den nye basen.
 *
 * Regel V' (Fable 19.12, E10 og E11, ordrett):
 *   «Siste push er `timestamp` for den eldste oppføringen i `repos/{o}/{r}/activity` på hodegrenen der `after` er
 *   hode-SHA-en. Et basebytte er hver hendelse i timeline der `event` inneholder `base`, unntatt
 *   `automatic_base_change_failed`, `base_ref_force_pushed` og `base_ref_deleted`. Grønt bare når siste push er strengt
 *   senere enn `created_at` for hvert basebytte. Alt annet er rødt: likhet, ingen oppføring, en tid som ikke kan tolkes.»
 *   «Er hendelsen `pull_request` med `action == "edited"` og `changes.base` til stede, er det rødt, uansett hva timeline
 *   viser.»
 * Et automatisk bytte skriver bare `automatic_base_change_succeeded`, et manuelt bare `base_ref_changed`, og noen PR-er har
 * begge (målt). Derfor teller hvert navn med `base`, og unntakene er navngitt, så et nytt navn ikke arver et unntak.
 *
 * Feil lukker (CLAUDE.md § 8 regel 20): et HTTP-svar som ikke er 200, et svar som ikke er JSON eller ikke en liste, en neste
 * side som feiler, ikke kan leses eller peker bort fra api.github.com, mer enn MAKS_SIDER sider, en manglende hode-SHA eller token, en tid som
 * ikke kan tolkes, ingen oppføring for hode-SHA-en (fork eller utløpt logg), og en hode-SHA i hendelsen som ikke er PR-ens
 * hode nå (omkjøring av en eldre kjøring). Alt dette er rødt.
 *
 * Trusselmodellen er ærlige feil (økter som merger stablede PR-er raskt), ikke en angriper med skrivetilgang. Et vindu på ca.
 * 3–4 s fra byttet til at den nye sjekken står i kø er målt; bare `strict` lukker det. Ingen `if` på jobben eller steget:
 * en hoppet jobb er bestått.
 *
 *   GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_REPOSITORY og GITHUB_TOKEN (contents: read og pull-requests: read).
 *   Ingen avhengigheter. exit 0 = grønn eller ikke en PR, 1 = rød.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const FAST_ROD =
  "Basen ble byttet etter siste push, så de påkrevde sjekkene kjørte mot den gamle basen. Push (eller Update branch) for å kjøre dem mot den nye.";
export const UNNTAK = Object.freeze(["automatic_base_change_failed", "base_ref_force_pushed", "base_ref_deleted"]);
export const API = "https://api.github.com";
export const MAKS_SIDER = 50;

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export class Feil extends Error {}

/** Millisekunder, eller NaN for alt som ikke er en ISO-tid fra GitHub. */
export function tid(s) {
  return typeof s === "string" && ISO.test(s) ? Date.parse(s) : NaN;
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
  if (!Array.isArray(aktivitet) || !Array.isArray(tidslinje)) return { gronn: false, fast: false, grunn: "aktivitet eller tidslinje er ikke en liste" };
  const egne = aktivitet.filter((a) => a?.after === hodeSha);
  if (egne.length === 0) {
    return { gronn: false, fast: false, grunn: "ingen oppføring i aktivitetsloggen for hode-SHA-en (fork eller utløpt logg)" };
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

function nesteSide(link) {
  if (typeof link !== "string") return null;
  const m = link.split(",").map((del) => /^\s*<([^>]*)>\s*;\s*rel="next"\s*$/.exec(del)).find(Boolean);
  if (!m) {
    // E15: står `next` utenfor <…> uten at en del kan leses, er det en neste side vi ikke ser. URL-ene fjernes først, så et
    // grennavn som next-16 i en prev-lenke ikke teller.
    if (/next/i.test(link.replace(/<[^>]*>/g, ""))) throw new Feil("Link har en neste-lenke vakten ikke kan lese");
    return null;
  }
  let url;
  try {
    url = new URL(m[1]);
  } catch (e) {
    if (e instanceof TypeError) throw new Feil("neste side i Link kan ikke tolkes");
    throw e;
  }
  if (url.origin !== API) throw new Feil("neste side i Link peker bort fra api.github.com");
  return url.href;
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

async function hentAlle(sti, token, hent) {
  const alle = [];
  let url = API + sti;
  for (let side = 1; url; side++) {
    if (side > MAKS_SIDER) throw new Feil(`mer enn ${MAKS_SIDER} sider fra ${new URL(API + sti).pathname}`);
    const svar = await hentSide(url, token, hent);
    if (!Array.isArray(svar.data)) throw new Feil(`svaret fra ${svar.sti} er ikke en liste`);
    alle.push(...svar.data);
    url = svar.neste;
  }
  return alle;
}

function rod(grunn, fast) {
  const tekst = fast ? FAST_ROD : `Basevakten kunne ikke dømme PR-en, og da er den rød (feil lukker): ${grunn}.`;
  return { kode: 1, linjer: [`::error title=basevakt::${tekst}`, `basevakt: rød: ${grunn}`] };
}

/** Hele vakten. env, les og hent kan byttes i testene; standard er prosessen, fila og fetch. */
export async function kjor({ env = process.env, les = (sti) => readFileSync(sti, "utf8"), hent = globalThis.fetch } = {}) {
  const navn = env.GITHUB_EVENT_NAME;
  if (navn !== "pull_request") {
    const vist = /^[a-z_]{1,40}$/.test(navn ?? "") ? navn : "ukjent";
    return { kode: 0, linjer: [`basevakt: hendelsen er ${vist}, ikke pull_request; ingenting å dømme.`] };
  }
  try {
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
    const pull = await hentEn(`/repos/${repo}/pulls/${pr.number}`, token, hent);
    const aktivitet = await hentAlle(
      `/repos/${repo}/activity?ref=${encodeURIComponent(`refs/heads/${pr.head.ref}`)}&per_page=100`,
      token,
      hent,
    );
    const tidslinje = await hentAlle(`/repos/${repo}/issues/${pr.number}/timeline?per_page=100`, token, hent);
    const d = dom({ hendelse, hodeNa: pull.head?.sha, aktivitet, tidslinje });
    if (!d.gronn) return rod(d.grunn, d.fast);
    return { kode: 0, linjer: [`basevakt: grønn: ${d.grunn}.`] };
  } catch (e) {
    if (e instanceof Feil) return rod(e.message, false);
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { kode, linjer } = await kjor();
  for (const l of linjer) console.log(l);
  process.exitCode = kode;
}
