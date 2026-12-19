#!/usr/bin/env node
// Inngangen til basevakten (Fable r7, E68): ingen betingelse, så fila kan ikke gå ut uten å ha kjørt kjor(). Regelen og alt
// annet står i basevakt-lib.mjs, som testene og bevaringen importerer. Teksten uten kommentarer er låst i test/basevakt.mjs
// (T6-inngang).
import { kjor } from "./basevakt-lib.mjs";

const { kode, linjer } = await kjor();
for (const l of linjer) console.log(l);
process.exitCode = kode;
