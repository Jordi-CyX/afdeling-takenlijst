// V4.2 (ZLA admin v36/v37): pure logica van admin/v42-logic.js + v41-logic.js (anonimiseren) + statische checks. Geen Firebase.
// Draai: node tests/v42-logic.test.mjs
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import * as N from "../admin/v42-logic.js";
import * as L from "../admin/v41-logic.js";
import { sectionParent, menuSectionFor } from "../admin/v4-logic.js";
import { buildExportSheets } from "../admin/xlsx-export.js";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const results = [];
const t = (name, ok) => results.push([ok ? "PASS" : "FAIL", name]);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const DAY = 86400000;
const html = read("admin/index.html"), admin = read("admin/admin.js"), v2 = read("admin/v2.js"), v4 = read("admin/v4.js"), v41 = read("admin/v41.js");
const css = read("admin/admin.css"), rules = read("firestore.rules"), xlsx = read("admin/xlsx-export.js"), sw = read("admin/sw.js");
const doc = (id) => { const m = html.match(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`)); return m ? m[0] : ""; };

// ---------- Punt 1 ----------
const q = (n) => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `Vraag ${i}` }));
const variants = [
  { id: "standaard", name: "Standaard", version: 4, sections: [{ locationId: "pad-1", order: 1, questions: q(3) }, { locationId: "pad-2", order: 2, questions: q(5) }, { locationId: "overig", order: 3, questions: q(1) }] },
  { id: "kort", name: "Kort", version: 1, sections: [{ locationId: "pad-2", order: 1, questions: q(2) }] },
  { id: "zonder", name: "Zonder", version: 2, sections: [{ locationId: "pad-1", order: 1, questions: q(1) }] }
];
const plan = N.auditRemovalPlan(variants, null, "pad-2");
t("p1: telt alle auditvragen van het pad over alle varianten (5 + 2)", plan.questions === 7 && plan.sections === 2);
t("p1: alleen varianten met het pad worden bijgewerkt", eq(plan.variantUpdates.map((u) => u.id), ["standaard", "kort"]));
t("p1: nieuwe versie per variant (+1)", eq(plan.variantUpdates.map((u) => u.version), [5, 2]));
t("p1: onderdeel weg, rest blijft en volgorde opnieuw genummerd", eq(plan.variantUpdates[0].sections.map((s) => [s.locationId, s.order, s.questions.length]), [["pad-1", 1, 3], ["overig", 2, 1]]) && plan.variantUpdates[1].sections.length === 0);
t("p1: invoer niet aangepast (geen mutatie)", variants[0].sections.length === 3 && variants[0].version === 4);
const legacy = { version: 7, sections: [{ locationId: "pad-2", questions: q(4) }, { locationId: "pad-1", questions: q(1) }] };
const pv = N.auditRemovalPlan([{ id: "standaard", name: "Standaard", virtual: true, version: 7, sections: legacy.sections }], legacy, "pad-2");
t("p1: virtuele Standaard (auditConfig/current): geen variant-doc, wel nieuwe auditConfig-versie", pv.variantUpdates.length === 0 && pv.configUpdate && pv.configUpdate.version === 8 && eq(pv.configUpdate.sections.map((s) => s.locationId), ["pad-1"]) && pv.questions === 4);
t("p1: pad zonder audits: niets bij te werken", eq(N.auditRemovalPlan(variants, legacy, "pad-9"), { questions: 0, sections: 0, affected: [], variantUpdates: [], configUpdate: null }));
t("p1: bevestiging noemt het aantal auditvragen en dat gelopen audits blijven", /7 auditvragen gaan mee/.test(N.deleteLocationMessage("Pad 2", plan)) && /Gelopen audits en scores uit het verleden blijven bewaard/.test(N.deleteLocationMessage("Pad 2", plan)));
t("p1: bevestiging enkelvoud en nul", /1 auditvraag gaat mee/.test(N.deleteLocationMessage("X", { questions: 1, sections: 1, affected: [{ name: "A", questions: 1 }] })) && /er gaan geen auditvragen mee/.test(N.deleteLocationMessage("X", N.auditRemovalPlan([], null, "x"))));
t("p1: lopende audit met het pad blokkeert", N.activeAuditUses({ sections: [{ locationId: "pad-2" }] }, "pad-2") && !N.activeAuditUses({ sections: [{ locationId: "pad-1" }] }, "pad-2") && !N.activeAuditUses(null, "pad-2"));
t("p1: blokkerend zijn alleen taken, herhalingen, sluitchecklist en sluitcheck-dagen", eq(N.BLOCKING_REF_KEYS, ["tasks", "recurring", "checklists", "closingChecks"]));
t("p1: gelopen audit blokkeert niet meer", L.locationReferences("pad-2", Object.fromEntries(N.BLOCKING_REF_KEYS.map((k) => [k, []]))).length === 0);
t("p1: Overig en de laatste locatie blijven onverwijderbaar", !L.canOfferDelete([{ id: "overig" }, { id: "a" }], "overig").ok && !L.canOfferDelete([{ id: "a" }], "a").ok && L.canOfferDelete([{ id: "a" }, { id: "b" }], "a").ok);
t("p1: v2.js schrijft lijst, plattegrond, varianten en vragenlijst in één batch", /alsoSet/.test(v2) && /for \(const \[ref, value, opts\] of alsoSet\) b\.set/.test(v2) && /doc\(db, "auditVariants", u\.id\)/.test(v2) && /doc\(db, "auditConfig", "current"\)/.test(v2) && /BLOCKING_REF_KEYS/.test(v2));
t("p1: trendtabel toont de opgeslagen naam van een verwijderd pad", /pastSectionLabel\(trendAudits, id\)/.test(v2));
t("p1: audits zelf worden bij verwijderen niet beschreven", !/b\.(set|update|delete)\(doc\(db, "audits"/.test(v2.slice(v2.indexOf("async function deleteLocation"), v2.indexOf("export function locationDepartment"))));

// ---------- Punt 2 ----------
const now = Date.UTC(2026, 11, 7, 9, 0, 0);
const old = now - 120 * DAY, recent = now - 10 * DAY;
const ts = (ms) => ({ toMillis: () => ms });
const s = { del: "DEL", ts: "TS" };
const tasks = [
  { id: "t-open-claim", status: "open", createdAt: new Date(recent).toISOString(), claimedBy: { employeeId: "e1", name: "Naam1" }, claimedAt: ts(old) },
  { id: "t-done-claim", status: "pending", createdAt: new Date(recent).toISOString(), claimedBy: { employeeId: "e1", name: "Naam1" }, claimedAt: ts(old) },
  { id: "t-recent-claim", status: "open", createdAt: new Date(recent).toISOString(), claimedBy: { employeeId: "e1", name: "Naam1" }, claimedAt: ts(recent) },
  { id: "t-creator", status: "open", createdAt: new Date(old).toISOString(), createdByName: "Naam2", createdByEmployeeId: "e2", createdByRole: "staff" },
  { id: "t-creator-new", status: "open", createdAt: new Date(recent).toISOString(), createdByName: "Naam2", createdByEmployeeId: "e2" },
  { id: "t-all", status: "pending", createdAt: new Date(old).toISOString(), createdByName: "Naam3", createdByEmployeeId: "e3", claimedBy: { employeeId: "e3", name: "Naam3" }, claimedAt: ts(old), pendingAt: new Date(old).toISOString(), pendingBy: "Naam3", pendingByEmployeeId: "e3" }
];
const audits = [
  { id: "a-old", status: "afgerond", ranBy: "Naam4", completedAt: ts(old), startedAt: ts(old) },
  { id: "a-new", status: "afgerond", ranBy: "Naam4", completedAt: ts(recent) },
  { id: "a-date", status: "afgerond", ranBy: "Naam4", auditDate: new Date(old).toISOString().slice(0, 10) },
  { id: "a-empty", status: "afgerond", ranBy: "", completedAt: ts(old) }
];
const rp = L.retentionPlan({ tasks, audits }, now, s);
const op = (id) => rp.find((o) => o.id === id);
t("p2: oude claim op open taak wordt vrijgegeven (claimedBy en claimedAt weg)", eq(op("t-open-claim").update, { claimedBy: "DEL", claimedAt: "DEL" }));
t("p2: oude claim op pending taak wordt Anoniem (geldige claimvorm)", eq(op("t-done-claim").update, { claimedBy: { employeeId: L.ANON_CLAIM_ID, name: L.ANON_LABEL } }));
t("p2: recente claim blijft", !op("t-recent-claim"));
t("p2: createdByName na 90 dagen Anoniem, createdByEmployeeId leeg, rol blijft", eq(op("t-creator").update, { createdByName: "Anoniem", createdByEmployeeId: "" }));
t("p2: recente aanmaker blijft", !op("t-creator-new"));
t("p2: één update per taak (pending + claim + aanmaker samen)", rp.filter((o) => o.id === "t-all").length === 1 && eq(op("t-all").kinds, ["pending", "claim", "aangemaakt"]) && op("t-all").update.pendingBy === "Anoniem" && op("t-all").update.claimedBy.name === "Anoniem" && op("t-all").update.createdByName === "Anoniem");
t("p2: audit ranBy na 90 dagen Anoniem, met updatedAt (regels)", eq(op("a-old").update, { ranBy: "Anoniem", updatedAt: "TS" }) && op("a-old").col === "audits");
t("p2: audit zonder completedAt valt terug op auditDate", Boolean(op("a-date")));
t("p2: recente of lege ranBy blijft", !op("a-new") && !op("a-empty"));
t("p2: samenvatting telt per soort", eq(L.retentionSummary(rp), { afvinkingen: 0, oudePending: 1, meldingen: 0, sluitchecks: 0, claims: 3, aangemaaktDoor: 2, audits: 2, totaal: 6 }));
const after = [
  { id: "t-done-claim", status: "pending", claimedBy: { employeeId: "anoniem", name: "Anoniem" }, claimedAt: ts(old) },
  { id: "t-creator", status: "open", createdAt: new Date(old).toISOString(), createdByName: "Anoniem", createdByEmployeeId: "" }
];
t("p2: tweede run doet niets (idempotent)", L.retentionPlan({ tasks: after, audits: [{ id: "a", ranBy: "Anoniem", completedAt: ts(old) }] }, now, s).length === 0);
t("p2: v41.js leest audits en alle taken voor het plan", /getDocs\(collection\(db, "audits"\)\)/.test(v41) && /return \{ completions, tasks, reports, closingChecks, audits \}/.test(v41));
t("p2: zelfde flow: automatisch bij openen + knop Nu anonimiseren", /runRetention\(\{ auto: true \}\)/.test(v41) && /Nu anonimiseren/.test(v41));
t("p2: regels: admin mag claim zetten in geldige vorm en audits met updatedAt (geen regelwijziging nodig)", /isValidClaimShape\(d\.claimedBy\)/.test(rules) && /d\.updatedAt == request\.time/.test(rules));

// ---------- Punt 3 ----------
t("p3: openen altijd op Home", /showSection\(HOME_SECTION, false\)/.test(admin) && N.HOME_SECTION === "dashboard");
t("p3: laatste pagina wordt niet meer bewaard of gelezen", !/localStorage\.setItem\(SECTION_KEY/.test(admin) && !/readStoredSection/.test(admin) && /localStorage\.removeItem\(SECTION_KEY\)/.test(admin));
t("p3: terug na lange afwezigheid -> Home, niet als het bezig is", N.shouldGoHomeOnResume(11 * 60000, false) && !N.shouldGoHomeOnResume(11 * 60000, true) && !N.shouldGoHomeOnResume(60000, false) && !N.shouldGoHomeOnResume(NaN, false));

// ---------- Punt 4 ----------
const menu = (html.match(/<ul id="nav-menu"[\s\S]*?<\/ul>/) || [""])[0];
t("p4: menu toont Home, Audit en Medewerkers", /data-section="dashboard">Home</.test(menu) && /data-section="audit">Audit</.test(menu) && /\s+Medewerkers\s+<span id="nav-medewerkers-badge"/.test(menu));
t("p4: paginatitels Home, Audit, Medewerkers", /<h2>Home<\/h2>/.test(doc("section-dashboard")) && /<h2>Audit<\/h2>/.test(doc("section-audit")) && /<h2>Medewerkers<\/h2>/.test(doc("section-medewerkers")));
t("p4: SECTION_LABELS (kop in de balk en terugknoppen)", /dashboard: "Home"/.test(admin) && /audit: "Audit",/.test(admin) && /medewerkers: "Medewerkers"/.test(admin));
t("p4: oude namen nergens meer zichtbaar", !/Overzicht Medewerkers|Overzicht medewerkers|Audit lopen|Audit starten/.test(html + admin + v2) && !/>Dashboard</.test(html) && !/"Dashboard"/.test(admin));

// ---------- Punt 5 ----------
const start = v2.slice(v2.indexOf('if (auditMode === "start") {'), v2.indexOf('if (auditMode === "review") {'));
t("p5: knop heet Start Audit", /data-start data-disabled="[^"]*">Start Audit</.test(start.replace(/\$\{[^}]*\}/g, "")) || /">Start Audit<\/button>/.test(start));
t("p5: altijd een keuzelijst (ook bij één audit)", /\$\{startable\.length \? dom`<label class="audit-variant-pick">Welke audit\?/.test(start) && /data-start-variant/.test(start));
t("p5: geen lijst met alle paden meer onder de startknop", !/Ronde:/.test(start) && !/join\(" → "\)/.test(start));
t("p5: knop naar de BESTAANDE pagina Audits, geen nieuwe sectie", /data-goto-audits/.test(start) && /b\("\[data-goto-audits\]", \(\) => ctx\.showSection\("audits"\)\)/.test(v2) && (html.match(/<section id="section-/g) || []).length === 13);

// ---------- Punt 6 ----------
const nieuw = doc("section-medewerker-nieuw");
t("p6: eigen pagina Medewerker Toevoegen met het formulier", /<h2>Medewerker Toevoegen<\/h2>/.test(nieuw) && /id="add-employee-form"/.test(nieuw) && /id="employee-name"/.test(nieuw));
t("p6: overzicht heeft alleen de knop, geen inline formulier", /id="add-employee-open"[^>]*>[\s\S]*?Medewerker Toevoegen<\/button>/.test(doc("section-medewerkers")) && !/add-employee-form|employee-name/.test(doc("section-medewerkers")));
t("p6: na opslaan terug naar het overzicht", /showSection\("medewerkers"\); \/\/ V4\.2 punt 6/.test(admin) && /add-employee-open"\)\.onclick = \(\) => showSection\("medewerker-nieuw"\)/.test(admin));
t("p6: terug-knop en menu horen bij Medewerkers", sectionParent("medewerker-nieuw") === "medewerkers" && menuSectionFor("medewerker-nieuw") === "medewerkers" && /"medewerker-nieuw"/.test((admin.match(/const SECTIONS = \[[^\]]*\]/) || [""])[0]));

// ---------- Punt 7 ----------
t("p7: code onleesbaar gemaakt (geen tekens van de code)", N.maskCode("AB12-CD34") === "••••-••••" && N.maskCode("") === "");
t("p7: één knop per code: Toon Afdelingscode / Verberg Afdelingscode (aria-pressed)", /data-code-toggle/.test(v4) && /"Verberg Afdelingscode" : "Toon Afdelingscode"/.test(v4) && /aria-pressed=/.test(v4));
t("p7: standaard verborgen; nieuwe code wordt niet meer leesbaar getoond", /revealedCodes\.has\(d\) \? formatDepartmentCode\(loginAccess\[d\]\) : maskCode\(/.test(v4) && !/formatDepartmentCode\(shownCode\.code\)/.test(v4));
t("p7: weer verborgen bij het verlaten van het overzicht", /if \(section !== "medewerkers"\) hideDepartmentCodes\(\)/.test(admin));

// ---------- Punt 8 (Jordi 07-12 10:16) ----------
t("p8: formulier Extra gegevens weg (Functie, Afdeling, Werkdagen, Notitie, Laatst opgeslagen)", !/emp-details-form|det-role|det-department|det-workdays|det-note|det-updated|Extra gegevens<\/h3>|Laatst opgeslagen/.test(html + admin));
t("p8: geen schrijfactie meer naar employeeDetails (alleen opruimen bij medewerker verwijderen)", !/setDoc\(doc\(db, "employeeDetails"/.test(admin) && /employeeDetails\.has\(id\)/.test(admin));
t("p8: afdeling (staffProfiles) en adminknop blijven", /Afdeling en adminknop/.test(read("admin/v3b.js")) && /data-acc-admin/.test(read("admin/v3b.js")) && /id="emp-dash-profile"/.test(html));
const sheets = buildExportSheets({ employees: [{ id: "x", data: { name: "Test", active: true } }], employeeDetails: [{ id: "x", data: { role: "R", department: "D", workdays: [1], note: "N" } }] }, {});
const ms = sheets.find((x) => x.name === "Medewerkers");
t("p8: Excel zonder Functie, Afdeling, Werkdagen, Notitie", eq(ms.columns, ["Naam", "Actief", "Aangemaakt op"]) && !/"Functie"|"Werkdagen"|"Notitie"/.test(xlsx));
t("p8: ruwe back-up neemt employeeDetails nog volledig mee", /const BACKUP_COLLECTIONS = \[[^\]]*"employeeDetails"/.test(v2));
const rulesMain = execFileSync("git", ["show", "origin/main:firestore.rules"], { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8" });
t("p8: firestore.rules ongewijzigd t.o.v. main (employeeDetails-regels blijven)", rulesMain === rules && /match \/employeeDetails\/\{employeeId\}/.test(rules));

// ---------- Punt 9 ----------
// styles.css is van ZL: de admin-commits mogen het niet wijzigen. Na een merge met origin/v42-zl (ZL v26 wijzigt styles.css) moet dit nog steeds kloppen:
// geen niet-merge-commit op deze branch raakt styles.css, behalve commits die ook in origin/v42-zl zitten, en de werkmap is schoon.
const gitIn = (args) => execFileSync("git", args, { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8" }).trim();
function stylesUntouchedByAdmin() {
  if (gitIn(["diff", "HEAD", "--", "styles.css"]) !== "") return false;
  const commits = gitIn(["log", "--no-merges", "--format=%H", "origin/main..HEAD", "--", "styles.css"]).split("\n").filter(Boolean);
  return commits.every((c) => { try { execFileSync("git", ["merge-base", "--is-ancestor", c, "origin/v42-zl"], { cwd: new URL("..", import.meta.url).pathname }); return true; } catch { return false; } });
}

const theme = css.slice(css.indexOf("V4.2 punt 9"));
t("p9: thema alleen onder body.zla-theme; styles.css en --bg-stripes ongewijzigd", /<body class="zla-theme">/.test(html) && !/^\s*:root/m.test(theme) && !/--bg-stripes:/.test(css) && stylesUntouchedByAdmin());
t("p9: kleuren uit het ontwerp + ZL-contrastkleuren", ["#2B2D31", "#F4F4F5", "#E3E3E6", "#DADBDF", "#FF7A00", "#D6007F", "#9A9DA5", "#B84F00", "#A64500", "#A8005A", "#8A8D95", "#6B6E76"].every((c) => theme.includes(c)));
t("p9: streeppatroon exact als ZL v42", theme.includes("repeating-linear-gradient(45deg, transparent 0 13px, #E3E3E6 13px 18.4px)"));
t("p9: tekst op oranje knoppen antraciet, nooit wit", /body\.zla-theme button \{ background: var\(--zla-orange\); color: var\(--zla-anthracite\); \}/.test(theme) && !/background: var\(--zla-orange\)[^}]*color: #FFFFFF/i.test(theme));
const themeRules = theme.replace(/\/\*[\s\S]*?\*\//g, "").split("}").filter((r) => /#9A9DA5|--zla-nav-muted\)/i.test(r));
t("p9: #9A9DA5 alleen op antraciet (onderbalk)", themeRules.length > 0 && themeRules.every((r) => /--zla-nav-muted:|\.bottom-nav-btn/.test(r)));
t("p9: lettertype: Rubik Distressed voor het merk, verder Arial (geen system sans, geen Rubik Dirt als hoofdletter)", /font-family: var\(--font-display\)/.test(theme) && /font-family: Arial, Helvetica, sans-serif/.test(theme) && !/system-ui|-apple-system|Rubik Dirt/.test(theme) && /--font-display: "Rubik Distressed"/.test(read("styles.css")));
const navBtns = [...html.matchAll(/data-bottom-nav="(\w+)" data-section="([\w-]+)"/g)].map((m) => [m[1], m[2]]);
t("p9: vaste onderbalk Home, Audit, Taken, Team, Data", eq(navBtns, [["home", "dashboard"], ["audit", "audit"], ["taken", "taken"], ["team", "medewerkers"], ["data", "database"]]) && eq(N.BOTTOM_NAV.map((b) => b.label), ["Home", "Audit", "Taken", "Team", "Data"]));
t("p9: actieve knop per pagina", N.bottomNavKeyFor("dashboard") === "home" && N.bottomNavKeyFor("medewerker-nieuw") === "team" && N.bottomNavKeyFor("beheer") === "data" && N.bottomNavKeyFor("controle") === "data" && N.bottomNavKeyFor("meldingen") === "");
t("p9: kop past op 390px (woordmerk mag krimpen, uitlogknop blijft)", /@media \(max-width: 480px\)/.test(theme) && /body\.zla-theme header h1 \{ min-width: 0/.test(theme) && /body\.zla-theme header \.header-btn \{ flex-shrink: 0/.test(theme));
t("p9: uitklapmenu bovenaan blijft", /id="nav-toggle"/.test(html) && /id="nav-menu"/.test(html));
t("p9: symbolen bij de tegels (Home en Database)", ["open", "pending", "overdue", "urgent", "audit-tasks", "audit-run"].every((k) => theme.includes(`.stat-card[data-tile="${k}"]::after`)) && ["data", "beheer", "audits", "controle", "workflow"].every((k) => theme.includes(`.db-tile[data-db-go="${k}"]::after`)));
t("p9: geen HORNBACH-logo of -merk in de admin", !/hornbach/i.test(html + css.replace(/knipoog naar Hornbach/g, "")));
const lum = (h) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const pairs = [["#2B2D31", "#FF7A00"], ["#B84F00", "#FFFFFF"], ["#A64500", "#FFF1E3"], ["#A8005A", "#FCE3F0"], ["#FFFFFF", "#D6007F"], ["#9A9DA5", "#2B2D31"], ["#6B6E76", "#FFFFFF"], ["#FF7A00", "#2B2D31"], ["#1E7A43", "#E6F6EC"]];
t("p9: contrast van alle tekstparen >= 4.5:1", pairs.every(([a, b]) => ratio(a, b) >= 4.5));

// ---------- Fout: medewerker verwijderen met audit-ranBy ----------
import { anonymizePlan, ANON_NAME } from "../admin/v4-logic.js";
const apl = anonymizePlan("e1", "Naam4", { audits: [{ id: "a1", ranBy: "naam4" }, { id: "a2", ranBy: "Ander" }] }, { ts: "TS" });
t("fout: audit-ranBy-update bij medewerker verwijderen draagt updatedAt (de regels eisen dat)", apl.length === 1 && eq(apl[0], { col: "audits", id: "a1", update: { ranBy: ANON_NAME, updatedAt: "TS" } }));

// ---------- v37: kleine fixes ----------
t("v37: manifest theme_color #2B2D31 (gelijk aan index.html)", /"theme_color": "#2B2D31"/.test(read("admin/manifest.webmanifest")) && /name="theme-color" content="#2b2d31"/i.test(html));
t("v37: kop op 390px: menunaam volledig (geen ellipsis, mag wrappen), woordmerk kleiner, bedieningsrij blijft op één regel", /#nav-current \{[^}]*overflow: visible; text-overflow: clip; white-space: normal/.test(css) && /body\.zla-theme header h1 \{ font-size: 0\.85rem/.test(css) && /#admin-controls:not\(\.hidden\) \{ flex-wrap: nowrap; \}/.test(css));
t("v37: snelknoppen Home: oranje pil zonder zwarte rand", /body\.zla-theme \.dashboard-nav \.dash-nav-btn,[^}]*border: 0; border-radius: 999px/.test(css));

// ---------- Versie ----------
t("versie 37 + sw cachet v42-logic.js", /ZEIKLIJST_ADMIN_VERSION = 37/.test(read("admin/version.js")) && /"\.\/v42-logic\.js"/.test(sw) && !/\?v=3[0-6]/.test(html + admin + v2 + v4 + v41) && /\?v=37/.test(html));

for (const r of results) console.log(r.join(" | "));
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`${pass}/${results.length} PASS`);
process.exit(pass === results.length ? 0 : 1);
