// Starts the API (node --watch) and the Vite dev server together; Ctrl+C stops both.
import { spawn } from "node:child_process";

// PORT from the environment (e.g. a preview tool) is the web port; the API keeps its own port.
const apiPort = process.env.API_PORT || "3001";
const webPort = process.env.WEB_PORT || process.env.PORT || "5173";

const procs = [
  ["api", "\x1b[33m", "npm run dev:api", { PORT: apiPort }],
  ["web", "\x1b[36m", "npm run dev:web", { API_PORT: apiPort, WEB_PORT: webPort }],
].map(([name, color, cmd, extraEnv]) => {
  const p = spawn(cmd, { shell: true, stdio: ["inherit", "pipe", "pipe"], env: { ...process.env, ...extraEnv } });
  const prefix = `${color}[${name}]\x1b[0m `;
  const pipe = (stream, out) =>
    stream.on("data", (d) => out.write(String(d).replace(/^(?=.)/gm, prefix)));
  pipe(p.stdout, process.stdout);
  pipe(p.stderr, process.stderr);
  p.on("exit", (code) => {
    console.log(`${prefix}exited (${code})`);
    stopAll(code ?? 0);
  });
  return p;
});

let stopping = false;
function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (p.exitCode === null) p.kill();
  setTimeout(() => process.exit(code), 300);
}
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
