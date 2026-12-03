// node zl-tests/login-lookup.test.mjs  (geen emulator nodig)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  normalizeLoginCode, formatLoginCode, isValidLoginCode,
  normalizeLoginName, loginLookupId, LOGIN_CODE_LENGTH
} from "../login-lookup.js";

let passed = 0;
const t = (name, fn) => { const r = fn(); if (r && typeof r.then === "function") throw new Error("use async t"); passed++; console.log("ok -", name); };
const ta = async (name, fn) => { await fn(); passed++; console.log("ok -", name); };

t("code: spaties en streepjes weg, hoofdletters, 8 geldige tekens", () => {
  assert.equal(normalizeLoginCode("ab-cd ef12"), "ABCDEF12");
  assert.equal(formatLoginCode("abcdefgh"), "ABCD-EFGH");
  assert.equal(isValidLoginCode("K7M2QX9R"), true);
  assert.equal(isValidLoginCode("K7M2-QX9R"), true);
  assert.equal(isValidLoginCode("ABC"), false);
  assert.equal(isValidLoginCode("IIIIIIII"), false, "I hoort niet in het alfabet");
  assert.equal(LOGIN_CODE_LENGTH, 8);
});

t("naam: accenten weg, kleine letters, rest wordt spatie", () => {
  assert.equal(normalizeLoginName("  Émile  van  der  Berg "), "emile van der berg");
  assert.equal(normalizeLoginName("JOSÉ"), "jose");
  assert.equal(normalizeLoginName("A--B"), "a b");
});

await ta("loginLookupId is sha256-hex van zl-login-v1|CODE|naam", async () => {
  const id = await loginLookupId("k7m2-qx9r", "José");
  const raw = "zl-login-v1|K7M2QX9R|jose";
  const expect = createHash("sha256").update(raw).digest("hex");
  assert.equal(id, expect);
  assert.match(id, /^[0-9a-f]{64}$/);
});

console.log(`${passed} geslaagd, 0 gefaald`);
