import { partySize, type SearchContext } from "../context/searchContext";

/**
 * What a listing's price actually buys, as typed fields instead of free text, so deals from different
 * sites (and different party sizes) can be compared fairly. Pure text rules: DOM-free, no LLM.
 * Anything the page doesn't say stays null; nothing is guessed.
 */
export type PriceBasis = "per-person" | "total" | "unknown";
export type BoardType =
  | "room-only" | "self-catering" | "bed-and-breakfast" | "half-board" | "full-board" | "all-inclusive" | "catered-chalet";

export interface PriceTerms {
  readonly basis: PriceBasis;
  readonly currency: string | null;
  /** People the price is quoted for (e.g. "based on 2 people sharing"), from the card or else the search. */
  readonly partySize: number | null;
  readonly perPerson: number | null;
  readonly total: number | null;
  readonly flightsIncluded: boolean | null;
  readonly liftPassIncluded: boolean | null;
  /** Where liftPassIncluded came from when it isn't the listing text: "site" = the site's standard package terms. */
  readonly liftPassSource?: "page" | "site";
  readonly board: BoardType | null;
  readonly nights: number | null;
}

export interface TermsInput {
  readonly price: number | null;
  readonly currency: string | null;
  readonly priceText: string | null;
  /** Text right around the price element (labels like "from price p.p." or "total for 4"). */
  readonly priceContext: string;
  /** The whole card's text, whitespace-collapsed. */
  readonly cardText: string;
  readonly board: string | null;
  readonly dates: string | null;
  readonly extras: Readonly<Record<string, string>>;
}

const PER_PERSON = /\d\s*pp\b|\bp\.\s?p\.?|\bpp\b|\bpppn\b|per (?:person|adult|pers\.?)\b|\bpro person\b|\bpar personne\b|\bpor persona\b|\ba persona\b|based on \d+ (?:people|persons|adults|guests) sharing/i;
const TOTAL = /\btotal\b|\bin total\b|\bfor (?:\d+|all|the group) (?:people|persons|adults|guests|travell?ers)\b|\bgesamtpreis\b|\bprix total\b|\bprecio total\b/i;

const FLIGHTS_YES = /\bflights? (?:from|ex)\b|\bflights? (?:are )?incl(?:\.|uded)?\b|\bincl(?:\.|uding|udes)? (?:return )?flights?\b|\breturn flights?\b|\bflight \+|\+ ?flights?\b|\bwith flights? from\b/i;
const FLIGHTS_NO = /\bno flights?\b|\bwithout flights?\b|\baccommodation only\b|\bself[- ]drive\b|\bflights? not included\b|\bexcl(?:\.|uding|udes)? flights?\b|\bown travel\b/i;
const PASS = String.raw`(?:lift|ski) ?pass(?:es)?`;
const LIFT_YES = new RegExp([
  String.raw`\b${PASS} (?:is |are )?incl`, String.raw`\bincl(?:\.|uding|udes)? (?:a |the |your )?(?:[\w-]+ )?${PASS}`,
  String.raw`\+ ?${PASS}\b`, String.raw`\bforfait (?:de ski )?(?:inclus|compris)`,
  String.raw`\b(?:inkl\.?|inklusive) skipass`, String.raw`\bskipass inklusive`, String.raw`\bskipass incluido|\bforfait incluido|\bskipass incluso`,
].join("|"), "i");
const LIFT_NO = new RegExp([
  String.raw`\b${PASS} (?:is |are )?not incl`, String.raw`\bexcl(?:\.|uding|udes)? (?:a |the )?${PASS}`,
  String.raw`\bwithout (?:a |the )?${PASS}`, String.raw`\b${PASS} (?:is |are )?(?:extra|sold separately|not part)`,
  String.raw`\b(?:add|book) (?:a |your |the )?${PASS}`, String.raw`\b${PASS} (?:can be |may be )?(?:added|booked separately)`,
  String.raw`\bforfait (?:de ski )?non (?:inclus|compris)`, String.raw`\bohne skipass`, String.raw`\bskipass (?:nicht|exkl)`,
].join("|"), "i");

const BOARDS: ReadonlyArray<[RegExp, BoardType]> = [
  [/\ball[- ]inclusive\b/i, "all-inclusive"],
  [/\bcatered chalet\b|\bchalet board\b|\bfully catered\b/i, "catered-chalet"],
  [/\bfull[- ]board\b|\bfull pension\b|\bvollpension\b|\bpension compl[eè]te\b/i, "full-board"],
  [/\bhalf[- ]board\b|\bhalbpension\b|\bdemi[- ]pension\b|\bmedia pensi[oó]n\b/i, "half-board"],
  [/\bbed (?:&|and) breakfast\b|\bb ?& ?b\b|\bbreakfast included\b|\bwith breakfast\b|\bfr[uü]hst[uü]ck\b/i, "bed-and-breakfast"],
  [/\bself[- ]?cater(?:ing|ed)\b|\bapartment only\b|\bselbstversorg/i, "self-catering"],
  [/\broom only\b|\baccommodation only\b|\bno meals\b/i, "room-only"],
];

const NIGHTS = /\b(\d{1,2})\s*(?:nights?|nts?\.?|nuits?|nächte|noches|notti)\b/i;
const DAYS = /\b(\d{1,2})\s*(?:days?|tage|jours|d[ií]as|giorni)\b/i;
const PARTY = /\b(\d{1,2})\s*(?:persons?|people|adults?|guests|pax|personnes|personen|personas|persone)\b/i;
const SHARING = /\bbased on (\d{1,2}) (?:people|persons|adults|guests)\b/i;

function firstMatch(re: RegExp, ...texts: ReadonlyArray<string | null>): number | null {
  for (const text of texts) {
    const m = text ? re.exec(text) : null;
    if (m?.[1]) return Number(m[1]);
  }
  return null;
}

function flag(yes: RegExp, no: RegExp, text: string): boolean | null {
  if (no.test(text)) return false;
  if (yes.test(text)) return true;
  return null;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export class PriceTermsClassifier {
  classify(input: TermsInput): PriceTerms {
    const extrasText = Object.values(input.extras).join(" · ");
    const around = `${input.priceText ?? ""} ${input.priceContext}`;
    const basis: PriceBasis = PER_PERSON.test(around) ? "per-person" : TOTAL.test(around) ? "total" : "unknown";

    const boardSource = `${input.board ?? ""} · ${extrasText}`;
    const board = BOARDS.find(([re]) => re.test(boardSource))?.[1] ?? BOARDS.find(([re]) => re.test(input.cardText))?.[1] ?? null;

    const nightsDirect = firstMatch(NIGHTS, input.dates, extrasText, input.board, input.cardText);
    const days = nightsDirect === null ? firstMatch(DAYS, input.dates, extrasText, input.cardText) : null;
    const nights = nightsDirect ?? (days !== null && days > 1 ? days - 1 : null);

    const party = firstMatch(SHARING, around, input.cardText) ?? firstMatch(PARTY, input.board, around, extrasText, input.cardText);

    return this.withAmounts({
      basis,
      currency: input.currency,
      partySize: party !== null && party > 0 && party <= 40 ? party : null,
      perPerson: null,
      total: null,
      flightsIncluded: flag(FLIGHTS_YES, FLIGHTS_NO, `${input.cardText} ${extrasText}`),
      liftPassIncluded: flag(LIFT_YES, LIFT_NO, `${input.cardText} ${extrasText}`),
      board,
      nights: nights !== null && nights > 0 && nights <= 60 ? nights : null,
    }, input.price);
  }

  /** Fills what the card left out (party size, nights) from the user's search, then recomputes the amounts. */
  withSearch(terms: PriceTerms, price: number | null, search: SearchContext): PriceTerms {
    const party = terms.partySize ?? partySize(search);
    return this.withAmounts({ ...terms, partySize: party, nights: terms.nights ?? search.nights }, price);
  }

  private withAmounts(terms: PriceTerms, price: number | null): PriceTerms {
    if (price === null) return { ...terms, perPerson: null, total: null };
    const n = terms.partySize;
    if (terms.basis === "per-person") return { ...terms, perPerson: price, total: n !== null ? roundMoney(price * n) : null };
    if (terms.basis === "total") return { ...terms, total: price, perPerson: n !== null ? roundMoney(price / n) : null };
    return { ...terms, perPerson: null, total: null };
  }
}
