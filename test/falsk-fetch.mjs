/**
 * Bare for T5 i test/basevakt.mjs (Fable r5, E51): lastes med `node --import` i barneprosessen, så CLI-en prøves mot et kjent
 * API uten endring i vakten. Den svarer bare på de literale adressene under, og bare på GET uten kropp; alt annet får 599.
 * Miljøvariabelen BASEVAKT_T5 velger bare utfallet (gronn eller rod), aldri en adresse.
 */
const H = "a".repeat(40);
const T_FOR = "2026-01-01T00:00:01Z";
const T_PUSH = "2026-01-01T00:00:02Z";
const T_ETTER = "2026-01-01T00:00:03Z";
const scenario = process.env.BASEVAKT_T5;
const svar = (kropp) => new Response(JSON.stringify(kropp), { status: 200 });

globalThis.fetch = async (url, valg) => {
  const u = String(url);
  if (![undefined, "GET"].includes(valg?.method) || (valg?.body ?? null) !== null) return new Response("bare GET uten kropp", { status: 599 });
  if (scenario !== "gronn" && scenario !== "rod") return new Response("ukjent scenario", { status: 599 });
  if (u === "https://api.github.com/repos/eier/repo/pulls/1") {
    return svar({ number: 1, head: { sha: H, ref: "gren1", repo: { id: 4242 } }, base: { repo: { id: 4242 } } });
  }
  if (u === "https://api.github.com/repos/eier/repo/activity?ref=refs%2Fheads%2Fgren1&per_page=100") {
    return svar([{ after: H, ref: "refs/heads/gren1", activity_type: "push", timestamp: T_PUSH }]);
  }
  if (u === "https://api.github.com/repos/eier/repo/issues/1/timeline?per_page=100") {
    return svar([{ event: "base_ref_changed", created_at: scenario === "rod" ? T_ETTER : T_FOR }]);
  }
  return new Response("ukjent adresse", { status: 599 });
};
