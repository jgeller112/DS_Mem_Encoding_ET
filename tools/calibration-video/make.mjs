// Renders videos/calibration_instructions.mp4 from script.json (narration) + scenes.html (animation).
// macOS only: uses the built-in `say` voice, Chrome (via puppeteer-core) and AVFoundation (Swift).
//
//   cd tools/calibration-video && npm install && node make.mjs
//   node make.mjs --voice "Ava (Premium)"     # any voice listed by: say -v '?'
//   node make.mjs --voice system              # the System Settings voice (e.g. a Siri voice)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, "script.json"), "utf8"));
const vi = process.argv.indexOf("--voice");
if (vi > 0) cfg.voice = process.argv[vi + 1];
const work = path.join(here, "build");
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, "frames"), { recursive: true });

// ---- 1. narration: one clip per line, measure each
const LEAD = 0.6, GAP = 0.45, TAIL = 0.9, MIN_ANIMALS = 13; // seconds
const duration = (f) => parseFloat(/estimated duration: ([\d.]+)/.exec(execFileSync("afinfo", [f]).toString())[1]);
let t = 0, n = 0;
const audioPlan = [];
const timing = { scenes: [] };
for (const sc of cfg.scenes) {
  const scene = { id: sc.id, start: t, lines: [] };
  t += LEAD;
  for (const text of sc.lines) {
    const f = path.join(work, `line${String(n++).padStart(2, "0")}.aiff`);
    // "system" = no -v: uses the voice chosen in System Settings › Accessibility › Spoken Content
    // (the only way to reach Siri voices, which `say -v` does not list).
    const vArgs = cfg.voice === "system" ? [] : ["-v", cfg.voice];
    execFileSync("say", [...vArgs, "-r", String(cfg.rate), "-o", f, text]);
    const d = duration(f);
    scene.lines.push({ start: t, end: t + d, text });
    audioPlan.push({ file: f, start: t });
    t += d + GAP;
  }
  t += TAIL - GAP;
  if (sc.id === "animals") t = Math.max(t, scene.start + MIN_ANIMALS); // time for several animals
  scene.end = t;
  timing.scenes.push(scene);
}
fs.writeFileSync(path.join(work, "audio.json"), JSON.stringify(audioPlan));
fs.writeFileSync(path.join(work, "timing.json"), JSON.stringify(timing, null, 1));
console.log(`voice ${cfg.voice}: ${n} lines, ${t.toFixed(1)} s`);

// ---- 2. frames
const chrome = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await puppeteer.launch({ executablePath: chrome, headless: "new" });
const page = await browser.newPage();
await page.setViewport({ width: cfg.width, height: cfg.height });
await page.goto("file://" + path.join(here, "scenes.html"));
await page.evaluate((T) => (window.TIMING = T), timing);
const nFrames = Math.ceil(t * cfg.fps);
for (let i = 0; i < nFrames; i++) {
  await page.evaluate((s) => window.render(s), i / cfg.fps);
  await page.screenshot({ path: path.join(work, "frames", `f${String(i).padStart(5, "0")}.jpg`), type: "jpeg", quality: 90 });
  if (i % 250 === 0) console.log(`frame ${i}/${nFrames}`);
}
await browser.close();

// ---- 3. mux
const bin = path.join(work, "mux");
execFileSync("swiftc", ["-O", "-suppress-warnings", path.join(here, "mux.swift"), "-o", bin]);
const out = path.resolve(here, cfg.output);
console.log(
  execFileSync(bin, [path.join(work, "frames"), String(cfg.fps), String(cfg.width), String(cfg.height), path.join(work, "audio.json"), out]).toString(),
);
