// Emulatortest ZL v4 punt 6 / B1: na herverdelen moet de nieuwe persoon kunnen oppakken.
// Draaien (poort 8097, zie emu-firebase.json):
//   firebase emulators:exec --config zl-tests/emu-firebase.json --only firestore --project demo-zeiklijst-v4 "node zl-tests/emu-b1-herverdelen.mjs"
// Of via de reeks: ./zl-tests/run-emu-v4.sh
// Andere checkout: ZL_REPO_ROOT=/pad/naar/repo ./zl-tests/run-emu-v4.sh
//
// Oude gedrag (zonder isClaimToggle-beschermlaag) komt altijd uit `git show 617f990:firestore.rules`
// (tijdelijk bestand), nooit uit ../firestore.rules — die kan na een merge al v4 zijn.
// Nieuwe regels: ZL_V41_RULES, of ../firestore.rules (v4.1 of v4 met V7), anders de lokale ZLA-snapshot.
// V4.1: geen assignee-uitzondering meer; scenario 1 verwacht dan dat B de claim van A niet kan overnemen.
import {
  createEnv, seedStaff, adminDb, dbA, dbB, t, summary,
  oldRulesPath, newRulesPath, sha256File, iso, ST, DEL, TS,
  rulesAreV41, rulesHaveV4ClaimGuard,
  assertSucceeds, assertFails
} from "./emu-lib.mjs";
import { readFileSync } from "node:fs";

const taskBase = () => ({
  title: "Herverdeeltaak",
  description: "",
  status: "open",
  assigneeId: "emp-a",
  assigneeName: "Alpha",
  locationId: "p14",
  location: "Pad 14",
  createdAt: iso(-1),
  photos: []
});

async function seedClaimedByA(env) {
  await seedStaff(env);
  await env.withSecurityRulesDisabled((ctx) => ctx.firestore().doc("tasks/t-re").set({
    ...taskBase(),
    claimedBy: { employeeId: "emp-a", name: "Alpha" },
    claimedAt: TS.now()
  }));
}

async function reassignToB(env, clearClaim) {
  const patch = { assigneeId: "emp-b", assigneeName: "Beta" };
  if (clearClaim) {
    patch.claimedBy = DEL;
    patch.claimedAt = DEL;
  }
  await adminDb(env).doc("tasks/t-re").update(patch);
}

const claimB = () => ({ claimedBy: { employeeId: "emp-b", name: "Beta" }, claimedAt: ST() });
const claimA = () => ({ claimedBy: { employeeId: "emp-a", name: "Alpha" }, claimedAt: ST() });

const oldRules = oldRulesPath();
const newRules = newRulesPath();
console.log("B1-regels: oud (git show 617f990:firestore.rules)", oldRules, sha256File(oldRules));
console.log("B1-regels: nieuw", newRules, sha256File(newRules));

const envOld = await createEnv(oldRules);
try {
  await seedClaimedByA(envOld);
  await reassignToB(envOld, false);
  await t("zonder wissen, regels 617f990: B kan de taak NIET oppakken (claim van A blijft)", () =>
    assertFails(dbB(envOld).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envOld);
  await reassignToB(envOld, true);
  await t("met ZLA-fix (claimedBy/claimedAt gewist), regels 617f990: B kan oppakken", () =>
    assertSucceeds(dbB(envOld).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envOld);
  await t("zonder herverdelen, regels 617f990: B kan de claim van A niet overnemen", () =>
    assertFails(dbB(envOld).doc("tasks/t-re").update(claimB())));
} finally {
  await envOld.cleanup();
}

const newSrc = readFileSync(newRules, "utf8");
const v41 = rulesAreV41(newSrc) || !rulesHaveV4ClaimGuard(newSrc);
console.log("B1-regels: nieuw is", v41 ? "v4.1 (geen assignee-uitzondering meer)" : "v4 (V7-uitzondering aanwezig)");

const envNew = await createEnv(newRules);
try {
  await seedClaimedByA(envNew);
  await reassignToB(envNew, false);
  if (v41) {
    // V4.1: toewijzen is weg, dus herverdelen geeft B geen recht meer om de claim van A over te nemen.
    await t("zonder wissen, v4.1-regels: B kan de taak NIET oppakken (geen assignee-uitzondering, claim van A blijft)", () =>
      assertFails(dbB(envNew).doc("tasks/t-re").update(claimB())));
  } else {
    await t("zonder wissen, v4-regels (isClaimToggle V7): B (nieuwe toegewezen persoon) kan oppakken", () =>
      assertSucceeds(dbB(envNew).doc("tasks/t-re").update(claimB())));
  }

  await seedClaimedByA(envNew);
  await reassignToB(envNew, true);
  await t("met ZLA-fix (claimedBy/claimedAt gewist), nieuwe regels: B kan oppakken", () =>
    assertSucceeds(dbB(envNew).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envNew);
  await t("zonder herverdelen, nieuwe regels: B kan de claim van A niet overnemen (taak blijft van A)", () =>
    assertFails(dbB(envNew).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envNew);
  await reassignToB(envNew, false);
  if (v41) {
    await t("na herverdelen zonder wissen, v4.1-regels: A houdt de claim en kan loslaten; B nog steeds niet overnemen", async () => {
      await assertFails(dbB(envNew).doc("tasks/t-re").update(claimB()));
      await assertSucceeds(dbA(envNew).doc("tasks/t-re").update({ claimedBy: DEL, claimedAt: DEL }));
    });
  } else {
    await t("na herverdelen zonder wissen, v4-regels: A (niet meer toegewezen) kan niet opnieuw claimen", () =>
      assertFails(dbA(envNew).doc("tasks/t-re").update(claimA())));
  }
} finally {
  await envNew.cleanup();
}

summary("emu-b1-herverdelen");
