// Emulatortest ZL v4 sluitchecklist tegen ZLA v4-regels
// (snapshot zl-tests/firestore-rules-zla-v4.txt, sha256 4a174a24…; origin/zla-v4 was nog niet gepusht).
//   firebase emulators:exec --config zl-tests/emu-firebase.json --only firestore --project demo-zeiklijst-v4 "node zl-tests/emu-sluitchecklist.mjs"
import {
  createEnv, seedStaff, dbA, dbB, t, summary,
  newRulesPath, sha256File, ymdAmsterdam, ST, DEL,
  assertSucceeds, assertFails, TS
} from "./emu-lib.mjs";

const rules = newRulesPath();
console.log("Sluitchecklist-regels:", rules, sha256File(rules));

const today = ymdAmsterdam();
const env = await createEnv(rules);
try {
  await seedStaff(env);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("closingChecklists/p14").set({
      scopeType: "pad",
      scopeId: "p14",
      title: "Sluiten pad 14",
      items: [
        { id: "vloer", text: "Vloer dweilen" },
        { id: "licht", text: "Licht uit" }
      ],
      itemIds: ["vloer", "licht"],
      active: true,
      order: 1,
      updatedAt: TS.now()
    });
    await db.doc("closingChecklists/sanitair").set({
      scopeType: "afdeling",
      scopeId: "sanitair",
      title: "Sluiten sanitair",
      items: [{ id: "poort", text: "Poort dicht" }],
      itemIds: ["poort"],
      active: true,
      updatedAt: TS.now()
    });
  });

  const id = `${today}_p14`;
  const a = dbA(env);
  const b = dbB(env);

  await t("medewerker leest de checklist", () => assertSucceeds(a.doc("closingChecklists/p14").get()));
  await t("medewerker mag de lijst van checklists zien", () => assertSucceeds(a.collection("closingChecklists").get()));

  await t("eerste vinkje van vandaag (create, één item) slaagt", () => assertSucceeds(a.doc("closingChecks/" + id).set({
    date: today,
    scopeId: "p14",
    items: { vloer: { by: "emp-a", at: ST() } },
    updatedAt: ST()
  })));

  await t("tweede vinkje via update (één item erbij) slaagt", () => assertSucceeds(a.doc("closingChecks/" + id).update({
    "items.licht": { by: "emp-a", at: ST() },
    updatedAt: ST()
  })));

  await t("eigen vinkje weghalen slaagt", () => assertSucceeds(a.doc("closingChecks/" + id).update({
    "items.licht": DEL,
    updatedAt: ST()
  })));

  await t("twee items in één create faalt", () => assertFails(a.doc("closingChecks/" + `${today}_sanitair`).set({
    date: today,
    scopeId: "sanitair",
    items: {
      poort: { by: "emp-a", at: ST() },
      extra: { by: "emp-a", at: ST() }
    },
    updatedAt: ST()
  })));

  await t("onbekend item faalt", () => assertFails(a.doc("closingChecks/" + `${today}_sanitair`).set({
    date: today,
    scopeId: "sanitair",
    items: { onzin: { by: "emp-a", at: ST() } },
    updatedAt: ST()
  })));

  await t("vinkje in naam van een ander faalt", () => assertFails(a.doc("closingChecks/" + `${today}_sanitair`).set({
    date: today,
    scopeId: "sanitair",
    items: { poort: { by: "emp-b", at: ST() } },
    updatedAt: ST()
  })));

  await t("collega mag het vinkje van A niet weghalen", () => assertFails(b.doc("closingChecks/" + id).update({
    "items.vloer": DEL,
    updatedAt: ST()
  })));

  await t("datum van gisteren faalt", () => {
    const d = new Date();
    d.setDate(d.getDate() - 2);
    const old = d.toISOString().slice(0, 10);
    return assertFails(a.doc("closingChecks/" + `${old}_p14`).set({
      date: old,
      scopeId: "p14",
      items: { vloer: { by: "emp-a", at: ST() } },
      updatedAt: ST()
    }));
  });

  await t("medewerker mag closingChecks van vandaag lezen", () => assertSucceeds(a.doc("closingChecks/" + id).get()));
} finally {
  await env.cleanup();
}

summary("emu-sluitchecklist");
