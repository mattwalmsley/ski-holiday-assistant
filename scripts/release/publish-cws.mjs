// Uploads the store zip to the Chrome Web Store and submits it for review.
// Needs three environment variables (GitHub repository secrets in CI, see RELEASING.md):
//   CWS_SERVICE_ACCOUNT_JSON  the service account's JSON key file contents
//   CWS_PUBLISHER_ID          developer dashboard -> Account (publisher ID)
//   CWS_EXTENSION_ID          the store item's 32-letter ID
// If any is missing it prints a notice and exits 0, so releases work before the store is set up.
// Usage: node scripts/release/publish-cws.mjs <store zip> [--upload-only] [--staged]
import { readFileSync } from "node:fs";
import { ChromeWebStoreClient, parseServiceAccount } from "./cws.mjs";

const zipPath = process.argv[2];
if (!zipPath || zipPath.startsWith("--")) {
  console.error("Usage: node scripts/release/publish-cws.mjs <store zip> [--upload-only] [--staged]");
  process.exit(1);
}
const uploadOnly = process.argv.includes("--upload-only");
const staged = process.argv.includes("--staged");

const { CWS_SERVICE_ACCOUNT_JSON: saJson, CWS_PUBLISHER_ID: publisherId, CWS_EXTENSION_ID: extensionId } = process.env;
const missing = Object.entries({ CWS_SERVICE_ACCOUNT_JSON: saJson, CWS_PUBLISHER_ID: publisherId, CWS_EXTENSION_ID: extensionId })
  .filter(([, value]) => !value)
  .map(([name]) => name);
if (missing.length > 0) {
  const msg = `Chrome Web Store publishing skipped: secret(s) not set: ${missing.join(", ")}. See RELEASING.md.`;
  console.log(process.env.GITHUB_ACTIONS ? `::notice title=Store publish skipped::${msg}` : msg);
  process.exit(0);
}

try {
  const client = new ChromeWebStoreClient({ fetch, publisherId: publisherId ?? "", extensionId: extensionId ?? "" });
  await client.authenticate(parseServiceAccount(saJson ?? ""));
  const upload = await client.upload(new Uint8Array(readFileSync(zipPath)));
  console.log(`✔ Uploaded ${zipPath} to the Chrome Web Store (version ${upload.crxVersion ?? "?"}).`);
  if (uploadOnly) {
    console.log("Upload only: the new version is a draft. Submit it from the developer dashboard when ready.");
  } else {
    const result = await client.publish({ staged });
    console.log(`✔ Submitted for review (state ${result.state ?? "unknown"}).`);
    if (result.warningInfo) console.log(`Warnings: ${JSON.stringify(result.warningInfo)}`);
  }
} catch (error) {
  const msg = error instanceof Error ? error.message : String(error);
  console.error(process.env.GITHUB_ACTIONS ? `::error title=Store publish failed::${msg}` : `✖ ${msg}`);
  process.exit(1);
}
