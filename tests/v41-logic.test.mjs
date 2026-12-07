// V4.1 (ZLA v35): pure logica van admin/v41-logic.js + statische checks op de admin-bestanden. Geen Firebase.
// Draai: node tests/v41-logic.test.mjs
import { readFileSync } from "node:fs";
import * as L from "../admin/v41-logic.js";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const results = [];
const t = (name, ok) => results.push([ok ? "PASS" : "FAIL", name]);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MIN = 60000, DAY = 86400000;
const html = read("admin/index.html"), admin = read("admin/admin.js"), v2 = read("admin/v2.js"), v3a = read("admin/v3a.js"), v41 = read("admin/v41.js");
const shared = read("shared.js"), xlsx = read("admin/xlsx-export.js"), rules = read("firestore.rules");

// Punt 1
t("p1: totalen open/pending", eq(L.workflowTotals([{ status: "open" }, { status: "pending" }, { status: "pending" }, { status: "afgerond" }]), { open: 1, pending: 2 }));
t("p1: geen 'Afgerond in periode' en geen periodekeuze meer", !/Afgerond in periode/.test(admin + html) && !/workflow-period/.test(admin + html));
t("p1: geen 'Afgevinkt door'-blok per persoon in Workflow", !/workflow-tickers/.test(admin) && /data-workflow-totals/.test(admin));
t("p1: medewerker-dashboard zonder takentelling per persoon", !/pendingCountEmp/.test(admin) && !/data-act="tasks"/.test(admin));

// Punt 2
t("p2: assigneeCleanup wist alleen aanwezige velden", eq(L.assigneeCleanup({ assigneeId: "x", title: "a" }, "D"), { assigneeId: "D" }) && L.assigneeCleanup({ title: "a" }, "D") === null);
t("p2: withoutAssignee", eq(L.withoutAssignee({ a: 1, assigneeId: "x", assigneeName: "y", assignee: "z" }), { a: 1 }));
t("p2: geen toewijs-UI meer in admin", !/assignee-select|reassign-select|data-bulk-assign|filter-employee|modal-assignee|data-ct-emp/.test(html + admin + v2));
t("p2: Excel zonder 'Toegewezen aan'", !/Toegewezen aan/.test(xlsx));
t("p2: shared.js schrijft geen assignee-velden meer (serializeTask/serializeTemplate/instantie)", !/assigneeId: (task|template)\.assigneeId/.test(shared) && !/assigneeName: (task|template)\.assigneeName/.test(shared));
t("p2: regels: isOwnOrSharedTask = true, geen self-assign", /function isOwnOrSharedTask\(\) \{\s*return true;/.test(rules) && !/data\.assigneeId == staffEmployeeId\(\)/.test(rules));

// Punt 3
const now = Date.UTC(2026, 11, 3, 16, 41, 17, 500);
t("p3: eindtijd op hele minuut naar boven", L.maintenanceEnd(now, 30) === Date.UTC(2026, 11, 3, 17, 12, 0) && L.maintenanceEnd(now, 30) % MIN === 0);
t("p3: duurkeuzes", eq(L.MAINT_DURATIONS, [15, 30, 60, 120, 240, 480]) && L.MAINT_DEFAULT === 30);
t("p3: verlengen vanaf eindtijd", L.extendEnd(now + 5 * MIN, now, 15) === L.ceilMinute(now + 20 * MIN));
t("p3: verlengen na verlopen = vanaf nu", L.extendEnd(now - MIN, now, 15) === L.ceilMinute(now + 15 * MIN));
t("p3: verlengen max 7 dagen", L.extendEnd(now + 7 * DAY - MIN, now, 60) <= now + 7 * DAY);
const end = now + 90 * 1000;
t("p3: state aan + waarschuwing binnen 2 min", eq(L.maintenanceState({ enabled: true, endsAt: end }, now), { on: true, endMs: end, remainingMs: 90000, expired: false, warn: true }));
t("p3: state na eindtijd = verlopen, niet aan", (() => { const s = L.maintenanceState({ enabled: true, endsAt: now - 1 }, now); return !s.on && s.expired; })());
t("p3: zonder endsAt blijft aan (oud gedrag)", (() => { const s = L.maintenanceState({ enabled: true }, now); return s.on && s.endMs === null && !s.warn; })());
t("p3: Timestamp-achtig endsAt", L.endMsOf({ toMillis: () => 123000 }) === 123000 && L.endMsOf({ seconds: 5 }) === 5000);
t("p3: aftelklok", L.formatCountdown(65000) === "01:05" && L.formatCountdown(3723000) === "1:02:03" && L.formatCountdown(-5) === "00:00");
t("p3: klok Amsterdam (UTC+1 in december)", L.amsClock(Date.UTC(2026, 11, 3, 16, 5)) === "17:05");
t("p3: v3a schrijft endsAt als Timestamp en ruimt verlopen doc op", /endsAt: Timestamp\.fromMillis/.test(v3a) && /st\.expired/.test(v3a) && /maint-bar/.test(v3a));

// Punt 4
const items = [{ id: "pad-1" }, { id: "overig" }];
t("p4: Overig niet verwijderbaar", !L.canOfferDelete(items, "overig").ok);
t("p4: laatste locatie niet verwijderbaar", !L.canOfferDelete([{ id: "pad-1" }], "pad-1").ok && L.canOfferDelete(items, "pad-1").ok);
t("p4: verwijzingen gevonden (taak, source, audit diep, checklist, sluitcheck)", eq(L.locationReferences("pad-1", {
  tasks: [{ id: "t", data: { locationId: "pad-1" } }, { id: "t2", data: { source: { locationId: "pad-1" } } }],
  audits: [{ id: "a", data: { sections: [{ locationId: "pad-1", questions: [] }] } }],
  checklists: [{ id: "pad-1", data: {} }], closingChecks: [{ id: "x", data: { scopeId: "pad-1" } }]
}), ["2 taak/taken", "1 audit(s)", "1 sluitchecklist", "1 sluitcheck-dag(en)"]));
t("p4: geen verwijzing bij ander pad", L.locationReferences("pad-1", { tasks: [{ id: "t", data: { locationId: "pad-2" } }], variants: [{ id: "v", data: { sections: [{ locationId: "pad-2" }] } }] }).length === 0);
t("p4: plans/items zonder pad", eq(L.locationsWithout([{ id: "a" }, { id: "b" }], { a: 1, b: 2 }, "a"), { items: [{ id: "b" }], plans: { b: 2 } }));
t("p4: knop en batch met floorPlans-delete in v2", /data-loc-delete/.test(v2) && /doc\(db, "floorPlans", id\)/.test(v2) && /readRefs/.test(v2));

// Punt 5
t("p5: staffAccounts zonder startCode", eq(L.sanitizeBackupDoc("staffAccounts", "u1", { employeeId: "e", pinVersion: 1, startCode: "ABCDEFGHJK" }), { employeeId: "e", pinVersion: 1 }));
t("p5: loginAccess, startCodes, loginLookup, nameIndex niet", L.sanitizeBackupDoc("settings", "loginAccess", { a: 1 }) === null && ["startCodes", "loginLookup", "nameIndex"].every((c) => L.sanitizeBackupDoc(c, "x", {}) === null));
t("p5: andere docs ongewijzigd en gekopieerd", (() => { const d = { a: 1 }; const r = L.sanitizeBackupDoc("tasks", "t", d); return eq(r, d) && r !== d; })());

// Punt 6
const s = { del: "DEL", ts: "TS" };
const old = now - 91 * DAY, recent = now - 10 * DAY;
const plan = L.retentionPlan({
  completions: [{ id: "c-old", employeeId: "e1", name: "A", at: old }, { id: "c-new", employeeId: "e1", name: "A", at: recent }, { id: "c-adm", employeeId: "", name: "Beheerder", at: old }, { id: "c-done", name: "Anoniem", at: old }],
  tasks: [{ id: "t-old", pendingBy: "A", pendingByEmployeeId: "e1", pendingAt: old }, { id: "t-new", pendingBy: "A", pendingAt: recent }],
  reports: [{ id: "r-old", status: "opgelost", employeeId: "e1", employeeName: "A", device: "x", createdAt: old }, { id: "r-open", status: "nieuw", employeeName: "A", createdAt: old }, { id: "r-res", status: "opgelost", employeeName: "A", createdAt: old, resolvedAt: recent }],
  closingChecks: [{ id: "2026-08-01_pad-1", date: "2026-08-01", items: { a: { by: "e1" }, b: { by: "anoniem" } } }, { id: "nieuw", date: "2026-12-01", items: { a: { by: "e1" } } }]
}, now, s);
const by = Object.fromEntries(plan.map((p) => [`${p.col}/${p.id}`, p.update]));
t("p6: oude afvinking → Anoniem zonder employeeId", eq(by["taskCompletions/c-old"], { name: "Anoniem", employeeId: "DEL", anonymizedAt: "TS" }));
t("p6: recente, beheerder- en al geanonimiseerde afvinking ongemoeid", !by["taskCompletions/c-new"] && !by["taskCompletions/c-adm"] && !by["taskCompletions/c-done"]);
t("p6: oude pendingBy op taak", eq(by["tasks/t-old"], { pendingBy: "Anoniem", pendingByEmployeeId: "DEL" }) && !by["tasks/t-new"]);
t("p6: afgehandelde melding > 90 d (createdAt fallback)", eq(by["reports/r-old"], { employeeName: "Anoniem", employeeId: "DEL", device: "DEL", anonymizedAt: "TS" }));
t("p6: open melding en recent opgelost (resolvedAt) ongemoeid", !by["reports/r-open"] && !by["reports/r-res"]);
t("p6: sluitcheck oud → by anoniem + updatedAt", eq(by["closingChecks/2026-08-01_pad-1"], { "items.a.by": "anoniem", updatedAt: "TS" }) && !by["closingChecks/nieuw"]);
t("p6: samenvatting (v4.2: met claims, aangemaakt door en audits)", eq(L.retentionSummary(plan), { afvinkingen: 1, oudePending: 1, meldingen: 1, sluitchecks: 1, claims: 0, aangemaaktDoor: 0, audits: 0, totaal: 4 }));
t("p6: tweede run doet niets (idempotent)", L.retentionPlan({ completions: [{ id: "c", name: "Anoniem", at: old, anonymizedAt: 1 }], reports: [{ id: "r", status: "opgelost", employeeName: "Anoniem", createdAt: old }] }, now, s).length === 0);
t("p6: automatisch hooguit elke 12 uur", L.retentionDue(NaN, now) && !L.retentionDue(now - 3600000, now) && L.retentionDue(now - 13 * 3600000, now));
t("p6: automatisch bij openen + knop + resolvedAt", /startV41\(\)/.test(admin) && /data-retention-run/.test(v41) && /resolvedAt: status === "opgelost"/.test(admin) && /id="retention-card"/.test(html));

// Punt 8
t("p8: zoekterm", L.authSearchTerm("abc") === "emp-abc-");
t("p8: herinnering toevoegen/ontdubbelen/weghalen", (() => { let l = L.addAuthReminder([], "a", "x"); l = L.addAuthReminder(l, "a", "y"); l = L.addAuthReminder(l, "b", "z"); return l.length === 2 && L.removeAuthReminder(l, "a").length === 1; })());
t("p8: na verwijderen herinnering + dialoog", /addAuthReminderFor\(id\)/.test(admin) && /Nog te doen in de Firebase-console/.test(v41) && !/name/.test(read("admin/v41-logic.js").match(/export function addAuthReminder[\s\S]*?\n\}/)[0]));

// Versie
t("versie 37 + sw cachet v41-bestanden", /ZEIKLIJST_ADMIN_VERSION = 37/.test(read("admin/version.js")) && /"\.\/v41\.js"/.test(read("admin/sw.js")) && /"\.\/v41-logic\.js"/.test(read("admin/sw.js")));

for (const r of results) console.log(r.join(" | "));
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`${pass}/${results.length} PASS`);
process.exit(pass === results.length ? 0 : 1);
