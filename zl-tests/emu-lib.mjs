// Gemeenschappelijke emulatorhulp voor ZL v4-regeltests.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

// Repo-root voor firestore.rules: standaard de boom van deze testdir, of ZL_REPO_ROOT
// (bijvoorbeeld een losse checkout van de gecombineerde zla-v4-stand).
export const TESTS_REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const REPO_ROOT = process.env.ZL_REPO_ROOT || TESTS_REPO_ROOT;
export const CURRENT_RULES = join(REPO_ROOT, "firestore.rules");
export const ZLA_V4_RULES = fileURLToPath(new URL("./firestore-rules-zla-v4.txt", import.meta.url));
export const V3C_RULES_COMMIT = "617f990";

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function rulesHaveV4ClaimGuard(src) {
  return src.includes("V4 (B1, V7)")
    || /currentClaimEmployeeId\(\) != resource\.data\.get\("assigneeId"/.test(src);
}

// V4.1: toewijzen is weg, geen V7-uitzondering meer, endsAt op het onderhoudsdoc.
export function rulesAreV41(src) {
  return src.includes("geen V7-uitzondering")
    || (src.includes("endsAt") && !rulesHaveV4ClaimGuard(src));
}

function gitShow(commit, file, cwd) {
  return execFileSync("git", ["show", `${commit}:${file}`], { cwd, encoding: "utf8" });
}

// Tijdelijk bestand met de v3c-regels van 617f990, niet wat er nu in ../firestore.rules staat.
export function oldRulesPath() {
  const cwd = existsSync(join(REPO_ROOT, ".git")) ? REPO_ROOT : TESTS_REPO_ROOT;
  const text = gitShow(V3C_RULES_COMMIT, "firestore.rules", cwd);
  const dir = join(tmpdir(), "zl-v4-rules");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "617f990-firestore.rules");
  writeFileSync(path, text);
  return path;
}

// Nieuwe regels: ../firestore.rules als daar de v4-beschermlaag in zit,
// anders ZL_V4_RULES of de lokale snapshot (zla-v4, als die anders is dan 617f990).
export function newRulesPath() {
  // Voorkeur: expliciet pad (ZLA v4.1 of een gecombineerde checkout).
  if (process.env.ZL_V41_RULES && existsSync(process.env.ZL_V41_RULES)) {
    return process.env.ZL_V41_RULES;
  }
  if (existsSync(CURRENT_RULES)) {
    const src = readFileSync(CURRENT_RULES, "utf8");
    if (rulesAreV41(src) || rulesHaveV4ClaimGuard(src)) return CURRENT_RULES;
  }
  if (process.env.ZL_V4_RULES && existsSync(process.env.ZL_V4_RULES)
    && rulesHaveV4ClaimGuard(readFileSync(process.env.ZL_V4_RULES, "utf8"))) {
    return process.env.ZL_V4_RULES;
  }
  if (existsSync(ZLA_V4_RULES) && rulesHaveV4ClaimGuard(readFileSync(ZLA_V4_RULES, "utf8"))) {
    return ZLA_V4_RULES;
  }
  throw new Error("Geen v4/v4.1-regels gevonden: ../firestore.rules is nog v3c en er is geen snapshot/ZL_V41_RULES.");
}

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
