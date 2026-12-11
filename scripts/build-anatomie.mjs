// Rebuilds the trailer animation (design/anatomy-remorque) and publishes it under public/anatomie/.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "design", "anatomy-remorque");
execFileSync(process.execPath, [path.join(SRC, "assemble.mjs")], { stdio: "inherit", cwd: SRC });
const out = path.join(ROOT, "public", "anatomie");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ["remorque.html", "boite.html", "remorque.js", "remorque.css"]) cpSync(path.join(SRC, "dist", f), path.join(out, f));
console.log("public/anatomie/ updated");
