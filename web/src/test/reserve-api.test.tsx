// The reserve dialog against the API: the request it sends, and a server-side out-of-stock answer.
import { describe, expect, test, vi } from "vitest";
import { screen } from "@testing-library/react";
import { productById } from "../data/products.ts";
import { ReserveDialog } from "../components/ReserveDialog.tsx";
import { installFakeApi, type FakeRequest } from "./fakeApi.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { renderWithProviders } from "./render.tsx";

vi.hoisted(() => {
  vi.stubEnv("VITE_API_URL", "http://api.test");
});

const order = (req: FakeRequest) => {
  const b = req.body as { storeId: string; productId: string; qty: number; customer: string; pickupSlot: string };
  return {
    id: "ORD-API-1", pickupCode: "SP-4821", storeId: b.storeId, customer: b.customer, items: [{ productId: b.productId, qty: b.qty, price: 68 }],
    status: "Reserved", channel: "Pickup", pickupSlot: b.pickupSlot, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 7_200_000).toISOString(), mine: true,
  };
};

/** Opens the dialog for Toned Milk at store s1 once the app has connected to the (fake) API. */
function LiveDialog() {
  const { mode } = useDemo();
  return mode === "api" ? <ReserveDialog product={productById("p07")!} storeId="s1" onClose={() => {}} /> : <p>{mode}</p>;
}
const openLiveDialog = async () => {
  const r = renderWithProviders(<LiveDialog />);
  await screen.findByRole("heading", { name: "Reserve for pickup" });
  return r;
};

describe("reserve dialog (Live API mode)", () => {
  test("sends one POST with an Idempotency-Key and shows the server's pickup code", async () => {
    const { requests } = installFakeApi((req) => (req.method === "POST" && req.path === "/api/reservations" ? { status: 201, body: { data: order(req) } } : undefined));
    const { user } = await openLiveDialog();

    await user.type(screen.getByLabelText("Name"), "Kabir");
    await user.click(screen.getByRole("button", { name: "Confirm reservation" }));

    expect(await screen.findByText("SP-4821")).toBeTruthy();
    const posts = requests.filter((r) => r.method === "POST" && r.path === "/api/reservations");
    expect(posts).toHaveLength(1);
    expect(posts[0].headers["Idempotency-Key"]).toMatch(/.{8,}/);
    expect(posts[0].body).toMatchObject({ storeId: "s1", productId: "p07", qty: 1, customer: "Kabir" });
  });

  test("a sold-out answer from the server explains it and holds nothing", async () => {
    installFakeApi((req) =>
      req.method === "POST" && req.path === "/api/reservations"
        ? { status: 409, body: { error: { code: "insufficient_stock", message: "Not enough stock.", details: { available: 0 } } } }
        : undefined,
    );
    const { user } = await openLiveDialog();
    await user.click(await screen.findByRole("button", { name: "Confirm reservation" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Someone just took the last unit at/);
    expect(screen.getByRole("heading", { name: "Reserve for pickup" })).toBeTruthy();
  });

  test("a partial answer asks for a lower quantity", async () => {
    installFakeApi((req) =>
      req.method === "POST" && req.path === "/api/reservations"
        ? { status: 409, body: { error: { code: "insufficient_stock", message: "Not enough stock.", details: { available: 1 } } } }
        : undefined,
    );
    const { user } = await openLiveDialog();
    await user.click(await screen.findByRole("button", { name: "Increase quantity" }));
    await user.click(screen.getByRole("button", { name: "Confirm reservation" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Only 1 left now/);
  });
});
