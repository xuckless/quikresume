// Renders the Chrome Web Store images into store/assets from the production build (run `npm run build` first):
//   node store/render.mjs          (from extension/; needs Google Chrome)
// Screenshots show the real side panel (.output/chrome-mv3) with a stubbed chrome API and fictional data
// (store/scenes/data.js) next to a mocked page. Output: 1280x800 screenshots, 440x280 and 1400x560 promo tiles.

import { createServer } from "node:http";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const BUILD = join(ROOT, ".output/chrome-mv3");
const SCENES = join(ROOT, "store/scenes");
const FONTS = join(ROOT, "../public/typst/fonts");
const OUT = join(ROOT, "store/assets");
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

if (!existsSync(join(BUILD, "sidepanel.html"))) throw new Error("No build: run `npm run build` first.");
mkdirSync(OUT, { recursive: true });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf" };
// The built panel with the stub injected ahead of its module script (classic scripts run first).
const panel = readFileSync(join(BUILD, "sidepanel.html"), "utf8").replace("<head>", '<head><script src="/data.js"></script><script src="/stub.js"></script>');

const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
    if (path === "/panel.html") return res.writeHead(200, { "content-type": "text/html" }).end(panel);
    const file = path.startsWith("/fonts/") ? join(FONTS, path.slice(7))
        : existsSync(join(SCENES, path)) && path !== "/" ? join(SCENES, path)
        : join(BUILD, path);
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const shots = [
    ...["match", "tailor", "autofill", "save", "linkedin"].map((s, i) => ({ url: `/scene.html?s=${s}`, file: `screenshot-${i + 1}-${s}.png`, w: 1280, h: 800 })),
    { url: "/promo.html?t=small", file: "promo-small-440x280.png", w: 440, h: 280 },
    { url: "/promo.html?t=marquee", file: "promo-marquee-1400x560.png", w: 1400, h: 560 },
];

const profile = mkdtempSync(join(tmpdir(), "qr-shots-"));
try {
    for (const s of shots) {
        const out = join(OUT, s.file);
        // Async: the server above runs in this process, so a sync spawn would deadlock it.
        await promisify(execFile)(CHROME, [
            "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--force-color-profile=srgb",
            "--blink-settings=preferredColorScheme=1", // light
            `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
            `--window-size=${s.w},${s.h}`, "--virtual-time-budget=4000", `--screenshot=${out}`, base + s.url,
        ], { timeout: 60_000 });
        // The store wants 24-bit PNGs (no alpha): round-trip through JPEG at max quality, then back to PNG.
        const tmp = out.replace(/\.png$/, ".tmp.jpg");
        execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "100", out, "--out", tmp], { stdio: "ignore" });
        execFileSync("sips", ["-s", "format", "png", tmp, "--out", out], { stdio: "ignore" });
        execFileSync("rm", [tmp]);
        console.log("✓", s.file);
    }
} finally {
    server.close();
    rmSync(profile, { recursive: true, force: true });
}
