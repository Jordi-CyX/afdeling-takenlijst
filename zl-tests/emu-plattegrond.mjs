// Emulatortest ZL v4 plattegrond tegen ZLA v4-regels
// (snapshot zl-tests/firestore-rules-zla-v4.txt, sha256 4a174a24…; origin/zla-v4 was nog niet gepusht).
//   firebase emulators:exec --config zl-tests/emu-firebase.json --only firestore --project demo-zeiklijst-v4 "node zl-tests/emu-plattegrond.mjs"
import {
  createEnv, seedStaff, dbA, t, summary,
  newRulesPath, sha256File, TS, ST,
  assertSucceeds, assertFails, ADMIN
} from "./emu-lib.mjs";

const rules = newRulesPath();
console.log("Plattegrond-regels:", rules, sha256File(rules));

const TINY = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const env = await createEnv(rules);
try {
  await seedStaff(env);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("floorPlans/p14").set({
      locationId: "p14",
      image: TINY,
      caption: "Pad 14",
      updatedAt: TS.now()
    });
    await db.doc("settings/locations").update({
      plans: { p14: Date.now() },
      updatedAt: TS.now()
    });
  });

  const a = dbA(env);
  await t("medewerker mag floorPlans/p14 ophalen (get)", () => assertSucceeds(a.doc("floorPlans/p14").get()));
  await t("medewerker mag floorPlans niet lijsten", () => assertFails(a.collection("floorPlans").get()));
  await t("medewerker mag een ontbrekend plan-get proberen (doc bestaat niet, get is toegestaan)", () =>
    assertSucceeds(a.doc("floorPlans/p19").get()));
  await t("medewerker mag geen plattegrond schrijven", () => assertFails(a.doc("floorPlans/p14").set({
    locationId: "p14",
    image: TINY,
    updatedAt: ST()
  })));
  await t("anoniem mag geen plattegrond lezen", async () => {
    const anon = env.unauthenticatedContext().firestore();
    await assertFails(anon.doc("floorPlans/p14").get());
  });
  await t("medewerker leest settings/locations inclusief plans", async () => {
    const snap = await assertSucceeds(a.doc("settings/locations").get());
    const plans = snap.data() && snap.data().plans;
    if (!plans || plans.p14 == null) throw new Error("plans.p14 ontbreekt");
  });
} finally {
  await env.cleanup();
}

summary("emu-plattegrond");
