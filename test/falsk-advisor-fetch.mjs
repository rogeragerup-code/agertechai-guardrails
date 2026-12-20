/**
 * Bare for A7 i test/db-advisor.mjs: lastes med `node --import` i barneprosessen, så CLI-en prøves mot et kjent API uten
 * endring i skriptet. Den svarer bare på de to literale adressene, og bare på GET uten kropp; alt annet får 404 (som ikke
 * prøves på nytt). Miljøvariabelen ADVISOR_A7 velger bare utfallet (gronn, rod eller form), aldri en adresse.
 */
const BASE = "https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/advisors/";
const scenario = process.env.ADVISOR_A7;
const svar = (lints) => new Response(JSON.stringify({ lints }), { status: 200 });

globalThis.fetch = async (url, valg) => {
  const ikke = new Response("ukjent kall", { status: 404 });
  if (![undefined, "GET"].includes(valg?.method) || (valg?.body ?? null) !== null) return ikke;
  if (valg?.headers?.Authorization !== "Bearer tok") return ikke;
  if (url === `${BASE}performance`) return svar([{ name: "unused_index", level: "INFO", detail: "p", cache_key: "p" }]);
  if (url !== `${BASE}security`) return ikke;
  if (scenario === "gronn") return svar([{ name: "rls_enabled_no_policy", level: "INFO", detail: "d", cache_key: "k" }]);
  if (scenario === "rod") return svar([{ name: "rls_disabled_in_public", level: "ERROR", detail: "d", cache_key: "k" }]);
  if (scenario === "form") return svar([{ name: "rls_disabled_in_public" }]);
  return ikke;
};
