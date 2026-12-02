import type { Category, CategoryId, Product } from "./types.ts";

export const CATEGORIES: Category[] = [
  { id: "fruits-veg", name: "Fruits & Vegetables", tile: "bg-lime-100/70", ink: "text-lime-600" },
  { id: "dairy-eggs", name: "Dairy & Eggs", tile: "bg-sky-100/70", ink: "text-sky-600" },
  { id: "bakery", name: "Bakery", tile: "bg-amber-100/70", ink: "text-amber-600" },
  { id: "staples", name: "Staples", tile: "bg-orange-100/70", ink: "text-orange-600" },
  { id: "snacks-drinks", name: "Snacks & Drinks", tile: "bg-rose-100/70", ink: "text-rose-600" },
  { id: "personal-care", name: "Personal Care", tile: "bg-brand-100/70", ink: "text-brand-600" },
  { id: "household", name: "Household", tile: "bg-teal-100/70", ink: "text-teal-600" },
];

export const categoryById = (id: CategoryId) => CATEGORIES.find((c) => c.id === id)!;

type Seed = Omit<Product, "sku" | "rating" | "reviews"> & { rating?: number; reviews?: number };

const SEED: Seed[] = [
  // Fruits & Vegetables
  { id: "p01", name: "Robusta Bananas", brand: "FarmLane", category: "fruits-veg", unit: "6 pcs", price: 48, mrp: 55, icon: "Banana", reorderLevel: 8,
    description: "Naturally ripened Robusta bananas from Jalgaon farms. Sweet, soft and ready to eat in a day or two." },
  { id: "p02", name: "Shimla Apples", brand: "FarmLane", category: "fruits-veg", unit: "4 pcs (approx. 600 g)", price: 169, mrp: 199, icon: "Apple", reorderLevel: 8,
    description: "Crisp, juicy Royal Delicious apples from Himachal orchards, hand-sorted for size and colour." },
  { id: "p03", name: "Hybrid Tomatoes", brand: "FarmLane", category: "fruits-veg", unit: "1 kg", price: 42, mrp: 50, icon: "Cherry", reorderLevel: 10,
    description: "Firm, bright-red hybrid tomatoes for curries, salads and chutneys. Sourced daily from Haryana farms." },
  { id: "p04", name: "Ooty Carrots", brand: "FarmLane", category: "fruits-veg", unit: "500 g", price: 35, mrp: 42, icon: "Carrot", reorderLevel: 8,
    description: "Sweet, crunchy carrots from the Nilgiris. Great for halwa, salads and stir-fries." },
  { id: "p05", name: "Baby Spinach", brand: "Aravali Organics", category: "fruits-veg", unit: "200 g", price: 45, mrp: 55, icon: "LeafyGreen", reorderLevel: 6,
    description: "Tender, washed baby spinach leaves grown without synthetic pesticides. Best used within 2 days." },
  { id: "p06", name: "Nagpur Oranges", brand: "FarmLane", category: "fruits-veg", unit: "1 kg", price: 119, mrp: 140, icon: "Citrus", reorderLevel: 8,
    description: "Juicy, easy-peel Nagpur oranges with a bright sweet-tart flavour." },

  // Dairy & Eggs
  { id: "p07", name: "Toned Milk", brand: "DailyDew", category: "dairy-eggs", unit: "1 L pouch", price: 68, mrp: 68, icon: "Milk", reorderLevel: 12,
    description: "Pasteurised toned milk with 3% fat. Delivered fresh to stores every morning before 6 AM." },
  { id: "p08", name: "Greek Yogurt, Plain", brand: "DailyDew", category: "dairy-eggs", unit: "400 g", price: 120, mrp: 140, icon: "IceCreamBowl", reorderLevel: 6,
    description: "Thick, high-protein strained yogurt with no added sugar. 10 g protein per serving." },
  { id: "p09", name: "Aged Gouda Cheese", brand: "DailyDew", category: "dairy-eggs", unit: "200 g", price: 295, mrp: 330, icon: "Cuboid", reorderLevel: 6,
    description: "Mild, nutty gouda aged for 3 months at a small dairy in the Nilgiris. Great on toast or a cheese board." },
  { id: "p10", name: "Farm Eggs", brand: "Hearth & Grain", category: "dairy-eggs", unit: "12 pcs", price: 96, mrp: 108, icon: "Egg", reorderLevel: 8,
    description: "Brown eggs from free-range hens, collected within 48 hours of reaching the store." },
  { id: "p11", name: "Salted Butter", brand: "DailyDew", category: "dairy-eggs", unit: "100 g", price: 58, mrp: 60, icon: "Sandwich", reorderLevel: 8,
    description: "Creamy salted table butter made from fresh cream. Spreads easily straight from the fridge." },

  // Bakery
  { id: "p12", name: "Whole Wheat Bread", brand: "Hearth & Grain", category: "bakery", unit: "400 g", price: 50, mrp: 55, icon: "Wheat", reorderLevel: 8,
    description: "Soft sandwich loaf made with 100% whole wheat flour. Baked overnight and delivered every morning." },
  { id: "p13", name: "Butter Croissants", brand: "Hearth & Grain", category: "bakery", unit: "2 pcs", price: 90, mrp: 90, icon: "Croissant", reorderLevel: 4,
    description: "Flaky, all-butter croissants baked in small batches. Usually sold out by noon." },
  { id: "p14", name: "Multigrain Cookies", brand: "Hearth & Grain", category: "bakery", unit: "250 g", price: 75, mrp: 85, icon: "Cookie", reorderLevel: 8,
    description: "Crunchy cookies made with oats, ragi and jowar, lightly sweetened with jaggery." },

  // Staples
  { id: "p15", name: "Chakki Atta", brand: "Kitchen Kind", category: "staples", unit: "5 kg", price: 245, mrp: 290, icon: "Wheat", reorderLevel: 6,
    description: "Stone-ground whole wheat flour from MP Sharbati wheat. Makes soft rotis that stay fresh longer." },
  { id: "p16", name: "Basmati Rice", brand: "Kitchen Kind", category: "staples", unit: "1 kg", price: 165, mrp: 199, icon: "Soup", reorderLevel: 8,
    description: "Aged long-grain basmati rice. Cooks fluffy and fragrant, ideal for biryani and pulao." },
  { id: "p17", name: "Kabuli Chana", brand: "Kitchen Kind", category: "staples", unit: "1 kg", price: 139, mrp: 160, icon: "Bean", reorderLevel: 8,
    description: "Large, creamy white chickpeas, cleaned and sorted. Soak overnight for chole or hummus." },
  { id: "p18", name: "Cold-Pressed Mustard Oil", brand: "Spice Route", category: "staples", unit: "1 L", price: 189, mrp: 220, icon: "Droplet", reorderLevel: 6,
    description: "Kachi ghani mustard oil, cold-pressed to keep its strong aroma and natural pungency." },
  { id: "p19", name: "Himalayan Rock Salt", brand: "Spice Route", category: "staples", unit: "1 kg", price: 49, mrp: 55, icon: "Mountain", reorderLevel: 6,
    description: "Mineral-rich pink rock salt, finely ground for everyday cooking." },

  // Snacks & Drinks
  { id: "p20", name: "Classic Salted Chips", brand: "CrunchCo", category: "snacks-drinks", unit: "52 g", price: 20, mrp: 20, icon: "Popcorn", reorderLevel: 15,
    description: "Thin, crispy potato chips with just the right amount of salt." },
  { id: "p21", name: "Roasted Almonds", brand: "Spice Route", category: "snacks-drinks", unit: "200 g", price: 299, mrp: 350, icon: "Nut", reorderLevel: 5,
    description: "California almonds, dry-roasted and lightly salted. A high-protein evening snack." },
  { id: "p22", name: "South Indian Filter Coffee", brand: "Spice Route", category: "snacks-drinks", unit: "200 g", price: 210, mrp: 240, icon: "Coffee", reorderLevel: 5,
    description: "80:20 coffee–chicory blend, medium roast, ground for traditional filter brewing." },
  { id: "p23", name: "Masala Chai Leaves", brand: "Spice Route", category: "snacks-drinks", unit: "250 g", price: 155, mrp: 175, icon: "Leaf", reorderLevel: 6,
    description: "Assam CTC tea blended with cardamom, ginger and cinnamon for a strong, spiced cup." },
  { id: "p24", name: "Alphonso Mango Smoothie", brand: "PureNest", category: "snacks-drinks", unit: "300 ml", price: 99, mrp: 120, icon: "CupSoda", reorderLevel: 8,
    description: "Thick smoothie made with Ratnagiri Alphonso mangoes and yogurt. No added sugar. Keep chilled." },

  // Personal Care
  { id: "p25", name: "Aloe Vera Face Wash", brand: "PureNest", category: "personal-care", unit: "100 ml", price: 149, mrp: 175, icon: "Droplets", reorderLevel: 5,
    description: "Gentle, soap-free face wash with aloe vera and cucumber for daily use." },
  { id: "p26", name: "Herbal Shampoo", brand: "PureNest", category: "personal-care", unit: "340 ml", price: 239, mrp: 280, icon: "ShowerHead", reorderLevel: 5,
    description: "Sulphate-free shampoo with amla, reetha and shikakai for soft, strong hair." },
  { id: "p27", name: "Sunscreen SPF 50", brand: "PureNest", category: "personal-care", unit: "50 ml", price: 399, mrp: 450, icon: "Sun", reorderLevel: 4,
    description: "Lightweight, non-greasy broad-spectrum sunscreen. PA++++, suitable for oily skin." },

  // Household
  { id: "p28", name: "Kitchen Surface Cleaner", brand: "CleanHaus", category: "household", unit: "500 ml", price: 125, mrp: 140, icon: "SprayCan", reorderLevel: 6,
    description: "Lemon spray that cuts through grease on counters, hobs and tiles. Food-safe once wiped." },
  { id: "p29", name: "Laundry Liquid", brand: "CleanHaus", category: "household", unit: "1 L", price: 225, mrp: 260, icon: "WashingMachine", reorderLevel: 5,
    description: "Works in front-load and top-load machines. Gentle on colours, tough on stains." },
  { id: "p30", name: "Pine Floor Cleaner", brand: "CleanHaus", category: "household", unit: "1 L", price: 119, mrp: 135, icon: "SprayCan", reorderLevel: 6,
    description: "Disinfectant floor cleaner with a fresh pine fragrance. Kills 99.9% of germs." },
];

const RATINGS = [4.6, 4.3, 4.1, 4.4, 4.7, 4.2, 4.5, 4.8, 4.0, 4.3];

export const PRODUCTS: Product[] = SEED.map((p, i) => ({
  ...p,
  sku: `SP-${p.category.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(3, "0")}`,
  rating: p.rating ?? RATINGS[i % RATINGS.length],
  reviews: p.reviews ?? 40 + ((i * 137) % 900),
}));

export const productById = (id: string) => PRODUCTS.find((p) => p.id === id);
