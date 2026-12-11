import type { FeatureCollection } from "geojson";
import * as L from "leaflet";
import type { MapPin } from "./pins";
import { visiblePlaces, type Place, type PlacesSource } from "./places";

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
  /** Cities and airports labelled over the outlines; optional. */
  readonly places?: PlacesSource;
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

/** Glacier 500 for this page, Alpenglow 500 for top deals (brand palette). */
const COLOURS = { page: "#2F74E0", deal: "#FF6B3D", pinned: "#1F9D6B" } as const;
export const TILE_PROBLEM =
  "The map tiles didn't load. Check the tile URL and key in Settings (an ad or privacy blocker that strips Referer headers can also cause this), or clear the field to use the offline map.";

export class LeafletMapView implements MapView {
  private readonly map: L.Map;
  private readonly layer: L.LayerGroup;
  private readonly placesLayer: L.LayerGroup;
  private places: readonly Place[] = [];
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
    this.placesLayer = L.layerGroup().addTo(this.map);
    this.layer = L.layerGroup().addTo(this.map);
    if (options.places) {
      void options.places
        .load()
        .then((places) => {
          this.places = places;
          this.map.on("moveend zoomend", () => this.drawPlaces());
          this.drawPlaces();
        })
        .catch(() => undefined); // labels are a nicety
    }
  }

  private drawPlaces(): void {
    this.placesLayer.clearLayers();
    const b = this.map.getBounds();
    const shown = visiblePlaces(
      this.places,
      this.map.getZoom(),
      { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() },
      (lat, lon) => this.map.latLngToContainerPoint([lat, lon]),
    );
    for (const place of shown) {
      const label = document.createElement("span");
      label.className = `place place-${place.kind}`;
      label.textContent = place.kind === "airport" ? `✈ ${place.label}` : place.label; // text only
      if (place.title) label.title = place.title;
      L.marker([place.latitude, place.longitude], {
        icon: L.divIcon({ html: label, className: "place-icon", iconSize: [0, 0] }),
        interactive: false,
        keyboard: false,
      }).addTo(this.placesLayer);
    }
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
        radius: pin.kind === "page" ? 8 : 7,
        color: pin.kind === "pinned" ? "#0C2548" : "#ffffff",
        weight: pin.kind === "pinned" ? 3 : 2,
        fillColor: COLOURS[pin.kind],
        fillOpacity: pin.uncertain ? 0.15 : 0.95,
        ...(pin.uncertain ? { dashArray: "3 3", color: COLOURS[pin.kind] } : {}),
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
