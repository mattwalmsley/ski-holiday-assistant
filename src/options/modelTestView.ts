import { LlmError } from "../llm/provider";
import { iconSvg, type IconName } from "../ui/icons";
import { JsonReplyError } from "../util";

type Translate = (key: string, ...subs: ReadonlyArray<string | number>) => string;

export type ModelTestState = "checking" | "ok" | "bad";

/** Why a model test failed, in plain words first, then the provider's own detail (never the key). */
export function describeModelTestFailure(error: unknown, t: Translate): string {
  const detail = error instanceof Error ? error.message : String(error);
  const short = detail.length > 220 ? `${detail.slice(0, 220)}…` : detail;
  if (error instanceof LlmError) {
    switch (error.kind) {
      case "auth":
        return t("modelTestAuth");
      case "busy":
        return `${t("modelTestBusy")} ${short}`;
      case "network":
        return short;
      case "truncated":
      case "empty":
      case "blocked":
        return short;
      case "other":
        // 404 / 400 usually mean the model name is wrong or not available to this key.
        return error.status === 404 || error.status === 400 ? `${t("modelTestNotFound")} ${short}` : short;
    }
  }
  if (error instanceof JsonReplyError) return `${t("modelTestNotJson")} ${short}`;
  return short;
}

/** Same look as the key check: icon + text in a polite live region. */
export function renderModelTest(box: HTMLElement, state: ModelTestState, text: string): void {
  const icon: IconName = state === "checking" ? "sync" : state === "ok" ? "checkCircle" : "error";
  box.dataset["keyState"] = state;
  const label = box.ownerDocument.createElement("span");
  label.textContent = text;
  box.replaceChildren(iconSvg(icon, 16), label);
  box.hidden = false;
}
