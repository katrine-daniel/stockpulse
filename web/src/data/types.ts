export type CategoryId =
  | "fruits-veg"
  | "dairy-eggs"
  | "bakery"
  | "staples"
  | "snacks-drinks"
  | "personal-care"
  | "household";

export type IconName =
  | "Apple" | "Banana" | "Carrot" | "Cherry" | "Citrus" | "LeafyGreen"
  | "Milk" | "IceCreamBowl" | "Cuboid" | "Egg" | "Sandwich" | "Croissant"
  | "Cookie" | "Wheat" | "Soup" | "Bean" | "Droplet" | "Mountain"
  | "Popcorn" | "Nut" | "Coffee" | "Leaf" | "CupSoda" | "Droplets"
  | "ShowerHead" | "Sun" | "Utensils" | "WashingMachine" | "SprayCan";

export interface Category {
  id: CategoryId;
  name: string;
  /** Tailwind classes for the product image tile. */
  tile: string;
  /** Tailwind class for the icon colour. */
  ink: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  brand: string;
  category: CategoryId;
  unit: string;
  price: number; // rupees
  mrp: number; // rupees
  description: string;
  icon: IconName;
  rating: number;
  reviews: number;
  /** At or below this many units a store is "low stock". */
  reorderLevel: number;
}

export interface Store {
  id: string;
  name: string;
  area: string;
  address: string;
  lat: number;
  lng: number;
  hours: string;
}

export interface Locality {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

/** Stock per store and product, keyed "storeId:productId". */
export type Inventory = Record<string, number>;

export type OrderStatus = "Reserved" | "Ready" | "Completed" | "Cancelled" | "Expired";

export interface OrderLine {
  productId: string;
  qty: number;
  price: number;
}

export interface Order {
  id: string;
  pickupCode: string;
  storeId: string;
  customer: string;
  items: OrderLine[];
  status: OrderStatus;
  channel: "Pickup" | "In-store";
  /** True when placed from the shopper app in this demo. */
  mine: boolean;
  /**
   * API only: true when the server sent the public view (customer name shortened, pickup code
   * hidden) because this browser didn't place it and no retailer for its store is signed in.
   */
  redacted?: boolean;
  pickupSlot?: string;
  createdAt: string;
  /** Pickup holds release their units back to the shelf after this time. */
  expiresAt?: string;
}

export type MovementType = "sale" | "restock" | "adjustment" | "reservation" | "release";

export interface Movement {
  id: string;
  at: string;
  storeId: string;
  productId: string;
  type: MovementType;
  delta: number;
  qtyAfter: number;
  note?: string;
}

export interface StockAlert {
  /** Server id when the alert is stored by the API. */
  id?: number;
  productId: string;
  createdAt: string;
  notifiedAt?: string;
  notifiedStoreId?: string;
}
