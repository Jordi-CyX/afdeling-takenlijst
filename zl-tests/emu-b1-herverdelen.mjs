// Emulatortest ZL v4 punt 6 / B1: na herverdelen moet de nieuwe persoon kunnen oppakken.
// Draaien (poort 8097, zie emu-firebase.json):
//   firebase emulators:exec --config zl-tests/emu-firebase.json --only firestore --project demo-zeiklijst-v4 "node zl-tests/emu-b1-herverdelen.mjs"
// Vergelijkt de huidige main-regels (617f990, in deze worktree) met ZLA's v4-regels
// (snapshot zl-tests/firestore-rules-zla-v4.txt, sha256 4a174a24…; origin/zla-v4 was nog niet gepusht,
//  genomen uit de lokale worktree /workspace/zla-v4, nog niet gecommit).
import {
  createEnv, seedStaff, adminDb, dbA, dbB, t, summary,
  MAIN_RULES, ZLA_V4_RULES, ZLA_V4_SHA, iso, ST, DEL, TS,
  assertSucceeds, assertFails
} from "./emu-lib.mjs";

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

console.log("B1-regels: main/v3c", MAIN_RULES);
console.log("B1-regels: ZLA v4 snapshot sha256", ZLA_V4_SHA);

const envMain = await createEnv(MAIN_RULES);
try {
  await seedClaimedByA(envMain);
  await reassignToB(envMain, false);
  await t("zonder fix, regels 617f990: B kan de taak NIET oppakken (claim van A blijft)", () =>
    assertFails(dbB(envMain).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envMain);
  await reassignToB(envMain, true);
  await t("met ZLA-fix (claimedBy/claimedAt gewist), regels 617f990: B kan oppakken", () =>
    assertSucceeds(dbB(envMain).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envMain);
  await t("zonder herverdelen, regels 617f990: B kan de claim van A niet overnemen", () =>
    assertFails(dbB(envMain).doc("tasks/t-re").update(claimB())));
} finally {
  await envMain.cleanup();
}

const envV4 = await createEnv(ZLA_V4_RULES);
try {
  await seedClaimedByA(envV4);
  await reassignToB(envV4, false);
  await t("zonder wissen, ZLA v4 (V7 isClaimToggle): B (nieuwe toegewezen persoon) kan alsnog oppakken", () =>
    assertSucceeds(dbB(envV4).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envV4);
  await reassignToB(envV4, true);
  await t("met ZLA-fix (claimedBy/claimedAt gewist), ZLA v4: B kan oppakken", () =>
    assertSucceeds(dbB(envV4).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envV4);
  await t("zonder herverdelen, ZLA v4: B kan de claim van A niet overnemen (taak blijft van A)", () =>
    assertFails(dbB(envV4).doc("tasks/t-re").update(claimB())));

  await seedClaimedByA(envV4);
  await reassignToB(envV4, false);
  await t("na herverdelen zonder wissen, ZLA v4: A (niet meer toegewezen) kan niet opnieuw claimen", () =>
    assertFails(dbA(envV4).doc("tasks/t-re").update(claimA())));
} finally {
  await envV4.cleanup();
}

summary("emu-b1-herverdelen");
