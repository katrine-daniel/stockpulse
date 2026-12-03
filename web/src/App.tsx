import { Compass } from "lucide-react";
import { useRoute, href } from "./lib/router.ts";
import { Layout } from "./components/Layout.tsx";
import { EmptyState, buttonClass } from "./components/ui.tsx";
import { Home } from "./pages/Home.tsx";
import { Shop } from "./pages/Shop.tsx";
import { ProductDetail } from "./pages/ProductDetail.tsx";
import { Pickups } from "./pages/Pickups.tsx";
import { Retailer } from "./pages/Retailer.tsx";
import { Simulator } from "./pages/Simulator.tsx";
import { Stores } from "./pages/Stores.tsx";
import { Connecting } from "./components/Connecting.tsx";
import { useDemo } from "./state/DemoStore.tsx";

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

  return <Layout active={active}>{mode === "connecting" ? <Connecting /> : content}</Layout>;
}
