import { context, build } from "esbuild";
import { cpSync, mkdirSync, rmSync, watch as watchDir } from "node:fs";

// `node build.mjs` builds dist/ once. `node build.mjs --watch` (npm run watch) rebuilds on every save;
// press Reload on the extension card in chrome://extensions to pick up the change.
const watching = process.argv.includes("--watch");

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });

const common = { bundle: true, format: "iife", target: "chrome120", sourcemap: false, logLevel: "info" };
const options = [
  { ...common, entryPoints: { background: "src/background/background.ts" }, outdir: "dist" },
  { ...common, entryPoints: { content: "src/content/content.ts" }, outdir: "dist" },
  { ...common, entryPoints: { sidepanel: "src/sidepanel/sidepanel.ts" }, outdir: "dist" },
  { ...common, entryPoints: { options: "src/options/options.ts" }, outdir: "dist" },
];

const copyStatic = () => {
  cpSync("static", "dist", { recursive: true });
  cpSync("node_modules/leaflet/dist/leaflet.css", "dist/leaflet.css");
  cpSync("node_modules/world-atlas/countries-50m.json", "dist/countries-50m.json");
  cpSync("assets/places.json", "dist/places.json");
};

if (watching) {
  copyStatic();
  const contexts = await Promise.all(options.map((o) => context(o)));
  await Promise.all(contexts.map((c) => c.watch()));
  let pending;
  for (const dir of ["static", "assets"]) {
    watchDir(dir, { recursive: true }, () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        copyStatic();
        console.log(`[watch] copied ${dir}/ changes into dist/`);
      }, 100);
    });
  }
  console.log("[watch] Watching src/, static/ and assets/. Press Reload on the extension card after a change. Ctrl+C to stop.");
} else {
  await Promise.all(options.map((o) => build(o)));
  copyStatic();
}
