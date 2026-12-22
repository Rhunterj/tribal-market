import { getCrafts } from "@tribal-market/core/db";
import { parseProfessionIds } from "@/lib/crafts";
import { db, houseId } from "@/lib/db";
import { isMissingTable } from "@/lib/pg-errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Crafts for the given professions, e.g. /api/crafts?professions=171,185. */
export async function GET(request: Request) {
  const professionIds = parseProfessionIds(new URL(request.url).searchParams.get("professions"));
  if (professionIds.length === 0) return Response.json({ crafts: [] });
  try {
    const { crafts } = await getCrafts(db(), houseId(), professionIds, new Date());
    return Response.json({ crafts }, { headers: { "Cache-Control": "public, s-maxage=300" } });
  } catch (err) {
    // The site can deploy before the collector has created the recipe tables.
    if (isMissingTable(err)) return Response.json({ crafts: [] });
    throw err;
  }
}
