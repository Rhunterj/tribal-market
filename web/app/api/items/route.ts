import { getItemStates, searchItems } from "@wowah/core/db";
import { db, houseId } from "@/lib/db";
import { parseIds } from "@/lib/ids";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEARCH_LIMIT = 20;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const idsParam = params.get("ids");
  if (idsParam !== null) {
    const ids = parseIds(idsParam);
    return Response.json(await getItemStates(db(), houseId(), ids));
  }
  return Response.json(await searchItems(db(), houseId(), params.get("q") ?? "", SEARCH_LIMIT));
}
