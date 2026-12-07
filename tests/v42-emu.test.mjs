// Emulatortests V4.2 (ZLA v36): de echte planners uit admin/v42-logic.js en v41-logic.js tegen de (ongewijzigde) regels.
// Punt 1: locatie verwijderen = lijst + plattegrond + varianten + vragenlijst in één batch; gelopen audits blijven.
// Punt 2: anonimiseren na 90 dagen ook voor claims, createdByName en audit ranBy.
// Draai: firebase emulators:exec --only firestore --project demo-zeiklijst "node v42-emu.test.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { retentionPlan, retentionSummary, locationsWithout, locationReferences, canOfferDelete, ANON_LABEL, ANON_CLAIM_ID } from "../admin/v41-logic.js";
import { anonymizePlan, ANON_NAME } from "../admin/v4-logic.js";
import { auditRemovalPlan, activeAuditUses, BLOCKING_REF_KEYS } from "../admin/v42-logic.js";

const RULES = readFileSync(fileURLToPath(new URL("../firestore.rules", import.meta.url)), "utf8");
const ADMIN = "Of3mAU2qJeczN6NDUfkgT73kfJn1";
const TS = firebase.firestore.Timestamp;
const ST = () => firebase.firestore.FieldValue.serverTimestamp();
const DEL = () => firebase.firestore.FieldValue.delete();
const DAY = 86400000;
const iso = (d = 0) => new Date(Date.now() + d * DAY).toISOString();
const old = () => TS.fromMillis(Date.now() - 120 * DAY);
const EMU_PORT = Number(String(process.env.FIRESTORE_EMULATOR_HOST || "").split(":").pop()) || 8085;
const env = await initializeTestEnvironment({ projectId: "demo-zeiklijst-v42", firestore: { rules: RULES, host: "127.0.0.1", port: EMU_PORT } });
const A = () => env.authenticatedContext(ADMIN).firestore();
const S = () => env.authenticatedContext("u-staff", { email: "emp-staff-v1-staffkey22@zeiklijst.app" }).firestore();
const results = [];
async function t(name, fn) {
  try { await fn(); results.push(["PASS", name]); } catch (e) { results.push(["FAIL", name, String(e && e.message || e).slice(0, 400)]); }
}
const seed = (fn) => env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore()));
const plain = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));
const qs = (n, p) => Array.from({ length: n }, (_, i) => ({ id: `${p}-q${i}`, text: `Vraag ${i}`, trigger: "nee" }));
const sec = (locationId, order, n) => ({ locationId, order, questions: qs(n, locationId) });
const audit = (over = {}) => ({ status: "afgerond", auditDate: iso(-120).slice(0, 10), startedAt: old(), updatedAt: old(), completedAt: old(), sections: [{ locationId: "pad-2", label: "Pad 2", answers: [] }], variantId: "standaard", variantName: "Standaard", compare: true, ranBy: "Persoon A", ...over });

async function base() {
  await env.clearFirestore();
  await seed(async (db) => {
    await db.doc("employees/emp-staff").set({ name: "Staff", active: true, pinVersion: 1 });
    await db.doc("staffAccounts/u-staff").set({ employeeId: "emp-staff", pinVersion: 1, startCode: "STAFFKEY22" });
    await db.doc("settings/locations").set({ items: [{ id: "pad-1", label: "Pad 1", order: 1, active: true, staffSelectable: true }, { id: "pad-2", label: "Pad 2", order: 2, active: true, staffSelectable: true }, { id: "overig", label: "Overig", order: 3, active: true, staffSelectable: true }], labels: { "pad-1": "Pad 1", "pad-2": "Pad 2", overig: "Overig" }, plans: { "pad-2": { w: 1 } }, updatedAt: TS.now() });
    await db.doc("floorPlans/pad-2").set({ shapes: [], updatedAt: TS.now() });
    await db.doc("auditVariants/standaard").set({ name: "Standaard", compare: true, active: true, order: 1, version: 3, sections: [sec("pad-1", 1, 2), sec("pad-2", 2, 4), sec("overig", 3, 1)], updatedAt: TS.now() });
    await db.doc("auditVariants/kort").set({ name: "Kort", compare: false, active: true, order: 2, version: 1, sections: [sec("pad-2", 1, 2)], updatedAt: TS.now() });
    await db.doc("auditConfig/current").set({ version: 3, sections: [sec("pad-1", 1, 2), sec("pad-2", 2, 4)], updatedAt: TS.now() });
    await db.doc("audits/a-oud").set(audit());
  });
}
async function readRefs(db, id) {
  const docs = async (q) => (await q.get()).docs.map((d) => ({ id: d.id, data: d.data() }));
  return {
    tasks: await docs(db.collection("tasks").where("locationId", "==", id)),
    recurring: await docs(db.collection("recurring").where("locationId", "==", id)),
    checklists: (await db.doc(`closingChecklists/${id}`).get()).exists ? [{ id }] : [],
    closingChecks: await docs(db.collection("closingChecks").where("scopeId", "==", id)),
    audits: await docs(db.collection("audits")),
    variants: await docs(db.collection("auditVariants")),
    config: (await db.doc("auditConfig/current").get()).data() || null
  };
}
async function deleteBatch(db, id) {
  const raw = await readRefs(db, id);
  const refs = locationReferences(id, Object.fromEntries(BLOCKING_REF_KEYS.map((k) => [k, raw[k]])));
  if (refs.length) return { blocked: refs.join(", ") };
  if (raw.audits.some((a) => a.data.status === "bezig" && activeAuditUses(a.data, id))) return { blocked: "lopende audit" };
  const plan = auditRemovalPlan(raw.variants.map((v) => ({ id: v.id, ...v.data })), raw.config, id);
  const cur = (await db.doc("settings/locations").get()).data();
  const { items, plans } = locationsWithout(cur.items, cur.plans, id);
  const b = db.batch();
  b.set(db.doc("settings/locations"), { items: items.map((x, i) => ({ ...x, order: i + 1 })), labels: Object.fromEntries(items.map((x) => [x.id, x.label])), plans, updatedAt: ST() });
  b.delete(db.doc(`floorPlans/${id}`));
  for (const u of plan.variantUpdates) b.set(db.doc(`auditVariants/${u.id}`), { sections: u.sections, version: u.version, updatedAt: ST() }, { merge: true });
  if (plan.configUpdate) b.set(db.doc("auditConfig/current"), { version: plan.configUpdate.version, sections: plan.configUpdate.sections, updatedAt: ST() });
  return { plan, commit: () => b.commit() };
}

await base();
await t("p1: plan telt 4 + 2 vragen en werkt beide varianten + vragenlijst bij", async () => {
  const r = await deleteBatch(A(), "pad-2");
  if (r.blocked || r.plan.questions !== 6 || r.plan.variantUpdates.length !== 2 || !r.plan.configUpdate) throw new Error(JSON.stringify(r.plan || r));
});
await t("p1: staff kan de batch niet uitvoeren", async () => { const r = await deleteBatch(S(), "pad-2").catch(() => null); if (r && r.commit) await assertFails(r.commit()); });
await t("p1: admin-batch slaagt onder de huidige regels", async () => { const r = await deleteBatch(A(), "pad-2"); await assertSucceeds(r.commit()); });
await t("p1: resultaat: pad weg uit lijst, plattegrond, varianten (nieuwe versie) en vragenlijst", async () => {
  await seed(async (db) => {
    const loc = (await db.doc("settings/locations").get()).data();
    const st = (await db.doc("auditVariants/standaard").get()).data(), kort = (await db.doc("auditVariants/kort").get()).data(), cfg = (await db.doc("auditConfig/current").get()).data();
    const ok = !loc.items.some((x) => x.id === "pad-2") && !("pad-2" in (loc.plans || {})) && !(await db.doc("floorPlans/pad-2").get()).exists
      && st.version === 4 && JSON.stringify(st.sections.map((s) => [s.locationId, s.order])) === JSON.stringify([["pad-1", 1], ["overig", 2]]) && st.name === "Standaard" && st.compare === true
      && kort.version === 2 && kort.sections.length === 0 && cfg.version === 4 && cfg.sections.length === 1;
    if (!ok) throw new Error("onverwacht resultaat");
  });
});
await t("p1: gelopen audit uit het verleden blijft ongewijzigd (met Pad 2)", async () => {
  await seed(async (db) => { const a = (await db.doc("audits/a-oud").get()).data(); if (a.sections[0].locationId !== "pad-2" || a.ranBy !== "Persoon A") throw new Error("audit aangepast"); });
});
await t("p1: lopende audit met het pad blokkeert", async () => {
  await base();
  await seed((db) => db.doc("audits/a-bezig").set(audit({ status: "bezig", completedAt: null, startedAt: TS.now(), updatedAt: TS.now(), auditDate: iso().slice(0, 10) })));
  const r = await deleteBatch(A(), "pad-2");
  if (r.blocked !== "lopende audit") throw new Error(JSON.stringify(r.blocked || "niet geblokkeerd"));
});
await t("p1: open taak op het pad blokkeert nog steeds", async () => {
  await base();
  await seed((db) => db.doc("tasks/t1").set({ title: "Taak", description: "", status: "open", createdAt: iso(), photos: [], locationId: "pad-2" }));
  const r = await deleteBatch(A(), "pad-2");
  if (!r.blocked) throw new Error("niet geblokkeerd");
});
await t("p1: Overig en de laatste locatie zijn niet verwijderbaar", async () => {
  const items = (await A().doc("settings/locations").get()).data().items;
  if (canOfferDelete(items, "overig").ok || canOfferDelete([items[0]], items[0].id).ok || !canOfferDelete(items, "pad-2").ok) throw new Error("canOfferDelete");
});

const task = (over = {}) => ({ title: "Taak", description: "", status: "open", createdAt: iso(-200), photos: [], locationId: "pad-1", ...over });
async function baseRet() {
  await base();
  await seed(async (db) => {
    await db.doc("tasks/t-open").set(task({ claimedBy: { employeeId: "emp-staff", name: "Staff" }, claimedAt: old() }));
    await db.doc("tasks/t-pending").set(task({ status: "pending", claimedBy: { employeeId: "emp-staff", name: "Staff" }, claimedAt: old(), pendingAt: iso(-120), pendingBy: "Staff", pendingByEmployeeId: "emp-staff", completedAt: iso(-120) }));
    await db.doc("tasks/t-maker").set(task({ createdByName: "Staff", createdByEmployeeId: "emp-staff", createdByRole: "staff" }));
    await db.doc("tasks/t-nieuw").set(task({ createdAt: iso(-5), createdByName: "Staff", createdByEmployeeId: "emp-staff", claimedBy: { employeeId: "emp-staff", name: "Staff" }, claimedAt: TS.now() }));
    await db.doc("audits/a-nieuw").set(audit({ completedAt: TS.now(), startedAt: TS.now(), auditDate: iso().slice(0, 10) }));
  });
}
const collect = async (db) => ({ tasks: plain(await db.collection("tasks").get()), audits: plain(await db.collection("audits").get()) });
async function commit(db, plan) { const b = db.batch(); for (const op of plan) b.update(db.doc(`${op.col}/${op.id}`), op.update); await b.commit(); }
await baseRet();
await t("p2: planner kiest 2 claims, 1 aanmaker, 1 pending en 1 audit (recente blijven)", async () => {
  const s = retentionSummary(retentionPlan(await collect(A()), Date.now(), { del: DEL(), ts: ST() }));
  if (s.claims !== 2 || s.aangemaaktDoor !== 1 || s.oudePending !== 1 || s.audits !== 1) throw new Error(JSON.stringify(s));
});
await t("p2: aanmaker van > 90 dagen wordt gekozen", async () => {
  const p = retentionPlan(await collect(A()), Date.now(), { del: DEL(), ts: ST() });
  if (!p.some((o) => o.id === "t-maker" && o.kinds.includes("aangemaakt"))) throw new Error("t-maker ontbreekt");
});
await t("p2: staff kan het plan niet uitvoeren", async () => {
  const p = retentionPlan(await collect(A()), Date.now(), { del: DEL(), ts: ST() });
  await assertFails(commit(S(), p.filter((o) => o.col === "audits")));
});
await t("p2: admin voert het plan in één batch uit (regels staan het toe)", async () => {
  const db = A();
  await assertSucceeds(commit(db, retentionPlan(await collect(db), Date.now(), { del: DEL(), ts: ST() })));
});
await t("p2: resultaat klopt, recente gegevens blijven", async () => {
  await seed(async (db) => {
    const g = async (p) => (await db.doc(p).get()).data();
    const o = await g("tasks/t-open"), p = await g("tasks/t-pending"), m = await g("tasks/t-maker"), n = await g("tasks/t-nieuw"), a = await g("audits/a-oud"), an = await g("audits/a-nieuw");
    const ok = !("claimedBy" in o) && !("claimedAt" in o)
      && p.claimedBy.employeeId === ANON_CLAIM_ID && p.claimedBy.name === ANON_LABEL && p.pendingBy === ANON_LABEL && !("pendingByEmployeeId" in p)
      && m.createdByName === ANON_LABEL && m.createdByEmployeeId === "" && m.createdByRole === "staff"
      && n.createdByName === "Staff" && n.claimedBy.name === "Staff"
      && a.ranBy === ANON_LABEL && a.sections[0].locationId === "pad-2" && an.ranBy === "Persoon A";
    if (!ok) throw new Error("onverwacht resultaat");
  });
});
await t("p2: tweede run heeft niets meer te doen", async () => {
  const p = retentionPlan(await collect(A()), Date.now(), { del: DEL(), ts: ST() });
  if (p.length) throw new Error(`nog ${p.length}: ${p.map((x) => x.id + ":" + x.kinds).join(",")}`);
});
await t("p2: vrijgegeven taak kan door staff weer opgepakt worden", async () => {
  await assertSucceeds(S().doc("tasks/t-open").update({ claimedBy: { employeeId: "emp-staff", name: "Staff" }, claimedAt: ST() }));
});

// ---------- Fout 7-12: medewerker verwijderen met audit-ranBy op zijn naam ----------
await t("medewerker verwijderen: ranBy-anonimisering MET updatedAt slaagt (na de fix)", async () => {
  await base();
  await seed((db) => db.doc("audits/a-naam").set(audit({ ranBy: "Staff" })));
  const db = A();
  const plan = anonymizePlan("emp-staff", "Staff", { audits: plain(await db.collection("audits").get()) }, { ts: ST() });
  if (plan.length !== 1 || !("updatedAt" in plan[0].update)) throw new Error("plan zonder updatedAt: " + JSON.stringify(Object.keys(plan[0] ? plan[0].update : {})));
  await assertSucceeds(commit(db, plan));
  await seed(async (sdb) => { const a = (await sdb.doc("audits/a-naam").get()).data(); if (a.ranBy !== ANON_NAME || a.sections[0].locationId !== "pad-2") throw new Error("audit onjuist"); });
});
await t("medewerker verwijderen: dezelfde schrijfactie ZONDER updatedAt (oude fout) weigeren de regels", async () => {
  await base();
  await seed((db) => db.doc("audits/a-naam").set(audit({ ranBy: "Staff" })));
  const db = A();
  const plan = anonymizePlan("emp-staff", "Staff", { audits: plain(await db.collection("audits").get()) }, { ts: ST() }).map((o) => { const u = { ...o.update }; delete u.updatedAt; return { ...o, update: u }; });
  await assertFails(commit(db, plan));
});
await t("medewerker verwijderen: hele plan (taak, audit, sluitcheck) in één keer onder de regels", async () => {
  await base();
  await seed(async (db) => {
    await db.doc("audits/a-naam").set(audit({ ranBy: "staff" }));
    await db.doc("tasks/t-x").set({ title: "T", description: "", status: "open", createdAt: iso(), photos: [], locationId: "pad-1", createdByName: "Staff", createdByEmployeeId: "emp-staff" });
  });
  const db = A();
  const plan = anonymizePlan("emp-staff", "Staff", { tasks: plain(await db.collection("tasks").get()), audits: plain(await db.collection("audits").get()) }, { ts: ST() });
  if (!plan.some((o) => o.col === "audits") || !plan.some((o) => o.col === "tasks")) throw new Error("plan onvolledig");
  await assertSucceeds(commit(db, plan));
});

await env.cleanup();
for (const r of results) console.log(r.join(" | "));
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`RESULT ${pass}/${results.length}`);
process.exit(pass === results.length ? 0 : 1);
