// Search suggestions in "Live API" mode: results come from GET /api/products/search.
import { describe, expect, test, vi } from "vitest";
import { screen } from "@testing-library/react";
import { installFakeApi } from "./fakeApi.ts";
import { renderApp } from "./render.tsx";

vi.hoisted(() => {
  vi.stubEnv("VITE_API_URL", "http://api.test");
});

describe("product search (API)", () => {
  test("sends the alias to the API and labels the suggestion with it", async () => {
    const { requests } = installFakeApi();
    const { user } = renderApp();
    await user.type(await screen.findByRole("combobox", { name: "Search products" }), "anda");
    expect(await screen.findByRole("option", { name: /anda → Farm Eggs/ })).toBeTruthy();
    const searches = requests.filter((r) => r.path === "/api/products/search" && r.query.get("q") === "anda");
    expect(searches.length).toBeGreaterThan(0);
    expect(searches[0].query.get("sort")).toBe("relevance");
  });
});
