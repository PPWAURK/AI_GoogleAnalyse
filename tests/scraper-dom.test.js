import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findChrome } from "../src/scraper/browser.js";
import { extractReviewsInPage, readHeaderInPage } from "../src/scraper/maps.js";
import { SEL, TEXT } from "../src/scraper/selectors.js";

const exe = findChrome();
const skip = exe ? false : "no Chrome available";

test("review controls match current English and French Maps labels", () => {
  for (const label of ["Reviews", "Avis", "Reviews for La Taverne de Zhao", "La Taverne de Zhao - Reviews", "La Taverne de Zhao - Avis"]) {
    assert.match(label, TEXT.reviewsTab);
  }
  for (const label of ["Newest", "Les plus récents", "Avis les plus récents"]) {
    assert.match(label, TEXT.sortNewest);
  }
  assert.ok(!TEXT.reviewsTab.test("La Taverne de Zhao - Overview"));
  assert.ok(!TEXT.sortNewest.test("Avis les plus pertinents"));
});

// 结构按真实页面探测结果仿制：同一 data-review-id 出现在容器和嵌套子元素上，嵌套的没有星级。
const FIXTURE = `
<div role="img" aria-label="4.1 stars "></div>
<div role="img" aria-label="5 stars, 19,991 reviews"></div>
<div role="img" aria-label="4 stars, 6,392 reviews"></div>
<div role="img" aria-label="3 stars, 2,408 reviews"></div>
<div role="img" aria-label="2 stars, 1,639 reviews"></div>
<div role="img" aria-label="1 stars, 3,422 reviews"></div>
<span>33 852 reviews</span>
<div class="jftiEf" data-review-id="id-1" aria-label="Some Author">
  <button data-review-id="id-1">Photo of Some Author</button>
  <span role="img" aria-label="5 stars"></span><span>3 months ago</span>
  <span class="wiI7pd">Fabulous food. <button>More</button></span>
  <div>Response from the owner</div>
</div>
<div class="jftiEf" data-review-id="id-2">
  <span role="img" aria-label="2 stars"></span><span>il y a 2 semaines</span>
  <span class="wiI7pd">Long wait</span>
</div>`;

test("DOM extraction on a structural fixture", { skip }, async () => {
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(FIXTURE);
    const reviews = await page.evaluate(extractReviewsInPage, [SEL, { more: { source: TEXT.more.source }, ownerReply: { source: TEXT.ownerReply.source } }]);
    assert.equal(reviews.length, 2, "nested same-id element without stars is ignored");
    assert.deepEqual(reviews[0], { id: "id-1", rating: 5, timeText: "3 months ago", text: "Fabulous food. More", hasReply: true });
    assert.equal(reviews[1].timeText, "il y a 2 semaines");
    assert.equal(reviews[1].hasReply, false);
    assert.ok(!JSON.stringify(reviews).includes("Some Author"), "author name never extracted");

    const header = await page.evaluate(readHeaderInPage, [SEL, { starsLabel: { source: TEXT.starsLabel.source }, ratingLabel: { source: TEXT.ratingLabel.source } }]);
    assert.equal(header.histogramTotal, 33852);
    assert.equal(header.ratingLabel.trim(), "4.1 stars");
  } finally {
    await browser.close();
  }
});
