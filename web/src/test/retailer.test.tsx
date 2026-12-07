// Retailer sign-in in "Live API" mode, against the fake API: success, wrong password, store scope and sign-out.
import { beforeEach, describe, expect, test, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { installFakeApi } from "./fakeApi.ts";
import { renderApp } from "./render.tsx";
import { signOut } from "../lib/auth.ts";
import { DEMO_ACCOUNTS } from "../lib/session.ts";

// The API URL is read when lib/api.ts loads, so it must be set before any app module is imported.
vi.hoisted(() => {
  vi.stubEnv("VITE_API_URL", "http://api.test");
});

beforeEach(() => signOut());

async function openSignIn() {
  const r = renderApp("#/retailer");
  expect(await screen.findByRole("heading", { name: "Sign in to manage stock" })).toBeTruthy();
  return r;
}

async function signInAs(user: ReturnType<typeof renderApp>["user"], email: string, password: string) {
  await user.type(screen.getByLabelText("Email"), email);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("retailer sign-in (Live API mode)", () => {
  test("the sign-in card shows the demo accounts, clearly labelled demo only", async () => {
    const { requests } = installFakeApi();
    await openSignIn();
    expect(requests[0].path).toBe("/health");
    expect(screen.getByText("Demo only")).toBeTruthy();
    expect(screen.getByText(DEMO_ACCOUNTS.admin)).toBeTruthy();
    expect(screen.getByText(DEMO_ACCOUNTS.password)).toBeTruthy();
    expect(screen.getByText("Live API · sample data")).toBeTruthy();
  });

  test("signs in, sends the token with retailer requests and shows who is signed in", async () => {
    const { requests } = installFakeApi();
    const { user } = await openSignIn();
    await signInAs(user, DEMO_ACCOUNTS.admin, DEMO_ACCOUNTS.password);

    expect(await screen.findByText(DEMO_ACCOUNTS.admin)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeTruthy();
    const login = requests.find((r) => r.path === "/api/auth/login")!;
    expect(login.method).toBe("POST");
    expect(login.body).toEqual({ email: DEMO_ACCOUNTS.admin, password: DEMO_ACCOUNTS.password });
    // The token lives in this tab's sessionStorage only.
    expect(sessionStorage.getItem("stockpulse-session")).toContain("test-token-1");
    expect(localStorage.getItem("stockpulse-session")).toBeNull();
    // Signing in reloads reservations with the token, so the retailer sees full details.
    await vi.waitFor(() => expect(requests.some((r) => r.path === "/api/reservations" && r.headers.Authorization === "Bearer test-token-1")).toBe(true));
  });

  test("a wrong password shows a clear error and stays signed out", async () => {
    installFakeApi();
    const { user } = await openSignIn();
    await signInAs(user, DEMO_ACCOUNTS.admin, "not-the-password");

    expect((await screen.findByRole("alert")).textContent).toBe("Email or password is incorrect.");
    expect(screen.getByRole("heading", { name: "Sign in to manage stock" })).toBeTruthy();
    expect(sessionStorage.getItem("stockpulse-session")).toBeNull();
  });

  test("the Use button fills in a demo account", async () => {
    installFakeApi();
    const { user } = await openSignIn();
    const row = screen.getByText(DEMO_ACCOUNTS.retailer("s2")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Use" }));
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe(DEMO_ACCOUNTS.retailer("s2"));
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe(DEMO_ACCOUNTS.password);
  });

  test("a store retailer only gets their own store in the store picker", async () => {
    installFakeApi();
    const { user } = await openSignIn();
    await signInAs(user, DEMO_ACCOUNTS.retailer("s2"), DEMO_ACCOUNTS.password);
    await screen.findByText(DEMO_ACCOUNTS.retailer("s2"));
    const picker = screen.getByRole("combobox", { name: "Store" }) as HTMLSelectElement;
    expect([...picker.options].map((o) => o.value)).toEqual(["s2"]);
    expect(picker.disabled).toBe(true);
  });

  test("an admin can pick any store or all of them", async () => {
    installFakeApi();
    const { user } = await openSignIn();
    await signInAs(user, DEMO_ACCOUNTS.admin, DEMO_ACCOUNTS.password);
    await screen.findByText(DEMO_ACCOUNTS.admin);
    const picker = screen.getByRole("combobox", { name: "Store" }) as HTMLSelectElement;
    expect(picker.options.length).toBe(6); // all stores + 5 stores
    expect(picker.disabled).toBe(false);
  });

  test("signing out returns to the sign-in card and forgets the token", async () => {
    installFakeApi();
    const { user } = await openSignIn();
    await signInAs(user, DEMO_ACCOUNTS.admin, DEMO_ACCOUNTS.password);
    await user.click(await screen.findByRole("button", { name: /Sign out/ }));

    expect(await screen.findByRole("heading", { name: "Sign in to manage stock" })).toBeTruthy();
    expect(sessionStorage.getItem("stockpulse-session")).toBeNull();
  });

  test("a rejected token (401) on a retailer action signs out and asks to sign in again", async () => {
    installFakeApi((req) =>
      req.method === "PATCH" ? { status: 401, body: { error: { code: "unauthorized", message: "Your sign-in has expired. Please sign in again." } } } : undefined,
    );
    const { user } = await openSignIn();
    await signInAs(user, DEMO_ACCOUNTS.retailer("s1"), DEMO_ACCOUNTS.password);
    await screen.findByText(DEMO_ACCOUNTS.retailer("s1"));

    await user.click(screen.getAllByRole("button", { name: /^Add one / })[0]);
    expect(await screen.findByRole("heading", { name: "Sign in to manage stock" })).toBeTruthy();
    expect(screen.getAllByText("Your sign-in has expired. Please sign in again.").length).toBeGreaterThan(0);
  });
});
