import { useState } from "react";
import { BellOff, BellRing, Clock, MapPin, PackageCheck } from "lucide-react";
import { productById } from "../data/products.ts";
import { storeById } from "../data/stores.ts";
import type { Order } from "../data/types.ts";
import { useDemo } from "../state/DemoStore.tsx";
import { nearestInStock } from "../lib/availability.ts";
import { inr, km, timeAgo } from "../lib/format.ts";
import { href } from "../lib/router.ts";
import { PageHeader } from "../components/Layout.tsx";
import { Button, Card, EmptyState, Pill, ProductImage, SectionTitle, buttonClass } from "../components/ui.tsx";
import { useToast } from "../components/Toast.tsx";
import { HoldCountdown } from "../components/ReserveDialog.tsx";

const STATUS_TONE = { Reserved: "brand", Ready: "green", Completed: "neutral", Cancelled: "rose", Expired: "amber" } as const;

function PickupCard({ order }: { order: Order }) {
  const { setOrderStatus } = useDemo();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const store = storeById(order.storeId);
  const active = order.status === "Reserved" || order.status === "Ready";
  const total = order.items.reduce((n, l) => n + l.qty * l.price, 0);

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">Pickup code</p>
          <p className="font-display text-2xl font-extrabold tracking-wider text-slate-900">{order.pickupCode}</p>
        </div>
        <Pill tone={STATUS_TONE[order.status]}>{order.status === "Ready" ? "Ready to collect" : order.status}</Pill>
      </div>
      <ul className="mt-4 space-y-2">
        {order.items.map((l) => {
          const p = productById(l.productId)!;
          return (
            <li key={l.productId} className="flex items-center gap-3">
              <ProductImage product={p} size="sm" />
              <div className="min-w-0 flex-1">
                <a href={href("product", p.id)} className="block truncate text-sm font-medium text-slate-900 hover:text-brand-700">{p.name}</a>
                <p className="text-xs text-slate-500">{l.qty} × {inr(l.price)}</p>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 space-y-1 border-t border-slate-100 pt-3 text-sm text-slate-600">
        <p className="flex items-center gap-2"><MapPin className="size-4 text-slate-400" />{store.name}, {store.area}</p>
        {order.pickupSlot && <p className="flex items-center gap-2"><Clock className="size-4 text-slate-400" />{order.pickupSlot}</p>}
        {active && order.expiresAt && <HoldCountdown order={order} className="text-sm" />}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm"><span className="text-slate-500">Pay at store </span><span className="font-semibold tabular-nums">{inr(total)}</span></p>
        {active && !confirming && (
          <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>Cancel pickup</Button>
        )}
        {active && confirming && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-slate-600">Release the items?</span>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>Keep</Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setOrderStatus(order.id, "Cancelled");
                toast({ tone: "info", title: "Pickup cancelled", body: "The items are back on the shelf for other shoppers." });
              }}
            >
              Yes, cancel
            </Button>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-slate-400">{order.id} · placed {timeAgo(order.createdAt)}</p>
    </Card>
  );
}

export function Pickups() {
  const { data, locality, toggleAlert } = useDemo();
  const toast = useToast();
  const mine = data.orders.filter((o) => o.mine);
  const active = mine.filter((o) => o.status === "Reserved" || o.status === "Ready");
  const past = mine.filter((o) => o.status === "Completed" || o.status === "Cancelled" || o.status === "Expired");

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <PageHeader eyebrow="Shopper" title="My pickups & alerts" sub="Reservations you've made in this demo and products you're waiting for." />

      <section className="mt-8">
        <SectionTitle title="Active pickups" sub={active.length ? `${active.length} waiting to be collected` : undefined} />
        <div className="mt-4">
          {active.length === 0 ? (
            <EmptyState
              icon={PackageCheck}
              title="No pickups yet"
              body="Open any product, choose a store that has it, and reserve it. It will show up here with a pickup code."
              action={<a href={href("shop")} className={buttonClass("primary")}>Browse products</a>}
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{active.map((o) => <PickupCard key={o.id} order={o} />)}</div>
          )}
        </div>
      </section>

      <section className="mt-12">
        <SectionTitle title="Back-in-stock alerts" />
        <div className="mt-4">
          {data.alerts.length === 0 ? (
            <EmptyState icon={BellRing} title="No alerts set" body='When a product is out of stock everywhere, tap "Notify me" on it. You can try it with Greek Yogurt.' action={<a href={href("product", "p08")} className={buttonClass("secondary")}>Open Greek Yogurt</a>} />
          ) : (
            <Card>
              <ul className="divide-y divide-slate-100">
                {data.alerts.map((a) => {
                  const p = productById(a.productId)!;
                  const near = nearestInStock(p.id, data, locality);
                  const back = Boolean(a.notifiedAt) || Boolean(near);
                  return (
                    <li key={a.productId} className="flex flex-wrap items-center gap-4 px-5 py-4">
                      <ProductImage product={p} size="sm" />
                      <div className="min-w-0 flex-1 basis-48">
                        <a href={href("product", p.id)} className="font-medium text-slate-900 hover:text-brand-700">{p.name}</a>
                        <p className="text-sm text-slate-500">
                          {back && near ? `Back in stock at ${near.store.name} · ${km(near.distance)}` : `Waiting since ${timeAgo(a.createdAt)}`}
                        </p>
                      </div>
                      <Pill tone={back && near ? "green" : "amber"}>{back && near ? "Back in stock" : "Waiting"}</Pill>
                      {back && near && <a href={href("product", p.id)} className={buttonClass("primary", "sm")}>Reserve now</a>}
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove alert for ${p.name}`}
                        onClick={() => {
                          toggleAlert(p.id);
                          toast({ tone: "info", title: "Alert removed" });
                        }}
                      >
                        <BellOff className="size-4" />
                        <span className="hidden sm:inline">Remove</span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      </section>

      {past.length > 0 && (
        <section className="mt-12">
          <SectionTitle title="Past pickups" />
          <Card className="mt-4">
            <ul className="divide-y divide-slate-100">
              {past.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                  <span className="font-mono text-slate-500">{o.pickupCode}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-800">{o.items.map((l) => `${l.qty} × ${productById(l.productId)?.name}`).join(", ")}</span>
                  <Pill tone={STATUS_TONE[o.status]}>{o.status}</Pill>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </div>
  );
}
