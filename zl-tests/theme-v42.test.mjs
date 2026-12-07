// ZL v26 (V4.2): thema-controle zonder browser. Gebruik: node zl-tests/theme-v42.test.mjs
// - kleurcodes volgens ZLA, - contrast WCAG AA voor de gebruikte tekstparen, - versies gelijk, - strepen uit bij contrast,
// - icoon: vaste kleuren en de waaier rechtsonder aanwezig.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (naam, ok) => { console.log(`${ok ? "PASS" : "FAIL"} | ${naam}`); ok ? pass++ : fail++; };
const css = read("styles.css");
const block = css.slice(css.indexOf("body.guest-app {\n  --bg:"));
const tok = {};
for (const m of block.slice(0, block.indexOf("}")).matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})\s*;/g)) tok[m[1]] = m[2].toUpperCase();
const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const T = (n) => tok[n];

t("kleuren ZLA: antraciet, oranje, magenta", T("anthracite") === "#2B2D31" && T("accent") === "#FF7A00" && T("magenta") === "#D6007F");
t("kleuren ZLA: achtergrond, kaart, rand, streep", T("bg") === "#F4F4F5" && T("bg-card") === "#FFFFFF" && T("border") === "#DADBDF" && T("stripe") === "#E3E3E6");
t("kleuren ZLA: chips, gedempt, secundaire rand, accenten", T("chip-dark") === "#3C3F45" && T("text-muted") === "#6B6E76" && T("border-btn") === "#C9CACF" && T("accent-soft") === "#FFF1E3" && T("magenta-soft") === "#FCE3F0");
t("kleuren ZLA: badge Actief/klaar groen", T("success") === "#1E7A43" && T("success-soft") === "#E6F6EC");

const paren = [
  ["tekst op oranje knop (antraciet)", "anthracite", "accent", 4.5],
  ["tekst op oranje, hover", "anthracite", "accent-hover", 4.5],
  ["tekst op wit", "text", "bg-card", 4.5],
  ["gedempte tekst op wit", "text-muted", "bg-card", 4.5],
  ["gedempte tekst op lichtgrijs", "text-muted", "bg", 4.5],
  ["tekst op de pagina boven strepen", "text-on-page", "stripe", 4.5],
  ["oranje tekst op wit (accent-text)", "accent-text", "bg-card", 4.5],
  ["oranje tekst op lichtoranje", "accent-text-on-soft", "accent-soft", 4.5],
  ["magenta tekst op lichtmagenta", "magenta-text", "magenta-soft", 4.5],
  ["wit op magenta (Spoed, Verwijderen)", "bg-card", "magenta", 4.5],
  ["wit op groen (Markeer als gedaan)", "bg-card", "success", 4.5],
  ["groen op lichtgroen", "success", "success-soft", 4.5],
  ["wit op chip in kopbalk", "text-on-dark", "chip-dark", 4.5],
  ["lichtgrijs op chip in kopbalk", "text-on-dark-muted", "chip-dark", 4.5],
  ["oranje logo op kopbalk", "accent", "bg-header", 4.5],
  ["veldrand tegen wit (niet-tekst 3:1)", "border-field", "bg-card", 3],
  ["veldrand tegen pagina (niet-tekst 3:1)", "border-field", "bg", 3]
];
for (const [naam, a, b, min] of paren) { const r = cr(T(a), T(b)); t(`contrast ${naam}: ${r.toFixed(2)}:1 (min ${min})`, r >= min); }

const v = (re, f) => (re.exec(read(f)) || [])[1];
const versie = v(/zeiklijst-v(\d+)/, "app-version.js");
t(`versie: cache zeiklijst-v${versie} gelijk in app-version, app.js, sw.js`, versie && read("app.js").includes(`zeiklijst-v${versie}`) && read("sw.js").includes(`zeiklijst-v${versie}`));
t("versie: alle ?v= in index.html, manifest en sw gelijk", [..."index.html manifest.webmanifest sw.js".split(" ")].every((f) => [...read(f).matchAll(/\?v=(\d+)/g)].every((m) => m[1] === versie)));
t("strepen uit bij prefers-contrast en forced-colors", /prefers-contrast: more\), \(forced-colors: active\) \{[\s\S]*body\.guest-app,[\s\S]*background-image: none/.test(css));
t("ongewijzigd: :root --bg-stripes voor ZLA-test", /--bg-stripes:\s*repeating-linear-gradient\(45deg, transparent 0 14px, rgba\(0,0,0,\.035\) 14px 20px\)/.test(css));
t("thema alleen voor body.guest-app (beheerapp ongemoeid)", !/^(?:body|html|:root)\s*\{[^}]*--accent:\s*#FF7A00/m.test(css));

// Icoon: kleuren en waaier
const py = `
from PIL import Image
im = Image.open("icons/icon-512.png").convert("RGB")
bg=(0x50,0x3D,0x21); gap=(0x35,0x1D,0x2E)
# waaier: punt (300,430) ligt in een haakse streep (x-y=-130 -> mod 106 = 82), (60,60) in een gewone streep? controle op beide patronen
def near(p,c): return sum(abs(a-b) for a,b in zip(im.getpixel(p),c))<12
print(int(near((20,5),bg)), int(near((60,30),gap) or near((50,20),gap)), int(near((300,430),gap)), int(near((300,470),bg)), int(near((250,490),gap) or near((260,495),gap)))
`;
const out = execFileSync("python3", ["-c", py], { cwd: ROOT }).toString().trim();
t(`icoon 512: achtergrondkleur en streep aanwezig (${out})`, out.split(" ")[0] === "1" && out.split(" ")[1] === "1");
t("icoon 512: waaier (haakse strepen) rechtsonder aanwezig", out.split(" ")[2] === "1");
const py2 = `
from PIL import Image
import numpy as np
im=np.array(Image.open("icons/icon-512.png").convert("RGB")).astype(int)
y,x=np.mgrid[0:512,0:512]
gap=(np.abs(im-[0x35,0x1D,0x2E]).sum(2)<12); bg=(np.abs(im-[0x50,0x3D,0x21]).sum(2)<12)
valid=gap|bg
pred=np.where(x+y<709,((x+y)%106)>=75,((x-y)%106)>=75)
print(int(((pred!=gap)&valid).sum()))
`;
const afw = execFileSync("python3", ["-c", py2], { cwd: ROOT }).toString().trim();
t(`icoon 512: achtergrond komt exact overeen met oud patroon (afwijking ${afw} px)`, afw === "0");
for (const [f, n] of [["icons/icon-192.png", 192], ["icons/icon-maskable-512.png", 512], ["icons/icon-maskable-192.png", 192], ["icons/apple-touch-icon.png", 180], ["icons/favicon-32.png", 32]]) {
  const r = execFileSync("python3", ["-c", `from PIL import Image;print(Image.open("${f}").size[0])`], { cwd: ROOT }).toString().trim();
  t(`icoon ${f} is ${n}px`, Number(r) === n);
}
console.log(`${pass} geslaagd, ${fail} gefaald`);
process.exit(fail ? 1 : 0);
