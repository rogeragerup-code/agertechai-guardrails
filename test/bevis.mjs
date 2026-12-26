#!/usr/bin/env node
/**
 * Selvtest for beviset (bevis.mjs) og stegene som krever det. Kjør: node test/bevis.mjs (eller npm test, som CI gjør)
 *
 * B1 er `bevist` alene: hva som skrives, og hva som kastes. B2 er de ekte stegtekstene fra check.yml og selftest.yml i `bash -e`, slik
 * runneren kjører dem, med et verktøy som bare gjør det cella sier. B3 er de ekte stegene med de ekte skriptene, uendret og med exit 0
 * som første handling, og hvert løp over filer i guardrails.mjs uten én fil. B4 er at et barn ikke skriver i forelderens fil. B5 er steget
 * som krever at skriptene er fra samme commit som workflowen. B2, B3 og B5 trenger bash og kjøres ikke på Windows. Hver rød celle krever
 * teksten som sier hvorfor, eller (exit 3 etter beviset) koden og det som ble skrevet, så en celle som er rød av noe annet, faller.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bevist } from "../bevis.mjs";

const HER = dirname(fileURLToPath(import.meta.url));
const ROT = join(HER, "..");
const feil = [];
/** Hver celle som er dømt grønn. Beviset til slutt krever alle. */
const gronne = [];
function celle(navn, ok, tekst) {
  if (ok) gronne.push(navn);
  else feil.push(`${navn}: ${tekst}`);
}

const tmp = mkdtempSync(join(tmpdir(), "bevis-"));
const fil = join(tmp, "output");
/** Kjør et program med en tom output-fil, og svar med exit-koden, det det skrev, og fila etterpå. */
function kjor(program, args, { cwd = tmp, env = {} } = {}) {
  writeFileSync(fil, "");
  try {
    const ut = execFileSync(program, args, { cwd, encoding: "utf8", stdio: "pipe", env: { PATH: process.env.PATH, GITHUB_OUTPUT: fil, ...env } });
    return { kode: 0, ut, fil: readFileSync(fil, "utf8") };
  } catch (e) {
    if (typeof e.status !== "number") throw e;
    // Node skriver CRLF for et unntak på Windows.
    return { kode: e.status, ut: ((e.stdout ?? "") + (e.stderr ?? "")).replaceAll("\r\n", "\n"), fil: readFileSync(fil, "utf8") };
  }
}
const node = (kode, valg) => kjor(process.execPath, ["--input-type=module", "-e", kode], valg);

// ── B1: `bevist` alene ─────────────────────────────────────────────────────────
const HENT = `import { bevist } from ${JSON.stringify(pathToFileURL(join(ROT, "bevis.mjs")).href)};\n`;
const IKKE_LISTE = "proof a: what is judged green is not a list of names";
for (const [navn, kode, grunn] of [
  ["null dømt, ventet null", 'bevist("a", [], 0);', "proof a: 0 judged green, expected 0"],
  ["en færre enn ventet", 'bevist("a", ["x"], 2);', "proof a: 1 judged green, expected 2"],
  ["en flere enn ventet", 'bevist("a", ["x", "y"], 1);', "proof a: 2 judged green, expected 1"],
  ["det samme navnet to ganger", 'bevist("a", ["x", "x"], 2);', "proof a: judged green more than once: x"],
  ["et tomt navn", 'bevist("a", [""], 1);', IKKE_LISTE],
  ["et hull i lista", 'bevist("a", ["x", , "y"], 3);', IKKE_LISTE],
  ["et navn som mangler", 'bevist("a", [undefined], 1);', IKKE_LISTE],
  ["et tall i stedet for en liste", 'bevist("a", 2, 2);', IKKE_LISTE],
  ["en tekst i stedet for en liste", 'bevist("a", "xy", 2);', IKKE_LISTE],
  ["ventet er undefined", 'bevist("a", ["x"]);', "proof a: 1 judged green, expected undefined"],
  ["ventet er en tekst", 'bevist("a", ["x"], "1");', "proof a: 1 judged green, expected 1"],
  ["et navn med linjeskift", 'bevist("a\\nb", ["x"], 1);', "proof: the name is not a-z, 0-9 and _"],
  ["exit-koden er alt 1", 'process.exitCode = 1; bevist("a", ["x"], 1);', "proof a: the exit code is already 1"],
]) {
  const r = node(HENT + kode);
  celle(`B1 ${navn}`, r.kode === 1 && r.fil === "" && r.ut.includes(`Error: ${grunn}\n`), `exit ${r.kode}, fila ${JSON.stringify(r.fil)}: ${r.ut}`);
}
{
  const gront = node(`${HENT}bevist("a_1", ["x", "y"], 2);`);
  celle("B1 to navn, ventet to", gront.kode === 0 && gront.fil === "a_1_gronn=true\n", `exit ${gront.kode}, fila ${JSON.stringify(gront.fil)}: ${gront.ut}`);
  const to = node(`${HENT}bevist("a", ["x"], 1);\nbevist("b", ["x"], 1);`);
  celle("B1 et bevis til i samme prosess", to.kode === 1 && to.fil === "a_gronn=true\n" && to.ut.includes("Error: proof b: this process has already given one\n"), `exit ${to.kode}, fila ${JSON.stringify(to.fil)}: ${to.ut}`);
  const uten = node(`${HENT}bevist("a", ["x"], 1);`, { env: { GITHUB_OUTPUT: join(tmp, "mangler", "output") } });
  celle("B1 fila kan ikke skrives", uten.kode === 1 && uten.ut.includes("ENOENT"), `exit ${uten.kode}: ${uten.ut}`);
}

// ── B4: et barn skriver ikke i forelderens fil (R24) ───────────────────────────
{
  const barn = `import { execFileSync } from "node:child_process";\nexecFileSync(process.execPath, [${JSON.stringify(join(ROT, "guardrails.mjs"))}, ${JSON.stringify(join(HER, "fixtures-proxy-csp"))}]);`;
  const med = node(HENT + barn);
  celle("B4 forelderen har lastet bevis.mjs", med.kode === 0 && med.fil === "", `exit ${med.kode}, fila ${JSON.stringify(med.fil)}: ${med.ut}`);
  const uten = node(barn);
  celle("B4 KONTROLL: uten den skriver barnet", uten.kode === 0 && uten.fil === "guardrails_gronn=true\n", `exit ${uten.kode}, fila ${JSON.stringify(uten.fil)}: ${uten.ut}`);
}

// ── B2, B3 og B5: stegene ──────────────────────────────────────────────────────────
const WINDOWS = process.platform === "win32";
if (!WINDOWS) {
  /** Teksten under `run: |` i steget med dette navnet. Hele fila er låst i test/basevakt.mjs (T6), så formen er kjent. */
  const steg = (wf, navn) => {
    const deler = readFileSync(join(ROT, ".github/workflows", wf), "utf8").split(`      - name: ${navn}\n`);
    if (deler.length !== 2) throw new Error(`${wf} har ${deler.length - 1} steg med navnet ${navn}`);
    const linjer = deler[1].split("        run: |\n")[1].split("\n");
    const slutt = linjer.findIndex((l) => !l.startsWith("          "));
    return linjer.slice(0, slutt).map((l) => `${l.slice(10)}\n`).join("");
  };
  const STEG = [
    ["check.yml", "Basevakt (påkrevde sjekker mot dagens base)", ["basevakt"]],
    ["check.yml", "Run guardrails (code)", ["guardrails"]],
    ["check.yml", "Run Supabase Security Advisor (database)", ["advisor"]],
    ["selftest.yml", "Selvtestene", ["test_run", "test_basevakt", "test_db_advisor", "test_bevis"]],
  ];
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  /** Steget med `node` og `npm` byttet mot et skript som bare gjør det cella sier. */
  const medStub = (tekst, stub) => {
    for (const v of ["node", "npm"]) {
      writeFileSync(join(bin, v), `#!/bin/sh\n${stub}\n`);
      chmodSync(join(bin, v), 0o755);
    }
    return kjor("bash", ["-e", "-c", tekst], { env: { PATH: `${bin}:/usr/bin:/bin` } });
  };
  const skriv = (navn) => navn.map((n) => `echo ${n}_gronn=true >> "$GITHUB_OUTPUT"`).join("\n");
  for (const [wf, navn, bevis] of STEG) {
    const tekst = steg(wf, navn);
    const stum = medStub(tekst, "exit 0");
    celle(`B2 ${navn}: verktøyet gjør ingenting`, stum.kode === 1 && stum.ut.startsWith("::error::This check is not proven to have run: "), `exit ${stum.kode}: ${stum.ut}`);
    const alle = medStub(tekst, skriv(bevis));
    celle(`B2 ${navn}: KONTROLL, med beviset`, alle.kode === 0 && alle.ut === "", `exit ${alle.kode}: ${alle.ut}`);
    const rod = medStub(tekst, `${skriv(bevis)}\nexit 3`);
    celle(`B2 ${navn}: beviset og så exit 3`, rod.kode === 3 && rod.ut === "" && rod.fil === bevis.map((n) => `${n}_gronn=true\n`).join(""), `exit ${rod.kode}, fila ${JSON.stringify(rod.fil)}: ${rod.ut}`);
    const andre = medStub(tekst, skriv(bevis.map((n) => `x_${n}`)));
    celle(`B2 ${navn}: beviset til noe annet`, andre.kode === 1 && andre.ut.startsWith("::error::This check is not proven to have run: "), `exit ${andre.kode}: ${andre.ut}`);
    if (bevis.length > 1) {
      for (const n of bevis) {
        const uten = medStub(tekst, skriv(bevis.filter((x) => x !== n)));
        celle(`B2 ${navn}: uten ${n}`, uten.kode === 1 && uten.ut.includes(`without writing ${n}_gronn=true`), `exit ${uten.kode}: ${uten.ut}`);
      }
    }
  }

  // Kallerens layout: skriptene under `.guardrails`, og cwd er kallerens rot. Hendelsen er en push, og repoet har ingen Supabase.
  const SKRIPT = ["basevakt.mjs", "basevakt-lib.mjs", "db-advisor.mjs", "db-advisor-lib.mjs", "guardrails.mjs", "bevis.mjs"];
  const kaller = join(tmp, "kaller");
  mkdirSync(join(kaller, ".guardrails"), { recursive: true });
  mkdirSync(join(kaller, "src"));
  writeFileSync(join(kaller, "src", "a.ts"), "export {};\n");
  const kopier = () => {
    for (const f of SKRIPT) copyFileSync(join(ROT, f), join(kaller, ".guardrails", f));
  };
  const env = { GITHUB_EVENT_NAME: "push", PATH: `${dirname(process.execPath)}:/usr/bin:/bin` };
  for (const [i, skript] of [[0, "basevakt.mjs"], [1, "guardrails.mjs"], [2, "db-advisor.mjs"]]) {
    const [wf, navn, [bevis]] = STEG[i];
    const ekte = () => kjor("bash", ["-e", "-c", steg(wf, navn)], { cwd: kaller, env });
    kopier();
    const uendret = ekte();
    celle(`B3 ${skript}: KONTROLL, uendret`, uendret.kode === 0 && uendret.fil === `${bevis}_gronn=true\n`, `exit ${uendret.kode}, fila ${JSON.stringify(uendret.fil)}: ${uendret.ut}`);
    // En import først: den kjøres før resten av fila, som en utgang noen har lagt øverst.
    writeFileSync(join(kaller, ".guardrails", "ut.mjs"), "process.exit(0);\n");
    const [skall, ...resten] = readFileSync(join(ROT, skript), "utf8").split("\n");
    writeFileSync(join(kaller, ".guardrails", skript), [skall, 'import "./ut.mjs";', ...resten].join("\n"));
    const tidlig = ekte();
    celle(`B3 ${skript}: exit 0 først`, tidlig.kode === 1 && tidlig.fil === "" && tidlig.ut.includes(`without writing ${bevis}_gronn=true`), `exit ${tidlig.kode}, fila ${JSON.stringify(tidlig.fil)}: ${tidlig.ut}`);
  }
  // Hvert av de fire løpene over filer, med to kodefiler og to migrasjoner: en fil som ikke er med, og en utgang rett etter lesingen.
  // Beviset krever hver fil i hvert løp, åtte navn.
  const kode = () => kjor("bash", ["-e", "-c", steg(STEG[1][0], STEG[1][1])], { cwd: kaller, env });
  kopier();
  const tekst = readFileSync(join(ROT, "guardrails.mjs"), "utf8");
  writeFileSync(join(kaller, "src", "b.ts"), "export {};\n");
  mkdirSync(join(kaller, "supabase", "migrations"), { recursive: true });
  for (const n of ["a", "b"]) writeFileSync(join(kaller, "supabase", "migrations", `20261101_${n}.sql`), "select 1;\n");
  const KODE = "for (const file of codeFiles) {\n", MIGR = "  for (const file of migrations) {\n", GRANT = "  migrations.forEach((file, idx) => {\n";
  const LINJER = '  const text = readFileSync(file, "utf8");\n', SENTRY = '  const raw = readFileSync(file, "utf8");\n', SQL = '    const lines = readFileSync(file, "utf8").split(/\\r?\\n/);\n', RAW = '    const raw = readFileSync(file, "utf8");\n';
  for (const [navn, fra, til, grunn] of [
    ["linjene, én fil er ikke med", KODE + LINJER, KODE.replace("codeFiles", "codeFiles.slice(1)") + LINJER, "7 judged green, expected 8"],
    ["linjene, ut etter lesingen", KODE + LINJER, `${KODE + LINJER}  continue;\n`, "6 judged green, expected 8"],
    ["Sentry, én fil er ikke med", KODE + SENTRY, KODE.replace("codeFiles", "codeFiles.slice(1)") + SENTRY, "7 judged green, expected 8"],
    ["Sentry, ut etter lesingen", KODE + SENTRY, `${KODE + SENTRY}  continue;\n`, "6 judged green, expected 8"],
    ["RLS, én fil er ikke med", MIGR + SQL, MIGR.replace("migrations", "migrations.slice(1)") + SQL, "7 judged green, expected 8"],
    ["RLS, ut etter lesingen", MIGR + SQL, `${MIGR + SQL}    continue;\n`, "6 judged green, expected 8"],
    ["grant, én fil er ikke med", GRANT, GRANT.replace("migrations", "migrations.slice(1)"), "7 judged green, expected 8"],
    ["grant, ut etter lesingen", RAW, `${RAW}    return;\n`, "6 judged green, expected 8"],
    ["exit 0 mellom to regler", "const MIDDLEWARE_NAMES = ", "process.exit(0);\nconst MIDDLEWARE_NAMES = ", "without writing guardrails_gronn=true"],
  ]) {
    if (tekst.split(fra).length !== 2) throw new Error(`${navn}: teksten står ${tekst.split(fra).length - 1} ganger i guardrails.mjs`);
    writeFileSync(join(kaller, ".guardrails", "guardrails.mjs"), tekst.replace(fra, () => til));
    const r = kode();
    celle(`B3 guardrails.mjs: ${navn}`, r.kode === 1 && r.fil === "" && r.ut.includes(grunn), `exit ${r.kode}, fila ${JSON.stringify(r.fil)}: ${r.ut}`);
  }
  kopier();
  const helt = kode();
  celle("B3 guardrails.mjs: KONTROLL, to kodefiler og to migrasjoner", helt.kode === 0 && helt.fil === "guardrails_gronn=true\n", `exit ${helt.kode}, fila ${JSON.stringify(helt.fil)}: ${helt.ut}`);
  writeFileSync(join(kaller, "src", "b.ts"), "db.from('t').select('*');\n");
  const funn = kode();
  celle("B3 guardrails.mjs: et funn", funn.kode === 1 && funn.fil === "" && funn.ut.includes("[select-star]"), `exit ${funn.kode}, fila ${JSON.stringify(funn.fil)}: ${funn.ut}`);
  rmSync(join(kaller, "src"), { recursive: true });
  const tomt = kode();
  celle("B3 guardrails.mjs: et repo uten kode", tomt.kode === 1 && tomt.fil === "" && tomt.ut.includes("[no-code-files]"), `exit ${tomt.kode}, fila ${JSON.stringify(tomt.fil)}: ${tomt.ut}`);

  // B5: `.guardrails` er et ekte git-tre der skriptene er i commiten, og SHA og REF er det kalleren og GitHub gir.
  rmSync(join(kaller, ".guardrails", "ut.mjs")); // fra B3
  kopier();
  const git = (...args) => kjor("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: join(kaller, ".guardrails"), env: { HOME: tmp } });
  for (const args of [["init", "-q"], ["add", "-A"], ["commit", "-q", "-m", "x"]]) {
    const r = git(...args);
    if (r.kode !== 0) throw new Error(`git ${args[0]}: ${r.ut}`);
  }
  const sha = git("rev-parse", "HEAD").ut.trim();
  const samme = steg("check.yml", "The scripts are from the same commit as this workflow");
  const steget = (SHA, ref) => kjor("bash", ["-e", "-c", samme], { cwd: kaller, env: { PATH: "/usr/bin:/bin", SHA, ...(ref === undefined ? {} : { REF: ref }) } });
  const [IKKE_SHA, REF, HENTET, ENDRET] = ["::error::job.workflow_sha is not a commit SHA", "::error::ref: in the caller's guardrails.yml is not the commit in uses:", "::error::The scripts in .guardrails are not from the commit in uses:", "::error::A file in .guardrails is not as it is in the commit in uses:"];
  const annen = sha.replace(/^./, (c) => (c === "0" ? "1" : "0"));
  for (const [navn, SHA, ref, grunn] of [
    ["uten ref", sha, "", null],
    ["ref er den samme", sha, sha, null],
    ["ref er ikke satt", sha, undefined, null],
    ["tom SHA", "", "", IKKE_SHA],
    ["en tag", "v1", "", IKKE_SHA],
    ["39 tegn", sha.slice(1), "", IKKE_SHA],
    ["41 tegn", `${sha}0`, "", IKKE_SHA],
    ["store bokstaver", `A${sha.slice(1)}`, "", IKKE_SHA],
    ["linjeskift foran", `\n${sha}`, "", IKKE_SHA],
    ["linjeskift bak", `${sha}\n`, "", IKKE_SHA],
    ["ref er en annen SHA", sha, annen, REF],
    ["ref er en tag", sha, "v1", REF],
    ["ref er en kort SHA", sha, sha.slice(0, 7), REF],
    ["ref er et mellomrom", sha, " ", REF],
    ["en annen commit er hentet", annen, "", HENTET],
    ["en annen commit er hentet, og ref er lik", annen, annen, HENTET],
  ]) {
    const r = steget(SHA, ref);
    celle(`B5 ${navn}`, grunn === null ? r.kode === 0 && r.ut === "" : r.kode === 1 && r.ut.startsWith(grunn), `exit ${r.kode}: ${r.ut}`);
  }
  // Riktig commit, men filene er ikke som i den: endret, lagt til, borte, og et tre git ikke kan lese.
  const skript = (n) => join(kaller, ".guardrails", n);
  for (const [navn, gjor, angre, kode, grunn] of [
    ["et skript er endret", () => writeFileSync(skript("guardrails.mjs"), "process.exit(0);\n"), kopier, 1, ENDRET],
    ["en fil er lagt til", () => writeFileSync(skript("ny.mjs"), "\n"), () => rmSync(skript("ny.mjs")), 1, ENDRET],
    ["et skript er borte", () => rmSync(skript("bevis.mjs")), kopier, 1, ENDRET],
    ["indeksen kan ikke leses", () => writeFileSync(skript(".git/index"), "x"), () => {}, 128, "fatal: "],
  ]) {
    const foer = steget(sha, "");
    gjor();
    const r = steget(sha, "");
    angre();
    celle(`B5 ${navn}`, foer.kode === 0 && r.kode === kode && r.ut.includes(grunn), `før: exit ${foer.kode}: ${foer.ut}, etter: exit ${r.kode}: ${r.ut}`);
  }
}

rmSync(tmp, { recursive: true }); // bare mappa denne testen laget med mkdtemp, uten koblinger
if (feil.length) {
  console.error("✗ bevis-selvtesten FEILET:");
  for (const f of feil) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ bevis-selvtesten bestått: ${gronne.length} celler${WINDOWS ? " (B2, B3 og B5 trenger bash og kjøres i CI)" : ""}.`);
bevist("test_bevis", gronne, WINDOWS ? 18 : 76);
