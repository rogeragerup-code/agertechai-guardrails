#!/usr/bin/env node
// Inngangen til basevakten (Fable r7, E68): ingen betingelse, så fila kan ikke gå ut uten å ha kjørt kjor(). Regelen og alt
// annet står i basevakt-lib.mjs, som testene og bevaringen importerer. Teksten uten kommentarer er låst i test/basevakt.mjs
// (T6-inngang). Bare nøyaktig 0 er grønt: en dom uten gyldig kode er rød (E235). Beviset er navnet på det grønne utfallet
// kjor() kom til, og steget i check.yml er rødt uten det (bevis.mjs).
import { bevist } from "./bevis.mjs";
import { kjor } from "./basevakt-lib.mjs";

const { kode, dom, linjer } = await kjor();
for (const l of linjer) console.log(l);
process.exitCode = kode === 0 ? 0 : 1;
if (kode === 0) bevist("basevakt", [dom], 1);
