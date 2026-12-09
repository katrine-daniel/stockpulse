// Shared search rules (web/src/state/search.ts), used by both the API and the offline demo.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { PRODUCTS } from "../web/src/data/products.ts";
import { SYNONYMS, didYouMean, editDistance, matchProduct, rankProducts } from "../web/src/state/search.ts";

const names = (q: string) => rankProducts(PRODUCTS, q).map((r) => r.product.name);
const first = (q: string) => rankProducts(PRODUCTS, q)[0];

describe("Hindi/English aliases", () => {
  const cases: [string, string][] = [
    ["doodh", "Toned Milk"], ["dudh", "Toned Milk"], ["tamatar", "Hybrid Tomatoes"], ["anda", "Farm Eggs"], ["atta", "Chakki Atta"],
    ["chawal", "Basmati Rice"], ["kela", "Robusta Bananas"], ["seb", "Shimla Apples"], ["dahi", "Greek Yogurt, Plain"],
    ["chai", "Masala Chai Leaves"], ["makhan", "Salted Butter"], ["paneer", "Aged Gouda Cheese"], ["namak", "Himalayan Rock Salt"],
  ];
  for (const [alias, product] of cases) {
    test(`${alias} finds ${product}`, () => assert.ok(names(alias).includes(product), names(alias).join(", ")));
  }

  test("the matched alias is reported, so suggestions can show doodh → Toned Milk", () => {
    assert.deepEqual(first("doodh").match.alias, { word: "doodh", means: "milk" });
    assert.equal(first("doodh").product.name, "Toned Milk");
    // A word found as itself is not reported as an alias.
    assert.equal(rankProducts(PRODUCTS, "chai").find((r) => r.product.name === "Masala Chai Leaves")?.match.alias, undefined);
  });

  test("aliases are case-insensitive and combine with English words", () => {
    assert.equal(first("DOODH").product.name, "Toned Milk");
    assert.deepEqual(names("toned doodh"), ["Toned Milk"]);
  });

  test("an alias with no matching product (pyaz → onion) finds nothing rather than something wrong", () => {
    assert.deepEqual(SYNONYMS.pyaz, ["onion"]);
    assert.deepEqual(names("pyaz"), []);
    assert.deepEqual(names("kanda"), []);
  });

  test("every alias key is one lower-case word", () => {
    for (const k of Object.keys(SYNONYMS)) assert.match(k, /^[a-z]+$/);
  });
});

describe("typo tolerance", () => {
  test("words of 5+ letters match a product word one edit away", () => {
    assert.equal(first("tomatos").product.name, "Hybrid Tomatoes"); // a letter missing
    assert.equal(first("yoghrt").product.name, "Greek Yogurt, Plain"); // a letter changed
    assert.equal(first("shampooo").product.name, "Herbal Shampoo"); // a letter added
    assert.equal(first("banaans").product.name, "Robusta Bananas"); // two neighbours swapped
  });

  test("the correction is reported", () => {
    assert.deepEqual(first("tomatos").match.typo, { word: "tomatos", fixed: "tomatoes" });
  });

  test("a misspelt alias still works (tamatr → tamatar → tomato)", () => {
    assert.equal(first("tamatr").product.name, "Hybrid Tomatoes");
  });

  test("short words and two-edit typos do not match", () => {
    assert.deepEqual(names("mlik"), [], "4 letters: no typo tolerance");
    assert.deepEqual(names("tmotos"), [], "two edits away");
  });

  test("edit distance counts a swap of neighbours as one edit", () => {
    assert.equal(editDistance("milk", "milk"), 0);
    assert.equal(editDistance("mlik", "milk"), 1);
    assert.equal(editDistance("tomatos", "tomatoes"), 1);
    assert.equal(editDistance("bananna", "bananas"), 2);
  });
});

describe("relevance and plain text", () => {
  test("name starts with the word, then name contains it, then other text, then typos", () => {
    const butter = rankProducts(PRODUCTS, "butter").map((r) => r.product.name);
    assert.deepEqual(butter.slice(0, 2), ["Butter Croissants", "Salted Butter"]);
    const milk = rankProducts(PRODUCTS, "milk");
    assert.equal(milk[0].product.name, "Toned Milk");
    assert.ok(milk.every((r, i) => i === 0 || r.match.score >= milk[i - 1].match.score));
  });

  test("an exact match ranks above a typo match", () => {
    const exact = matchProduct(PRODUCTS.find((p) => p.id === "p03")!, "tomatoes")!;
    const typo = matchProduct(PRODUCTS.find((p) => p.id === "p03")!, "tomatos")!;
    assert.ok(exact.score < typo.score);
  });

  test("every word must match, and % and _ are ordinary characters", () => {
    assert.deepEqual(names("milk shampoo"), []);
    assert.deepEqual(names("%%"), []);
    assert.deepEqual(names("_"), []);
    assert.equal(names("").length, PRODUCTS.length, "an empty query matches everything");
  });

  test("category names are searchable (vegetables → Fruits & Vegetables)", () => {
    assert.ok(names("vegetables").includes("Ooty Carrots"));
  });
});

describe("did you mean", () => {
  test("suggests the closest product word or alias when nothing matches", () => {
    assert.equal(didYouMean("mlik", PRODUCTS), "milk");
    assert.equal(didYouMean("bananna", PRODUCTS), "bananas");
    assert.equal(didYouMean("dodh", PRODUCTS), "doodh", "an alias is suggested too");
    assert.equal(didYouMean("toned mlik", PRODUCTS), "toned milk");
  });

  test("no suggestion when the query already finds something or nothing is close", () => {
    assert.equal(didYouMean("milk", PRODUCTS), null);
    assert.equal(didYouMean("zzqx", PRODUCTS), null);
    assert.equal(didYouMean("", PRODUCTS), null);
    assert.equal(didYouMean("%%", PRODUCTS), null);
  });
});
