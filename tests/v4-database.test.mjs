// V4.0 punt 12 + overige statische checks: menu Database, dashboardtegels, oude menukeuze, versie v31, back-up zonder geheimen.
// Statische controle, geen Firebase. Draai: node tests/v4-database.test.mjs
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const html = read("admin/index.html"), admin = read("admin/admin.js"), v2 = read("admin/v2.js"), v4 = read("admin/v4.js");
const results = [];
const t = (name, ok) => results.push([ok ? "PASS" : "FAIL", name]);
const menu = (html.match(/<ul[^>]*role="menu"[\s\S]*?<\/ul>/) || [""])[0];
const menuSections = [...menu.matchAll(/data-section="([a-z]+)"/g)].map((m) => m[1]);
t("menu bevat Database", menuSections.includes("database") && /Database/.test(menu));
t("menu bevat Data/Locaties/Audits/Controle/Workflow niet meer", !["data", "beheer", "audits", "controle", "workflow"].some((s) => menuSections.includes(s)));
t("controle-badge staat op het menu-item Database", /data-section="database">[\s\S]{0,80}id="nav-controle-badge"/.test(menu));
t("sectie Database bestaat", /<section id="section-database"[^>]*data-section="database"/.test(html));
const tiles = [...html.matchAll(/data-db-go="([a-z]+)"/g)].map((m) => m[1]);
t("vijf tegels: data, beheer, audits, controle, workflow", JSON.stringify(tiles) === JSON.stringify(["data", "beheer", "audits", "controle", "workflow"]));
t("tegels in dezelfde stijl (stat-card)", (html.match(/class="stat-card db-tile/g) || []).length === 5);
t("onderliggende secties bestaan nog", ["data", "beheer", "audits", "controle", "workflow"].every((s) => new RegExp(`id="section-${s}"`).test(html)));
t("database staat in SECTIONS (opgeslagen keuze blijft geldig)", /const SECTIONS = \[[^\]]*"database"/.test(admin) && /const SECTIONS = \[[^\]]*"beheer"/.test(admin));
t("terugknop via sectionParent (onderdelen → Database)", /sectionParent/.test(admin));
t("setupDatabasePage koppelt tegels aan showSection", /function setupDatabasePage\(\)[\s\S]{0,200}data-db-go[\s\S]{0,120}showSection/.test(admin));
t("db-controle-badge wordt bijgewerkt", /db-controle-badge/.test(admin));
t("v4-roots aanwezig (beheer, login, bulk)", /id="v4-beheer-root"/.test(html) && /id="v4-login-root"/.test(html) && /id="bulk-bar"/.test(html));
t("versie 33 overal", /ZEIKLIJST_ADMIN_VERSION = 33/.test(read("admin/version.js")) && !/\?v=32"/.test(html + admin + v2 + v4));
const cols = (v2.match(/BACKUP_COLLECTIONS = \[([\s\S]*?)\];/) || ["", ""])[1];
t("ruwe back-up bevat closingChecklists, closingChecks, floorPlans, taskGone", ["closingChecklists", "closingChecks", "floorPlans", "taskGone"].every((c) => cols.includes(`"${c}"`)));
t("ruwe back-up leest geen loginLookup/loginAccess/startCodes", !/"loginLookup"|"loginAccess"|"startCodes"/.test(cols) && /name === "settings" && d.id === "loginAccess"/.test(v2));
t("busy-guard kent v4", /isV4Busy\(\)/.test(admin));
t("medewerker verwijderen ruimt inlog en tellers op (B3)", /function removeEmployee[\s\S]*staffAccounts[\s\S]*staffDailyCounters[\s\S]*pinResetRequests[\s\S]*loginLookup/.test(admin) && /anonymizePlan/.test(admin));
t("goedkeuren verwijdert (bevestiging + applyApproveDeletes + taskGone)", /approveConfirmText/.test(admin) && /function applyApproveDeletes/.test(admin) && /doc\(db, "taskGone"/.test(admin));
t("lastGeneratedFor bij goedkeuren en verwijderen, periode opnieuw", /commitRemovals/.test(admin) && /lastGeneratedMapFor/.test(admin) && /Periode opnieuw aanmaken/.test(admin) && /latestDueOnOrBefore/.test(admin));
t("punt 15: --bg-stripes alleen in styles.css, exacte ZL-waarde", /--bg-stripes:\s*repeating-linear-gradient\(45deg, transparent 0 14px, rgba\(0,0,0,\.035\) 14px 20px\)/.test(read("styles.css")) && !/--bg-stripes:/.test(read("admin/admin.css")));
t("punt 15: strepen uit bij contrast", /prefers-contrast:\s*more/.test(read("styles.css")) && /prefers-contrast:\s*more/.test(read("admin/admin.css")));
t("punt 16: ZLA-iconen Rubik Distressed, #F99D27, cache v33", /rubik-distressed/.test(read("admin/icon-src/build-icons.py")) && /#F99D27/.test(read("admin/icon-src/build-icons.py")) && /ZEIKLIJST_ADMIN_VERSION = 33/.test(read("admin/version.js")) && /icon-512\.png\?v=33/.test(read("admin/manifest.webmanifest")));
for (const r of results) console.log(r.join(" | "));

const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`${pass}/${results.length} PASS`);
process.exit(pass === results.length ? 0 : 1);
