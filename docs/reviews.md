# Guest reviews

How the extension reads guest reviews and how they reach the ranking (0.9.0; review-service scores 0.11.0).

## What is read, and where

| Source | How | AI? |
|---|---|---|
| Results card | `src/reviews/cardRating.ts`: aria-label / title such as "Rating 7/10", a review-provider `data-rating` (TripAdvisor, Trustpilot, Feefo: out of 5), schema.org microdata, or a learned `rating` / `review_count` field; the review count from card text ("184 Reviews"). Text about the hotel's star category ("Star review 3 out of 5", "4-star") is never taken as a guest score. | No |
| Deal page (opt-in "Read deal pages") | `src/reviews/pageReviews.ts`: JSON-LD and microdata `aggregateRating` / `review`, then the page's reviews section (elements named review / testimonial in the store's languages, or a "Guest reviews" heading). | No |
| "All reviews" page | The deal page's own "See all reviews" link, when it stays on the same origin. One hop only; review sites (TripAdvisor, Trustpilot) are never fetched, as that would need host permissions. | No |
| Review summary | The snippets go to the user's AI in the existing deal-pages request: summary, up to 4 pros and cons, and themes (lift access, snow, food, cleanliness, noise, staff, rooms, families, beginners, value) rated good / mixed / poor. | Yes |

Per site, from the fixtures we have:

- **Sunweb**: card `aria-label="Rating 7/10"` (no count on the card).
- **Crystal Ski**: TripAdvisor `data-rating="4.0"` plus "184 Reviews".
- **Igluski**: the card shows only the star category, so no guest score from the card.
- Deal-page review markup for all three is **not yet verified** against real pages: the test fixtures
  `dealpage-reviews-like.html` / `dealpage-allreviews-like.html` are hand-made. Sites that build their reviews with
  scripts after load show nothing to a plain fetch, unless the reviews are also in JSON-LD.

## TripAdvisor and other review services

Crystal Ski and Igluski show no reviews of their own, only their own star category and a TripAdvisor score. The
extension uses **the TripAdvisor (or Trustpilot / Feefo) score and review count exactly as the booking site displays
it**, on the results card or the deal page (`findProviderRating` in `src/reviews/cardRating.ts`: a `data-rating`,
"4.5 of 5 bubbles" alt / aria text, or a bubble image such as `ta_4.0-….svg` / `bubble_45.png`), labelled with the
service's name ("TripAdvisor 4/5 · 184 reviews"). The site's own guest score, when it has one, wins.

TripAdvisor itself is **not** contacted, and its review text is not read or summarised:

- Its website terms forbid automated extraction, and reading tripadvisor.com would need a new host permission.
- The official Content API (5,000 free calls a month, up to 5 recent reviews per hotel) needs a key that its
  [Master Terms](https://docs.terra.tripadvisor.com/docs/api-master-terms) don't allow end users to share or a
  product to hand out, licenses no AI use beyond internal testing, forbids modifying reviews or combining ratings
  with other sources, and its [display rules](https://tripadvisor-content-api.readme.io/reference/display-requirements)
  require TripAdvisor's own bubble graphics and logo. An AI summary feeding our ranking breaks several of these.

A TripAdvisor widget loaded in an iframe or by script after the page loads can't be seen by a plain fetch.

## Privacy and prompt safety

Reviewer names, avatars, author and date elements are removed before reading; e-mail addresses, phone numbers and
@handles are masked; each review is cut to 300 characters, at most 12 per deal and about 2,400 characters in total,
newest first. Review text is fenced (`<<<REVIEWS … REVIEWS>>>`, with any fence markers in the text removed) and the
system prompt marks it as untrusted. URLs are never sent. The review count and newest date shown in the panel come
from what the extension read, never from the AI's reply, and the guest score is read from the page, not the reply.

## Ranking

`Guest reviews` is a built-in category (`src/compare/ratings.ts`), default weight **Low** (1 of 3), adjustable or
off in Settings. Stars come only from the site's guest score, deterministically (`reviewStars` in
`src/reviews/guestRating.ts`):

1. Normalise to 0..1 (value / scale).
2. With a review count n, shrink toward a typical 0.8: `(n * score + 10 * 0.8) / (n + 10)`. Without a count the
   score is used as it is.
3. Guest scores bunch high, so: ≥ 0.88 = 5, ≥ 0.82 = 4, ≥ 0.74 = 3, ≥ 0.65 = 2, else 1. A TripAdvisor 4.0/5 or
   8/10 is 3 (average).

The AI summary never changes the stars. It is shown (labelled "AI summary") on the card and in "Why these ratings",
and the ranking AI may use it only as evidence for convenience and the traveller's priorities (families,
beginners, food, quiet). Fewer than 10 reviews shows "Few reviews"; fewer than 5 read shows a "treat with care" line.
