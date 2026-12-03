// Emulatortest ZL v4.1 (ZL v25): toewijzen weg, onderhoudstimer, beperkte leesrechten op employees.
// Draaien via ./zl-tests/run-emu-v41.sh (poort 8097).
//
// Twee regelsets:
// - LIVE: `git show 0586f2b:firestore.rules` (wat nu live staat). ZL v25 moet daar ook mee werken
//   (ALLEN bij aanmaken, onderhoud zonder endsAt, geen list op employees).
// - NIEUW: ZL_V41_RULES, anders ../firestore.rules als daar endsAt in het onderhoudsdoc staat
//   (ZLA heeft het dan gebouwd), anders het ZL-voorstel zl-tests/firestore-rules-zl-v41-voorstel.txt.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEnv, seedStaff, adminDb, dbA, dbB, t, summary,
  sha256File, iso, ST, TS, DAY, REPO_ROOT, TESTS_REPO_ROOT, CURRENT_RULES,
  assertSucceeds, assertFails
} from "./emu-lib.mjs";
import { loginLookupId } from "../login-lookup.js";
import { isMaintenanceActive, maintenanceEndMs } from "../maintenance-timer.js";

const LIVE_COMMIT = "0586f2b";
const VOORSTEL = fileURLToPath(new URL("./firestore-rules-zl-v41-voorstel.txt", import.meta.url));

function liveRulesPath() {
  const cwd = existsSync(join(REPO_ROOT, ".git")) ? REPO_ROOT : TESTS_REPO_ROOT;
  const text = execFileSync("git", ["show", `${LIVE_COMMIT}:firestore.rules`], { cwd, encoding: "utf8" });
  const dir = join(tmpdir(), "zl-v41-rules");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${LIVE_COMMIT}-firestore.rules`);
  writeFileSync(path, text);
  return path;
}

function newRulesPath() {
  if (process.env.ZL_V41_RULES && existsSync(process.env.ZL_V41_RULES)) return process.env.ZL_V41_RULES;
  if (existsSync(CURRENT_RULES) && /"endsAt"/.test(readFileSync(CURRENT_RULES, "utf8"))) return CURRENT_RULES;
  return VOORSTEL;
}

const exists = (snap) => (typeof snap.exists === "function" ? snap.exists() : snap.exists);

// Taak zoals ZL v25 hem aanmaakt (zonder keuze Mijzelf/Allen), met de dagteller in dezelfde batch.
function v25Payload(name, extra = {}) {
  return {
    title: "Nieuwe taak", description: "", location: "Pad 14", locationId: "p14",
    assigneeId: "ALLEN", assigneeName: "Allen",
    status: "open", createdAt: iso(0), photos: [],
    createdByRole: "staff", createdByEmployeeId: "emp-a", createdByName: name, adminReview: "nieuw",
    ...extra
  };
}

let seq = 0;
async function staffCreate(db, payload) {
  seq += 1;
  const id = `zlv41task${String(Date.now())}${seq}`.replace(/[^A-Za-z0-9]/g, "").slice(0, 30);
  const batch = db.batch();
  batch.set(db.doc("tasks/" + id), payload);
  batch.set(db.doc("staffDailyCounters/emp-a"), {
    day: Math.floor((Date.now() + 3600000) / DAY), tasks: 1, reports: 0,
    lastAt: ST(), lastType: "task", lastId: id
  });
  return batch.commit();
}

async function seedLegacyAssigned(env) {
  await seedStaff(env);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // Oud document: persoonlijk toegewezen aan A.
    await db.doc("tasks/t-oud").set({
      title: "Oude toegewezen taak", description: "", status: "open",
      assigneeId: "emp-a", assigneeName: "Alpha", locationId: "p14", location: "Pad 14",
      createdAt: iso(-2), photos: []
    });
    // Nieuw document zonder assignee-velden (na opruimen door ZLA).
    await db.doc("tasks/t-zonder").set({
      title: "Taak zonder toewijzing", description: "", status: "open",
      locationId: "p19", location: "Pad 19", createdAt: iso(-1), photos: []
    });
  });
}

function tick(db, taskId, name) {
  const batch = db.batch();
  batch.update(db.doc("tasks/" + taskId), { status: "pending" });
  batch.set(db.doc("taskCompletions/" + taskId), { employeeId: "emp-b", name, at: ST() });
  return batch.commit();
}

const claimB = () => ({ claimedBy: { employeeId: "emp-b", name: "Beta" }, claimedAt: ST() });

async function loginFlowChecks(env, label) {
  const id = await loginLookupId("K7M2QX9R", "Alpha");
  await env.withSecurityRulesDisabled((ctx) => ctx.firestore().doc("loginLookup/" + id).set({
    employeeId: "emp-a", pinVersion: 1, loginKey: "abcdefghjk", updatedAt: TS.now()
  }));
  const anon = env.authenticatedContext("anon-1").firestore();
  const a = dbA(env);
  await t(`${label}: inloggen stap 1, anonieme sessie haalt loginLookup/{hash} op`, async () => {
    const snap = await assertSucceeds(anon.doc("loginLookup/" + id).get());
    if (!exists(snap)) throw new Error("lookup ontbreekt");
  });
  await t(`${label}: inloggen stap 2, eigen staffAccounts-doc lezen`, () => assertSucceeds(a.doc("staffAccounts/uid-a").get()));
  await t(`${label}: inloggen stap 3, eigen employees-doc (get) lezen`, () => assertSucceeds(a.doc("employees/emp-a").get()));
  await t(`${label}: medewerker kan employees NIET lijsten`, () => assertFails(a.collection("employees").get()));
  await t(`${label}: medewerker kan andermans employees-doc NIET lezen`, () => assertFails(a.doc("employees/emp-b").get()));
  await t(`${label}: anonieme sessie kan employees niet lezen of lijsten`, async () => {
    await assertFails(anon.doc("employees/emp-a").get());
    await assertFails(anon.collection("employees").get());
  });
  await t(`${label}: ZL-werking zonder employees-lijst: taken, locaties en sluitlijst van vandaag lezen`, async () => {
    await assertSucceeds(a.collection("tasks").get());
    await assertSucceeds(a.doc("settings/locations").get());
    await assertSucceeds(a.collection("closingChecks").where("date", "==", "2026-12-03").get());
  });
}

const liveRules = liveRulesPath();
const newRules = newRulesPath();
console.log("v4.1-regels: live (git show 0586f2b:firestore.rules)", liveRules, sha256File(liveRules));
console.log("v4.1-regels: nieuw", newRules, sha256File(newRules), newRules === VOORSTEL ? "(ZL-voorstel)" : "");

// --- Pure check van de timerlogica (zonder emulator) ---
await t("timer: zonder endsAt huidig gedrag; met endsAt uit na de eindtijd", () => {
  const now = Date.parse("2026-12-03T16:00:00Z");
  if (!isMaintenanceActive({ enabled: true }, now)) throw new Error("zonder endsAt moet aan zijn");
  if (!isMaintenanceActive({ enabled: true, endsAt: TS.fromMillis(now + 60000) }, now)) throw new Error("voor einde aan");
  if (isMaintenanceActive({ enabled: true, endsAt: TS.fromMillis(now - 1) }, now)) throw new Error("na einde uit");
  if (maintenanceEndMs({ endsAt: TS.fromMillis(now) }) !== now) throw new Error("Timestamp-conversie");
});

// --- LIVE-regels: ZL v25 moet ook hiermee werken ---
const envLive = await createEnv(liveRules);
try {
  await seedLegacyAssigned(envLive);
  await t("live: ZL v25 maakt een taak aan met ALLEN (geen keuze meer) - slaagt", () =>
    assertSucceeds(staffCreate(dbA(envLive), v25Payload("Alpha"))));
  await seedLegacyAssigned(envLive);
  await t("live: B kan een taak zonder assignee-velden afvinken", () => assertSucceeds(tick(dbB(envLive), "t-zonder", "Beta")));
  await seedLegacyAssigned(envLive);
  await t("live: B kan een OUDE aan A toegewezen taak nog niet afvinken (opruimen of nieuwe regels nodig)", () =>
    assertFails(tick(dbB(envLive), "t-oud", "Beta")));
  await seedLegacyAssigned(envLive);
  await t("live: onderhoudsdoc zonder endsAt blijft geldig en leesbaar zonder login", async () => {
    await assertSucceeds(adminDb(envLive).doc("settings/maintenance").set({ enabled: true, message: "Even geduld", updatedAt: ST() }));
    await assertSucceeds(envLive.unauthenticatedContext().firestore().doc("settings/maintenance").get());
  });
  await t("live: endsAt wordt door de huidige regels nog geweigerd (ZLA moet het veld toevoegen)", () =>
    assertFails(adminDb(envLive).doc("settings/maintenance").set({ enabled: true, endsAt: TS.fromMillis(Date.now() + 3600000), updatedAt: ST() })));
  await seedLegacyAssigned(envLive);
  await loginFlowChecks(envLive, "live");
} finally {
  await envLive.cleanup();
}

// --- NIEUWE regels (ZLA, of het ZL-voorstel) ---
const envNew = await createEnv(newRules);
try {
  await seedLegacyAssigned(envNew);
  await t("nieuw: B kan een OUDE aan A toegewezen taak afvinken (assigneeId wordt genegeerd)", () =>
    assertSucceeds(tick(dbB(envNew), "t-oud", "Beta")));
  await seedLegacyAssigned(envNew);
  await t("nieuw: B kan een oude aan A toegewezen taak oppakken", () =>
    assertSucceeds(dbB(envNew).doc("tasks/t-oud").update(claimB())));
  await seedLegacyAssigned(envNew);
  await t("nieuw: B kan een taak zonder assignee-velden afvinken en oppakken", async () => {
    await assertSucceeds(dbB(envNew).doc("tasks/t-zonder").update(claimB()));
    await assertSucceeds(tick(dbB(envNew), "t-zonder", "Beta"));
  });
  await seedLegacyAssigned(envNew);
  await t("nieuw: claim van een collega blijft beschermd (B kan de claim van A niet overnemen)", async () => {
    await assertSucceeds(dbA(envNew).doc("tasks/t-zonder").update({ claimedBy: { employeeId: "emp-a", name: "Alpha" }, claimedAt: ST() }));
    await assertFails(dbB(envNew).doc("tasks/t-zonder").update(claimB()));
  });
  await seedLegacyAssigned(envNew);
  await t("nieuw: ZL v25 maakt een taak aan met ALLEN - slaagt", () =>
    assertSucceeds(staffCreate(dbA(envNew), v25Payload("Alpha"))));
  await seedLegacyAssigned(envNew);
  await t("nieuw: taak zonder assignee-velden aanmaken slaagt (ZL + shared.js v4.1)", async () => {
    const p = v25Payload("Alpha"); delete p.assigneeId; delete p.assigneeName;
    await assertSucceeds(staffCreate(dbA(envNew), p));
  });
  await seedLegacyAssigned(envNew);
  await t("nieuw: persoonlijke toewijzing aan jezelf bij aanmaken wordt geweigerd", () =>
    assertFails(staffCreate(dbA(envNew), v25Payload("Alpha", { assigneeId: "emp-a", assigneeName: "Alpha" }))));

  // Herhaal-instanties: ZLA's shared.js schrijft geen assignee-velden meer; leeg is ook toegestaan.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const recId = "rec-v41";
  const recBase = () => ({
    title: "Dagelijkse controle", description: "Check", photos: [], location: "Pad 14", locationId: "p14",
    recurrence: { type: "daily", startDate: today }, lastGeneratedFor: ""
  });
  const inst = (extra = {}) => ({
    title: "Dagelijkse controle", description: "Check", photos: [], location: "Pad 14", locationId: "p14",
    status: "open", createdAt: iso(0), recurringId: recId, occurrenceDate: today, ...extra
  });
  await seedLegacyAssigned(envNew);
  await envNew.withSecurityRulesDisabled((ctx) => ctx.firestore().doc("recurring/" + recId).set(recBase()));
  await t("nieuw: herhaal-instantie zonder assignee-velden (shared.js v4.1) slaagt", () =>
    assertSucceeds(dbA(envNew).doc("tasks/" + recId + "_" + today).set(inst())));
  await seedLegacyAssigned(envNew);
  await envNew.withSecurityRulesDisabled((ctx) => ctx.firestore().doc("recurring/" + recId).set(recBase()));
  await t("nieuw: herhaal-instantie met lege assignee-velden slaagt", () =>
    assertSucceeds(dbA(envNew).doc("tasks/" + recId + "_" + today).set(inst({ assigneeId: "", assigneeName: "" }))));
  await seedLegacyAssigned(envNew);
  await envNew.withSecurityRulesDisabled((ctx) => ctx.firestore().doc("recurring/" + recId).set(recBase()));
  await t("nieuw: herhaal-instantie met ALLEN wordt geweigerd", () =>
    assertFails(dbA(envNew).doc("tasks/" + recId + "_" + today).set(inst({ assigneeId: "ALLEN", assigneeName: "Allen" }))));
  const admin = adminDb(envNew);
  await t("nieuw: admin zet onderhoud met endsAt (Timestamp, over 1 uur)", () =>
    assertSucceeds(admin.doc("settings/maintenance").set({ enabled: true, message: "Even geduld", endsAt: TS.fromMillis(Date.now() + 3600000), updatedAt: ST() })));
  await t("nieuw: onderhoud met endsAt is leesbaar zonder login en ZL rekent hem goed om", async () => {
    const snap = await assertSucceeds(envNew.unauthenticatedContext().firestore().doc("settings/maintenance").get());
    const data = snap.data();
    if (!isMaintenanceActive(data, Date.now())) throw new Error("zou aan moeten staan");
    if (isMaintenanceActive(data, Date.now() + 2 * 3600000)) throw new Error("zou na de eindtijd uit moeten zijn");
  });
  await t("nieuw: onderhoud zonder endsAt (huidig gedrag) blijft geldig", () =>
    assertSucceeds(admin.doc("settings/maintenance").set({ enabled: true, updatedAt: ST() })));
  await t("nieuw: endsAt in het verleden wordt geweigerd", () =>
    assertFails(admin.doc("settings/maintenance").set({ enabled: true, endsAt: TS.fromMillis(Date.now() - 60000), updatedAt: ST() })));
  await t("nieuw: endsAt als string wordt geweigerd (alleen Timestamp)", () =>
    assertFails(admin.doc("settings/maintenance").set({ enabled: true, endsAt: new Date(Date.now() + 3600000).toISOString(), updatedAt: ST() })));
  await t("nieuw: medewerker kan onderhoud niet zetten", () =>
    assertFails(dbA(envNew).doc("settings/maintenance").set({ enabled: false, updatedAt: ST() })));
  await seedLegacyAssigned(envNew);
  await loginFlowChecks(envNew, "nieuw");
} finally {
  await envNew.cleanup();
}

summary("emu-v41");
