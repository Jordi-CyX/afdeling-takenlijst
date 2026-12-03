// node zl-tests/recurring-generated.test.mjs  (geen emulator nodig)
// dueInstanceToCreate: lastGeneratedFor voorkomt een tweede aanmaak na verwijderen.
import assert from "node:assert/strict";
import fs from "node:fs";

const sharedSrc = fs.readFileSync(new URL("../shared.js", import.meta.url), "utf8");
const start = sharedSrc.indexOf("export function amsterdamDateKey");
const end = sharedSrc.indexOf("export async function generateDueInstances");
assert.ok(start >= 0 && end > start, "kan de zuivere generatiehulp niet uit shared.js halen");
const code = sharedSrc.slice(start, end).replaceAll("export ", "");
const api = new Function(`${code}\nreturn { alreadyGeneratedFor, dueInstanceToCreate, normalizeGeneratedDate, hasOpenInstance, latestDueOnOrBefore };`)();

const today = "2026-12-03";
const yesterday = "2026-12-02";
const daily = (overrides = {}) => ({
  id: "rec-1",
  paused: false,
  lastGeneratedFor: "",
  recurrence: { type: "daily", startDate: "2020-01-01" },
  ...overrides
});

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("ok -", name); };

t("normalizeGeneratedDate accepteert alleen YYYY-MM-DD", () => {
  assert.equal(api.normalizeGeneratedDate("2026-12-03"), "2026-12-03");
  assert.equal(api.normalizeGeneratedDate("nee"), "");
  assert.equal(api.normalizeGeneratedDate(null), "");
});

t("zonder lastGeneratedFor en zonder instantie wordt de periode van vandaag gepland", () => {
  const plan = api.dueInstanceToCreate(daily(), [], today);
  assert.deepEqual(plan, { id: "rec-1_2026-12-03", due: today });
});

t("lastGeneratedFor gelijk aan due: geen tweede aanmaak (goedgekeurde taak weg)", () => {
  assert.equal(api.dueInstanceToCreate(daily({ lastGeneratedFor: today }), [], today), null);
});

t("lastGeneratedFor later dan due blokkeert ook", () => {
  assert.equal(api.dueInstanceToCreate(daily({ lastGeneratedFor: "2026-12-04" }), [], today), null);
});

t("lastGeneratedFor van gisteren laat de periode van vandaag toe", () => {
  const plan = api.dueInstanceToCreate(daily({ lastGeneratedFor: yesterday }), [], today);
  assert.deepEqual(plan, { id: "rec-1_2026-12-03", due: today });
});

t("bestaande instantie met occurrenceDate (of id) blokkeert, ook zonder lastGeneratedFor", () => {
  assert.equal(api.dueInstanceToCreate(daily(), [{ id: "andere", recurringId: "rec-1", occurrenceDate: today, status: "pending" }], today), null);
  assert.equal(api.dueInstanceToCreate(daily(), [{ id: "rec-1_2026-12-03", status: "open" }], today), null);
});

t("B2: open instantie van een eerdere periode blokkeert vandaag", () => {
  const tasks = [{ id: "rec-1_2026-12-02", recurringId: "rec-1", occurrenceDate: yesterday, status: "open" }];
  assert.equal(api.dueInstanceToCreate(daily({ lastGeneratedFor: yesterday }), tasks, today), null);
});

t("B2: pending van gisteren blokkeert vandaag niet via hasOpenInstance", () => {
  const tasks = [{ id: "rec-1_2026-12-02", recurringId: "rec-1", occurrenceDate: yesterday, status: "pending" }];
  const plan = api.dueInstanceToCreate(daily({ lastGeneratedFor: yesterday }), tasks, today);
  assert.deepEqual(plan, { id: "rec-1_2026-12-03", due: today });
});

t("zonder lastGeneratedFor, instantie verwijderd: zou dezelfde periode opnieuw plannen (risico zonder ZLA-batch)", () => {
  assert.deepEqual(api.dueInstanceToCreate(daily(), [], today), { id: "rec-1_2026-12-03", due: today });
});

t("gepauzeerd sjabloon plant niets", () => {
  assert.equal(api.dueInstanceToCreate(daily({ paused: true }), [], today), null);
});

t("alreadyGeneratedFor", () => {
  assert.equal(api.alreadyGeneratedFor({ lastGeneratedFor: today }, today), true);
  assert.equal(api.alreadyGeneratedFor({ lastGeneratedFor: yesterday }, today), false);
  assert.equal(api.alreadyGeneratedFor({}, today), false);
});

console.log(`${passed} geslaagd, 0 gefaald`);
