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

export function App() {
  const [page = "", id] = useRoute();

  let content;
  let active = page;
  switch (page) {
    case "":
      content = <Home />;
      break;
    case "shop":
      content = <Shop />;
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
          <EmptyState icon={Compass} title="Page not found" body="That page doesn't exist in this demo." action={<a className={buttonClass("primary")} href={href()}>Go home</a>} />
        </div>
      );
  }

  return <Layout active={active}>{content}</Layout>;
}
