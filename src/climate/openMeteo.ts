import type { ClimateYear, ResortClimate } from "../types";
import { bundledResortFacts } from "../resorts/bundled";
import { asNumber, asRecord, asString, type Fetcher } from "../util";
import { CuratedFirstLocator, OpenMeteoGeocoder, type ResortLocation, type ResortLocator } from "./locator";

/** Anything that can supply historical conditions for a resort and month. */
export interface ResortDataSource {
  lookup(resortQuery: string, month: number): Promise<ResortClimate | null>;
}

/** Keyless, free historical-weather data from open-meteo.com (ERA5 reanalysis). */
export class OpenMeteoClient implements ResortDataSource {
  constructor(
    private readonly fetcher: Fetcher,
    private readonly now: () => Date = () => new Date(),
    private readonly yearsBack: number = 5,
    private readonly locator: ResortLocator = new CuratedFirstLocator(bundledResortFacts(), new OpenMeteoGeocoder(fetcher)),
  ) {}

  async lookup(resortQuery: string, month: number): Promise<ResortClimate | null> {
    const geo = await this.locator.locate(resortQuery);
    if (!geo) return null;
    // A place we can't confirm is pinned (flagged) but gets no weather or altitude: a namesake elsewhere would mislead.
    const unverified = geo.confidence === "unverified";
    const years = unverified ? [] : await this.history(geo, month);
    return {
      resort: geo.name,
      latitude: geo.latitude,
      longitude: geo.longitude,
      elevationM: unverified ? null : geo.elevationM,
      month,
      years,
      locationConfidence: geo.confidence,
    };
  }

  private async history(geo: ResortLocation, month: number): Promise<ClimateYear[]> {
    const lastYear = this.now().getUTCFullYear() - 1;
    const firstYear = lastYear - this.yearsBack + 1;
    const params = new URLSearchParams({
      latitude: String(geo.latitude),
      longitude: String(geo.longitude),
      start_date: `${firstYear}-01-01`,
      end_date: `${lastYear}-12-31`,
      daily: "snowfall_sum,temperature_2m_mean",
      timezone: "UTC",
    });
    if (geo.elevationM !== null) params.set("elevation", String(geo.elevationM));
    const data = asRecord(await this.getJson(`https://archive-api.open-meteo.com/v1/archive?${params.toString()}`));
    const daily = asRecord(data?.["daily"]);
    const times = daily?.["time"];
    const snow = daily?.["snowfall_sum"];
    const temp = daily?.["temperature_2m_mean"];
    if (!Array.isArray(times) || !Array.isArray(snow) || !Array.isArray(temp)) return [];

    const byYear = new Map<number, { snow: number; tempSum: number; days: number; frost: number }>();
    times.forEach((t: unknown, i: number) => {
      const date = asString(t);
      if (!date || Number.parseInt(date.slice(5, 7), 10) !== month) return;
      const year = Number.parseInt(date.slice(0, 4), 10);
      const acc = byYear.get(year) ?? { snow: 0, tempSum: 0, days: 0, frost: 0 };
      const s = asNumber(snow[i]);
      const c = asNumber(temp[i]);
      if (s !== null) acc.snow += s;
      if (c !== null) {
        acc.tempSum += c;
        acc.days += 1;
        if (c < 0) acc.frost += 1;
      }
      byYear.set(year, acc);
    });

    return Array.from(byYear.entries())
      .sort(([a], [b]) => a - b)
      .map(([year, acc]) => ({
        year,
        snowfallCm: Math.round(acc.snow * 10) / 10,
        meanTempC: acc.days ? Math.round((acc.tempSum / acc.days) * 10) / 10 : 0,
        daysBelowFreezing: acc.frost,
      }));
  }

  private async getJson(url: string): Promise<unknown> {
    const response = await this.fetcher(url);
    if (!response.ok) throw new Error(`Open-Meteo request failed (${response.status})`);
    return (await response.json()) as unknown;
  }
}
