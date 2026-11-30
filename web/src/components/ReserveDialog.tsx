import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CircleCheck, Clock, MapPin, Minus, Plus, TriangleAlert, X } from "lucide-react";
import type { Product, Store } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { inr, km } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { Button, ProductImage, buttonClass, inputClass } from "./ui.tsx";
import { useToast } from "./Toast.tsx";

function pickupSlots() {
  const now = new Date();
  const slots: string[] = [];
  const start = new Date(now);
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 1);
  for (let i = 0; i < 4; i++) {
    const a = new Date(start.getTime() + i * 3_600_000);
    const b = new Date(a.getTime() + 3_600_000);
    const day = a.getDate() === now.getDate() ? "Today" : "Tomorrow";
    const f = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric" });
    slots.push(`${day}, ${f(a)} – ${f(b)}`);
  }
  return slots;
}

export function ReserveDialog({ product, store, distance, onClose }: { product: Product; store: Store; distance: number; onClose: () => void }) {
  const { qty: getQty, reserve } = useDemo();
  const toast = useToast();
  const available = getQty(store.id, product.id);
  const maxQty = Math.max(1, Math.min(5, available));
  const slots = useMemo(pickupSlots, []);
  const [qty, setQty] = useState(1);
  const [name, setName] = useState("");
  const [slot, setSlot] = useState(slots[0]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ code: string; id: string } | null>(null);
  const first = useRef<HTMLInputElement>(null);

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

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const r = reserve({ storeId: store.id, productId: product.id, qty, customer: name, slot });
    if (!r.ok) {
      setError(r.available === 0 ? "Someone just took the last unit. This store is now out of stock." : `Only ${r.available} left now. Lower the quantity and try again.`);
      setQty(Math.max(1, Math.min(qty, r.available)));
      return;
    }
    setDone({ code: r.order.pickupCode, id: r.order.id });
    toast({ tone: "success", title: "Reserved for pickup", body: `${qty} × ${product.name} at ${store.name}` });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-neutral-950/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="reserve-title" className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4">
          <h2 id="reserve-title" className="text-base font-bold">{done ? "Reservation confirmed" : "Reserve for pickup"}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>

        <div className="flex gap-3 px-5 pt-4">
          <ProductImage product={product} size="sm" />
          <div className="min-w-0">
            <p className="font-semibold text-neutral-900">{product.name}</p>
            <p className="text-sm text-neutral-500">{product.unit} · {inr(product.price)}</p>
          </div>
        </div>
        <div className="mx-5 mt-3 flex items-start gap-2 rounded-xl bg-neutral-50 p-3 text-sm">
          <MapPin className="mt-0.5 size-4 shrink-0 text-violet-600" />
          <div className="min-w-0">
            <p className="font-medium text-neutral-900">{store.name} · {store.area}</p>
            <p className="text-neutral-500">{km(distance)} away · open {store.hours}</p>
          </div>
        </div>

        {done ? (
          <div className="px-5 pb-5 pt-5 text-center">
            <CircleCheck className="mx-auto size-12 text-emerald-500" strokeWidth={1.5} />
            <p className="mt-3 text-sm text-neutral-500">Show this code at the counter</p>
            <p className="mt-1 font-display text-4xl font-extrabold tracking-wider text-neutral-900">{done.code}</p>
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-3 py-1 text-sm text-violet-700">
              <Clock className="size-4" /> {slot} · held for 2 hours
            </p>
            <p className="mt-3 text-sm text-neutral-500">
              {qty} {qty === 1 ? "unit was" : "units were"} taken off the shelf count, so nobody else can reserve {qty === 1 ? "it" : "them"}.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-2">
              <a href={href("pickups")} onClick={onClose} className={buttonClass("secondary")}>View my pickups</a>
              <Button onClick={onClose}>Done</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4 px-5 pb-5 pt-4">
            <div>
              <label htmlFor="reserve-qty" className="text-sm font-medium text-neutral-700">Quantity</label>
              <div className="mt-1.5 flex items-center gap-3">
                <div className="inline-flex items-center rounded-xl ring-1 ring-inset ring-neutral-200">
                  <button type="button" className="grid size-10 place-items-center text-neutral-600 hover:text-violet-700 disabled:text-neutral-300" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} aria-label="Decrease quantity">
                    <Minus className="size-4" />
                  </button>
                  <output id="reserve-qty" className="w-8 text-center font-semibold tabular-nums">{qty}</output>
                  <button type="button" className="grid size-10 place-items-center text-neutral-600 hover:text-violet-700 disabled:text-neutral-300" onClick={() => setQty((q) => Math.min(maxQty, q + 1))} disabled={qty >= maxQty} aria-label="Increase quantity">
                    <Plus className="size-4" />
                  </button>
                </div>
                <span className="text-sm text-neutral-500">{available} available · max {maxQty} per pickup</span>
              </div>
            </div>
            <div>
              <label htmlFor="reserve-name" className="text-sm font-medium text-neutral-700">Name for the order</label>
              <input ref={first} id="reserve-name" className={`${inputClass} mt-1.5`} placeholder="e.g. Riya" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="given-name" />
            </div>
            <div>
              <label htmlFor="reserve-slot" className="text-sm font-medium text-neutral-700">Pickup time</label>
              <select id="reserve-slot" className={`${inputClass} mt-1.5`} value={slot} onChange={(e) => setSlot(e.target.value)}>
                {slots.map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {error}
              </p>
            )}
            <div className="flex items-center justify-between border-t border-neutral-100 pt-4">
              <div>
                <p className="text-xs text-neutral-500">Pay at pickup</p>
                <p className="font-display text-xl font-bold tabular-nums">{inr(product.price * qty)}</p>
              </div>
              <Button type="submit" disabled={available === 0}>Confirm reservation</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
