import { getItemStates, searchItems } from "@wowah/core/db";
import { db, houseId } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEARCH_LIMIT = 20;
const MAX_IDS = 200;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const idsParam = params.get("ids");
  if (idsParam !== null) {
    const ids = idsParam
      .split(",")
      .filter((s) => /^\d+$/.test(s.trim()))
      .map(Number)
      .slice(0, MAX_IDS);
    return Response.json(await getItemStates(db(), houseId(), ids));
  }
  return Response.json(await searchItems(db(), houseId(), params.get("q") ?? "", SEARCH_LIMIT));
}
