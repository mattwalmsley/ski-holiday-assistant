import * as L from "leaflet";
import type { MapPin } from "./pins";

/** What the side panel needs from a map; Leaflet is one implementation. */
export interface MapView {
  setPins(pins: readonly MapPin[]): void;
  /** Re-measure after the container becomes visible or resizes. */
  refresh(): void;
  onSelect(handler: (pin: MapPin) => void): void;
}

export const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

/** Only http(s) templates with the tile placeholders are accepted; anything else falls back to OSM. */
export function resolveTileUrl(custom: string): string {
  const t = custom.trim();
  return /^https:\/\/\S+\{z\}\S*\{x\}\S*\{y\}\S*$/.test(t) || /^https:\/\/\S+\{z\}\S*\{y\}\S*\{x\}\S*$/.test(t) ? t : OSM_TILES;
}

const COLOURS = { page: "#1160d0", deal: "#e07b00" } as const;

export class LeafletMapView implements MapView {
  private readonly map: L.Map;
  private readonly layer: L.LayerGroup;
  private handler: (pin: MapPin) => void = () => undefined;

  constructor(container: HTMLElement, tileUrl: string) {
    this.map = L.map(container, { zoomControl: true, attributionControl: true }).setView([46.5, 8], 4);
    L.tileLayer(resolveTileUrl(tileUrl), { maxZoom: 14, attribution: OSM_ATTRIBUTION }).addTo(this.map);
    this.layer = L.layerGroup().addTo(this.map);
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
