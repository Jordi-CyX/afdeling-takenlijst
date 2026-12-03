// Emulatortests voor ZLA-goedkeuren/verwijderen met ontbrekend sjabloon,
// en voor "Periode opnieuw aanmaken" na goedkeuren (taskGone wissen + create slaagt).
// Draai: firebase emulators:exec --only firestore --project demo-zeiklijst "node v4-approve-emu.test.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { filterExistingIds, periodTaskId, maxGeneratedDate } from "../admin/v4-logic.js";

const RULES = readFileSync(fileURLToPath(new URL("../firestore.rules", import.meta.url)), "utf8");
const ADMIN = "Of3mAU2qJeczN6NDUfkgT73kfJn1";
const TS = firebase.firestore.Timestamp;
const ST = () => firebase.firestore.FieldValue.serverTimestamp();
const DEL = firebase.firestore.FieldValue.delete();
const DAY = 86400000;
const iso = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY).toISOString();
const ymd = (offsetDays = 0) => iso(offsetDays).slice(0, 10);
const EMU_PORT = Number(String(process.env.FIRESTORE_EMULATOR_HOST || "").split(":").pop()) || 8085;

const env = await initializeTestEnvironment({
  projectId: "demo-zeiklijst-approve",
  firestore: { rules: RULES, host: "127.0.0.1", port: EMU_PORT }
});

const A = () => env.authenticatedContext(ADMIN).firestore();
const staffCtx = (uid, em = "emp-staff-v1-staffkey22@zeiklijst.app") => env.authenticatedContext(uid, { email: em }).firestore();
const S = () => staffCtx("u-staff");

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(["PASS", name]); }
  catch (e) { results.push(["FAIL", name, String(e && e.message || e).slice(0, 400)]); }
}

async function seedBase() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("employees/emp-staff").set({ name: "Staff", active: true, pinVersion: 1 });
    await db.doc("staffAccounts/u-staff").set({ employeeId: "emp-staff", pinVersion: 1, startCode: "STAFFKEY22" });
    await db.doc("startCodes/STAFFKEY22").set({ employeeId: "emp-staff", name: "Staff", pinVersion: 1, createdAt: TS.now(), expiresAt: TS.fromMillis(Date.now() + 7 * DAY), used: false });
  });
}

const instance = (rid, date, over = {}) => ({
  title: "Dagelijks",
  description: "",
  assigneeId: "",
  assigneeName: "",
  status: "pending",
  createdAt: iso(-1),
  photos: [],
  recurringId: rid,
  occurrenceDate: date,
  pendingAt: iso(-1),
  pendingBy: "Staff",
  pendingByEmployeeId: "emp-staff",
  completedAt: iso(-1),
  ...over
});

async function commitRemovalsLikeAdmin(db, tasks, { gone = false } = {}) {
  const marks = new Map();
  for (const task of tasks) {
    const rid = task.recurringId;
    const due = task.occurrenceDate;
    if (!rid || !due) continue;
    const snap = await db.doc(`recurring/${rid}`).get();
    const prev = snap.exists ? (snap.data().lastGeneratedFor || "") : "";
    const next = maxGeneratedDate(marks.get(rid), prev, due);
    if (next) marks.set(rid, next);
  }
  const cache = new Map();
  const getExists = async (rid) => (await db.doc(`recurring/${rid}`).get()).exists;
  const existing = await filterExistingIds(tasks.map((t) => t.recurringId), getExists, cache);
  const batch = db.batch();
  for (const task of tasks) {
    batch.delete(db.doc(`tasks/${task.id}`));
    batch.delete(db.doc(`taskMeta/${task.id}`));
    batch.delete(db.doc(`taskCompletions/${task.id}`));
    if (gone) batch.set(db.doc(`taskGone/${task.id}`), { updatedAt: ST() });
  }
  for (const rid of existing) {
    const v = marks.get(rid);
    if (v) batch.update(db.doc(`recurring/${rid}`), { lastGeneratedFor: v });
  }
  await batch.commit();
  return { existing, marks, cache };
}

await t("ontbrekend sjabloon: enkel goedkeuren slaagt, geen not-found, taak weg, taskGone gezet", async () => {
  await seedBase();
  const date = ymd();
  const rid = "rec-weg";
  const id = periodTaskId(rid, date);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc(`tasks/${id}`).set(instance(rid, date));
    await db.doc(`taskMeta/${id}`).set({ dueDate: date });
    await db.doc(`taskCompletions/${id}`).set({ employeeId: "emp-staff", name: "Staff", at: TS.now() });
  });
  await assertSucceeds(commitRemovalsLikeAdmin(A(), [{ id, recurringId: rid, occurrenceDate: date }], { gone: true }));
  const db = A();
  if ((await db.doc(`tasks/${id}`).get()).exists) throw new Error("taak zou weg moeten zijn");
  if (!(await db.doc(`taskGone/${id}`).get()).exists) throw new Error("taskGone ontbreekt");
  if ((await db.doc(`recurring/${rid}`).get()).exists) throw new Error("sjabloon mocht niet ontstaan");
});

await t("ontbrekend sjabloon: bulk goedkeuren van twee instanties slaagt", async () => {
  await seedBase();
  const date = ymd();
  const a = { id: periodTaskId("rec-weg-a", date), recurringId: "rec-weg-a", occurrenceDate: date };
  const b = { id: periodTaskId("rec-weg-b", date), recurringId: "rec-weg-b", occurrenceDate: date };
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const tsk of [a, b]) {
      await db.doc(`tasks/${tsk.id}`).set(instance(tsk.recurringId, date));
      await db.doc(`taskMeta/${tsk.id}`).set({ dueDate: date });
      await db.doc(`taskCompletions/${tsk.id}`).set({ employeeId: "emp-staff", name: "Staff", at: TS.now() });
    }
  });
  await assertSucceeds(commitRemovalsLikeAdmin(A(), [a, b], { gone: true }));
  const db = A();
  if ((await db.doc(`tasks/${a.id}`).get()).exists || (await db.doc(`tasks/${b.id}`).get()).exists) throw new Error("taken zouden weg moeten zijn");
  if (!(await db.doc(`taskGone/${a.id}`).get()).exists || !(await db.doc(`taskGone/${b.id}`).get()).exists) throw new Error("taskGone ontbreekt");
});

await t("ontbrekend sjabloon: verwijderen (zonder taskGone) slaagt", async () => {
  await seedBase();
  const date = ymd();
  const rid = "rec-weg-del";
  const id = periodTaskId(rid, date);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc(`tasks/${id}`).set(instance(rid, date, { status: "open", pendingAt: null, pendingBy: null, pendingByEmployeeId: null, completedAt: null }));
  });
  await assertSucceeds(commitRemovalsLikeAdmin(A(), [{ id, recurringId: rid, occurrenceDate: date }], { gone: false }));
  const db = A();
  if ((await db.doc(`tasks/${id}`).get()).exists) throw new Error("taak zou weg moeten zijn");
  if ((await db.doc(`taskGone/${id}`).get()).exists) throw new Error("geen taskGone bij gewoon verwijderen");
});

await t("bestaand sjabloon: goedkeuren zet lastGeneratedFor en laat het sjabloon staan", async () => {
  await seedBase();
  const date = ymd();
  const rid = "rec-blijft";
  const id = periodTaskId(rid, date);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc(`recurring/${rid}`).set({ title: "Dagelijks", description: "", photos: [], paused: false, lastGeneratedFor: ymd(-1), recurrence: { type: "daily", startDate: ymd(-30) } });
    await db.doc(`tasks/${id}`).set(instance(rid, date));
  });
  const { existing } = await commitRemovalsLikeAdmin(A(), [{ id, recurringId: rid, occurrenceDate: date }], { gone: true });
  if (!existing.includes(rid)) throw new Error("bestaand sjabloon moest mee");
  const snap = await A().doc(`recurring/${rid}`).get();
  if (!snap.exists || snap.data().lastGeneratedFor !== date) throw new Error("lastGeneratedFor niet gezet");
});

await t("periode opnieuw na goedkeuren: taskGone weg, staff-create van dezelfde periode slaagt", async () => {
  await seedBase();
  const date = ymd();
  const prev = ymd(-1);
  const rid = "rec-dag";
  const id = periodTaskId(rid, date);
  const tpl = { title: "Dagelijks", description: "", photos: [], paused: false, lastGeneratedFor: date, recurrence: { type: "daily", startDate: ymd(-30) } };
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc(`recurring/${rid}`).set(tpl);
    await db.doc(`tasks/${id}`).set(instance(rid, date));
  });
  await commitRemovalsLikeAdmin(A(), [{ id, recurringId: rid, occurrenceDate: date }], { gone: true });
  if (!(await A().doc(`taskGone/${id}`).get()).exists) throw new Error("marker na goedkeuren ontbreekt");
  const staffTask = {
    title: "Dagelijks",
    description: "",
    assigneeId: "",
    assigneeName: "",
    status: "open",
    createdAt: iso(),
    photos: [],
    recurringId: rid,
    occurrenceDate: date,
    pendingAt: null,
    pendingBy: null,
    completedAt: null
  };
  await assertFails(S().doc(`tasks/${id}`).set(staffTask));
  const admin = A();
  const batch = admin.batch();
  batch.update(admin.doc(`recurring/${rid}`), { lastGeneratedFor: prev });
  batch.delete(admin.doc(`taskGone/${id}`));
  await assertSucceeds(batch.commit());
  if ((await admin.doc(`taskGone/${id}`).get()).exists) throw new Error("marker moest weg");
  const after = await admin.doc(`recurring/${rid}`).get();
  if (after.data().lastGeneratedFor !== prev) throw new Error("markering niet teruggezet");
  await assertSucceeds(S().doc(`tasks/${id}`).set(staffTask));
  if (!(await admin.doc(`tasks/${id}`).get()).exists) throw new Error("create moest slagen");
});

await env.cleanup();
for (const r of results) console.log(r.join(" | "));
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`Emulator-poort: ${EMU_PORT}`);
console.log(`${pass}/${results.length} PASS`);
process.exit(pass === results.length ? 0 : 1);
