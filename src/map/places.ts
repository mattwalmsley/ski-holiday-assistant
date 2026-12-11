import { asNumber, asRecord, asString } from "../util";

export interface Place {
  readonly kind: "city" | "airport";
  /** City name, or the airport's IATA code. */
  readonly label: string;
  /** Airport name (shown as a tooltip); empty for cities. */
  readonly title: string;
  readonly latitude: number;
  readonly longitude: number;
  /** Lowest zoom level at which this place is worth labelling. */
  readonly minZoom: number;
}

export interface PlacesSource {
  load(): Promise<readonly Place[]>;
}

/** Parses the bundled places.json (Natural Earth cities and airports); bad rows are skipped. */
export function parsePlaces(raw: unknown): Place[] {
  const root = asRecord(raw);
  const out: Place[] = [];
  const rows = (key: string): unknown[][] =>
    Array.isArray(root?.[key]) ? (root?.[key] as unknown[]).filter((r): r is unknown[] => Array.isArray(r)) : [];
  for (const [name, lat, lon, z] of rows("cities")) {
    const label = asString(name), latitude = asNumber(lat), longitude = asNumber(lon), minZoom = asNumber(z);
    if (label && latitude !== null && longitude !== null && minZoom !== null) out.push({ kind: "city", label, title: "", latitude, longitude, minZoom });
  }
  for (const [iata, name, lat, lon, z] of rows("airports")) {
    const label = asString(iata), title = asString(name), latitude = asNumber(lat), longitude = asNumber(lon), minZoom = asNumber(z);
    if (label && title && latitude !== null && longitude !== null && minZoom !== null) out.push({ kind: "airport", label, title, latitude, longitude, minZoom });
  }
  return out;
}

export class ExtensionPlaces implements PlacesSource {
  constructor(private readonly url: string, private readonly fetcher: (url: string) => Promise<Response>) {}

  async load(): Promise<readonly Place[]> {
    const response = await this.fetcher(this.url);
    if (!response.ok) throw new Error(`places unavailable (${response.status})`);
    return parsePlaces((await response.json()) as unknown);
  }
}

export interface ViewBounds {
  readonly south: number;
  readonly north: number;
  readonly west: number;
  readonly east: number;
}

const MAX_LABELS = 70;
const LABEL_W = 78;
const LABEL_H = 14;

/**
 * Which places to label for this view: inside the bounds, allowed at this zoom, most important
 * first, skipping any whose label would overlap one already placed. `project` gives screen pixels.
 */
export function visiblePlaces(
  places: readonly Place[],
  zoom: number,
  bounds: ViewBounds,
  project: (latitude: number, longitude: number) => { x: number; y: number },
  max: number = MAX_LABELS,
): Place[] {
  const candidates = places
    .filter((p) => p.minZoom <= zoom && p.latitude >= bounds.south && p.latitude <= bounds.north && p.longitude >= bounds.west && p.longitude <= bounds.east)
    .sort((a, b) => a.minZoom - b.minZoom || (a.kind === b.kind ? 0 : a.kind === "city" ? -1 : 1));
  const taken: Array<{ x: number; y: number }> = [];
  const chosen: Place[] = [];
  for (const place of candidates) {
    if (chosen.length >= max) break;
    const at = project(place.latitude, place.longitude);
    if (taken.some((t) => Math.abs(t.x - at.x) < LABEL_W && Math.abs(t.y - at.y) < LABEL_H)) continue;
    taken.push(at);
    chosen.push(place);
  }
  return chosen;
}
