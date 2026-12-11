import { describe, expect, it } from "vitest";
import { ExtensionPlaces, parsePlaces, visiblePlaces, type Place } from "../src/map/places";

const city = (label: string, latitude: number, longitude: number, minZoom: number): Place => ({ kind: "city", label, title: "", latitude, longitude, minZoom });
const BOUNDS = { south: 44, north: 48, west: 4, east: 10 };
const project = (lat: number, lon: number) => ({ x: lon * 100, y: -lat * 100 }); // 1 degree = 100px

describe("places", () => {
  it("parses cities and airports, skipping malformed rows", () => {
    const places = parsePlaces({
      cities: [["Geneva", 46.2, 6.14, 5], ["bad"], [1, 2, 3, 4]],
      airports: [["GVA", "Geneva Airport", 46.24, 6.11, 4], ["XX"]],
    });
    expect(places.map((p) => `${p.kind}:${p.label}`)).toEqual(["city:Geneva", "airport:GVA"]);
    expect(places[1]?.title).toBe("Geneva Airport");
    expect(parsePlaces("nonsense")).toEqual([]);
  });

  it("shows only places in view and allowed at the zoom, most important first", () => {
    const places = [city("Big", 46, 7, 3), city("Small", 47, 8, 8), city("Far", 60, 7, 3), city("Mid", 45, 6, 6)];
    expect(visiblePlaces(places, 5, BOUNDS, project).map((p) => p.label)).toEqual(["Big"]);
    expect(visiblePlaces(places, 8, BOUNDS, project).map((p) => p.label)).toEqual(["Big", "Mid", "Small"]);
  });

  it("drops labels that would overlap a more important one, and respects the cap", () => {
    const near = [city("Major", 46, 7, 3), city("Neighbour", 46.05, 7.05, 6), city("Elsewhere", 47.5, 9, 6)];
    expect(visiblePlaces(near, 8, BOUNDS, project).map((p) => p.label)).toEqual(["Major", "Elsewhere"]);
    const many = Array.from({ length: 50 }, (_, i) => city(`C${i}`, 44 + i * 0.08, 5 + (i % 5), 3));
    expect(visiblePlaces(many, 8, BOUNDS, project, 10)).toHaveLength(10);
  });

  it("loads from the extension and reports a missing file", async () => {
    const ok = new ExtensionPlaces("x://p", async () => new Response(JSON.stringify({ cities: [["A", 1, 2, 3]], airports: [] })));
    expect((await ok.load())[0]?.label).toBe("A");
    await expect(new ExtensionPlaces("x://p", async () => new Response("", { status: 404 })).load()).rejects.toThrow(/unavailable/);
  });
});
