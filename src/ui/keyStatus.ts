import type { KeyProblem } from "../llm/keyCheck";
import type { KeyFieldState, KeyStatusView } from "../options/providerKeys";
import type { ProviderId } from "../types";
import { iconSvg, type IconName } from "./icons";

type Translate = (key: string, ...subs: ReadonlyArray<string | number>) => string;

/** Brand names, not translated. */
const PROVIDER_NAMES: Readonly<Record<ProviderId, string>> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  gemini: "Google (Gemini)",
  deepseek: "DeepSeek",
  custom: "OpenAI-compatible",
};

/** The message for a rejected key. Each i18n message id is a literal string so the i18n test can find it. */
export function problemText(t: Translate, problem: KeyProblem, status?: number, looksLike?: ProviderId): string {
  switch (problem) {
    case "invalid":
      return t("keyInvalid");
    case "forbidden":
      return t("keyForbidden");
    case "quota":
      return t("keyQuota");
    case "network":
      return t("keyNetwork");
    case "server":
      return t("keyServer", status ?? "5xx");
    case "needsBaseUrl":
      return t("keyNeedsBaseUrl");
    case "wrongProvider":
      return looksLike ? t("keyWrongProvider", PROVIDER_NAMES[looksLike]) : t("keyWrongShape");
    case "empty":
    case "other":
      return status === undefined ? t("keyOther") : t("keyOtherStatus", status);
  }
}

/**
 * Draws the key check under the API key box: icon + text (never colour alone) in a polite live
 * region, plus a brief green/red flash on the box itself. Never shows the key.
 */
export class DomKeyStatusView implements KeyStatusView {
  constructor(
    private readonly input: HTMLInputElement,
    private readonly box: HTMLElement,
    private readonly t: Translate,
  ) {}

  render(state: KeyFieldState): void {
    this.input.classList.remove("key-flash");
    if (state.kind === "idle") {
      delete this.input.dataset["keyState"];
      this.input.removeAttribute("aria-invalid");
      this.box.hidden = true;
      this.box.replaceChildren();
      return;
    }
    const [icon, text]: [IconName, string] =
      state.kind === "checking"
        ? ["sync", this.t("keyChecking")]
        : state.kind === "ok"
          ? ["checkCircle", this.t("keyOk", state.models)]
          : ["error", problemText(this.t, state.problem, state.status, state.looksLike)];
    this.input.dataset["keyState"] = state.kind;
    if (state.kind === "bad") this.input.setAttribute("aria-invalid", "true");
    else this.input.removeAttribute("aria-invalid");
    this.box.dataset["keyState"] = state.kind;
    const label = this.box.ownerDocument.createElement("span");
    label.textContent = text;
    this.box.replaceChildren(iconSvg(icon, 16), label);
    this.box.hidden = false;
    if (state.kind !== "checking") {
      void this.input.offsetWidth; // restart the flash animation
      this.input.classList.add("key-flash");
    }
  }
}
