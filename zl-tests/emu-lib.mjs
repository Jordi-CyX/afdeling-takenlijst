// Gemeenschappelijke emulatorhulp voor ZL v4-regeltests.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../tests/package.json", import.meta.url));
export const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
export const firebase = require("firebase/compat/app");
require("firebase/compat/firestore");

export const ADMIN = "Of3mAU2qJeczN6NDUfkgT73kfJn1";
export const TS = firebase.firestore.Timestamp;
export const ST = () => firebase.firestore.FieldValue.serverTimestamp();
export const DEL = firebase.firestore.FieldValue.delete();
export const DAY = 86400000;
export const iso = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY).toISOString();
export const ymdAmsterdam = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (t) => (parts.find((p) => p.type === t) || {}).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};

export const ZLA_V4_RULES = fileURLToPath(new URL("./firestore-rules-zla-v4.txt", import.meta.url));
export const MAIN_RULES = fileURLToPath(new URL("../firestore.rules", import.meta.url));
export const ZLA_V4_SHA = "4a174a24d51bcd09865aa13ef7c521d84e0d6cd060720d086d72cda6d63a42f7";

export const EMU_PORT = Number(String(process.env.FIRESTORE_EMULATOR_HOST || "").split(":").pop()) || 8097;

export const CODE_A = "ABCDEFGHJK";
export const CODE_B = "PQRSTUVWXY";
export const email = (id, v, code) => `emp-${id}-v${v}-${String(code).toLowerCase()}@zeiklijst.app`;

export async function createEnv(rulesPath) {
  return initializeTestEnvironment({
    projectId: "demo-zeiklijst-v4",
    firestore: { rules: readFileSync(rulesPath, "utf8"), host: "127.0.0.1", port: EMU_PORT }
  });
}

export function adminDb(env) {
  return env.authenticatedContext(ADMIN, { email: "admin@example.com" }).firestore();
}

export function staffDb(env, uid, employeeId, pinVersion, code) {
  return env.authenticatedContext(uid, { email: email(employeeId, pinVersion, code) }).firestore();
}

export async function seedStaff(env) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = TS.now();
    const future = TS.fromMillis(Date.now() + 7 * DAY);
    await db.doc("employees/emp-a").set({ name: "Alpha", active: true, pinVersion: 1 });
    await db.doc("employees/emp-b").set({ name: "Beta", active: true, pinVersion: 1 });
    await db.doc("staffAccounts/uid-a").set({ employeeId: "emp-a", pinVersion: 1, startCode: CODE_A });
    await db.doc("staffAccounts/uid-b").set({ employeeId: "emp-b", pinVersion: 1, startCode: CODE_B });
    await db.doc("startCodes/" + CODE_A).set({ employeeId: "emp-a", name: "Alpha", pinVersion: 1, createdAt: now, expiresAt: future, used: true, usedBy: "uid-a" });
    await db.doc("startCodes/" + CODE_B).set({ employeeId: "emp-b", name: "Beta", pinVersion: 1, createdAt: now, expiresAt: future, used: true, usedBy: "uid-b" });
    await db.doc("settings/locations").set({
      items: [
        { id: "p14", label: "Pad 14", order: 1, active: true },
        { id: "p19", label: "Pad 19", order: 2, active: true }
      ],
      labels: { p14: "Pad 14", p19: "Pad 19" },
      departments: { p14: "sanitair", p19: "tegels" },
      updatedAt: now
    });
  });
}

export function dbA(env) { return staffDb(env, "uid-a", "emp-a", 1, CODE_A); }
export function dbB(env) { return staffDb(env, "uid-b", "emp-b", 1, CODE_B); }

let passed = 0;
let failed = 0;
export async function t(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log("ok -", name);
  } catch (err) {
    failed += 1;
    console.error("FAIL -", name, "\n ", err && err.message ? err.message : err);
  }
}

export function summary(label) {
  console.log(`${label}: ${passed} geslaagd, ${failed} gefaald`);
  if (failed) process.exitCode = 1;
  return { passed, failed };
}
