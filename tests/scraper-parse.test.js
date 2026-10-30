import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRelativeTime, parseCount, parseRating, detectBlock } from "../src/scraper/parse.js";

const NOW = Date.parse("2026-10-30T12:00:00Z");
const DAY = 86400000;

test("parseRelativeTime handles English and French phrases", () => {
  assert.equal(parseRelativeTime("2 weeks ago", NOW), NOW - 14 * DAY);
  assert.equal(parseRelativeTime("a month ago", NOW), NOW - 30 * DAY);
  assert.equal(parseRelativeTime("il y a 3 mois", NOW), NOW - 90 * DAY);
  assert.equal(parseRelativeTime("il y a un an", NOW), NOW - 365 * DAY);
  assert.equal(parseRelativeTime("Edited 5 days ago", NOW), NOW - 5 * DAY);
  assert.equal(parseRelativeTime("il y a 2 heures", NOW), NOW - 2 * 3600000);
  assert.equal(parseRelativeTime("just now", NOW), NOW);
});

test("parseRelativeTime returns null for unparseable text", () => {
  assert.equal(parseRelativeTime("", NOW), null);
  assert.equal(parseRelativeTime("sometime", NOW), null);
  assert.equal(parseRelativeTime("3 parsecs ago", NOW), null);
});

test("parseCount handles separators, NBSP and K suffix", () => {
  assert.equal(parseCount("1,234 reviews"), 1234);
  assert.equal(parseCount("1 234 avis"), 1234);
  assert.equal(parseCount("(1.2K)"), 1200);
  assert.equal(parseCount("535"), 535);
  assert.equal(parseCount("no reviews"), null);
  assert.equal(parseCount(null), null);
});

test("parseRating accepts comma decimals and rejects out-of-range", () => {
  assert.equal(parseRating("4,3 étoiles"), 4.3);
  assert.equal(parseRating("Rated 4.0 out of 5"), 4);
  assert.equal(parseRating("7"), null);
  assert.equal(parseRating("n/a"), null);
});

test("detectBlock flags Google's sorry page and captcha text, not normal pages", () => {
  assert.equal(detectBlock({ url: "https://www.google.com/sorry/index?continue=x" }), "RATE_LIMITED");
  assert.equal(detectBlock({ url: "https://www.google.com/maps", bodyText: "Our systems have detected unusual traffic" }), "CAPTCHA");
  assert.equal(detectBlock({ url: "https://www.google.com/maps/place/x", title: "ZHAO - Google Maps", bodyText: "4.3 stars" }), null);
});
