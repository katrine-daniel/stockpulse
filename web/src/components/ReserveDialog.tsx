import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CircleCheck, Clock, Minus, Plus, TriangleAlert, X } from "lucide-react";
import type { Order, Product } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { msLeft } from "../state/logic.ts";
import { HOLD_MINUTES } from "../data/seed.ts";
import { availabilityFor } from "../lib/availability.ts";
import { cx, inr, km } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { formatCountdown, useNow } from "../lib/useNow.ts";
import { Button, FreshnessTag, ProductImage, buttonClass, inputClass } from "./ui.tsx";
import { useToast } from "./Toast.tsx";

function pickupSlots() {
  const now = new Date();
  const slots: string[] = [];
  const start = new Date(now);
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 1);
  for (let i = 0; i < 2; i++) {
    const a = new Date(start.getTime() + i * 3_600_000);
    const b = new Date(a.getTime() + 3_600_000);
    const day = a.getDate() === now.getDate() ? "Today" : "Tomorrow";
    const f = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric" });
    slots.push(`${day}, ${f(a)} – ${f(b)}`);
  }
  return slots;
}

/** Countdown until a pickup hold is released. */
export function HoldCountdown({ order, className }: { order: Order; className?: string }) {
  const now = useNow(1000);
  const left = msLeft(order, now);
  const urgent = left < 15 * 60_000;
  return (
    <span className={cx("inline-flex items-center gap-1.5 tabular-nums", urgent ? "text-rose-700" : "text-slate-700", className)}>
      <Clock className="size-4" />
      {left > 0 ? <>Held for <strong className="font-semibold">{formatCountdown(left)}</strong></> : "Hold expired"}
    </span>
  );
}

export function ReserveDialog({ product, storeId, onClose }: { product: Product; storeId?: string; onClose: () => void }) {
  const { data, locality, reserve, setOrderStatus } = useDemo();
  const toast = useToast();
  const stores = availabilityFor(product.id, data, locality);
  const [store, setStore] = useState(storeId ?? stores.find((s) => s.qty > 0)?.store.id ?? stores[0].store.id);
  const current = stores.find((s) => s.store.id === store)!;
  const maxQty = Math.max(1, Math.min(5, current.qty));
  const slots = useMemo(pickupSlots, []);
  const [qty, setQty] = useState(1);
  const [name, setName] = useState("");
  const [slot, setSlot] = useState(slots[0]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Order | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const live = done ? data.orders.find((o) => o.id === done.id) ?? done : null;

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  // Keep the quantity valid if stock changes while the dialog is open.
  useEffect(() => {
    if (!done && qty > maxQty) setQty(maxQty);
  }, [maxQty, qty, done]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const r = await reserve({ storeId: store, productId: product.id, qty, customer: name, slot });
    setSubmitting(false);
    if (!r.ok) {
      const alt = stores.find((s) => s.store.id !== store && s.qty >= qty);
      setError(
        r.reason === "error"
          ? `Couldn't reserve: ${r.message} Nothing was held; try again in a moment.`
          : r.reason === "invalid"
          ? "That reservation isn't valid. Check the quantity and try again."
          : r.available === 0
            ? `Someone just took the last unit at ${current.store.name}.${alt ? ` ${alt.store.name} (${km(alt.distance)}) still has ${alt.qty}.` : ""}`
            : `Only ${r.available} left now. Lower the quantity and try again.`,
      );
      return;
    }
    setError(null);
    setDone(r.order);
    toast({ tone: "success", title: "Reserved for pickup", body: `${qty} × ${product.name} at ${current.store.name}` });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="reserve-title" className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 id="reserve-title" className="text-base font-semibold">
            {!live ? "Reserve for pickup" : live.status === "Cancelled" ? "Reservation cancelled" : "Reservation confirmed"}
          </h2>
          <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>

        <div className="flex gap-3 px-5 pt-4">
          <ProductImage product={product} size="sm" />
          <div className="min-w-0">
            <p className="font-medium text-slate-900">{product.name}</p>
            <p className="text-sm text-slate-500">{product.unit} · {inr(product.price)}</p>
          </div>
        </div>

        {live ? (
          <div className="px-5 pb-5 pt-5 text-center">
            {live.status === "Cancelled" ? (
              <>
                <p className="text-sm text-slate-600">Your hold at {current.store.name} was released. The {qty === 1 ? "unit is" : "units are"} back on the shelf.</p>
                <Button className="mt-5 w-full" onClick={onClose}>Done</Button>
              </>
            ) : (
              <>
                <CircleCheck className="mx-auto size-11 text-teal-500" strokeWidth={1.5} />
                <p className="mt-3 text-sm text-slate-500">Show this code at {current.store.name}</p>
                <p className="mt-1 font-mono text-3xl font-semibold tracking-widest text-slate-900">{live.pickupCode}</p>
                <p className="mt-3 text-sm text-slate-600">{slot}</p>
                <HoldCountdown order={live} className="mt-1 justify-center text-sm" />
                <p className="mt-3 text-xs text-slate-500">
                  {qty} {qty === 1 ? "unit was" : "units were"} taken off the shelf count. If you don't collect within {HOLD_MINUTES / 60} hours, they go back automatically.
                </p>
                <div className="mt-5 grid grid-cols-2 gap-2">
                  <a href={href("pickups")} onClick={onClose} className={buttonClass("secondary")}>My pickups</a>
                  <Button onClick={onClose}>Done</Button>
                </div>
                <button
                  className="mt-3 text-sm font-medium text-rose-700 hover:underline"
                  onClick={async () => {
                    if (await setOrderStatus(live.id, "Cancelled"))
                    toast({ tone: "info", title: "Reservation cancelled", body: "The items are back on the shelf." });
                  }}
                >
                  Cancel this reservation
                </button>
              </>
            )}
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4 px-5 pb-5 pt-4">
            <fieldset>
              <legend className="text-sm font-medium text-slate-700">Store</legend>
              <div className="mt-1.5 space-y-1.5">
                {stores.map((s) => (
                  <label
                    key={s.store.id}
                    className={cx(
                      "flex items-center gap-3 rounded-lg border px-3 py-2 text-sm",
                      s.qty === 0 ? "cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400" : "cursor-pointer",
                      store === s.store.id ? "border-brand-700 ring-1 ring-brand-700" : s.qty > 0 && "border-slate-200 hover:border-slate-300",
                    )}
                  >
                    <input type="radio" name="reserve-store" className="accent-brand-700" value={s.store.id} disabled={s.qty === 0} checked={store === s.store.id} onChange={() => { setStore(s.store.id); setError(null); }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-slate-900">{s.store.name}</span>
                      <span className="flex items-center gap-2 text-xs text-slate-500">{s.store.area} · {km(s.distance)} {s.qty > 0 && <FreshnessTag updatedAt={s.updatedAt} />}</span>
                    </span>
                    <span className={cx("shrink-0 text-xs font-medium tabular-nums", s.qty === 0 ? "text-rose-600" : "text-teal-700")}>{s.qty === 0 ? "Out" : `${s.qty} left`}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid grid-cols-[auto_1fr] items-end gap-4">
              <div>
                <span className="block text-sm font-medium text-slate-700">Quantity</span>
                <div className="mt-1.5 inline-flex items-center rounded-lg border border-slate-300">
                  <button type="button" className="grid size-10 place-items-center text-slate-600 hover:text-brand-700 disabled:text-slate-300" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} aria-label="Decrease quantity">
                    <Minus className="size-4" />
                  </button>
                  <output aria-live="polite" aria-label="Quantity" className="w-8 text-center font-semibold tabular-nums">{qty}</output>
                  <button type="button" className="grid size-10 place-items-center text-slate-600 hover:text-brand-700 disabled:text-slate-300" onClick={() => setQty((q) => Math.min(maxQty, q + 1))} disabled={qty >= maxQty} aria-label="Increase quantity">
                    <Plus className="size-4" />
                  </button>
                </div>
              </div>
              <p className="pb-2.5 text-xs text-slate-500">Max {maxQty} per pickup</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="reserve-name" className="text-sm font-medium text-slate-700">Name</label>
                <input ref={first} id="reserve-name" className={`${inputClass} mt-1.5`} placeholder="e.g. Riya" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="given-name" />
              </div>
              <div>
                <label htmlFor="reserve-slot" className="text-sm font-medium text-slate-700">Pickup time</label>
                <select id="reserve-slot" className={`${inputClass} mt-1.5`} value={slot} onChange={(e) => setSlot(e.target.value)}>
                  {slots.map((s) => <option key={s}>{s}</option>)}
                </select>
              </div>
            </div>

            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {error}
              </p>
            )}
            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <div>
                <p className="text-xs text-slate-500">Pay at pickup · held {HOLD_MINUTES / 60} h</p>
                <p className="text-xl font-semibold tabular-nums">{inr(product.price * qty)}</p>
              </div>
              <Button type="submit" disabled={current.qty === 0 || submitting}>{submitting ? "Reserving…" : "Confirm reservation"}</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
