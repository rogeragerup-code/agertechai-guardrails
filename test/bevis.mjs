#!/usr/bin/env node
/**
 * Selvtest for beviset (bevis.mjs) og stegene som krever det. Kjør: node test/bevis.mjs (eller npm test, som CI gjør)
 *
 * B1 er `bevist` alene: hva som skrives, og hva som kastes. B2 er de ekte stegtekstene fra check.yml og selftest.yml i `bash -e`, slik
 * runneren kjører dem, med et verktøy som bare gjør det cella sier. B3 er de ekte stegene med de ekte skriptene, uendret og med exit 0
 * som første handling. B4 er at et barn ikke skriver i forelderens fil. B2 og B3 trenger bash og kjøres ikke på Windows.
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
    return { kode: e.status, ut: (e.stdout ?? "") + (e.stderr ?? ""), fil: readFileSync(fil, "utf8") };
  }
}
const node = (kode, valg) => kjor(process.execPath, ["--input-type=module", "-e", kode], valg);

// ── B1: `bevist` alene ─────────────────────────────────────────────────────────
const HENT = `import { bevist } from ${JSON.stringify(pathToFileURL(join(ROT, "bevis.mjs")).href)};\n`;
for (const [navn, kode, ventet] of [
  ["to navn, ventet to", 'bevist("a_1", ["x", "y"], 2);', "a_1_gronn=true\n"],
  ["null dømt, ventet null", 'bevist("a", [], 0);', null],
  ["en færre enn ventet", 'bevist("a", ["x"], 2);', null],
  ["en flere enn ventet", 'bevist("a", ["x", "y"], 1);', null],
  ["det samme navnet to ganger", 'bevist("a", ["x", "x"], 2);', null],
  ["et tomt navn", 'bevist("a", [""], 1);', null],
  ["et hull i lista", 'bevist("a", ["x", , "y"], 3);', null],
  ["et tall i stedet for en liste", 'bevist("a", 2, 2);', null],
  ["en tekst i stedet for en liste", 'bevist("a", "xy", 2);', null],
  ["ventet er undefined", 'bevist("a", ["x"]);', null],
  ["ventet er en tekst", 'bevist("a", ["x"], "1");', null],
  ["et navn med linjeskift", 'bevist("a\\nb", ["x"], 1);', null],
  ["exit-koden er alt 1", 'process.exitCode = 1; bevist("a", ["x"], 1);', null],
]) {
  const r = node(HENT + kode);
  celle(`B1 ${navn}`, ventet === null ? r.kode === 1 && r.fil === "" : r.kode === 0 && r.fil === ventet, `exit ${r.kode}, fila ${JSON.stringify(r.fil)}: ${r.ut}`);
}
{
  const to = node(`${HENT}bevist("a", ["x"], 1);\nbevist("b", ["x"], 1);`);
  celle("B1 et bevis til i samme prosess", to.kode === 1 && to.fil === "a_gronn=true\n", `exit ${to.kode}, fila ${JSON.stringify(to.fil)}`);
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

// ── B2 og B3: stegene ──────────────────────────────────────────────────────────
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
    celle(`B2 ${navn}: beviset og så exit 3`, rod.kode === 3, `exit ${rod.kode}: ${rod.ut}`);
    const andre = medStub(tekst, skriv(bevis.map((n) => `x_${n}`)));
    celle(`B2 ${navn}: beviset til noe annet`, andre.kode === 1, `exit ${andre.kode}: ${andre.ut}`);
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
  // En fil reglene hopper over, og et repo uten kode: beviset krever hver fil i lista, og minst én.
  const kode = () => kjor("bash", ["-e", "-c", steg(STEG[1][0], STEG[1][1])], { cwd: kaller, env });
  kopier();
  const tekst = readFileSync(join(ROT, "guardrails.mjs"), "utf8");
  writeFileSync(join(kaller, "src", "b.ts"), "export {};\n");
  for (const [navn, fra, til] of [
    ["en fil hoppes over", "for (const file of codeFiles) {\n  const text", "for (const file of codeFiles.slice(1)) {\n  const text"],
    ["exit 0 mellom to regler", "const MIDDLEWARE_NAMES = ", "process.exit(0);\nconst MIDDLEWARE_NAMES = "],
  ]) {
    if (tekst.split(fra).length !== 2) throw new Error(`${navn}: teksten står ${tekst.split(fra).length - 1} ganger i guardrails.mjs`);
    writeFileSync(join(kaller, ".guardrails", "guardrails.mjs"), tekst.replace(fra, () => til));
    const r = kode();
    celle(`B3 guardrails.mjs: ${navn}`, r.kode === 1 && r.fil === "", `exit ${r.kode}, fila ${JSON.stringify(r.fil)}: ${r.ut}`);
  }
  kopier();
  writeFileSync(join(kaller, "src", "b.ts"), "db.from('t').select('*');\n");
  const funn = kode();
  celle("B3 guardrails.mjs: et funn", funn.kode === 1 && funn.fil === "" && funn.ut.includes("[select-star]"), `exit ${funn.kode}, fila ${JSON.stringify(funn.fil)}: ${funn.ut}`);
  rmSync(join(kaller, "src"), { recursive: true });
  const tomt = kode();
  celle("B3 guardrails.mjs: et repo uten kode", tomt.kode === 1 && tomt.fil === "" && tomt.ut.includes("[no-code-files]"), `exit ${tomt.kode}, fila ${JSON.stringify(tomt.fil)}: ${tomt.ut}`);
}

rmSync(tmp, { recursive: true }); // bare mappa denne testen laget med mkdtemp, uten koblinger
if (feil.length) {
  console.error("✗ bevis-selvtesten FEILET:");
  for (const f of feil) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ bevis-selvtesten bestått: ${gronne.length} celler${WINDOWS ? " (B2 og B3 trenger bash og kjøres i CI)" : ""}.`);
bevist("test_bevis", gronne, WINDOWS ? 17 : 47);
