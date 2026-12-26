#!/usr/bin/env node
// The entry of the Supabase Advisor gate. No condition here, so the file can't exit without having run kjor(). The rule is in
// db-advisor-lib.mjs, which the tests import. The text without comments is locked in test/basevakt.mjs (T6-inngang).
//
// Never process.exit() after a fetch: on Windows Node it trips a libuv assert while undici handles are still closing, turning
// exit 0 into exit 127. Set exitCode and let the loop drain instead. Only exactly 0 is green (E235). The proof is the name of the
// green outcome kjor() came to, and the step in check.yml is red without it (bevis.mjs).
import { bevist } from "./bevis.mjs";
import { kjor } from "./db-advisor-lib.mjs";

const { kode, dom, linjer } = await kjor({ rot: process.argv[2] || "." });
for (const l of linjer) console.log(l);
process.exitCode = kode === 0 ? 0 : 1;
if (kode === 0) bevist("advisor", [dom], 1);
