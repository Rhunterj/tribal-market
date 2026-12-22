import { renderAddonData } from "@wowah/core";
import { getAddonRows, getHouseInfo } from "@wowah/core/db";
import { db, houseId } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const now = new Date();
  const house = houseId();
  const [rows, info] = await Promise.all([getAddonRows(db(), house, now), getHouseInfo(db(), house, now)]);
  const body = renderAddonData(rows, {
    generatedAt: Math.floor(now.getTime() / 1000),
    snapshotAt: Math.floor((info.lastHour ?? now).getTime() / 1000),
    houseId: house,
  });
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, s-maxage=3600" },
  });
}
