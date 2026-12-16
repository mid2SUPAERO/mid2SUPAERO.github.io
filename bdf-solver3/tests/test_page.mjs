// Headless check of the single-file page (index.html): it loads with no script error, solves every
// embedded example, draws the 3D view, the diagrams and the tables, and writes both reports.
//   npm install --no-save playwright && npx playwright install chromium && node tests/test_page.mjs
import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const url = pathToFileURL(path.join(root, "index.html")).href;
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
let fail = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "  ok  " : "  FAIL"} ${name} ${extra}`); if (!ok) fail++; };

await page.goto(url);
await page.waitForFunction(() => window.BDFApp && window.BDFApp.S.result);
const names = await page.evaluate(() => Object.keys(BDF_EXAMPLES));
for (const n of names) {
  await page.evaluate((n) => BDFApp.setDeck(BDF_EXAMPLES[n], n, new Map()), n);
  await page.waitForFunction((n) => BDFApp.S.result && BDFApp.S.solvedText === BDF_EXAMPLES[n] && !document.querySelector("#status").classList.contains("busy"), n);
  const r = await page.evaluate(() => ({ ok: BDFApp.S.result.ok, status: document.querySelector("#status").textContent, cards: document.querySelectorAll(".card").length,
    lines: BDFApp.V ? 1 : 0 }));
  check(`${n}: solved`, r.ok, `(${r.status}, ${r.cards} insight cards)`);
  for (const tab of ["plot", "table", "f06", "3d"]) await page.click(`.tab[data-view="${tab}"]`);
}
// pixels in the 3D view differ from the background (something is drawn)
const drawn = await page.evaluate(() => { const c = BDFApp.V.canvas(320, 200), d = c.getContext("2d").getImageData(0, 0, 320, 200).data; const s = new Set(); for (let i = 0; i < d.length; i += 4 * 7) s.add(d[i] + "," + d[i + 1] + "," + d[i + 2]); return s.size; });
check("3D view draws the model", drawn > 20, `(${drawn} colours)`);
// reports
await page.click("#b-report");
const [html] = await Promise.all([page.waitForEvent("download"), page.click("#rp-html")]);
check("HTML report", (await html.suggestedFilename()).endsWith(".html"));
const [pptx] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.click("#rp-pptx")]);
check("PowerPoint report", (await pptx.suggestedFilename()).endsWith(".pptx"));
check("no script errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await browser.close();
console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
