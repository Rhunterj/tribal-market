import { revalidatePath } from "next/cache";
import { isAuthorized } from "@/lib/revalidate";

export const runtime = "nodejs";

/**
 * Called by the hourly collect workflow after new prices are written: marks the cached pages as out of date, so the
 * next request to each renders from the database again. Needs "Authorization: Bearer <REVALIDATE_SECRET>".
 */
export async function POST(request: Request) {
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret) return Response.json({ error: "REVALIDATE_SECRET is not set" }, { status: 503 });
  if (!isAuthorized(request.headers.get("authorization"), secret)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  revalidatePath("/");
  revalidatePath("/crafts");
  revalidatePath("/item/[id]", "page");
  return Response.json({ revalidated: true });
}
