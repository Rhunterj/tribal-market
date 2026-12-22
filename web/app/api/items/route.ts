import { getHouseInfo, getItemStates, searchItems } from "@wowah/core/db";
import { db, houseId } from "@/lib/db";
import { parseIds } from "@/lib/ids";
import { toRow } from "@/lib/rows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEARCH_LIMIT = 20;

/** Items come back as ItemRow: the summary plus the "now" verdict and percentage against the norm. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const idsParam = params.get("ids");
  const house = houseId();
  const items =
    idsParam !== null
      ? await getItemStates(db(), house, parseIds(idsParam))
      : await searchItems(db(), house, params.get("q") ?? "", SEARCH_LIMIT);
  if (items.length === 0) return Response.json([]);
  const { hoursObserved14d } = await getHouseInfo(db(), house, new Date());
  return Response.json(items.map((item) => toRow(item, hoursObserved14d)));
}
