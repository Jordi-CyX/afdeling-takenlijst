// V4 punt 14: vaste id per herhaalperiode en taskGone. Geen Firebase.
// Draai: node tests/v4-occurrence.test.mjs
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../shared.js", import.meta.url), "utf8");
const cut = (name, next) => {
  const start = src.indexOf(`export function ${name}`);
  const end = src.indexOf(`export ${next}`, start);
  if (start < 0 || end < 0) throw new Error(name);
  return src.slice(start, end).replace(/^export /, "");
};
const fns = cut("occurrenceDocId", "function isOccurrenceRecorded")
  + cut("isOccurrenceRecorded", "function hasOpenInstance")
  + cut("hasOpenInstance", "async function generateDueInstances");
const { occurrenceDocId, isOccurrenceRecorded, hasOpenInstance } = await import(`data:text/javascript,${encodeURIComponent(fns + "\nexport { occurrenceDocId, isOccurrenceRecorded, hasOpenInstance };")}`);
const results = [];
const t = (name, ok) => results.push([ok ? "PASS" : "FAIL", name]);
t("id is sjabloon_datum", occurrenceDocId("rec-1", "2026-12-03") === "rec-1_2026-12-03");
t("zelfde periode via id of occurrenceDate telt als opgenomen", isOccurrenceRecorded("rec-1", "2026-12-03", [{ id: "rec-1_2026-12-03", recurringId: "rec-1", occurrenceDate: "2026-12-03", status: "pending" }]) && isOccurrenceRecorded("rec-1", "2026-12-03", [{ id: "ander", recurringId: "rec-1", occurrenceDate: "2026-12-03" }]));
t("andere periode of sjabloon niet opgenomen", !isOccurrenceRecorded("rec-1", "2026-12-03", [{ id: "rec-1_2026-12-02", recurringId: "rec-1", occurrenceDate: "2026-12-02" }]) && !isOccurrenceRecorded("rec-1", "2026-12-03", [{ id: "rec-2_2026-12-03", recurringId: "rec-2", occurrenceDate: "2026-12-03" }]));
t("taskGone (goneIds) blokkeert dezelfde periode", isOccurrenceRecorded("rec-1", "2026-12-03", [], new Set(["rec-1_2026-12-03"])) && isOccurrenceRecorded("rec-1", "2026-12-03", [], ["rec-1_2026-12-03"]));
t("zonder marker en zonder taak: volgende periode mag", !isOccurrenceRecorded("rec-1", "2026-12-10", [], new Set(["rec-1_2026-12-03"])) && !hasOpenInstance("rec-1", [{ recurringId: "rec-1", status: "pending", occurrenceDate: "2026-12-03" }]));
t("generateDueInstances schrijft lastGeneratedFor, niet taskGone", /lastGeneratedFor/.test(src) && /alreadyGeneratedFor/.test(src) && !/doc\(db, "taskGone"/.test(src));
for (const r of results) console.log(r.join(" | "));
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`${pass}/${results.length} PASS`);
process.exit(pass === results.length ? 0 : 1);
