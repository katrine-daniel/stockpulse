// Shopper search in the offline demo: results, suggestions and the empty state.
import { describe, expect, test } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderApp } from "./render.tsx";

const searchBox = () => screen.getByRole("combobox", { name: "Search products" });
const resultsHeading = () => screen.getByRole("heading", { level: 2, name: /results?|All products|Checking stores/ });

describe("product search (offline demo)", () => {
  test("shows all products first, then only matching results", async () => {
    const { user } = renderApp();
    expect(await screen.findByRole("heading", { name: /All products/ })).toBeTruthy();

    await user.type(searchBox(), "milk");
    expect(await screen.findByRole("heading", { name: /^\d+ results?/})).toBeTruthy();
    const cards = screen.getAllByRole("article");
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.some((c) => within(c).queryByText("Toned Milk"))).toBe(true);
    expect(resultsHeading().textContent).toContain(`${cards.length} result`);
  });

  test("suggests matching products and categories while typing", async () => {
    const { user } = renderApp();
    await user.click(searchBox());
    // Before typing: popular products.
    const popular = await screen.findByRole("listbox");
    expect(within(popular).getByText(/Popular near/)).toBeTruthy();

    await user.type(searchBox(), "dairy");
    const options = await screen.findAllByRole("option");
    expect(options.some((o) => o.textContent?.includes("Dairy") && o.textContent.includes("Category"))).toBe(true);

    await user.clear(searchBox());
    await user.type(searchBox(), "toned");
    expect(await screen.findByRole("option", { name: /Toned Milk/ })).toBeTruthy();

    // Keyboard: arrow down + Enter opens the product page.
    await user.keyboard("{ArrowDown}{Enter}");
    expect(window.location.hash).toMatch(/^#\/product\/p\d+$/);
  });

  test("no matches shows a helpful empty state that clears the filters", async () => {
    const { user } = renderApp();
    await user.type(searchBox(), "zzqx");
    expect(await screen.findByText("No products match")).toBeTruthy();
    expect(screen.getByText(/No results for "zzqx"/)).toBeTruthy();
    expect(screen.queryByText(/did you mean/)).toBeNull();
    // Popular products so the page is never a dead end.
    const popular = screen.getByRole("list", { name: "Popular products" });
    expect(within(popular).getAllByRole("link").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByRole("heading", { name: /All products/ })).toBeTruthy();
    expect((searchBox() as HTMLInputElement).value).toBe("");
  });

  test("the in-stock filter hides products that are out everywhere", async () => {
    const { user } = renderApp();
    await user.type(searchBox(), "greek");
    expect(await screen.findByRole("heading", { name: /^1 result(?!s)/ })).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "In stock only" }));
    // Greek yogurt is out of stock at every sample store.
    expect(await screen.findByText("No products match")).toBeTruthy();
  });

  test("Hindi names find the English product and the suggestion shows the alias", async () => {
    const { user } = renderApp();
    await user.type(searchBox(), "doodh");
    expect(await screen.findByRole("option", { name: /doodh → Toned Milk/ })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: /^1 result(?!s)/ })).toBeTruthy();
    expect(within(screen.getByRole("article")).getByText("Toned Milk")).toBeTruthy();

    await user.clear(searchBox());
    await user.type(searchBox(), "chawal");
    expect(await screen.findByRole("option", { name: /chawal → Basmati Rice/ })).toBeTruthy();
  });

  test("a one-letter typo still finds the product", async () => {
    const { user } = renderApp();
    await user.type(searchBox(), "tomatos");
    expect(await screen.findByRole("option", { name: /Hybrid Tomatoes/ })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: /^1 result(?!s)/ })).toBeTruthy();
  });

  test("no matches offers \"did you mean\" in the empty state and in the suggestions", async () => {
    const { user } = renderApp();
    await user.type(searchBox(), "mlik");
    expect(await screen.findByText("No products match")).toBeTruthy();
    expect(screen.getByText(/No results for "mlik" — did you mean/)).toBeTruthy();
    expect(await screen.findByRole("option", { name: /Did you mean milk\?/ })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: 'Search for "milk"' }));
    expect((searchBox() as HTMLInputElement).value).toBe("milk");
    expect(await screen.findByRole("heading", { name: /^\d+ results?/ })).toBeTruthy();
    expect(screen.getAllByRole("article").some((c) => within(c).queryByText("Toned Milk"))).toBe(true);
  });

  test("picking the \"did you mean\" suggestion corrects the search", async () => {
    const { user } = renderApp();
    await user.type(searchBox(), "bananna");
    await user.click(await screen.findByRole("option", { name: /Did you mean bananas\?/ }));
    expect((searchBox() as HTMLInputElement).value).toBe("bananas");
    expect(await screen.findByRole("option", { name: /Robusta Bananas/ })).toBeTruthy();
  });
});
