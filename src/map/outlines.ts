import type { FeatureCollection } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import type { OutlineSource } from "./mapView";

/** Country outlines (Natural Earth via the world-atlas package) shipped inside the extension. */
export class ExtensionOutlines implements OutlineSource {
  constructor(private readonly url: string, private readonly fetcher: (url: string) => Promise<Response>) {}

  async load(): Promise<FeatureCollection> {
    const response = await this.fetcher(this.url);
    if (!response.ok) throw new Error(`outlines unavailable (${response.status})`);
    const topology = (await response.json()) as Topology;
    const countries = topology.objects["countries"] as GeometryCollection | undefined;
    if (!countries) throw new Error("outlines file has no countries");
    return feature(topology, countries);
  }
}
