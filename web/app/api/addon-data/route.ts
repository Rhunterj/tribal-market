import { renderAddonData } from "@tribal-market/core";
import { getAddonRows, snapshotAtSeconds } from "@tribal-market/core/db";
import { db, faction, houseId } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const now = new Date();
  const id = houseId();
  const { rows, house } = await getAddonRows(db(), id, now);
  const body = renderAddonData(rows, {
    generatedAt: Math.floor(now.getTime() / 1000),
    snapshotAt: snapshotAtSeconds(house),
    houseId: id,
    faction: faction(),
  });
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, s-maxage=3600" },
  });
}
