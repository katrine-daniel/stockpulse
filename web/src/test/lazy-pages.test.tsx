// The Retailer, Simulator, Stores and How-it-works pages are split into their own bundles and loaded
// on demand: a skeleton shows while one downloads, then the page renders as before.
import { describe, expect, test } from "vitest";
import { screen } from "@testing-library/react";
import { renderApp } from "./render.tsx";

const PAGES: [route: string, heading: string | RegExp][] = [
  ["#/retailer", "Inventory"],
  ["#/simulator", "How much does an empty shelf cost?"],
  ["#/stores", "Stores near you"],
  ["#/about", /Why do shoppers visit stores only to find items unavailable/],
];

describe("lazily loaded pages", () => {
  // Runs first: once a page has loaded, React reuses it and no longer shows the skeleton.
  test("the skeleton is shown while a page loads", async () => {
    renderApp("#/simulator");
    // Before the page's bundle resolves, the placeholder stands in for it.
    expect(screen.getByRole("status", { name: "Loading page" })).toBeTruthy();
    await screen.findByRole("heading", { level: 1, name: "How much does an empty shelf cost?" });
  });

  for (const [route, heading] of PAGES) {
    test(`${route} loads on demand and renders its page`, async () => {
      renderApp(route);
      expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Loading page" })).toBeNull();
    });
  }

  test("the shop (landing page) is in the main bundle and renders without a skeleton", async () => {
    renderApp("#/");
    expect(screen.queryByRole("status", { name: "Loading page" })).toBeNull();
    expect(await screen.findByRole("heading", { name: /All products/ })).toBeTruthy();
  });
});
