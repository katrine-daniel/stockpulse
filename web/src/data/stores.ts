import type { Locality, Store } from "./types.ts";

// Fictional partner stores. Coordinates are real Gurgaon neighbourhoods so distances make sense.
export const STORES: Store[] = [
  {
    id: "s1",
    name: "Aravali Fresh Market",
    area: "DLF CyberHub",
    address: "Ground Floor, Building 10, DLF Cyber City, Gurgaon 122002",
    lat: 28.4951,
    lng: 77.0888,
    hours: "7:00 AM – 11:00 PM",
  },
  {
    id: "s2",
    name: "Daily Basket",
    area: "Sector 29",
    address: "SCO 41, Sector 29 Market, Gurgaon 122001",
    lat: 28.4685,
    lng: 77.0636,
    hours: "6:30 AM – 10:30 PM",
  },
  {
    id: "s3",
    name: "Urban Pantry",
    area: "Golf Course Road",
    address: "Shop 12, Sector 54, Golf Course Road, Gurgaon 122011",
    lat: 28.4386,
    lng: 77.1045,
    hours: "8:00 AM – 11:00 PM",
  },
  {
    id: "s4",
    name: "Neighbour Mart",
    area: "Sohna Road",
    address: "Plot 7, Sector 49, Sohna Road, Gurgaon 122018",
    lat: 28.4115,
    lng: 77.0455,
    hours: "7:00 AM – 10:00 PM",
  },
  {
    id: "s5",
    name: "Corner Fresh",
    area: "MG Road",
    address: "Unit 3, MG Road, near Sikanderpur, Gurgaon 122002",
    lat: 28.4797,
    lng: 77.0807,
    hours: "24 hours",
  },
];

export const LOCALITIES: Locality[] = [
  { id: "sec44", name: "Sector 44", lat: 28.4521, lng: 77.0726 },
  { id: "dlf3", name: "DLF Phase 3", lat: 28.4931, lng: 77.0937 },
  { id: "sec56", name: "Sector 56", lat: 28.4229, lng: 77.1006 },
  { id: "sohna", name: "Sohna Road", lat: 28.4067, lng: 77.0434 },
  { id: "sec14", name: "Sector 14", lat: 28.472, lng: 77.0428 },
];

export const storeById = (id: string) => STORES.find((s) => s.id === id)!;
