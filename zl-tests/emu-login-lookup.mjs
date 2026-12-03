// Emulatortest loginLookup tegen ZLA v4-regels (v4-regels via newRulesPath() (snapshot of ../firestore.rules)).
import {
  createEnv, seedStaff, dbA, t, summary,
  newRulesPath, sha256File, TS, ST,
  assertSucceeds, assertFails
} from "./emu-lib.mjs";
import { loginLookupId } from "../login-lookup.js";

const rules = newRulesPath();
console.log("LoginLookup-regels:", rules, sha256File(rules));

const env = await createEnv(rules);
try {
  await seedStaff(env);
  const id = await loginLookupId("K7M2QX9R", "Alpha");
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("loginLookup/" + id).set({
      employeeId: "emp-a",
      pinVersion: 1,
      loginKey: "abcdefghjk",
      updatedAt: TS.now()
    });
  });

  const a = dbA(env);
  const anon = env.authenticatedContext("anon-1").firestore(); // anonieme/willekeurige sessie
  const signedOut = env.unauthenticatedContext().firestore();

  await t("ingelogde (ook 'anoniem') mag exacte sleutel ophalen", () => assertSucceeds(anon.doc("loginLookup/" + id).get()));
  await t("geldige staff mag exacte sleutel ophalen", () => assertSucceeds(a.doc("loginLookup/" + id).get()));
  await t("niet-ingelogde mag de sleutel niet ophalen", () => assertFails(signedOut.doc("loginLookup/" + id).get()));
  await t("medewerker mag loginLookup niet lijsten", () => assertFails(a.collection("loginLookup").get()));
  await t("anonieme sessie mag loginLookup niet lijsten", () => assertFails(anon.collection("loginLookup").get()));
  await t("get van een andere geldige (niet-bestaande) sleutel is toegestaan en leeg", async () => {
    const other = "a".repeat(64);
    const snap = await assertSucceeds(anon.doc("loginLookup/" + other).get());
    const exists = typeof snap.exists === "function" ? snap.exists() : snap.exists;
    if (exists) throw new Error("verwacht een leeg doc");
  });
  await t("medewerker mag loginLookup niet schrijven", () => assertFails(a.doc("loginLookup/" + id).set({
    employeeId: "emp-a", pinVersion: 1, loginKey: "abcdefghjk", updatedAt: ST()
  })));
} finally {
  await env.cleanup();
}

summary("emu-login-lookup");
