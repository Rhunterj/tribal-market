export type Listing = { itemId: number; unitPrice: number | null; quantity: number; hasVariant: boolean };
export type ItemPoint = { market: number; low: number; quantity: number; auctions: number };
export type AddonRow = { id: number; market: number; median: number; nl: number | null; best: number | null; worst: number | null };
