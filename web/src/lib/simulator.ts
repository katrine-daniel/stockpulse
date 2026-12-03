/**
 * Stockout impact simulation. Pure functions, so the numbers on the Simulator page are computed
 * from its inputs (and tested in test/web-logic.test.ts), never hard-coded.
 *
 * The same crowd shops twice. Without StockPulse, shoppers trust last night's count: they go to
 * their usual store, and if the shelf is empty half of them try the next store. With StockPulse,
 * they see live counts and go straight to a store that has enough, or stay home if none does.
 */
import { rng } from "../data/seed.ts";

export type Mode = "without" | "with";
export type EventKind = "bought" | "redirected" | "wasted" | "retried" | "informed";

export interface SimParams {
  stores: number; // 1–5
  stock: number; // starting units per store
  customers: number; // how many shoppers want the product
  demand: number; // units each shopper wants
  price: number; // ₹ per unit
}

/** State of one scenario after a given number of shoppers. */
export interface Snap {
  stocks: number[];
  served: number;
  wasted: number;
  missed: number;
  event?: { text: string; kind: EventKind; who: string };
}

const PREFERENCE = [0.34, 0.24, 0.18, 0.14, 0.1]; // the first store is the busiest
const NAMES = ["Aanya", "Rahul", "Simran", "Kunal", "Neha", "Vihaan", "Pooja", "Aditya", "Mehak", "Sahil", "Ritika", "Karan", "Divya", "Yash", "Isha", "Manav", "Tanvi", "Arnav", "Riya", "Om"];

export function simulate(p: SimParams, areas: string[]): Record<Mode, Snap[]> {
  const n = Math.max(1, Math.min(5, Math.round(p.stores)));
  const rand = rng(n * 1009 + p.stock * 37 + p.customers * 7 + p.demand);
  const weights = PREFERENCE.slice(0, n);
  const total = weights.reduce((a, b) => a + b, 0);
  const crowd = Array.from({ length: p.customers }, (_, i) => {
    let r = rand() * total, pref = 0;
    while (pref < n - 1 && r > weights[pref]) r -= weights[pref++];
    return { name: NAMES[i % NAMES.length], pref, retries: rand() < 0.5 };
  });
  const d = p.demand;
  const area = (i: number) => areas[i] ?? `Store ${i + 1}`;

  const run = (mode: Mode): Snap[] => {
    let s: Snap = { stocks: Array(n).fill(p.stock), served: 0, wasted: 0, missed: 0 };
    const out = [s];
    for (const c of crowd) {
      const stocks = [...s.stocks];
      let { served, wasted, missed } = s;
      let event: Snap["event"];
      if (stocks[c.pref] >= d) {
        stocks[c.pref] -= d;
        served++;
        event = { kind: "bought", who: c.name, text: `bought ${d} at ${area(c.pref)}` };
      } else if (mode === "with") {
        const alt = [...Array(n).keys()].map((k) => (c.pref + k) % n).find((k) => stocks[k] >= d);
        if (alt !== undefined) {
          stocks[alt] -= d;
          served++;
          event = { kind: "redirected", who: c.name, text: `saw ${area(c.pref)} was out and went to ${area(alt)} instead` };
        } else {
          missed++;
          event = { kind: "informed", who: c.name, text: "saw it was sold out everywhere and didn't make the trip" };
        }
      } else {
        wasted++;
        const next = (c.pref + 1) % n;
        if (c.retries && n > 1 && stocks[next] >= d) {
          stocks[next] -= d;
          served++;
          event = { kind: "retried", who: c.name, text: `found ${area(c.pref)} empty, then drove to ${area(next)} and got it` };
        } else {
          if (c.retries && n > 1) wasted++;
          missed++;
          event = { kind: "wasted", who: c.name, text: c.retries && n > 1 ? `found ${area(c.pref)} and ${area(next)} both empty` : `drove to ${area(c.pref)} because the app said in stock; the shelf was empty` };
        }
      }
      s = { stocks, served, wasted, missed, event };
      out.push(s);
    }
    return out;
  };
  return { without: run("without"), with: run("with") };
}

export interface Impact {
  customers: number;
  served: number;
  missed: number;
  /** Share of shoppers who got the product. */
  fulfilment: number;
  /** Share of shoppers who left without it. */
  stockoutRate: number;
  lostUnits: number;
  lostRevenue: number;
  revenue: number;
  wastedVisits: number;
  /** Units still on a shelf at the end while shoppers missed out (stock in the wrong place). */
  strandedUnits: number;
}

/** Business impact of a scenario after `t` shoppers. */
export function impact(snap: Snap, t: number, p: SimParams): Impact {
  const customers = Math.max(0, t);
  const lostUnits = snap.missed * p.demand;
  const strandedUnits = snap.missed > 0 ? snap.stocks.reduce((a, b) => a + b, 0) : 0;
  return {
    customers,
    served: snap.served,
    missed: snap.missed,
    fulfilment: customers ? snap.served / customers : 0,
    stockoutRate: customers ? snap.missed / customers : 0,
    lostUnits,
    lostRevenue: lostUnits * p.price,
    revenue: snap.served * p.demand * p.price,
    wastedVisits: snap.wasted,
    strandedUnits,
  };
}
