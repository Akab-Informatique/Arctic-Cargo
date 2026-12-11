// Builds both sizes, then writes remorque.html (standalone) and dist/ (html + js + css, CSP friendly).
// node assemble.mjs [--audit] [--dark]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT_ROOT = "C:/Users/AlexandreBrienAKABIn/.claude/skills/anatomy";
const kit = (p) => import(pathToFileURL(join(KIT_ROOT, p)).href);
const k = await kit("kit/iso-kit.mjs");
const { kitScript } = await kit("scripts/inline-kit.mjs");
const THEME = process.argv.includes("--dark") ? "dark" : "light";
const flags = process.argv.slice(2).filter((a) => a === "--audit" || a === "--dark");
for (const size of [10, 20]) {
  execFileSync(process.execPath, [join(HERE, "build.mjs"), `--size=${size}`, ...flags], { stdio: "inherit", cwd: HERE });
  execFileSync(process.execPath, [join(HERE, "build.mjs"), `--size=${size}`, "--kind=box", ...flags], { stdio: "inherit", cwd: HERE });
}
const frag = Object.fromEntries([10, 20].map((n) => [n, JSON.parse(readFileSync(join(HERE, `.frag-${n}.json`), "utf8"))]));
const fragBox = Object.fromEntries([10, 20].map((n) => [n, JSON.parse(readFileSync(join(HERE, `.frag-box${n}.json`), "utf8"))]));
const TEXT = JSON.parse(readFileSync(join(HERE, "text.json"), "utf8"));
const fr = TEXT.fr;
const CSS = readFileSync(join(HERE, "remorque.css"), "utf8");
const doorsScript = readFileSync(join(HERE, "doors.mjs"), "utf8").replace(/^export /gm, "");
const DATA = { text: TEXT, sizes: { 10: frag[10].data, 20: frag[20].data }, box: { 10: fragBox[10].data, 20: fragBox[20].data } };
const LIVE = readFileSync(join(HERE, "live.js"), "utf8").replace("__DATA__", JSON.stringify(DATA));
const controls = (box) => `<div class="rm-ctl" role="group" aria-label="Commandes">
  <span class="rm-seg"${box ? ' hidden' : ""} role="group" aria-label="Source"><button type="button" data-act="srcgen" aria-pressed="true"><span data-t="srcgen">${fr.srcgen}</span></button><button type="button" data-act="srcbld" aria-pressed="false"><span data-t="srcbld">${fr.srcbld}</span></button></span>
  <button type="button" data-act="power" aria-pressed="false"><i class="rm-dot"></i><span data-t="power">${fr.power}</span></button>
  <button type="button" data-act="doors" aria-pressed="false"><span data-t="doors">${fr.doors}</span></button>
  <span class="rm-seg rm-modes" role="group" aria-label="Mode"><button type="button" data-act="mfrozen" aria-pressed="false"><span data-t="mFrozen">${fr.mFrozen}</span></button><button type="button" data-act="mchilled" aria-pressed="true"><span data-t="mChilled">${fr.mChilled}</span></button><button type="button" data-act="mheat" aria-pressed="false"><span data-t="mHeat">${fr.mHeat}</span></button></span>
  <button type="button" data-act="lang" lang="en">EN</button>
</div>`;
const figure = (n, box = false) =>
  `<section class="rm-fig" data-fig="${n}">` +
  k.plateHtml({
    fig: "Fig 1",
    title: box ? fr.titleBox : fr.title,
    hint: box ? fr.hintBox : fr.hint,
    readout: box ? fr.readoutOffBox : fr.readoutOff,
    keys: fr.keys.map(([mark, label]) => ({ mark, label })),
    caption: box ? fr.captionBox.replace("{size}", n === 20 ? "7' × 20'" : "7' × 10'") : fr.caption.replace("{size}", n === 20 ? "7' × 20'" : "7' × 10'").replace("{weight}", n === 20 ? "" : fr.weight10),
    body: `<div class="iso-stage rm-stage" tabindex="0" role="group" aria-label="${box ? fr.ariaBox : fr.aria}">${(box ? fragBox : frag)[n].svg}<span class="rm-sr" role="status" aria-live="polite" data-status></span></div>\n<p class="rm-note">${fr.doorNote}</p>\n${controls(box)}`,
  }) +
  `</section>`;
const body = figure(10) + figure(20);
const fix = (html) => html.replace('<html lang="en">', '<html lang="fr">');
const title = "Arctic Cargo · Chambre froide mobile";
const JS = kitScript() + "\n" + doorsScript + "\n" + LIVE;

// standalone page: everything inline
const inline = k.pageHtml({ title, theme: THEME, body: `<style>${CSS}</style>` + body, script: JS, width: 980 });
writeFileSync(join(HERE, "remorque.html"), fix(inline));

// dist: no inline script or style, so it runs under script-src 'self'; style-src 'self'
const shell = k.pageHtml({ title, theme: THEME, body, script: "", width: 980 });
const css = shell.match(/<style>([\s\S]*?)<\/style>/)[1] + "\n" + CSS;
const dist = fix(shell)
  .replace(/<style>[\s\S]*?<\/style>/, '<link rel="stylesheet" href="remorque.css">')
  .replace("</body>", '<script type="module" src="remorque.js"></script></body>');
mkdirSync(join(HERE, "dist"), { recursive: true });
writeFileSync(join(HERE, "dist", "remorque.html"), dist);
writeFileSync(join(HERE, "dist", "remorque.css"), css);
writeFileSync(join(HERE, "dist", "remorque.js"), JS);
// box page: same script and stylesheet, the figures are the ground boxes
const bodyBox = figure(10, true) + figure(20, true);
const shellBox = k.pageHtml({ title: "Arctic Cargo · Boîte réfrigérée", theme: THEME, body: bodyBox, script: "", width: 980 });
const distBox = fix(shellBox)
  .replace(/<style>[\s\S]*?<\/style>/, '<link rel="stylesheet" href="remorque.css">')
  .replace('<body class="iso"', '<body class="iso" data-kind="box"')
  .replace("</body>", '<script type="module" src="remorque.js"></script></body>');
writeFileSync(join(HERE, "dist", "boite.html"), distBox);
console.log("wrote remorque.html and dist/{remorque.html,remorque.css,remorque.js}", `${(JS.length / 1024).toFixed(0)} KB js`);
