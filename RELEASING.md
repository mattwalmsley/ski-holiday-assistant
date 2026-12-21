# Releasing

How to build the extension zip, publish a release, and (optionally) send it to the Chrome Web Store automatically.

## Day to day: the local dev loop

You don't need a zip to try changes. Build into `dist/` and load that folder once:

1. `npm install` (first time, or after pulling new dependencies).
2. `npm run watch`: builds `dist/` and rebuilds every time you save a file. Leave it running. Ctrl+C stops it.
   (`npm run build` does a single build instead.)
3. First time only: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick the `dist/` folder.
4. After each change: press the **Reload** ↻ icon on the extension card, then reopen the side panel.
   Reload, don't remove: removing the extension wipes its settings, including your API key.

Before you commit or open a PR, run `npm run check` (typecheck, tests and build).

## Build the release zip on your own machine

    npm run package

This runs `npm run check`, then writes two files into `release/` (git ignores that folder):

| File | Use it for |
|---|---|
| `ski-holiday-assistant-<version>.zip` | **Chrome Web Store upload.** The manifest's `key` is removed, as the store requires. |
| `ski-holiday-assistant-<version>-unpacked.zip` | Sharing a build for **Load unpacked** (unzip, then load the folder). Keeps the `key`, so it gets the same extension ID as your dev build. |

Both contain only the built files from `dist/`: no source, no source maps. Packaging stops with an error if `dist/`
contains anything that must never ship (`.pem`, `.env`, `.zip`, `.crx`, debug reports), or if the version in
`static/manifest.json`, `package.json` and `package-lock.json` don't all match.

## Make a release (GitHub does the building)

1. Bump the version in `static/manifest.json` **and** `package.json`, then run `npm install` so
   `package-lock.json` matches. The store only accepts a version higher than the one it already has.
2. Merge the change into the branch you release from.
3. Tag that commit with the same version, with a `v` in front, and push the tag:

       git checkout fix/sunweb-card-sampling && git pull
       git tag v0.6.3
       git push origin v0.6.3

   (Or on github.com: **Releases** → **Draft a new release** → type `v0.6.3` in "Choose a tag" → *Create new tag on
   publish* → pick the branch → **Publish release**. That pushes the tag for you.)
4. The **Release** workflow (Actions tab) then runs the checks, builds both zips, attaches them to the GitHub Release
   `v0.6.3`, keeps them as a workflow artifact, and, if you've done the one-time setup below, uploads the store zip to the
   Chrome Web Store and submits it for review.

If the tag doesn't match the manifest version, the workflow fails before releasing anything. Delete the tag
(`git push origin :refs/tags/v0.6.3` and `git tag -d v0.6.3`), fix the version, and tag again.

**Run it by hand instead:** Actions → **Release** → **Run workflow**, choose the branch, then:
- *Also create a GitHub Release*: tick to publish `v<manifest version>` from that branch (leave unticked to just get the zips as an artifact).
- *Chrome Web Store*: `skip`, `upload` (new version waits as a draft in the dashboard), or `publish` (upload and submit for review).

## Chrome Web Store auto-publish: one-time setup

Until this is done, the store step prints "Store publish skipped" and the release still succeeds. You can always
upload `ski-holiday-assistant-<version>.zip` by hand in the dashboard instead.

**Before you start:** the extension must already exist in the store. The API can only update an item, not create one,
so the **first** submission is manual: in the [developer dashboard](https://chrome.google.com/webstore/devconsole)
click **New item**, upload the **store** zip (`ski-holiday-assistant-<version>.zip` from `npm run package` or a GitHub
Release), and fill in the listing, privacy tab and distribution (see [docs/chrome-store.md](docs/chrome-store.md)).
Submit it once by hand.

> **"key field is not allowed in manifest"** means you uploaded a zip whose `manifest.json` still has the dev `key`:
> the `-unpacked.zip`, a zip of your `dist/` folder, or an older hand-made zip (0.6.1 and earlier all have it).
> Upload the store zip instead; `npm run package` removes the `key` from it. The store then gives the item its own ID.

Then, about 15 minutes of clicking:

### 1. Create a Google Cloud project and turn on the API
1. Open <https://console.cloud.google.com/> signed in with the Google account that owns the store listing.
2. Project picker (top bar) → **New project** → name it `ski-holiday-assistant` → **Create**, and select it. (Done for this repo: project ID `ski-holiday-assistant`.)
3. Search the top bar for **Chrome Web Store API** → open it → **Enable**.

### 2. Create a service account (a robot login for GitHub)
1. Search for **Service accounts** (under IAM & Admin) → **Create service account**.
2. Name: `release-bot` → **Create and continue**. Skip the "grant access" steps (no roles needed) → **Done**.
3. Copy its email address. For this repo it is `release-bot@ski-holiday-assistant.iam.gserviceaccount.com`
   (an address, not a secret; the key file in the next step is the secret).
4. Click the service account → **Keys** tab → **Add key** → **Create new key** → **JSON** → **Create**.
   A `.json` file downloads. Treat it like a password: don't email it, don't commit it, and delete it after step 4.
   (If your Google Cloud organisation blocks key creation, the policy is called
   `iam.disableServiceAccountKeyCreation`; a personal Google account normally doesn't have it.)

### 3. Let that service account manage your store items
1. In the [developer dashboard](https://chrome.google.com/webstore/devconsole), open **Settings** in the left menu
   (under *Publisher*; Google's docs call this the Account section).
2. In the service account section, paste `release-bot@ski-holiday-assistant.iam.gserviceaccount.com` and save. Only one service account can be added per publisher.
3. Note your **Publisher ID**: in the dashboard's publisher **Settings** (if you belong to several publishers, switch to the right one first).
4. Open your extension's item and note its **Item ID** (32 lowercase letters, shown on the item's **Package** tab and in
   the store URL). This is the store's ID, not the dev ID `ijoejmaaiijapjbjmdplijgpjkahonlf`.

### 4. Add three repository secrets on GitHub
Repository → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**, three times:

| Name | Value |
|---|---|
| `CWS_SERVICE_ACCOUNT_JSON` | The whole contents of the downloaded `.json` file (open it in a text editor, copy everything including `{ }`). |
| `CWS_PUBLISHER_ID` | The Publisher ID from step 3.3. |
| `CWS_EXTENSION_ID` | The Item ID from step 3.4. |

Then delete the `.json` file from your Downloads. GitHub keeps secrets encrypted, hides them in logs, and doesn't
pass them to workflows triggered from forks.

### 5. Try it
Actions → **Release** → **Run workflow** → Chrome Web Store: `upload`. If the step is green, the dashboard shows the
new version as a draft; submit it there, or next time use `publish` or push a tag. Make sure the version is higher than
the store's current one first, or the upload is rejected.

### Good to know
- "Submit for review" isn't "live". Google reviews every version (hours to a few days); it then goes live with the
  visibility (public, unlisted, testers) set in the dashboard. If you change visibility in the dashboard, publish once
  by hand before the API can publish again.
- The store item has its **own** extension ID, different from your unpacked dev build, so settings don't carry over
  between the two (see [docs/chrome-store.md §5](docs/chrome-store.md#5-manifest-key-and-extension-id)).
- To revoke access: delete the key on the service account's **Keys** tab, or remove the service account in the dashboard.
- Errors from the store appear in the failed step's log, e.g. HTTP 403 (service account not added in the dashboard,
  or wrong publisher ID), 404 (wrong item ID), or a message about the version (bump it).

## What runs where

| Command / file | What it does |
|---|---|
| `npm run watch` / `npm run build` | Build `dist/` (watch: on every save). |
| `npm run check` | Typecheck, tests, build. |
| `npm run package` | `check`, then `scripts/release/package.mjs` writes the two zips into `release/`. |
| `npm run publish:store -- release/<store zip>` | Upload + submit from your machine, if the three `CWS_*` variables are set in your shell. Add `--upload-only` for a draft. |
| `.github/workflows/release.yml` | The Release workflow described above. |
| `scripts/release/cws.mjs` | Chrome Web Store API v2 client (service account login, upload, status, publish). |
