// Pure helpers for packaging the extension. No side effects at import time, so tests can use them directly.
// Type-checked through JSDoc (tsconfig includes scripts/release with checkJs).
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { zipSync } from "fflate";

export const PACKAGE_NAME = "ski-holiday-assistant";

/** Files that must never ship. Finding one in dist/ aborts packaging instead of silently dropping it. */
const FORBIDDEN = [/\.pem$/i, /(^|\/)\.env(\..*)?$/i, /\.crx$/i, /\.zip$/i, /(^|\/)ski-assistant-debug[^/]*\.json$/i];

/** Build or OS leftovers that are dropped quietly. */
const IGNORED = [/\.map$/i, /(^|\/)\.DS_Store$/, /(^|\/)Thumbs\.db$/i, /(^|\/)desktop\.ini$/i];

/**
 * @typedef {{ version: string, key?: string, [field: string]: unknown }} Manifest
 * @typedef {{ packageJson: string, packageLock: string | undefined, manifest: string, tag: string | undefined }} VersionSources
 */

/**
 * Checks that every place a version lives agrees, and that a release tag (if any) matches.
 * @param {VersionSources} v
 * @returns {string[]} human-readable problems; empty when everything matches
 */
export function versionProblems(v) {
  /** @type {string[]} */
  const problems = [];
  if (!isChromeVersion(v.manifest)) {
    problems.push(
      `static/manifest.json version "${v.manifest}" is not a valid Chrome version (1 to 4 dot-separated numbers from 0 to 65535, no leading zeros, not all zero).`,
    );
  }
  if (v.packageJson !== v.manifest) {
    problems.push(`package.json version ${v.packageJson} differs from static/manifest.json version ${v.manifest}.`);
  }
  if (v.packageLock !== undefined && v.packageLock !== v.manifest) {
    problems.push(`package-lock.json version ${v.packageLock} differs from static/manifest.json version ${v.manifest} (run npm install).`);
  }
  if (v.tag !== undefined && v.tag !== `v${v.manifest}`) {
    problems.push(`Release tag ${v.tag} does not match the manifest version; expected tag v${v.manifest}.`);
  }
  return problems;
}

/**
 * Chrome's rules for manifest `version`: 1-4 parts, each 0..65535 without leading zeros, and not all zero.
 * @param {string} version
 */
export function isChromeVersion(version) {
  const parts = version.split(".");
  if (parts.length < 1 || parts.length > 4) return false;
  if (!parts.every((p) => /^(0|[1-9]\d{0,4})$/.test(p) && Number(p) <= 65535)) return false;
  return parts.some((p) => p !== "0");
}

/**
 * The manifest as the Chrome Web Store wants it: without the dev-only `key` (the store assigns its own).
 * @param {Manifest} manifest
 * @returns {Manifest}
 */
export function storeManifest(manifest) {
  const copy = { ...manifest };
  delete copy.key;
  return copy;
}

/**
 * @param {string} version
 * @param {"store" | "unpacked"} variant
 */
export function zipName(version, variant) {
  return variant === "store" ? `${PACKAGE_NAME}-${version}.zip` : `${PACKAGE_NAME}-${version}-unpacked.zip`;
}

/**
 * Decides what happens to a file found in dist/.
 * @param {string} path forward-slash path relative to dist/
 * @returns {"include" | "ignore" | "forbidden"}
 */
export function classify(path) {
  if (FORBIDDEN.some((re) => re.test(path))) return "forbidden";
  if (IGNORED.some((re) => re.test(path))) return "ignore";
  return "include";
}

/**
 * Lists every file under dir as sorted forward-slash relative paths. Symlinks are rejected, not followed.
 * @param {string} dir
 * @returns {string[]}
 */
export function listFiles(dir) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} current */
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) {
        throw new Error(`Refusing to package: ${relative(dir, full)} is a symbolic link; dist/ must contain real files only.`);
      }
      if (stat.isDirectory()) walk(full);
      else out.push(relative(dir, full).split(sep).join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * Builds a deterministic zip (sorted entries, fixed timestamps) so the same dist/ gives the same bytes.
 * @param {Map<string, Uint8Array>} files forward-slash path -> contents
 * @returns {Uint8Array}
 */
export function makeZip(files) {
  /** @type {Record<string, [Uint8Array, { mtime: Date }]>} */
  const entries = {};
  const mtime = new Date(Date.UTC(2020, 0, 1));
  for (const path of [...files.keys()].sort()) {
    const data = files.get(path);
    if (data) entries[path] = [data, { mtime }];
  }
  return zipSync(entries, { level: 9 });
}

/**
 * Reads dist/ and returns the store and unpacked file sets, or throws if something forbidden is present.
 * @param {string} distDir
 * @returns {{ store: Map<string, Uint8Array>, unpacked: Map<string, Uint8Array>, manifest: Manifest, ignored: string[] }}
 */
export function collectPackage(distDir) {
  const paths = listFiles(distDir);
  const forbidden = paths.filter((p) => classify(p) === "forbidden");
  if (forbidden.length > 0) {
    throw new Error(`Refusing to package: these files must never ship: ${forbidden.join(", ")}`);
  }
  if (!paths.includes("manifest.json")) {
    throw new Error(`${distDir}/manifest.json is missing; run npm run build first.`);
  }
  const ignored = paths.filter((p) => classify(p) === "ignore");
  /** @type {Map<string, Uint8Array>} */
  const unpacked = new Map();
  for (const p of paths) {
    if (classify(p) === "include") unpacked.set(p, new Uint8Array(readFileSync(join(distDir, p))));
  }
  /** @type {Manifest} */
  const manifest = JSON.parse(readFileSync(join(distDir, "manifest.json"), "utf8"));
  const store = new Map(unpacked);
  store.set("manifest.json", new TextEncoder().encode(`${JSON.stringify(storeManifest(manifest), null, 2)}\n`));
  return { store, unpacked, manifest, ignored };
}
