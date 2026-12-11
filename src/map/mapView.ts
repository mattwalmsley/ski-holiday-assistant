import type { FeatureCollection } from "geojson";
import * as L from "leaflet";
import type { MapPin } from "./pins";

/** What the side panel needs from a map; Leaflet is one implementation. */
export interface MapView {
  setPins(pins: readonly MapPin[]): void;
  /** Re-measure after the container becomes visible or resizes. */
  refresh(): void;
  onSelect(handler: (pin: MapPin) => void): void;
}

/** Supplies the offline country outlines drawn under the pins. */
export interface OutlineSource {
  load(): Promise<FeatureCollection>;
}

export interface MapOptions {
  /** Optional https tile template from the user's own provider; "" = offline outlines only. */
  readonly tileUrl: string;
  readonly outlines: OutlineSource;
  /** Called (at most once) when tiles repeatedly fail to load. */
  readonly onTileProblem?: (message: string) => void;
}

/**
 * Tiles are opt-in. Public tile servers (OpenStreetMap, CARTO...) either require a key or block
 * extension traffic, so by default the map is drawn offline from bundled country outlines.
 * Only https templates with {z}, {x} and {y} are accepted.
 */
export function resolveTileUrl(custom: string): string | null {
  const t = custom.trim();
  return /^https:\/\/[^\s]+$/.test(t) && ["{z}", "{x}", "{y}"].every((p) => t.includes(p)) ? t : null;
}

const COLOURS = { page: "#1160d0", deal: "#e07b00" } as const;
export const TILE_PROBLEM =
  "The map tiles didn't load. Check the tile URL and key in Settings (an ad or privacy blocker that strips Referer headers can also cause this), or clear the field to use the offline map.";

export class LeafletMapView implements MapView {
  private readonly map: L.Map;
  private readonly layer: L.LayerGroup;
  private handler: (pin: MapPin) => void = () => undefined;

  constructor(container: HTMLElement, options: MapOptions) {
    this.map = L.map(container, { zoomControl: true, attributionControl: true, minZoom: 2, maxZoom: 12, worldCopyJump: true }).setView([46.5, 8], 4);
    this.map.attributionControl.addAttribution("Outlines: Natural Earth");
    const tiles = resolveTileUrl(options.tileUrl);
    if (tiles) this.addTiles(tiles, options.onTileProblem);
    void options.outlines
      .load()
      .then((data) => {
        L.geoJSON(data, { style: () => ({ className: "country", weight: 1 }), interactive: false }).addTo(this.map).bringToBack();
      })
      .catch(() => undefined); // pins still work without outlines
    this.layer = L.layerGroup().addTo(this.map);
  }

  private addTiles(url: string, onProblem?: (message: string) => void): void {
    const tiles = L.tileLayer(url, { maxZoom: 14, attribution: "Map tiles: your configured provider" });
    let loaded = 0;
    let failed = 0;
    tiles.on("tileload", () => loaded++);
    tiles.on("tileerror", () => {
      failed++;
      if (failed === 3 && loaded === 0) onProblem?.(TILE_PROBLEM);
    });
    tiles.addTo(this.map);
  }

  onSelect(handler: (pin: MapPin) => void): void {
    this.handler = handler;
  }

  setPins(pins: readonly MapPin[]): void {
    this.layer.clearLayers();
    for (const pin of pins) {
      const marker = L.circleMarker([pin.latitude, pin.longitude], {
        radius: pin.kind === "deal" ? 7 : 8,
        color: "#ffffff",
        weight: 2,
        fillColor: COLOURS[pin.kind],
        fillOpacity: 0.95,
      });
      // Text only: labels come from page data, so never as HTML.
      const tip = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = pin.label;
      tip.append(strong, document.createElement("br"), document.createTextNode(pin.detail));
      marker.bindTooltip(tip);
      marker.on("click", () => this.handler(pin));
      marker.addTo(this.layer);
    }
    if (pins.length > 0) {
      this.map.fitBounds(L.latLngBounds(pins.map((p) => [p.latitude, p.longitude] as [number, number])).pad(0.3), { maxZoom: 9 });
    }
  }

  refresh(): void {
    this.map.invalidateSize();
  }
}
