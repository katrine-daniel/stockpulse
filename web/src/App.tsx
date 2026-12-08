import { Suspense, lazy } from "react";
import { Compass } from "lucide-react";
import { useRoute, href } from "./lib/router.ts";
import { Layout } from "./components/Layout.tsx";
import { EmptyState, Skeleton, buttonClass } from "./components/ui.tsx";
import { Shop } from "./pages/Shop.tsx";
import { ProductDetail } from "./pages/ProductDetail.tsx";
import { Pickups } from "./pages/Pickups.tsx";
import { Connecting } from "./components/Connecting.tsx";
import { useDemo } from "./state/DemoStore.tsx";

// Pages most shoppers never open load on demand, so the first visit only downloads the shop.
const Home = lazy(() => import("./pages/Home.tsx").then((m) => ({ default: m.Home })));
const Retailer = lazy(() => import("./pages/Retailer.tsx").then((m) => ({ default: m.Retailer })));
const Simulator = lazy(() => import("./pages/Simulator.tsx").then((m) => ({ default: m.Simulator })));
const Stores = lazy(() => import("./pages/Stores.tsx").then((m) => ({ default: m.Stores })));

/** Placeholder while a lazily loaded page downloads (usually a fraction of a second). */
function PageSkeleton() {
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-8" role="status" aria-label="Loading page">
      <Skeleton className="h-8 w-1/3" />
      <Skeleton className="h-4 w-1/2" />
      <div className="grid gap-4 pt-2 sm:grid-cols-3">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export function App() {
  const { mode } = useDemo();
  const [page = "", id] = useRoute();

  let content;
  let active = page;
  switch (page) {
    // The shopper app is the landing page; #/shop stays as an alias for old links.
    case "":
    case "shop":
      content = <Shop />;
      active = "shop";
      break;
    case "about":
      content = <Home />;
      break;
    case "stores":
      content = <Stores initial={id} />;
      break;
    case "product":
      content = <ProductDetail key={id} id={id ?? ""} />;
      active = "shop";
      break;
    case "pickups":
      content = <Pickups />;
      break;
    case "retailer":
      content = <Retailer />;
      break;
    case "simulator":
      content = <Simulator />;
      break;
    default:
      content = (
        <div className="mx-auto max-w-3xl px-4 py-16">
          <EmptyState icon={Compass} title="Page not found" body="That page doesn't exist in this demo." action={<a className={buttonClass("primary")} href={href()}>Go to the shop</a>} />
        </div>
      );
  }

  return <Layout active={active}>{mode === "connecting" ? <Connecting /> : <Suspense fallback={<PageSkeleton />}>{content}</Suspense>}</Layout>;
}
