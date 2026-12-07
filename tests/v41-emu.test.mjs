// Emulatortests V4.1 (ZLA v35): de echte planners uit admin/v41-logic.js en v4-logic.js tegen de regels.
// Anonimiseren na 90 dagen (zelfde queries als v41.js collectRetention), medewerker verwijderen (closingChecks met updatedAt),
// onderhoud met eindtijd en verlengen, ongebruikte locatie verwijderen (lijst + plattegrond in één batch).
// Draai: firebase emulators:exec --only firestore --project demo-zeiklijst "node v41-emu.test.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { retentionPlan, retentionSummary, retentionCutoffMs, maintenanceEnd, extendEnd, maintenanceState, locationsWithout, locationReferences, canOfferDelete, ANON_LABEL } from "../admin/v41-logic.js";
import { anonymizePlan } from "../admin/v4-logic.js";

const RULES = readFileSync(fileURLToPath(new URL("../firestore.rules", import.meta.url)), "utf8");
const ADMIN = "Of3mAU2qJeczN6NDUfkgT73kfJn1";
const TS = firebase.firestore.Timestamp;
const ST = () => firebase.firestore.FieldValue.serverTimestamp();
const DEL = () => firebase.firestore.FieldValue.delete();
const DAY = 86400000;
const iso = (d = 0) => new Date(Date.now() + d * DAY).toISOString();
const amsDay = (d = 0) => new Date(Date.now() + d * DAY + 3600000).toISOString().slice(0, 10);
const EMU_PORT = Number(String(process.env.FIRESTORE_EMULATOR_HOST || "").split(":").pop()) || 8085;
const env = await initializeTestEnvironment({ projectId: "demo-zeiklijst-v41", firestore: { rules: RULES, host: "127.0.0.1", port: EMU_PORT } });
const A = () => env.authenticatedContext(ADMIN).firestore();
const S = () => env.authenticatedContext("u-staff", { email: "emp-staff-v1-staffkey22@zeiklijst.app" }).firestore();
const results = [];
async function t(name, fn) {
  try { await fn(); results.push(["PASS", name]); } catch (e) { results.push(["FAIL", name, String(e && e.message || e).slice(0, 400)]); }
}
const seed = (fn) => env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore()));
const task = (over = {}) => ({ title: "Taak", description: "", status: "pending", createdAt: iso(-200), photos: [], locationId: "pad-16", pendingAt: iso(-120), pendingBy: "Staff", pendingByEmployeeId: "emp-staff", completedAt: iso(-120), ...over });
async function base() {
  await env.clearFirestore();
  await seed(async (db) => {
    await db.doc("employees/emp-staff").set({ name: "Staff", active: true, pinVersion: 1 });
    await db.doc("staffAccounts/u-staff").set({ employeeId: "emp-staff", pinVersion: 1, startCode: "STAFFKEY22" });
    await db.doc("settings/locations").set({ items: [{ id: "pad-16", label: "Pad 16", order: 1, active: true, staffSelectable: true }, { id: "pad-99", label: "Pad 99", order: 2, active: true, staffSelectable: true }, { id: "overig", label: "Overig", order: 3, active: true, staffSelectable: true }], labels: { "pad-16": "Pad 16", "pad-99": "Pad 99", overig: "Overig" }, plans: { "pad-99": { w: 1 } }, updatedAt: TS.now() });
    await db.doc("floorPlans/pad-99").set({ shapes: [], updatedAt: TS.now() });
    await db.doc("tasks/t-oud").set(task());
    await db.doc("tasks/t-nieuw").set(task({ pendingAt: iso(-10), completedAt: iso(-10) }));
    await db.doc("taskCompletions/c-oud").set({ employeeId: "emp-staff", name: "Staff", at: TS.fromMillis(Date.now() - 120 * DAY) });
    await db.doc("taskCompletions/c-nieuw").set({ employeeId: "emp-staff", name: "Staff", at: TS.fromMillis(Date.now() - 10 * DAY) });
    const rep = { employeeId: "emp-staff", employeeName: "Staff", device: "x", text: "Melding", locationId: "pad-16", photos: [] };
    await db.doc("reports/r-oud").set({ ...rep, status: "opgelost", createdAt: TS.fromMillis(Date.now() - 150 * DAY), resolvedAt: TS.fromMillis(Date.now() - 100 * DAY) });
    await db.doc("reports/r-recent-opgelost").set({ ...rep, status: "opgelost", createdAt: TS.fromMillis(Date.now() - 150 * DAY), resolvedAt: TS.fromMillis(Date.now() - 5 * DAY) });
    await db.doc("reports/r-open").set({ ...rep, status: "nieuw", createdAt: TS.fromMillis(Date.now() - 150 * DAY) });
    await db.doc(`closingChecks/${amsDay(-100)}_pad-16`).set({ date: amsDay(-100), scopeId: "pad-16", items: { a: { by: "emp-staff", at: TS.now() } }, updatedAt: TS.now() });
    await db.doc(`closingChecks/${amsDay(-5)}_pad-16`).set({ date: amsDay(-5), scopeId: "pad-16", items: { a: { by: "emp-staff", at: TS.now() } }, updatedAt: TS.now() });
  });
}
async function collect(db, now = Date.now()) {
  const cut = retentionCutoffMs(now);
  const cutKey = new Date(cut + 3600000).toISOString().slice(0, 10);
  const plain = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  const ms = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : (typeof v === "string" ? Date.parse(v) : v));
  return {
    completions: plain(await db.collection("taskCompletions").where("at", "<", TS.fromMillis(cut)).get()),
    tasks: plain(await db.collection("tasks").get()).filter((x) => x.pendingAt).map((x) => ({ ...x, pendingAt: ms(x.pendingAt) })),
    reports: plain(await db.collection("reports").where("status", "==", "opgelost").get()),
    closingChecks: plain(await db.collection("closingChecks").where("date", "<", cutKey).get())
  };
}
async function commit(db, plan) {
  const b = db.batch();
  for (const op of plan) b.update(db.doc(`${op.col}/${op.id}`), op.update);
  await b.commit();
}

await base();
await t("anon: planner kiest alleen oude gegevens (1 afvinking, 1 pending, 1 melding, 1 sluitcheck)", async () => {
  const s = retentionSummary(retentionPlan(await collect(A()), Date.now(), { del: DEL(), ts: ST() }));
  if (JSON.stringify(s) !== JSON.stringify({ afvinkingen: 1, oudePending: 1, meldingen: 1, sluitchecks: 1, claims: 0, aangemaaktDoor: 0, audits: 0, totaal: 4 })) throw new Error(JSON.stringify(s));
});
await t("anon: admin voert het plan in één batch uit (regels staan het toe)", async () => {
  const db = A();
  await assertSucceeds(commit(db, retentionPlan(await collect(db), Date.now(), { del: DEL(), ts: ST() })));
});
await t("anon: resultaat klopt en nieuwe gegevens blijven staan", async () => {
  await seed(async (db) => {
    const g = async (p) => (await db.doc(p).get()).data();
    const c = await g("taskCompletions/c-oud"), cn = await g("taskCompletions/c-nieuw"), tk = await g("tasks/t-oud"), tn = await g("tasks/t-nieuw");
    const r = await g("reports/r-oud"), rr = await g("reports/r-recent-opgelost"), ro = await g("reports/r-open");
    const cc = await g(`closingChecks/${amsDay(-100)}_pad-16`), cc2 = await g(`closingChecks/${amsDay(-5)}_pad-16`);
    const ok = c.name === ANON_LABEL && !("employeeId" in c) && c.anonymizedAt && cn.name === "Staff"
      && tk.pendingBy === ANON_LABEL && !("pendingByEmployeeId" in tk) && tn.pendingBy === "Staff"
      && r.employeeName === ANON_LABEL && !("employeeId" in r) && !("device" in r) && rr.employeeName === "Staff" && ro.employeeName === "Staff"
      && cc.items.a.by === "anoniem" && cc2.items.a.by === "emp-staff";
    if (!ok) throw new Error("onverwacht resultaat");
  });
});
await t("anon: tweede run heeft niets meer te doen", async () => {
  const p = retentionPlan(await collect(A()), Date.now(), { del: DEL(), ts: ST() });
  if (p.length) throw new Error(`nog ${p.length}`);
});
await t("anon: staff kan de batch niet uitvoeren", async () => {
  await base();
  const plan = retentionPlan(await collect(A()), Date.now(), { del: DEL(), ts: ST() });
  await assertFails(commit(S(), plan.filter((p) => p.col === "taskCompletions")));
});

await t("medewerker verwijderen: anonymizePlan met ts schrijft sluitchecks (updatedAt mee)", async () => {
  await base();
  const db = A();
  const plain = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  const plan = anonymizePlan("emp-staff", "Staff", { tasks: [], completions: [], reports: [], audits: [], closingChecks: plain(await db.collection("closingChecks").get()) }, { ts: ST() });
  if (plan.length !== 2) throw new Error(`plan ${plan.length}`);
  await assertSucceeds(commit(db, plan));
});
await t("medewerker verwijderen: zonder ts (oude bug) weigeren de regels", async () => {
  await base();
  const db = A();
  const plain = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
  const plan = anonymizePlan("emp-staff", "Staff", { closingChecks: plain(await db.collection("closingChecks").get()) }).map((p) => { const u = { ...p.update }; delete u.updatedAt; return { ...p, update: u }; });
  await assertFails(commit(db, plan));
});

await t("onderhoud: aanzetten met eindtijd over 30 min, verlengen met 15 min, staff leest het", async () => {
  await base();
  const now = Date.now();
  const end = maintenanceEnd(now, 30);
  await assertSucceeds(A().doc("settings/maintenance").set({ enabled: true, message: "Even geduld", endsAt: TS.fromMillis(end), updatedAt: ST() }));
  const next = extendEnd(end, now, 15);
  await assertSucceeds(A().doc("settings/maintenance").update({ endsAt: TS.fromMillis(next), updatedAt: ST() }));
  const d = (await S().doc("settings/maintenance").get()).data();
  const st = maintenanceState(d, now);
  if (!st.on || st.endMs !== next || next - end !== 15 * 60000) throw new Error(JSON.stringify(st));
});
await t("onderhoud: na de eindtijd is het voor de app 'verlopen' en zet de admin het uit", async () => {
  const d = (await A().doc("settings/maintenance").get()).data();
  const st = maintenanceState(d, d.endsAt.toMillis() + 1000);
  if (!st.expired || st.on) throw new Error(JSON.stringify(st));
  await assertSucceeds(A().doc("settings/maintenance").set({ enabled: false, updatedAt: ST() }));
});

await t("locatie: pad-99 zonder verwijzingen is verwijderbaar, pad-16 en Overig niet", async () => {
  await base();
  const db = A();
  const items = (await db.doc("settings/locations").get()).data().items;
  const plain = (s) => s.docs.map((d) => ({ id: d.id, data: d.data() }));
  const refs = async (id) => locationReferences(id, { tasks: plain(await db.collection("tasks").where("locationId", "==", id).get()) });
  if ((await refs("pad-99")).length || !(await refs("pad-16")).length) throw new Error("verwijzingen");
  if (!canOfferDelete(items, "pad-99").ok || canOfferDelete(items, "overig").ok) throw new Error("canOfferDelete");
});
await t("locatie: lijst zonder pad-99 + plattegrond weg in één batch slaagt", async () => {
  const db = A();
  const cur = (await db.doc("settings/locations").get()).data();
  const { items, plans } = locationsWithout(cur.items, cur.plans, "pad-99");
  const labels = Object.fromEntries(items.map((x) => [x.id, x.label]));
  const b = db.batch();
  b.set(db.doc("settings/locations"), { items: items.map((x, i) => ({ ...x, order: i + 1 })), labels, plans, updatedAt: ST() });
  b.delete(db.doc("floorPlans/pad-99"));
  await assertSucceeds(b.commit());
  await seed(async (sdb) => { if ((await sdb.doc("floorPlans/pad-99").get()).exists) throw new Error("plattegrond staat er nog"); });
});
await t("locatie: staff kan geen plattegrond verwijderen", () => assertFails(S().doc("floorPlans/pad-16").delete()));

await env.cleanup();
for (const r of results) console.log(r.join(" | "));
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`RESULT ${pass}/${results.length}`);
process.exit(pass === results.length ? 0 : 1);
