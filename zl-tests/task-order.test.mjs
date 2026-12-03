// node zl-tests/task-order.test.mjs  (geen emulator nodig)
import assert from "node:assert/strict";
import { sortTasks, isVisibleForDepartment, locationDepartment, effectiveClaim } from "../task-order.js";

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("ok -", name); };

const settings = {
  items: [
    { id: "p19", label: "Pad 19", order: 3, department: "tegels" },
    { id: "p14", label: "Pad 14", order: 1, department: "sanitair" },
    { id: "bkc", label: "BKC", order: 2, department: "beide" },
    { id: "p15", label: "Pad 15", order: 4 }
  ],
  departments: { p15: "sanitair" }
};

t("padvolgorde, dan spoed, dan aanmaakdatum; streefdatum telt niet; zonder locatie achteraan", () => {
  const list = [
    { id: "a", locationId: "p19", createdAt: "1" },
    { id: "b", locationId: "p14", createdAt: "3" },
    { id: "c", locationId: "p14", createdAt: "2", dueDate: "2026-11-24" },
    { id: "d", locationId: "p14", urgent: true, createdAt: "9" },
    { id: "e", locationId: "", createdAt: "0" },
    { id: "f", locationId: "bkc", createdAt: "5" },
    { id: "g", locationId: "p14", createdAt: "1", dueDate: "2026-12-31" }
  ];
  assert.deepEqual(sortTasks(list, settings, (x) => x.createdAt).map((x) => x.id), ["d", "g", "c", "b", "f", "a", "e"]);
});

t("afdeling uit map gaat voor items[].department", () => {
  assert.equal(locationDepartment("p15", settings), "sanitair");
  assert.equal(locationDepartment("p19", settings), "tegels");
  assert.equal(locationDepartment("onbekend", settings), "");
});

t("zichtbaarheid volgens punt 3 (V4.1: toewijzing telt niet mee)", () => {
  const tegelTaak = { locationId: "p19", assigneeId: "ALLEN" };
  assert.equal(isVisibleForDepartment(tegelTaak, "sanitair", settings), false);
  assert.equal(isVisibleForDepartment(tegelTaak, "tegels", settings), true);
  assert.equal(isVisibleForDepartment(tegelTaak, "", settings), true, "zonder afdeling ziet alles");
  assert.equal(isVisibleForDepartment(tegelTaak, "beide", settings), true);
  assert.equal(isVisibleForDepartment({ locationId: "", assigneeId: "ALLEN" }, "sanitair", settings), true, "zonder locatie");
  assert.equal(isVisibleForDepartment({ locationId: "bkc" }, "tegels", settings), true, "pad beide");
});

t("v3b/V4.1: extra afdelingsgevallen, oud assigneeId genegeerd", () => {
  const sanTaak = { locationId: "p14", assigneeId: "ALLEN" };
  assert.equal(isVisibleForDepartment(sanTaak, "tegels", settings), false, "tegels ziet geen sanitair-taak");
  assert.equal(isVisibleForDepartment({ locationId: "p14", assigneeId: "ander" }, "tegels", settings), false, "oude toewijzing aan een ander telt niet");
  assert.equal(isVisibleForDepartment({ locationId: "p14", assigneeId: "emp1" }, "tegels", settings), false, "oude eigen toewijzing telt ook niet meer");
  assert.equal(isVisibleForDepartment({ locationId: "p19", assigneeId: "ander" }, "", settings), true, "zonder afdeling: oude toewijzing aan een ander toch zichtbaar");
  assert.equal(isVisibleForDepartment(sanTaak, "Sanitair", settings), true, "hoofdletters");
  assert.equal(isVisibleForDepartment(sanTaak, "onzin", settings), true, "ongeldige waarde = geen afdeling");
  assert.equal(isVisibleForDepartment({ locationId: "p15" }, "tegels", settings), false, "afdeling via departments-map");
  assert.equal(isVisibleForDepartment({ locationId: "nieuw" }, "tegels", settings), true, "pad zonder afdeling");
  assert.equal(isVisibleForDepartment({ locationId: "p19" }, "tegels", null), true, "geen locatielijst");
});

t("V4.1: claim telt altijd, ook op oude documenten met assigneeId van een ander", () => {
  const oud = { assigneeId: "emp-b", claimedBy: { employeeId: "emp-a", name: "A" } };
  assert.equal(effectiveClaim(oud).employeeId, "emp-a");
  assert.equal(effectiveClaim({ assigneeId: "ALLEN", claimedBy: { employeeId: "emp-a", name: "A" } }).employeeId, "emp-a");
  assert.equal(effectiveClaim({ claimedBy: { employeeId: "emp-a", name: "A" } }).employeeId, "emp-a", "zonder assigneeId");
  assert.equal(effectiveClaim({ assigneeId: "emp-b" }), null);
  assert.equal(effectiveClaim({ claimedBy: { name: "zonder id" } }), null);
  assert.equal(effectiveClaim({ claimedBy: null }), null);
  assert.equal(effectiveClaim(null), null);
});

console.log(`${passed} geslaagd, 0 gefaald`);
