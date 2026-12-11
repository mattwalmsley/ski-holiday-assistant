import type { LocaleFormat } from "../i18n/format";
import type { Translator } from "../i18n/translator";
import type { ResortClimate, SnowAssessment, SnowInputSource } from "../types";
import { SNOWSURE_CREDIT_URL } from "./snowSureSource";

/** Message key for each input source; literal keys so the locale tests can see them in use. */
const SOURCE_KEY: Readonly<Record<SnowInputSource, string>> = {
  "open-meteo": "srcOpenMeteo",
  snowsure: "srcSnowSure",
  "resort-facts": "srcResortFacts",
  "llm-estimate": "srcLlmEstimate",
  geocoder: "srcGeocoder",
  none: "srcNone",
};

/**
 * The snow score's inputs, each with the source that supplied it, plus SnowSure's credit (required by its
 * terms wherever its data is shown, so kept outside the collapsed part) and today's SnowSure report when there is one. Null when there is
 * nothing to show (older reports, or an AI-only score).
 */
export function snowBreakdownView(
  doc: Document, tr: Translator, format: LocaleFormat, snow: SnowAssessment | undefined, climate: ResortClimate | undefined,
): HTMLElement | null {
  const breakdown = snow?.breakdown;
  if (!snow || !breakdown) return null;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const wrap = make("div", "snow-breakdown");
  const box = make("details");
  wrap.append(box);
  box.append(make("summary", undefined, tr.t("snowBreakdown")));
  const signed = `${snow.adjustment > 0 ? "+" : ""}${format.number(snow.adjustment)}`;
  box.append(make("p", "conf", tr.t("snowBaseLine", format.number(snow.baseScore ?? 0), signed, format.number(snow.finalScore), breakdown.version)));
  const list = make("ul", "snow-inputs");
  for (const c of breakdown.components) {
    const item = make("li", undefined, c.detail);
    const source = c.source ?? (c.value === null ? "none" : c.id === "altitude" ? null : "open-meteo");
    if (source) item.append(" ", make("span", "src", `(${tr.t(SOURCE_KEY[source])})`));
    list.append(item);
  }
  box.append(list);

  const s = climate?.snowSure;
  if (s?.conditions) {
    const cm = (n: number | null): string => (n === null ? "–" : format.snowfall(n));
    box.append(make("p", "conf", tr.t("snowSureNow", cm(s.conditions.baseDepthCm), cm(s.conditions.last7dCm), cm(s.conditions.forecast14dCm))));
  }
  if (s) {
    const credit = make("p", "conf");
    const link = make("a", undefined, tr.t("snowSureCredit"));
    link.href = SNOWSURE_CREDIT_URL;
    link.target = "_blank";
    link.rel = "noopener";
    credit.append(link);
    if (s.credits.length > 0) credit.append(` · ${s.credits.join(" · ")}`);
    // Outside the collapsed details: SnowSure's terms want the credit visible wherever its data is used.
    wrap.append(credit);
  }
  return wrap;
}
