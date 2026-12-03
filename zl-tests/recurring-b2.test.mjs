// node zl-tests/recurring-b2.test.mjs  (geen emulator nodig)
// Controleert hasOpenInstance in shared.js en dat dueInstanceToCreate die helper aanroept.
import assert from "node:assert/strict";
import fs from "node:fs";

const sharedSrc = fs.readFileSync(new URL("../shared.js", import.meta.url), "utf8");
const start = sharedSrc.indexOf("export function hasOpenInstance(templateId, tasks)");
assert.ok(start >= 0, "hasOpenInstance ontbreekt in shared.js");
assert.match(sharedSrc, /hasOpenInstance\(template\.id, list\)/);
assert.match(sharedSrc, /dueInstanceToCreate\(template, tasks, today\)/);

const after = sharedSrc.slice(start);
const brace = after.indexOf("{");
let depth = 0;
let end = -1;
for (let i = brace; i < after.length; i++) {
  const ch = after[i];
  if (ch === "{") depth += 1;
  else if (ch === "}") {
    depth -= 1;
    if (depth === 0) {
      end = i;
      break;
    }
  }
}
assert.ok(end > brace, "hasOpenInstance-body niet gevonden");
const block = after.slice(brace + 1, end);
const hasOpenInstance = new Function("templateId", "tasks", block);

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("ok -", name); };

t("open instantie van hetzelfde sjabloon blokkeert", () => {
  assert.equal(hasOpenInstance("rec-1", [{ recurringId: "rec-1", status: "open" }]), true);
});

t("pending blokkeert niet", () => {
  assert.equal(hasOpenInstance("rec-1", [{ recurringId: "rec-1", status: "pending" }]), false);
});

t("afgerond blokkeert niet", () => {
  assert.equal(hasOpenInstance("rec-1", [{ recurringId: "rec-1", status: "afgerond" }]), false);
});

t("open instantie van een ander sjabloon blokkeert niet", () => {
  assert.equal(hasOpenInstance("rec-1", [{ recurringId: "rec-2", status: "open" }]), false);
});

t("lege of ontbrekende lijst blokkeert niet", () => {
  assert.equal(hasOpenInstance("rec-1", []), false);
  assert.equal(hasOpenInstance("rec-1", null), false);
  assert.equal(hasOpenInstance("", [{ recurringId: "", status: "open" }]), false);
});

console.log(`${passed} geslaagd, 0 gefaald`);
