// @vitest-environment node
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { classify, collectPackage, isChromeVersion, makeZip, storeManifest, versionProblems, zipName } from "../scripts/release/lib.mjs";
import { ChromeWebStoreClient, parseServiceAccount, serviceAccountAssertion } from "../scripts/release/cws.mjs";

describe("versionProblems", () => {
  const ok = { packageJson: "0.6.2", packageLock: "0.6.2", manifest: "0.6.2", tag: undefined };

  it("accepts matching versions with or without a matching tag", () => {
    expect(versionProblems(ok)).toEqual([]);
    expect(versionProblems({ ...ok, tag: "v0.6.2" })).toEqual([]);
  });

  it("rejects a tag that differs from the manifest", () => {
    expect(versionProblems({ ...ok, tag: "v0.6.3" }).join()).toMatch(/expected tag v0\.6\.2/);
    expect(versionProblems({ ...ok, tag: "0.6.2" })).toHaveLength(1);
  });

  it("rejects package.json or lock drift and invalid Chrome versions", () => {
    expect(versionProblems({ ...ok, packageJson: "0.6.1" })).toHaveLength(1);
    expect(versionProblems({ ...ok, packageLock: "0.2.4" })).toHaveLength(1);
    expect(versionProblems({ ...ok, packageLock: undefined })).toEqual([]);
    const bad = versionProblems({ packageJson: "1.0.0-beta", packageLock: undefined, manifest: "1.0.0-beta", tag: undefined });
    expect(bad.join()).toMatch(/not a valid Chrome version/);
  });

  it.each(["1", "0.6.2", "1.0.0.65535", "0.0.1", "10.0"])("accepts Chrome version %s", (v) => {
    expect(isChromeVersion(v)).toBe(true);
  });

  it.each(["", "01.2.3", "65536.0", "0.0.0", "0", "1.2.3.4.5", "1..2", "1.2-beta", " 1.2"])("rejects Chrome version %j", (v) => {
    expect(isChromeVersion(v)).toBe(false);
  });

  it("agrees with the versions committed in this repo", () => {
    const read = (p: string): string => (JSON.parse(readFileSync(p, "utf8")) as { version: string }).version;
    expect(
      versionProblems({
        packageJson: read("package.json"),
        packageLock: read("package-lock.json"),
        manifest: read("static/manifest.json"),
        tag: undefined,
      }),
    ).toEqual([]);
  });
});

describe("store packaging", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const makeDist = (extra: Record<string, string> = {}): string => {
    dir = mkdtempSync(join(tmpdir(), "sha-dist-"));
    const files: Record<string, string> = {
      "manifest.json": JSON.stringify({ manifest_version: 3, version: "1.2.3", key: "PUBLICKEY" }),
      "background.js": "console.log(1)",
      "icons/icon-16.png": "png",
      "background.js.map": "{}",
      ".DS_Store": "junk",
      ...extra,
    };
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    return dir;
  };

  it("drops the dev-only key from the store manifest only", () => {
    expect(storeManifest({ version: "1", key: "k", name: "n" })).toEqual({ version: "1", name: "n" });
    const pkg = collectPackage(makeDist());
    const storeJson = new TextDecoder().decode(pkg.store.get("manifest.json"));
    expect(JSON.parse(storeJson)).toEqual({ manifest_version: 3, version: "1.2.3" });
    const unpackedJson = new TextDecoder().decode(pkg.unpacked.get("manifest.json"));
    expect(JSON.parse(unpackedJson).key).toBe("PUBLICKEY");
  });

  it("leaves out source maps and OS junk, keeps nested files", () => {
    const pkg = collectPackage(makeDist());
    expect([...pkg.store.keys()].sort()).toEqual(["background.js", "icons/icon-16.png", "manifest.json"]);
    expect(pkg.ignored.sort()).toEqual([".DS_Store", "background.js.map"]);
  });

  it.each(["signing.pem", ".env", ".env.local", "old.zip", "ski-assistant-debug.json", "x.crx"])(
    "refuses to package when %s is in dist",
    (name) => {
      expect(() => collectPackage(makeDist({ [name]: "secret" }))).toThrow(/must never ship/);
    },
  );

  it("refuses symlinks instead of following them out of dist", () => {
    const d = makeDist();
    const outside = mkdtempSync(join(tmpdir(), "sha-outside-"));
    writeFileSync(join(outside, "secret.txt"), "SECRET");
    try {
      symlinkSync(join(outside, "secret.txt"), join(d, "linked.txt"));
      expect(() => collectPackage(d)).toThrow(/symbolic link/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("classifies paths", () => {
    expect(classify("sidepanel.js")).toBe("include");
    expect(classify("_locales/en_GB/messages.json")).toBe("include");
    expect(classify("deep/key.pem")).toBe("forbidden");
    expect(classify("sidepanel.js.map")).toBe("ignore");
  });

  it("writes a deterministic zip with manifest.json at the root", () => {
    const pkg = collectPackage(makeDist());
    const a = makeZip(pkg.store);
    const b = makeZip(new Map([...pkg.store.entries()].reverse()));
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const entries = unzipSync(a);
    expect(Object.keys(entries).sort()).toEqual(["background.js", "icons/icon-16.png", "manifest.json"]);
    expect(JSON.parse(new TextDecoder().decode(entries["manifest.json"])).key).toBeUndefined();
  });

  it("names zips after the version", () => {
    expect(zipName("0.6.2", "store")).toBe("ski-holiday-assistant-0.6.2.zip");
    expect(zipName("0.6.2", "unpacked")).toBe("ski-holiday-assistant-0.6.2-unpacked.zip");
  });
});

describe("Chrome Web Store client", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = { client_email: "release@proj.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };

  type Call = { url: string; method: string; headers: Record<string, string>; body: string | Uint8Array<ArrayBuffer> | undefined };
  const reply = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });

  const fakeStore = (uploadStates: string[], publishStatus = 200) => {
    const calls: Call[] = [];
    const states = [...uploadStates];
    const fetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array<ArrayBuffer> } = {}) => {
      calls.push({ url, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body });
      if (url.startsWith("https://oauth2.googleapis.com/")) return reply(200, { access_token: "tok123" });
      if (url.includes(":upload")) return reply(200, { uploadState: states.shift(), crxVersion: "1.2.3" });
      if (url.includes(":fetchStatus")) return reply(200, { lastAsyncUploadState: states.shift() });
      if (url.includes(":publish")) return reply(publishStatus, publishStatus < 300 ? { state: "PENDING_REVIEW" } : { error: "nope" });
      return reply(404, {});
    };
    const client = new ChromeWebStoreClient({ fetch, publisherId: "pub-1", extensionId: "abcdefghijklmnopabcdefghijklmnop", sleep: async () => {}, now: () => 1_700_000_000_000 });
    return { client, calls };
  };

  it("signs a JWT that verifies with the service account's public key", () => {
    const jwt = serviceAccountAssertion(sa, 1_700_000_000);
    const [h, c, s] = jwt.split(".");
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${h}.${c}`);
    expect(verifier.verify(publicKey, Buffer.from(s ?? "", "base64url"))).toBe(true);
    const claims = JSON.parse(Buffer.from(c ?? "", "base64url").toString());
    expect(claims).toMatchObject({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/chromewebstore", exp: 1_700_003_600 });
  });

  it("uploads, waits for processing, then submits for review", async () => {
    const { client, calls } = fakeStore(["IN_PROGRESS", "IN_PROGRESS", "SUCCEEDED"]);
    await client.authenticate(sa);
    const upload = await client.upload(new Uint8Array([1, 2, 3]));
    expect(upload.uploadState).toBe("SUCCEEDED");
    const result = await client.publish();
    expect(result.state).toBe("PENDING_REVIEW");

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST https://oauth2.googleapis.com/token",
      "POST https://chromewebstore.googleapis.com/upload/v2/publishers/pub-1/items/abcdefghijklmnopabcdefghijklmnop:upload",
      "GET https://chromewebstore.googleapis.com/v2/publishers/pub-1/items/abcdefghijklmnopabcdefghijklmnop:fetchStatus",
      "GET https://chromewebstore.googleapis.com/v2/publishers/pub-1/items/abcdefghijklmnopabcdefghijklmnop:fetchStatus",
      "POST https://chromewebstore.googleapis.com/v2/publishers/pub-1/items/abcdefghijklmnopabcdefghijklmnop:publish",
    ]);
    expect(calls[1]?.headers.Authorization).toBe("Bearer tok123");
    expect(JSON.parse(String(calls[4]?.body))).toEqual({ publishType: "DEFAULT_PUBLISH" });
  });

  it("asks for a staged publish when requested", async () => {
    const { client, calls } = fakeStore(["SUCCEEDED"]);
    await client.authenticate(sa);
    await client.upload(new Uint8Array([1]));
    await client.publish({ staged: true });
    expect(JSON.parse(String(calls.at(-1)?.body))).toEqual({ publishType: "STAGED_PUBLISH" });
  });

  it("fails clearly when the store rejects the upload or the publish", async () => {
    const failed = fakeStore(["FAILED"]);
    await failed.client.authenticate(sa);
    await expect(failed.client.upload(new Uint8Array([1]))).rejects.toThrow(/did not accept the upload \(state FAILED\)/);

    const rejected = fakeStore(["SUCCEEDED"], 400);
    await rejected.client.authenticate(sa);
    await rejected.client.upload(new Uint8Array([1]));
    await expect(rejected.client.publish()).rejects.toThrow(/Submitting for review failed \(HTTP 400\)/);
  });

  it("validates the service account secret without echoing it", () => {
    expect(() => parseServiceAccount("not json SECRETVALUE")).toThrow(/not valid JSON/);
    try {
      parseServiceAccount("not json SECRETVALUE");
    } catch (e) {
      expect(String(e)).not.toContain("SECRETVALUE");
    }
    expect(() => parseServiceAccount('{"type":"service_account"}')).toThrow(/client_email/);
    expect(parseServiceAccount(JSON.stringify({ ...sa, extra: 1 }))).toEqual(sa);
  });
});
