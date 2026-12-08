// When the API can't be reached, the app falls back to the offline demo, says so, and can retry.
import { describe, expect, test, vi } from "vitest";
import { screen } from "@testing-library/react";
import { installFakeApi, installUnreachableApi } from "./fakeApi.ts";
import { renderApp } from "./render.tsx";

vi.hoisted(() => {
  vi.stubEnv("VITE_API_URL", "http://api.test");
});

describe("offline-demo fallback", () => {
  test("an unreachable API shows the offline banner, and Retry connects once it is back", async () => {
    const unreachable = installUnreachableApi();
    const { user } = renderApp();

    expect(await screen.findByText(/The StockPulse API isn't reachable right now/)).toBeTruthy();
    expect(screen.getByText("Offline demo", { selector: "span" })).toBeTruthy();
    expect(unreachable).toHaveBeenCalled();
    // The shop still works on local sample data.
    expect(await screen.findByRole("heading", { name: /All products/ })).toBeTruthy();

    installFakeApi();
    await user.click(screen.getByRole("button", { name: "Try the API again" }));
    expect(await screen.findByText("Live API · sample data")).toBeTruthy();
    expect(screen.queryByText(/isn't reachable/)).toBeNull();
  });

  test("the offline demo needs no sign-in for the retailer page", async () => {
    installUnreachableApi();
    renderApp("#/retailer");
    await screen.findByText(/isn't reachable right now/);
    // The Retailer page is loaded on demand, so wait for it before checking there's no sign-in card.
    expect(await screen.findByRole("heading", { level: 1, name: "Inventory" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Sign in to manage stock" })).toBeNull();
  });

  test("while a sleeping server wakes up, the shopper can switch to the offline demo", { timeout: 15_000 }, async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); // never answers
    const { user } = renderApp();
    expect(screen.getByRole("heading", { name: "Connecting to StockPulse" })).toBeTruthy();

    const button = await screen.findByRole("button", { name: "Use the offline demo instead" }, { timeout: 6_000 });
    expect(screen.getByText(/can take up to a minute/)).toBeTruthy();
    await user.click(button);
    expect(await screen.findByText(/You switched to local sample data/)).toBeTruthy();
    expect(await screen.findByRole("heading", { name: /All products/ })).toBeTruthy();
  });
});
