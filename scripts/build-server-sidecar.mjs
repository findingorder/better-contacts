// Bundles the Express server into one Node single-executable application that Tauri ships as a sidecar.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = path.join(root, "src-tauri", "target", "sidecar");
const bundle = path.join(work, "server.cjs");

function targetTriple() {
  try {
    return execFileSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" }).trim();
  } catch {
    const arch = { x64: "x86_64", arm64: "aarch64" }[process.arch];
    if (process.platform !== "linux" || !arch) throw new Error("Install Rust to build the sidecar on this platform.");
    return `${arch}-unknown-linux-gnu`;
  }
}

mkdirSync(work, { recursive: true });
await build({
  entryPoints: [path.join(root, "server", "src", "index.ts")],
  outfile: bundle,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["vite"],
  // Source modules locate files from import.meta.url; in a CommonJS bundle that comes from the bundle's own path.
  define: { "import.meta.url": "__bundleUrl" },
  banner: { js: 'const __bundleUrl = require("node:url").pathToFileURL(__filename).href;' },
  logLevel: "warning",
});

const binaries = path.join(root, "src-tauri", "binaries");
mkdirSync(binaries, { recursive: true });
const output = path.join(binaries, `better-contacts-server-${targetTriple()}`);
const seaConfig = path.join(work, "sea-config.json");
writeFileSync(seaConfig, JSON.stringify({ main: bundle, output, disableExperimentalSEAWarning: true }, null, 2));
execFileSync(process.execPath, ["--build-sea", seaConfig], { stdio: "inherit" });
console.log(`Built ${path.relative(root, output)}`);
