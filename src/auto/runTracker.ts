/** Identifies one analysis run, so a late reply can be recognised and dropped. */
export interface RunToken {
  readonly id: number;
  readonly tabId: number;
  /** The tab's URL when the run started. */
  readonly url: string;
  readonly host: string;
}

/** Strips the #fragment: scrolling to an anchor is not a new page. */
export function normaliseUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.href;
  } catch {
    return url;
  }
}

export function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.host : null;
  } catch {
    return null;
  }
}

/**
 * Latest-run-wins, and a result is only accepted if its tab is still on the URL the run started on.
 * This is what stops results from one page (or site) landing in another page's view.
 */
export class RunTracker {
  private latest = 0;

  begin(tabId: number, url: string): RunToken {
    this.latest += 1;
    return { id: this.latest, tabId, url: normaliseUrl(url), host: hostOf(url) ?? "" };
  }

  /** `currentUrl` is where the tab is now (null if the tab is gone). */
  accepts(token: RunToken, currentUrl: string | null): boolean {
    return token.id === this.latest && currentUrl !== null && normaliseUrl(currentUrl) === token.url;
  }
}
