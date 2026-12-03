// node zl-tests/maintenance-timer.test.mjs  (geen emulator nodig)
import assert from "node:assert/strict";
import { maintenanceEndMs, isMaintenanceActive, returnLabel, msUntilEnd, amsterdamClock } from "../maintenance-timer.js";

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("ok -", name); };
const NOW = Date.parse("2026-12-03T16:00:00Z"); // 17:00 Amsterdam (winter, UTC+1)

t("zonder endsAt: huidig gedrag (alleen enabled telt)", () => {
  assert.equal(isMaintenanceActive({ enabled: true }, NOW), true);
  assert.equal(isMaintenanceActive({ enabled: false }, NOW), false);
  assert.equal(isMaintenanceActive(null, NOW), false);
  assert.equal(isMaintenanceActive({ enabled: true, endsAt: null }, NOW), true);
  assert.equal(msUntilEnd({ enabled: true }, NOW), null);
});

t("endsAt-formaten: Timestamp-achtig, {seconds}, ISO-string, millis; ongeldig = geen timer", () => {
  const end = NOW + 3600000;
  assert.equal(maintenanceEndMs({ endsAt: { toMillis: () => end } }), end);
  assert.equal(maintenanceEndMs({ endsAt: { seconds: end / 1000, nanoseconds: 0 } }), end);
  assert.equal(maintenanceEndMs({ endsAt: new Date(end).toISOString() }), end);
  assert.equal(maintenanceEndMs({ endsAt: end }), end);
  assert.equal(maintenanceEndMs({ endsAt: "geen datum" }), null);
  assert.equal(isMaintenanceActive({ enabled: true, endsAt: "geen datum" }, NOW), true, "ongeldig = huidig gedrag");
});

t("na de eindtijd automatisch uit, ook als enabled nog true is", () => {
  const data = { enabled: true, endsAt: NOW + 60000 };
  assert.equal(isMaintenanceActive(data, NOW), true);
  assert.equal(isMaintenanceActive(data, NOW + 59999), true);
  assert.equal(isMaintenanceActive(data, NOW + 60000), false);
  assert.equal(isMaintenanceActive({ enabled: false, endsAt: NOW + 60000 }, NOW), false);
});

t("'Terug om HH:MM' in Europe/Amsterdam (winter- en zomertijd)", () => {
  assert.equal(returnLabel(NOW + 90 * 60000, NOW), "Terug om 18:30");
  assert.equal(amsterdamClock(Date.parse("2026-07-01T10:05:00Z")), "12:05");
  const summer = Date.parse("2026-07-01T10:00:00Z");
  assert.equal(returnLabel(summer + 3600000, summer), "Terug om 13:00");
});

t("eindtijd op een andere dag noemt de dag", () => {
  assert.equal(returnLabel(Date.parse("2026-12-04T07:15:00Z"), NOW), "Terug op vr 4 dec om 08:15");
  assert.equal(returnLabel(Date.parse("2026-12-03T22:59:00Z"), NOW), "Terug om 23:59");
  assert.equal(returnLabel(Date.parse("2026-12-03T23:00:00Z"), NOW).startsWith("Terug op"), true, "middernacht Amsterdam");
});

t("timer-vertraging: tot de eindtijd plus marge, begrensd", () => {
  assert.equal(msUntilEnd({ enabled: true, endsAt: NOW + 1000 }, NOW), 1250);
  assert.equal(msUntilEnd({ enabled: true, endsAt: NOW - 1000 }, NOW), 250);
  assert.equal(msUntilEnd({ enabled: true, endsAt: NOW + 60 * 86400000 }, NOW), 2147483000);
  assert.equal(msUntilEnd({ enabled: false, endsAt: NOW + 1000 }, NOW), null);
});

console.log(`${passed} geslaagd, 0 gefaald`);
