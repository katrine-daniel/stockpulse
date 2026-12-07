// The reserve-for-pickup dialog in the offline demo: success, cancel, out of stock and quantity limits.
import { describe, expect, test, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { productById } from "../data/products.ts";
import { ReserveDialog } from "../components/ReserveDialog.tsx";
import { renderWithProviders } from "./render.tsx";

const product = (id: string) => {
  const p = productById(id);
  if (!p) throw new Error(`no sample product ${id}`);
  return p;
};
const openDialog = (id: string, storeId?: string) => renderWithProviders(<ReserveDialog product={product(id)} storeId={storeId} onClose={vi.fn()} />);
const qtyShown = () => Number(screen.getByRole("status", { name: "Quantity" }).textContent);
/** The "N left" count shown next to a store in the dialog. */
const leftAt = (container: HTMLElement, storeId: string) => {
  const label = container.querySelector<HTMLInputElement>(`input[name="reserve-store"][value="${storeId}"]`)!.closest("label")!;
  return Number(within(label).getByText(/left$/).textContent!.split(" ")[0]);
};

describe("reserve dialog (offline demo)", () => {
  test("reserves, shows a pickup code, and can cancel again", async () => {
    const { user } = openDialog("p07"); // Toned Milk: well stocked
    expect(screen.getByRole("heading", { name: "Reserve for pickup" })).toBeTruthy();

    await user.type(screen.getByLabelText("Name"), "Riya");
    await user.click(screen.getByRole("button", { name: "Increase quantity" }));
    expect(qtyShown()).toBe(2);
    await user.click(screen.getByRole("button", { name: "Confirm reservation" }));

    expect(await screen.findByRole("heading", { name: "Reservation confirmed" })).toBeTruthy();
    expect(screen.getByText(/^[A-Z0-9]{2,}-?[A-Z0-9]+$/, { selector: "p.font-mono" })).toBeTruthy();
    expect(screen.getByText(/2 units were taken off the shelf count/)).toBeTruthy();
    expect(await screen.findByText("Reserved for pickup")).toBeTruthy(); // toast

    await user.click(screen.getByRole("button", { name: "Cancel this reservation" }));
    expect(await screen.findByRole("heading", { name: "Reservation cancelled" })).toBeTruthy();
    expect(screen.getByText(/units are back on the shelf/)).toBeTruthy();
  });

  test("stock goes down by the reserved amount", async () => {
    const { user, container } = openDialog("p07", "s1");
    const before = leftAt(container, "s1");
    await user.click(screen.getByRole("button", { name: "Confirm reservation" }));
    await screen.findByRole("heading", { name: "Reservation confirmed" });
    // A new dialog for the same product (it reads the saved demo data) sees the lower count.
    const second = openDialog("p07", "s1");
    expect(leftAt(second.container, "s1")).toBe(before - 1);
  });

  test("a product that is out everywhere can't be reserved", () => {
    openDialog("p08"); // Greek yogurt: out at every sample store
    const radios = screen.getAllByRole("radio");
    expect(radios.length).toBe(5);
    expect(radios.every((r) => (r as HTMLInputElement).disabled)).toBe(true);
    expect(screen.getAllByText("Out")).toHaveLength(5);
    expect((screen.getByRole("button", { name: "Confirm reservation" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("quantity stays between 1 and the smaller of 5 and the stock left", async () => {
    const { user } = openDialog("p07");
    const minus = screen.getByRole("button", { name: "Decrease quantity" }) as HTMLButtonElement;
    const plus = screen.getByRole("button", { name: "Increase quantity" }) as HTMLButtonElement;
    expect(qtyShown()).toBe(1);
    expect(minus.disabled).toBe(true);
    for (let i = 0; i < 8; i++) if (!plus.disabled) await user.click(plus);
    expect(qtyShown()).toBe(5);
    expect(plus.disabled).toBe(true);
    expect(screen.getByText("Max 5 per pickup")).toBeTruthy();
  });

  test("a store with only a few left caps the quantity at its stock", async () => {
    const { user, container } = openDialog("p13"); // Butter Croissants: only one store has any
    const inStock = [...container.querySelectorAll<HTMLInputElement>('input[name="reserve-store"]')].filter((r) => !r.disabled);
    expect(inStock).toHaveLength(1);
    const left = leftAt(container, inStock[0].value);
    expect(left).toBeLessThan(5);
    const plus = screen.getByRole("button", { name: "Increase quantity" }) as HTMLButtonElement;
    for (let i = 0; i < 8; i++) if (!plus.disabled) await user.click(plus);
    expect(qtyShown()).toBe(left);
    expect(screen.getByText(`Max ${left} per pickup`)).toBeTruthy();
  });
});
