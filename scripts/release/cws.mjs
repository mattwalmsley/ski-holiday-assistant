// Minimal Chrome Web Store API v2 client (upload a zip, wait for processing, submit for review).
// Auth is a Google Cloud service account (JSON key) linked to the publisher in the developer dashboard.
// fetch and the clock are injected so tests run without the network. Never log the key or the access token.
import { createSign } from "node:crypto";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/chromewebstore";
const API = "https://chromewebstore.googleapis.com";

/**
 * @typedef {{ client_email: string, private_key: string }} ServiceAccount
 * @typedef {(url: string, init?: { method?: string, headers?: Record<string, string>, body?: string | Uint8Array<ArrayBuffer> }) => Promise<{ ok: boolean, status: number, text(): Promise<string> }>} Fetch
 * @typedef {{ uploadState?: string, crxVersion?: string, itemId?: string }} UploadResult
 * @typedef {{ state?: string, itemId?: string, warningInfo?: unknown }} PublishResult
 */

/**
 * Parses the service-account JSON from a secret, with an error that never echoes the secret.
 * @param {string} raw
 * @returns {ServiceAccount}
 */
export function parseServiceAccount(raw) {
  /** @type {unknown} */
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error("CWS_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the whole downloaded key file, including the braces.");
  }
  if (typeof json !== "object" || json === null) throw new Error("CWS_SERVICE_ACCOUNT_JSON must be a JSON object.");
  const email = "client_email" in json ? json.client_email : undefined;
  const key = "private_key" in json ? json.private_key : undefined;
  if (typeof email !== "string" || typeof key !== "string") {
    throw new Error("CWS_SERVICE_ACCOUNT_JSON has no client_email/private_key. Use a service account key of type JSON.");
  }
  return { client_email: email, private_key: key };
}

/** @param {string | Buffer} s */
const b64url = (s) => Buffer.from(s).toString("base64url");

/**
 * Signed JWT assertion for Google's token endpoint (RFC 7523).
 * @param {ServiceAccount} sa
 * @param {number} nowSeconds
 */
export function serviceAccountAssertion(sa, nowSeconds) {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat: nowSeconds, exp: nowSeconds + 3600 }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

/**
 * @param {{ status: number, text(): Promise<string> }} res
 * @param {string} what
 */
async function failure(res, what) {
  const body = (await res.text()).slice(0, 800);
  return new Error(`${what} failed (HTTP ${res.status}): ${body}`);
}

export class ChromeWebStoreClient {
  /**
   * @param {{ fetch: Fetch, publisherId: string, extensionId: string, sleep?: (ms: number) => Promise<void>, now?: () => number }} deps
   */
  constructor(deps) {
    this.fetch = deps.fetch;
    this.item = `publishers/${encodeURIComponent(deps.publisherId)}/items/${encodeURIComponent(deps.extensionId)}`;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = deps.now ?? (() => Date.now());
    /** @type {string | undefined} */
    this.token = undefined;
  }

  /** @param {ServiceAccount} sa */
  async authenticate(sa) {
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: serviceAccountAssertion(sa, Math.floor(this.now() / 1000)),
    }).toString();
    const res = await this.fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) throw await failure(res, "Getting a Google access token");
    /** @type {{ access_token?: unknown }} */
    const json = JSON.parse(await res.text());
    if (typeof json.access_token !== "string") throw new Error("Google's token reply had no access_token.");
    this.token = json.access_token;
  }

  /** @returns {Record<string, string>} */
  headers() {
    if (!this.token) throw new Error("Call authenticate() first.");
    return { Authorization: `Bearer ${this.token}` };
  }

  /**
   * Uploads a zip as the item's new draft and waits until the store has processed it.
   * @param {Uint8Array<ArrayBuffer>} zip
   * @param {{ attempts?: number, intervalMs?: number }} [poll]
   * @returns {Promise<UploadResult>}
   */
  async upload(zip, poll = {}) {
    const res = await this.fetch(`${API}/upload/v2/${this.item}:upload`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/zip" },
      body: zip,
    });
    if (!res.ok) throw await failure(res, "Uploading the zip");
    /** @type {UploadResult} */
    let result = JSON.parse(await res.text());
    const attempts = poll.attempts ?? 30;
    for (let i = 0; i < attempts && isInProgress(result.uploadState); i++) {
      await this.sleep(poll.intervalMs ?? 5000);
      const status = await this.fetch(`${API}/v2/${this.item}:fetchStatus`, { headers: this.headers() });
      if (!status.ok) throw await failure(status, "Checking the upload status");
      /** @type {{ lastAsyncUploadState?: string, uploadState?: string }} */
      const json = JSON.parse(await status.text());
      result = { ...result, uploadState: json.lastAsyncUploadState ?? json.uploadState ?? result.uploadState };
    }
    if (result.uploadState !== "SUCCEEDED") {
      throw new Error(`The store did not accept the upload (state ${result.uploadState ?? "unknown"}). See the Package tab in the dashboard.`);
    }
    return result;
  }

  /**
   * Submits the uploaded draft for review; it goes live after approval with the visibility set in the dashboard.
   * @param {{ staged?: boolean }} [options] staged: after approval, wait for a manual "Publish" click in the dashboard
   * @returns {Promise<PublishResult>}
   */
  async publish(options = {}) {
    const res = await this.fetch(`${API}/v2/${this.item}:publish`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ publishType: options.staged ? "STAGED_PUBLISH" : "DEFAULT_PUBLISH" }),
    });
    if (!res.ok) throw await failure(res, "Submitting for review");
    return JSON.parse(await res.text());
  }
}

/** @param {string | undefined} state */
function isInProgress(state) {
  return state === "IN_PROGRESS" || state === "UPLOAD_IN_PROGRESS";
}
