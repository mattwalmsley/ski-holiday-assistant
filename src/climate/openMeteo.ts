import type { ClimateYear, ElevationSource, ResortClimate } from "../types";
import { bundledResortFacts } from "../resorts/bundled";
import { SNOW_DEPTH_THRESHOLD_M } from "../score/snowScore";
import { asNumber, asRecord, asString, type Fetcher } from "../util";
import { CuratedFirstLocator, OpenMeteoGeocoder, type ResortLocation, type ResortLocator } from "./locator";

/** Optional facts that improve a lookup: known coordinates skip geocoding, an elevation sets the downscaling height. */
export interface ClimateHint {
  readonly latitude?: number;
  readonly longitude?: number;
  /** Altitude (m) to downscale the weather to, normally the top station. */
  readonly elevationM?: number | null;
  /** Where elevationM came from, so a better source (e.g. SnowSure) may replace a weaker one. */
  readonly elevationSource?: ElevationSource;
  /** How sure the supplier of latitude/longitude is; defaults to "verified" (curated facts). */
  readonly locationConfidence?: ResortLocation["confidence"];
}

/** Anything that can supply historical conditions for a resort and month. */
export interface ResortDataSource {
  lookup(resortQuery: string, month: number, hint?: ClimateHint): Promise<ResortClimate | null>;
}

/** Standard atmosphere lapse rate, degrees C per metre. */
const LAPSE_RATE_C_PER_M = 0.0065;

/**
 * Keyless, free historical-weather data from open-meteo.com (ERA5 reanalysis).
 * One request per year, covering only the travel month, so the hourly snow-depth series stays small.
 */
export class OpenMeteoClient implements ResortDataSource {
  constructor(
    private readonly fetcher: Fetcher,
    private readonly now: () => Date = () => new Date(),
    private readonly yearsBack: number = 5,
    private readonly locator: ResortLocator = new CuratedFirstLocator(bundledResortFacts(), new OpenMeteoGeocoder(fetcher)),
  ) {}

  async lookup(resortQuery: string, month: number, hint: ClimateHint = {}): Promise<ResortClimate | null> {
    const geo = await this.locate(resortQuery, hint);
    if (!geo) return null;
    // A place we can't confirm is pinned (flagged) but gets no weather or altitude: a namesake elsewhere would mislead.
    const unverified = geo.confidence === "unverified";
    const elevationM = unverified ? null : hint.elevationM ?? geo.elevationM;
    const years = unverified ? [] : await this.history(geo, month, elevationM);
    return {
      resort: geo.name,
      latitude: geo.latitude,
      longitude: geo.longitude,
      elevationM,
      month,
      years,
      locationConfidence: geo.confidence,
    };
  }

  /** Coordinates from the hint (curated facts, or SnowSure as "likely") win; otherwise the locator decides. */
  private async locate(query: string, hint: ClimateHint): Promise<ResortLocation | null> {
    if (hint.latitude === undefined || hint.longitude === undefined) return this.locator.locate(query);
    return {
      name: query.split(",")[0]?.trim() ?? query,
      latitude: hint.latitude,
      longitude: hint.longitude,
      elevationM: null,
      confidence: hint.locationConfidence ?? "verified",
      source: "curated",
    };
  }

  private async history(geo: ResortLocation, month: number, elevationM: number | null): Promise<ClimateYear[]> {
    const lastYear = this.now().getUTCFullYear() - 1;
    const yearList = Array.from({ length: this.yearsBack }, (_, i) => lastYear - this.yearsBack + 1 + i);
    const settled = await Promise.allSettled(yearList.map((y) => this.monthOf(geo, y, month, elevationM)));
    return settled
      .map((r) => (r.status === "fulfilled" ? r.value : null))
      .filter((y): y is ClimateYear => y !== null);
  }

  private async monthOf(geo: ResortLocation, year: number, month: number, elevationM: number | null): Promise<ClimateYear | null> {
    const mm = String(month).padStart(2, "0");
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const params = new URLSearchParams({
      latitude: String(geo.latitude),
      longitude: String(geo.longitude),
      start_date: `${year}-${mm}-01`,
      end_date: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
      daily: "snowfall_sum,temperature_2m_mean",
      hourly: "snow_depth",
      timezone: "UTC",
    });
    if (elevationM !== null) params.set("elevation", String(elevationM));
    const data = asRecord(await this.getJson(`https://archive-api.open-meteo.com/v1/archive?${params.toString()}`));
    const daily = asRecord(data?.["daily"]);
    const times = daily?.["time"];
    const snow = daily?.["snowfall_sum"];
    const temp = daily?.["temperature_2m_mean"];
    if (!Array.isArray(times) || !Array.isArray(snow) || !Array.isArray(temp)) return null;

    let snowSum = 0;
    let tempSum = 0;
    let days = 0;
    let frost = 0;
    times.forEach((t: unknown, i: number) => {
      const date = asString(t);
      if (!date || Number.parseInt(date.slice(5, 7), 10) !== month) return;
      const s = asNumber(snow[i]);
      const c = asNumber(temp[i]);
      if (s !== null) snowSum += s;
      if (c !== null) {
        tempSum += c;
        days += 1;
        if (c < 0) frost += 1;
      }
    });
    const meanTempC = days ? tempSum / days : null;
    return {
      year,
      snowfallCm: Math.round(snowSum * 10) / 10,
      meanTempC: meanTempC === null ? 0 : Math.round(meanTempC * 10) / 10,
      daysBelowFreezing: frost,
      days,
      daysWithSnowDepth: this.snowDepthDays(asRecord(data?.["hourly"]), month),
      meanFreezingLevelM: meanTempC === null || elevationM === null
        ? null
        : Math.round(elevationM + meanTempC / LAPSE_RATE_C_PER_M),
    };
  }

  /** Days whose deepest hourly snow depth reached the threshold; null when the series is missing or empty. */
  private snowDepthDays(hourly: Record<string, unknown> | null, month: number): number | null {
    const times = hourly?.["time"];
    const depth = hourly?.["snow_depth"];
    if (!Array.isArray(times) || !Array.isArray(depth)) return null;
    const maxByDay = new Map<string, number>();
    times.forEach((t: unknown, i: number) => {
      const stamp = asString(t);
      const d = asNumber(depth[i]);
      if (!stamp || d === null || Number.parseInt(stamp.slice(5, 7), 10) !== month) return;
      const day = stamp.slice(0, 10);
      maxByDay.set(day, Math.max(maxByDay.get(day) ?? 0, d));
    });
    if (maxByDay.size === 0) return null;
    return [...maxByDay.values()].filter((d) => d >= SNOW_DEPTH_THRESHOLD_M).length;
  }

  private async getJson(url: string): Promise<unknown> {
    const response = await this.fetcher(url);
    if (!response.ok) throw new Error(`Open-Meteo request failed (${response.status})`);
    return (await response.json()) as unknown;
  }
}
