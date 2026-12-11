import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });

const common = { bundle: true, format: "iife", target: "chrome120", sourcemap: false, logLevel: "info" };

await Promise.all([
  build({ ...common, entryPoints: { background: "src/background/background.ts" }, outdir: "dist" }),
  build({ ...common, entryPoints: { content: "src/content/content.ts" }, outdir: "dist" }),
  build({ ...common, entryPoints: { sidepanel: "src/sidepanel/sidepanel.ts" }, outdir: "dist" }),
  build({ ...common, entryPoints: { options: "src/options/options.ts" }, outdir: "dist" }),
]);

cpSync("static", "dist", { recursive: true });
cpSync("node_modules/leaflet/dist/leaflet.css", "dist/leaflet.css");
cpSync("node_modules/world-atlas/countries-50m.json", "dist/countries-50m.json");
cpSync("assets/places.json", "dist/places.json");
