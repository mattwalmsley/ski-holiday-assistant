// Packages dist/ into release zips. Run through `npm run package`, which runs `npm run check` (typecheck, tests,
// build) first. Writes:
//   release/ski-holiday-assistant-<version>.zip           Chrome Web Store upload (manifest without `key`)
//   release/ski-holiday-assistant-<version>-unpacked.zip  for Load unpacked (keeps `key`, so the dev extension ID)
// Fails if package.json, package-lock.json, static/manifest.json or a release tag disagree on the version.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { collectPackage, makeZip, versionProblems, zipName } from "./lib.mjs";

/** @param {string} path */
const readVersion = (path) => {
  /** @type {{ version?: unknown }} */
  const json = JSON.parse(readFileSync(path, "utf8"));
  return typeof json.version === "string" ? json.version : "(missing)";
};

/** The tag being released: `--tag v1.2.3`, or the pushed tag when running in GitHub Actions. */
const releaseTag = () => {
  const i = process.argv.indexOf("--tag");
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  if (process.env.GITHUB_REF_TYPE === "tag" && process.env.GITHUB_REF_NAME) return process.env.GITHUB_REF_NAME;
  return undefined;
};

const problems = versionProblems({
  packageJson: readVersion("package.json"),
  packageLock: existsSync("package-lock.json") ? readVersion("package-lock.json") : undefined,
  manifest: readVersion("static/manifest.json"),
  tag: releaseTag(),
});
if (problems.length > 0) {
  for (const p of problems) console.error(`✖ ${p}`);
  process.exit(1);
}

const pkg = collectPackage("dist");
const version = pkg.manifest.version;
if (version !== readVersion("static/manifest.json")) {
  console.error("✖ dist/manifest.json is out of date; run npm run build (npm run package does this for you).");
  process.exit(1);
}

const outDir = "release";
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const storeZip = join(outDir, zipName(version, "store"));
const unpackedZip = join(outDir, zipName(version, "unpacked"));
writeFileSync(storeZip, makeZip(pkg.store));
writeFileSync(unpackedZip, makeZip(pkg.unpacked));

const kb = (/** @type {string} */ p) => `${Math.round(readFileSync(p).length / 1024)} KB`;
console.log(`\n✔ Packaged version ${version} (${pkg.store.size} files)`);
console.log(`  Chrome Web Store upload: ${storeZip} (${kb(storeZip)})`);
console.log(`  Load-unpacked build:     ${unpackedZip} (${kb(unpackedZip)})`);
if (pkg.ignored.length > 0) console.log(`  Left out: ${pkg.ignored.join(", ")}`);

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `version=${version}\nstore_zip=${storeZip}\nunpacked_zip=${unpackedZip}\n`,
  );
}
