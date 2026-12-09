/**
 * Product search shared by the API (src/services.ts) and the offline demo (lib/useRemote.ts), so
 * both modes find and order the same products.
 *
 * - Every word of the query must match (AND), as plain text in the name, brand, category or
 *   description: "%" and "_" are ordinary characters.
 * - Hindi/Hinglish words map to the English product words (doodh → milk, tamatar → tomato…).
 * - Words of 5+ letters also match a product word that is one edit away (a letter added, removed,
 *   changed, or two neighbours swapped): "tomatos", "yoghrt", "shampo".
 * - Relevance: the first word decides (name starts with it, name contains it, other text, typo),
 *   the other words break ties.
 *
 * Pure functions, no React or DOM: Node runs this file directly, so no enums or parameter properties.
 */
import { CATEGORIES } from "../data/products.ts";

/** Alias → the English words it means. Keys are lower case, one word each. */
export const SYNONYMS: Record<string, string[]> = {
  doodh: ["milk"],
  dudh: ["milk"],
  tamatar: ["tomato"],
  tamater: ["tomato"],
  anda: ["egg"],
  ande: ["egg"],
  anday: ["egg"],
  atta: ["atta", "flour"],
  aata: ["atta", "flour"],
  chawal: ["rice"],
  chaawal: ["rice"],
  pyaz: ["onion"],
  pyaaz: ["onion"],
  kanda: ["onion"],
  kela: ["banana"],
  kele: ["banana"],
  seb: ["apple"],
  dahi: ["curd", "yogurt"],
  curd: ["yogurt"],
  yoghurt: ["yogurt"],
  chai: ["chai", "tea"],
  makhan: ["butter"],
  makkhan: ["butter"],
  paneer: ["paneer", "cheese"],
  cheese: ["cheese", "paneer"],
  namak: ["salt"],
  chana: ["chana", "chickpeas"],
  chole: ["chana", "chickpeas"],
  gajar: ["carrot"],
  palak: ["spinach"],
  santra: ["orange"],
  santara: ["orange"],
  aam: ["mango"],
  badam: ["almond"],
  sarson: ["mustard"],
  tel: ["oil"],
  biscuit: ["cookie"],
  biscuits: ["cookie"],
  roti: ["bread", "atta"],
  sabun: ["wash", "soap"],
};

export interface SearchableProduct {
  name: string;
  brand: string;
  category: string;
  description: string;
}

/** How one product matched a query. Lower `score` = more relevant. */
export interface SearchMatch {
  score: number;
  /** Set when a query word only matched through an alias: { word: "doodh", means: "milk" }. */
  alias?: { word: string; means: string };
  /** Set when a query word only matched with a one-letter correction: { word: "tomatos", fixed: "tomatoes" }. */
  typo?: { word: string; fixed: string };
}

const MAX_WORDS = 5;
/** Shortest word that gets typo tolerance. Shorter words have too many one-edit neighbours. */
export const MIN_TYPO_LENGTH = 5;

/** Query words: lower case, split on spaces, at most five (as the API always did). */
export function queryWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
}

const lettersOnly = (w: string) => /^[a-z]+$/.test(w);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const categoryNames = new Map(CATEGORIES.map((c) => [c.id as string, c.name]));

/**
 * Edit distance with adjacent swaps (optimal string alignment). Strings here are single words,
 * so the full table is cheap.
 */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The alias key a query word stands for: exact, or one edit away for words of 5+ letters. */
function aliasFor(word: string): string | undefined {
  if (SYNONYMS[word]) return word;
  if (word.length < MIN_TYPO_LENGTH || !lettersOnly(word)) return undefined;
  return Object.keys(SYNONYMS).find((k) => k.length >= MIN_TYPO_LENGTH && editDistance(word, k) <= 1);
}

interface Indexed {
  name: string;
  text: string;
  /** Words that typo matching compares against: name, brand and category (not the description). */
  vocab: { word: string; inName: boolean }[];
}

const cache = new WeakMap<SearchableProduct, Indexed>();
function index(p: SearchableProduct): Indexed {
  let ix = cache.get(p);
  if (!ix) {
    const category = `${p.category} ${categoryNames.get(p.category) ?? ""}`;
    const name = p.name.toLowerCase();
    ix = {
      name,
      text: `${name} ${p.brand} ${category} ${p.description}`.toLowerCase(),
      vocab: [...words(p.name).map((word) => ({ word, inName: true })), ...words(`${p.brand} ${category}`).map((word) => ({ word, inName: false }))],
    };
    cache.set(p, ix);
  }
  return ix;
}

/** 0 name starts with it · 1 name contains it · 2 other text contains it · 3/4 typo in name/other · null no match. */
function textQuality(ix: Indexed, form: string): number | null {
  if (ix.name.startsWith(form)) return 0;
  if (ix.name.includes(form)) return 1;
  if (ix.text.includes(form)) return 2;
  return null;
}

function matchWord(ix: Indexed, word: string): { quality: number; alias?: SearchMatch["alias"]; typo?: SearchMatch["typo"] } | null {
  // The word itself, as plain text.
  const direct = textQuality(ix, word);
  if (direct === 0) return { quality: 0 };
  let best: ReturnType<typeof matchWord> = direct === null ? null : { quality: direct };

  // What it means, if it is an alias (only reported when the word itself didn't match).
  const key = aliasFor(word);
  for (const means of key ? SYNONYMS[key] : []) {
    const q = textQuality(ix, means);
    if (q !== null && (!best || q < best.quality)) best = { quality: q, alias: means === word || direct !== null ? undefined : { word, means } };
  }
  if (best) return best;

  // One edit away from a product word.
  if (word.length >= MIN_TYPO_LENGTH && lettersOnly(word)) {
    let typo: { quality: number; typo: { word: string; fixed: string } } | null = null;
    for (const v of ix.vocab) {
      if (Math.abs(v.word.length - word.length) > 1) continue;
      if (editDistance(word, v.word) <= 1) {
        const quality = v.inName ? 3 : 4;
        if (!typo || quality < typo.quality) typo = { quality, typo: { word, fixed: v.word } };
      }
    }
    if (typo) return typo;
  }
  return null;
}

/** How `p` matches `query`, or null if it doesn't. An empty query matches everything with score 0. */
export function matchProduct(p: SearchableProduct, query: string): SearchMatch | null {
  const qw = queryWords(query);
  if (!qw.length) return { score: 0 };
  const ix = index(p);
  const out: SearchMatch = { score: 0 };
  let rest = 0;
  for (const [i, w] of qw.entries()) {
    const m = matchWord(ix, w);
    if (!m) return null;
    if (i === 0) out.score = m.quality * 100;
    else rest += m.quality;
    if (m.alias && !out.alias) out.alias = m.alias;
    if (m.typo && !out.typo) out.typo = m.typo;
  }
  out.score += rest;
  return out;
}

/** The products that match, most relevant first (ties keep the input order). */
export function rankProducts<T extends SearchableProduct>(products: readonly T[], query: string): { product: T; match: SearchMatch }[] {
  const hits: { product: T; match: SearchMatch }[] = [];
  for (const product of products) {
    const match = matchProduct(product, query);
    if (match) hits.push({ product, match });
  }
  return hits.sort((a, b) => a.match.score - b.match.score);
}

/**
 * A corrected query for "did you mean …?" when `query` finds nothing: each word that matches no
 * product is replaced by the closest product word or alias (up to two edits, one for short words).
 * Returns null when there is no correction that finds something.
 */
export function didYouMean(query: string, products: readonly SearchableProduct[]): string | null {
  const qw = queryWords(query);
  if (!qw.length || rankProducts(products, query).length) return null;
  const vocab = new Set<string>(Object.keys(SYNONYMS));
  for (const p of products) for (const v of index(p).vocab) if (lettersOnly(v.word) && v.word.length >= 3) vocab.add(v.word);

  let changed = false;
  const fixed = qw.map((w) => {
    if (!lettersOnly(w) || w.length < 3 || products.some((p) => matchWord(index(p), w))) return w;
    const limit = w.length < MIN_TYPO_LENGTH ? 1 : 2;
    let best: { word: string; d: number } | null = null;
    for (const v of vocab) {
      if (Math.abs(v.length - w.length) > limit) continue;
      const d = editDistance(w, v);
      if (d <= limit && (!best || d < best.d || (d === best.d && v < best.word))) best = { word: v, d };
    }
    if (!best) return w;
    changed = true;
    return best.word;
  });
  if (!changed) return null;
  const suggestion = fixed.join(" ");
  return rankProducts(products, suggestion).length ? suggestion : null;
}
