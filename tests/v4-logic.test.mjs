// V4.0 (ZLA v31): pure logica van admin/v4-logic.js. Geen Firebase. Draai: node tests/v4-logic.test.mjs
import * as L from "../admin/v4-logic.js";
const results = [];
const t = (name, ok) => results.push([ok ? "PASS" : "FAIL", name]);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Punt 1: tegels
t("tegels: standaard bij rommel", eq(L.parseTileConfig("{kapot").order, L.DEFAULT_TILE_ORDER));
const p = L.parseTileConfig(JSON.stringify({ order: ["urgent", "x", "urgent", "open"], size: { urgent: "l", open: "m", y: "s", pending: "zz" } }));
t("tegels: onbekend/dubbel eruit, ontbrekende achteraan", eq(p.order, ["urgent", "open", "pending", "overdue", "audit-tasks", "audit-run"]));
t("tegels: alleen geldige niet-standaard grootte", eq(p.size, { urgent: "l" }));
t("tegels: omhoog", eq(L.moveTile(L.defaultTileConfig(), "pending", -1).order.slice(0, 2), ["pending", "open"]));
t("tegels: bovenste kan niet omhoog", eq(L.moveTile(L.defaultTileConfig(), "open", -1).order, L.DEFAULT_TILE_ORDER));
t("tegels: grootte zetten en terug naar normaal", L.tileSize(L.setTileSize(L.defaultTileConfig(), "open", "s"), "open") === "s" && L.tileSize(L.setTileSize(L.setTileSize(L.defaultTileConfig(), "open", "s"), "open", "m"), "open") === "m");
t("tegels: isDefault", L.isDefaultTileConfig(L.defaultTileConfig()) && !L.isDefaultTileConfig(L.setTileSize(L.defaultTileConfig(), "open", "l")));

// Punt 4: spoed > 24 uur
const now = Date.parse("2026-12-03T12:00:00Z");
t("spoed: 25 uur open = alarm", L.isUrgentStale({ urgent: true, status: "open", createdAt: "2026-12-02T11:00:00Z" }, now));
t("spoed: 23 uur open = geen alarm", !L.isUrgentStale({ urgent: true, status: "open", createdAt: "2026-12-02T13:00:00Z" }, now));
t("spoed: niet-spoed of afgerond = geen alarm", !L.isUrgentStale({ urgent: false, status: "open", createdAt: "2026-11-01T00:00:00Z" }, now) && !L.isUrgentStale({ urgent: true, status: "afgerond", createdAt: "2026-11-01T00:00:00Z" }, now));

// Punt 2: bulk + B1
const tasks = [{ id: "a", status: "open" }, { id: "b", status: "afgerond" }, { id: "c", status: "pending" }];
t("bulk: afronden slaat afgeronde over", eq(L.bulkEligible(tasks, ["a", "b", "c", "z"], "finish"), { ids: ["a", "c"], skipped: 1, missing: 1 }));
t("bulk: verwijderen mag alles", L.bulkEligible(tasks, ["a", "b"], "delete").ids.length === 2);
t("bulk: bevestigtekst noemt aantal", /3 taken/.test(L.bulkConfirmText("delete", 3)) && /1 taak/.test(L.bulkConfirmText("finish", 1)));
const DEL = Symbol("del");
t("v4.1 punt 2: assignUpdate bestaat niet meer, bevestigtekst kent geen toewijzen", typeof L.assignUpdate === "undefined" && L.bulkConfirmText("assign", 2) === "");
t("chunk: 900 → 400/400/100", eq(L.chunk(Array.from({ length: 900 }, (_, i) => i)).map((c) => c.length), [400, 400, 100]));

// Punt 8 (B3)
const plan = L.anonymizePlan("e1", "Medewerker A", {
  tasks: [{ id: "t1", assigneeId: "e1", assigneeName: "Medewerker A" }, { id: "t2", assigneeId: "e2", createdByEmployeeId: "e1", createdByName: "Medewerker A", claimedBy: { employeeId: "e1", name: "Medewerker A" } }, { id: "t3", assigneeId: "e2" }],
  completions: [{ id: "c1", employeeId: "e1", name: "Medewerker A" }, { id: "c2", employeeId: "e2", name: "Medewerker B" }],
  reports: [{ id: "r1", employeeId: "e1", employeeName: "Medewerker A" }],
  audits: [{ id: "a1", ranBy: "medewerker a" }, { id: "a2", ranBy: "Medewerker B" }],
  closingChecks: [{ id: "2026-12-03_pad-1", items: { x: { by: "e1" }, y: { by: "e2" } } }]
}, { ts: "TS" });
const byId = Object.fromEntries(plan.map((o) => [`${o.col}/${o.id}`, o.update]));
t("v4.1: geen assigneeName meer in het plan (toewijzen is weg)", !byId["tasks/t1"] && plan.every((o) => !("assigneeName" in o.update)));
t("B3: aangemaakt door + claim → anoniem", byId["tasks/t2"] && byId["tasks/t2"].createdByName === L.ANON_NAME && byId["tasks/t2"]["claimedBy.name"] === L.ANON_NAME);
t("B3: andere taken/medewerkers ongemoeid", !byId["tasks/t3"] && !byId["taskCompletions/c2"] && !byId["audits/a2"]);
t("B3: afvinking, melding, audit, sluitcheck", byId["taskCompletions/c1"].name === L.ANON_NAME && byId["reports/r1"].employeeName === L.ANON_NAME && byId["audits/a1"].ranBy === L.ANON_NAME && eq(byId["closingChecks/2026-12-03_pad-1"], { "items.x.by": L.ANON_ID, updatedAt: "TS" }));
t("v4.1 fix: sluitcheck-anonimiseren zet updatedAt (regels eisen updatedAt == request.time)", "updatedAt" in byId["closingChecks/2026-12-03_pad-1"]);
t("B3: resetverzoeken op naam", L.matchingResetRequests([{ id: "1", name: "medewerker a " }, { id: "2", name: "Medewerker B" }], "Medewerker A").map((r) => r.id).join() === "1");

// Punt 3
t("audit: verschil t.o.v. vorige", L.compareDelta([50, 60, 75]) === 15 && L.compareDelta([null, 80, 70]) === -10 && L.compareDelta([null, null, 70]) === null);
t("audit: verschiltekst", L.deltaText(15) === "▲ +15" && L.deltaText(-10) === "▼ -10" && L.deltaText(0) === "= 0" && L.deltaText(null) === "–");

// Punt 12: Database
t("database: vijf tegels in vaste volgorde", eq(L.DATABASE_TILES.map((x) => x.label), ["Data", "Locaties", "Audits", "Controle", "Workflow"]));
t("database: terug vanuit onderdelen gaat naar Database", L.DATABASE_SECTIONS.every((s) => L.sectionParent(s) === "database"));
t("database: menu toont Database actief voor onderdelen", L.menuSectionFor("beheer") === "database" && L.menuSectionFor("controle") === "database" && L.menuSectionFor("taken") === "taken");
t("database: Database zelf → terug naar dashboard", L.sectionParent("database") === "dashboard" && L.sectionParent("dashboard") === null);

// Punt 10: sluitchecklist
t("checklist: scope pad/afdeling", L.isValidClosingScope("pad", "pad-1") && L.isValidClosingScope("afdeling", "tegels") && !L.isValidClosingScope("pad", "tegels") && !L.isValidClosingScope("afdeling", "beide"));
const items = L.itemsFromText("Licht uit\n\nKassa dicht\nLicht uit");
t("checklist: items uit tekst, unieke ids", items.length === 3 && new Set(items.map((i) => i.id)).size === 3);
const again = L.itemsFromText("Kassa dicht\nNieuw punt", items);
t("checklist: bestaande tekst houdt id", again[0].id === items[1].id);
const pl = L.checklistPayload({ scopeType: "pad", scopeId: "pad-1", title: " Sluiten ", items });
t("checklist: payload met itemIds", pl.payload && pl.payload.title === "Sluiten" && eq(pl.payload.itemIds, items.map((i) => i.id)));
t("checklist: fouten", Boolean(L.checklistPayload({ scopeType: "pad", scopeId: "pad-1", title: "", items }).error) && Boolean(L.checklistPayload({ scopeType: "pad", scopeId: "pad-1", title: "x", items: Array.from({ length: 31 }, (_, i) => ({ id: `i${i}`, text: "x" })) }).error));
const sum = L.checkSummary({ items: [{ id: "a", text: "A" }, { id: "b", text: "B" }] }, { items: { a: { by: "e1", at: null } } }, (id) => (id === "e1" ? "Medewerker A" : id));
t("checklist: stand van vandaag", sum[0].done && sum[0].by === "Medewerker A" && !sum[1].done);

// Punt 10: plattegrond
t("plattegrond: veilige data-URL", L.isSafePlanDataUrl("data:image/webp;base64,AAAA") && !L.isSafePlanDataUrl("data:image/svg+xml;base64,AAAA") && !L.isSafePlanDataUrl("https://x/y.png") && !L.isSafePlanDataUrl("data:image/png;base64," + "A".repeat(600000)));
t("plattegrond: max 1400 px langste zijde", eq(L.fitSize(4000, 2000), { width: 1400, height: 700 }) && eq(L.fitSize(800, 600), { width: 800, height: 600 }));
let st = { step: -1 }, steps = 0;
while ((st = L.nextCompressionStep(st.step))) steps++;
t("plattegrond: compressie stopt na eindig aantal stappen", steps === 16);
t("plattegrond: index + vergelijken", L.samePlans(L.plansIndex([{ id: "pad-1", updatedAtMs: 5 }, { id: "../x", updatedAtMs: 1 }]), { "pad-1": 5 }));

// Punt 13: afdelingscodes + inlogsleutels
const code = L.generateDepartmentCode((a) => { for (let i = 0; i < a.length; i++) a[i] = i * 37; return a; });
t("login: code 8 tekens, geldig alfabet", L.isDepartmentCode(code) && L.formatDepartmentCode(code).length === 9);
t("login: afdelingen per medewerker", eq(L.departmentsForEmployee("tegels"), ["tegels"]) && eq(L.departmentsForEmployee("beide"), ["sanitair", "tegels"]) && eq(L.departmentsForEmployee(""), []));
t("login: naamnormalisatie gelijk aan ZL", L.normalizeLoginName("  Médewérker-A  ") === "medewerker a" && L.normalizeLoginName("A.B") === "a b");
const access = { sanitair: "ABCDEFGH", tegels: "" };
const res = L.computeLoginEntries({
  employees: [{ id: "e1", name: "Medewerker A", active: true, pinVersion: 2 }, { id: "e2", name: "Medewerker B", active: true, pinVersion: 1 }, { id: "e3", name: "Medewerker C", active: false, pinVersion: 1 }, { id: "e4", name: "medewerker-a", active: true, pinVersion: 1 }, { id: "e5", name: "Medewerker E", active: true, pinVersion: 1 }],
  staffAccounts: [{ employeeId: "e1", pinVersion: 1, startCode: "AAAAAAAAAA" }, { employeeId: "e1", pinVersion: 2, startCode: "BBBBBBBBBB" }, { employeeId: "e2", pinVersion: 1, startCode: "CCCCCCCCCC" }, { employeeId: "e3", pinVersion: 1, startCode: "DDDDDDDDDD" }, { employeeId: "e5", pinVersion: 1, startCode: "EEEEEEEEEE" }],
  departmentOf: (id) => ({ e1: "sanitair", e2: "tegels", e5: "beide" })[id] || "",
  access
});
t("login: dubbele naam (na normalisatie) krijgt geen sleutel", res.duplicates.length === 1 && !res.entries.some((e) => e.employeeId === "e1" || e.employeeId === "e4"));
t("login: inactief geen sleutel", !res.entries.some((e) => e.employeeId === "e3"));
t("login: afdeling zonder code → telt als zonder afdeling", res.noDepartment === 1 && !res.entries.some((e) => e.employeeId === "e2"));
t("login: 'beide' krijgt alleen de afdelingen met code", eq(res.entries.find((e) => e.employeeId === "e5").departments, ["sanitair"]));
t("login: loginKey = startcode in kleine letters", res.entries.find((e) => e.employeeId === "e5").loginKey === "eeeeeeeeee");
const both = L.computeLoginEntries({ employees: [{ id: "e5", name: "Medewerker E", active: true, pinVersion: 1 }], staffAccounts: [{ employeeId: "e5", pinVersion: 1, startCode: "EEEEEEEEEE" }], departmentOf: () => "beide", access: { sanitair: "ABCDEFGH", tegels: "HGFEDCBA" } });
t("login: 'beide' onder BEIDE codes", eq(both.entries[0].departments, ["sanitair", "tegels"]));
const geen = L.computeLoginEntries({ employees: [{ id: "e5", name: "Medewerker E", active: true, pinVersion: 1 }], staffAccounts: [], departmentOf: () => "tegels", access: { tegels: "HGFEDCBA" } });
t("login: zonder account (pinVersion) geen sleutel", geen.noAccount === 1 && !geen.entries.length);
const d = L.diffLookups(new Map([["a", { employeeId: "e1", pinVersion: 1, loginKey: "k" }], ["b", { employeeId: "e2", pinVersion: 1, loginKey: "k" }]]), new Map([["a", { employeeId: "e1", pinVersion: 1, loginKey: "k" }], ["c", { employeeId: "e3", pinVersion: 1, loginKey: "k" }]]));
t("login: diff schrijft nieuw, verwijdert weg", eq(d.writes.map((w) => w[0]), ["b"]) && eq(d.deletes, ["c"]));
t("login: settings/loginAccess normaliseren", eq(L.normalizeLoginAccess({ sanitair: { code: "ABCDEFGH" }, tegels: { code: "slecht" } }), { sanitair: "ABCDEFGH", tegels: "" }));

// Punt 14: goedkeuren
t("goedkeuren: bevestiging enkelvoud", L.approveConfirmText(1) === "Goedkeuren verwijdert de taak definitief." && L.approveConfirmText() === "Goedkeuren verwijdert de taak definitief.");
t("goedkeuren: bevestiging met aantal", L.approveConfirmText(3) === "Goedkeuren verwijdert 3 taken definitief.");
t("goedkeuren: alleen pending", eq(L.approveEligible([{ id: "a", status: "pending" }, { id: "b", status: "open" }, { id: "c", status: "afgerond" }], ["a", "b", "c", "z"]), { ids: ["a"], skipped: 2, missing: 1 }));
t("lastGeneratedFor: max van geldige datums", L.maxGeneratedDate("2026-12-01", "", "2026-11-30", "niet", "2026-12-03") === "2026-12-03");
t("lastGeneratedFor: leeg zonder geldige waarden", L.maxGeneratedDate(null, "x", undefined) === "");
t("bestaande sjablonen: cache slaat ontbrekende over", await (async () => {
  const calls = [];
  const cache = new Map();
  const get = async (id) => { calls.push(id); return id === "rec-1"; };
  const a = await L.filterExistingIds(["rec-1", "rec-weg", "rec-1"], get, cache);
  const b = await L.filterExistingIds(["rec-weg", "rec-1"], get, cache);
  return a.join(",") === "rec-1" && b.join(",") === "rec-1" && calls.join(",") === "rec-1,rec-weg" && cache.get("rec-weg") === false;
})());
t("periode-id is sjabloon_datum", L.periodTaskId("rec-1", "2026-12-03") === "rec-1_2026-12-03");

for (const r of results) console.log(r.join(" | "));
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`${pass}/${results.length} PASS`);
process.exit(pass === results.length ? 0 : 1);
