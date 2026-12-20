/**
 * Bare for A8 i test/db-advisor.mjs: lastes med `node --import` i barneprosessen, så CLI-en og den ekte undici går mot testens
 * egen server, uten endring i skriptet. Verten er literalen 127.0.0.1, og miljøvariabelen gir bare porten.
 */
const port = Number(process.env.ADVISOR_A8_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("ADVISOR_A8_PORT er ikke en port");
const ekte = globalThis.fetch;
globalThis.fetch = (url, valg) => ekte(`http://127.0.0.1:${port}/uferdig`, valg);
