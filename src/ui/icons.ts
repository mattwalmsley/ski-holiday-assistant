/**
 * Material Design icons (Apache License 2.0, https://github.com/google/material-design-icons),
 * 24x24 paths bundled here so the panel never loads anything from a CDN.
 */
export const ICON_PATHS = {
  search: "M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z",
  refresh: "M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
  settings: "M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z",
  pause: "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
  /** Material "push_pin" (outlined and filled). */
  pin: "M14 4v5c0 1.12.37 2.16 1 3H9c.65-.86 1-1.9 1-3V4h4m3-2H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3V4h1c.55 0 1-.45 1-1s-.45-1-1-1z",
  pinFilled: "M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z",
  play: "M8 5v14l11-7z",
  sync: "M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z",
  /** Material "check_circle" and "error" (key check results). */
  checkCircle: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z",
  error: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z",
  /** Material "visibility" and "visibility_off" (show/hide the API key). */
  visibility: "M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z",
  visibilityOff: "M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z",
} as const;

/** An icon built from one or more shapes; `hole` cuts a circle out of the shapes drawn before `overHole`. */
interface Shape {
  readonly d: string;
  readonly transform?: string;
}
export interface IconDef {
  readonly shapes: readonly Shape[];
  readonly hole?: { readonly cx: number; readonly cy: number; readonly r: number };
}

/** Material "find_in_page": a magnifying glass on a page. */
const FIND_IN_PAGE =
  "M20 19.59V8l-6-6H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c.45 0 .85-.15 1.19-.4l-4.43-4.43c-.8.52-1.74.83-2.76.83-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5c0 1.02-.31 1.96-.83 2.75L20 19.59zM9 13c0 1.66 1.34 3 3 3s3-1.34 3-3-1.34-3-3-3-3 1.34-3 3z";
/** Material "psychology": a head with a gear for a brain. */
const PSYCHOLOGY_A = "M13 8.57a1.43 1.43 0 1 0 0 2.86 1.43 1.43 0 0 0 0-2.86z";
const PSYCHOLOGY_B =
  "M13 3C9.25 3 6.2 5.94 6.02 9.64L4.1 12.2a.5.5 0 0 0 .4.8H6v3c0 1.1.9 2 2 2h1v3h7v-4.68A6.999 6.999 0 0 0 13 3zm3 7c0 .13-.01.26-.02.39l.83.66c.08.06.1.16.05.25l-.8 1.39c-.05.09-.16.12-.24.09l-.99-.4c-.21.16-.43.29-.67.39L14 13.83c-.01.1-.1.17-.2.17h-1.6c-.1 0-.18-.07-.2-.17l-.15-1.06c-.25-.1-.47-.23-.68-.39l-.99.4c-.09.03-.2 0-.25-.09l-.8-1.39a.19.19 0 0 1 .05-.25l.84-.66c-.01-.13-.02-.26-.02-.39s.02-.27.04-.39l-.85-.66c-.08-.06-.1-.16-.05-.26l.8-1.38c.05-.09.15-.12.24-.09l1 .4c.2-.15.43-.29.67-.39L12 6.17c.02-.1.1-.17.2-.17h1.6c.1 0 .18.07.2.17l.15 1.06c.24.1.46.23.67.39l1-.4c.09-.03.2 0 .24.09l.8 1.38a.2.2 0 0 1-.05.26l-.85.66c.03.12.04.25.04.39z";
const REFRESH = ICON_PATHS.refresh;

export const ICONS: Readonly<Record<string, IconDef>> = {
  ...Object.fromEntries(Object.entries(ICON_PATHS).map(([k, d]) => [k, { shapes: [{ d }] } as IconDef])),
  analyse: { shapes: [{ d: FIND_IN_PAGE }] },
  /** No single Material icon pairs a brain with a refresh arrow, so this composes two: psychology + refresh badge. */
  relearn: {
    shapes: [
      { d: PSYCHOLOGY_A, transform: "translate(-1.5 -1.5) scale(.9)" },
      { d: PSYCHOLOGY_B, transform: "translate(-1.5 -1.5) scale(.9)" },
      { d: REFRESH, transform: "translate(10.2 10.2) scale(.6)" },
    ],
    hole: { cx: 17.4, cy: 17.4, r: 6.6 },
  },
};

export type IconName = keyof typeof ICON_PATHS | "analyse" | "relearn";

const SVG_NS = "http://www.w3.org/2000/svg";
let maskCounter = 0;

export function iconSvg(name: IconName, size = 18): SVGSVGElement {
  const def = ICONS[name];
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  if (!def) return svg;
  const draw = (shape: Shape, fill: string): SVGPathElement => {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", shape.d);
    path.setAttribute("fill", fill);
    if (shape.transform) path.setAttribute("transform", shape.transform);
    return path;
  };
  const refresh = def.hole ? def.shapes[def.shapes.length - 1] : undefined;
  const base = def.hole ? def.shapes.slice(0, -1) : def.shapes;
  if (def.hole && refresh) {
    // Punch a hole around the badge so the arrow reads on any button background.
    const id = `icon-hole-${++maskCounter}`;
    const mask = document.createElementNS(SVG_NS, "mask");
    mask.setAttribute("id", id);
    const white = document.createElementNS(SVG_NS, "rect");
    for (const [k, v] of Object.entries({ x: "0", y: "0", width: "24", height: "24", fill: "#fff" })) white.setAttribute(k, v);
    const cut = document.createElementNS(SVG_NS, "circle");
    for (const [k, v] of Object.entries({ cx: String(def.hole.cx), cy: String(def.hole.cy), r: String(def.hole.r), fill: "#000" })) cut.setAttribute(k, v);
    mask.append(white, cut);
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("mask", `url(#${id})`);
    group.append(...base.map((shape) => draw(shape, "currentColor")));
    svg.append(mask, group, draw(refresh, "currentColor"));
  } else {
    svg.append(...base.map((shape) => draw(shape, "currentColor")));
  }
  return svg;
}

/** Fills every `<span data-icon="name">` in the document with its icon (`data-size` overrides 18px). */
export function hydrateIcons(root: ParentNode): void {
  for (const span of Array.from(root.querySelectorAll<HTMLElement>("[data-icon]"))) {
    const name = span.dataset["icon"] ?? "";
    if (name in ICONS) span.replaceChildren(iconSvg(name as IconName, Number(span.dataset["size"] ?? 18)));
  }
}
