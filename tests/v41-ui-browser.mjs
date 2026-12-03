// Draait tests/v41-ui.html in headless Chrome op telefoon- én pc-breedte (lokale http-server, geen Firebase).
// Gebruik: node tests/v4-ui-browser.mjs [--chrome /pad/naar/chrome]
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(ROOT) || !existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const port = server.address().port;
const i = process.argv.indexOf("--chrome");
const chrome = i > 0 ? process.argv[i + 1] : ["google-chrome", "chromium", "chromium-browser"].find((c) => { try { execFileSync("which", [c], { stdio: "ignore" }); return true; } catch { return false; } });
let ok = true;
for (const size of ["390,800", "1280,900"]) {
  const out = await new Promise((resolve) => {
    const p = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", `--window-size=${size}`, "--virtual-time-budget=5000", "--dump-dom", `http://127.0.0.1:${port}/tests/v41-ui.html`]);
    let s = ""; p.stdout.on("data", (d) => { s += d; }); p.on("close", () => resolve(s));
  });
  const m = out.match(/<pre id="out">([\s\S]*?)<\/pre>/);
  const text = m ? m[1].replace(/&amp;/g, "&") : "geen uitvoer";
  console.log(`--- venster ${size}\n${text}`);
  const r = text.match(/RESULT (\d+)\/(\d+)/);
  if (!(r && r[1] === r[2])) ok = false;
}
server.close();
process.exit(ok ? 0 : 1);
