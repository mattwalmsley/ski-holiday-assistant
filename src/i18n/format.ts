import type { Translator } from "./translator";

/** Locale-aware numbers, units and month names (the listing's own price text is never reformatted). */
export class LocaleFormat {
  constructor(private readonly translator: Translator) {}

  private get tag(): string {
    return this.translator.intlLocale;
  }

  number(value: number, maxFractionDigits = 1): string {
    return new Intl.NumberFormat(this.tag, { maximumFractionDigits: maxFractionDigits, minimumFractionDigits: 0 }).format(value);
  }

  /** One decimal place, kept ("4.0"), for star ratings. */
  rating(value: number): string {
    return new Intl.NumberFormat(this.tag, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  }

  /** A short calendar date from an ISO timestamp, e.g. "11 Dec 2026". */
  date(iso: string): string {
    const when = new Date(iso);
    return Number.isNaN(when.getTime()) ? "" : new Intl.DateTimeFormat(this.tag, { dateStyle: "medium" }).format(when);
  }

  month(month: number): string {
    return new Intl.DateTimeFormat(this.tag, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, month - 1, 15)));
  }

  /** A whole-unit amount of money in an ISO currency, e.g. "£1,140"; unknown codes fall back to "XYZ 1,140". */
  money(value: number, currency: string): string {
    try {
      return new Intl.NumberFormat(this.tag, { style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(value);
    } catch {
      return `${currency} ${this.number(value, 0)}`;
    }
  }

  /** Snowfall given in centimetres. */
  snowfall(cm: number): string {
    return this.translator.units === "imperial" ? this.unit(cm / 2.54, "inch") : this.unit(cm, "centimeter");
  }

  /** Temperature given in °C. */
  temperature(celsius: number): string {
    return this.translator.units === "imperial" ? this.unit((celsius * 9) / 5 + 32, "fahrenheit") : this.unit(celsius, "celsius");
  }

  /** Height given in metres. */
  height(metres: number): string {
    return this.translator.units === "imperial" ? this.unit(metres * 3.28084, "foot", 0) : this.unit(metres, "meter", 0);
  }

  private unit(value: number, unit: string, digits = 1): string {
    return new Intl.NumberFormat(this.tag, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: digits }).format(value);
  }
}
