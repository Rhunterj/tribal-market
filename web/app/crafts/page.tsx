import Link from "next/link";
import { getHouseInfo, listProfessions } from "@tribal-market/core/db";
import Crafts from "@/components/Crafts";
import SiteNav from "@/components/SiteNav";
import { db, faction, houseId } from "@/lib/db";
import { isMissingTable } from "@/lib/pg-errors";
import { staleBanner } from "@/lib/text";

export const dynamic = "force-dynamic";

export default async function CraftsPage() {
  const now = new Date();
  const house = await getHouseInfo(db(), houseId(), now);
  // The site can deploy before the collector has created the recipe tables.
  const professions = await listProfessions(db()).catch((err: unknown) => {
    if (isMissingTable(err)) return [];
    throw err;
  });
  const banner = staleBanner(house.dataHour, now);

  return (
    <main className="page">
      <header>
        <div className="headLeft">
          <Link href="/" className="brand">
            <img src="/icon.svg" alt="" width={24} height={24} className="brandIcon" />
            Tribal Market
          </Link>
          <SiteNav />
        </div>
        <span className="muted">{faction()} auction house</span>
      </header>
      {banner && (
        <p className="banner" role="alert">
          {banner}
        </p>
      )}
      <h1>Crafts</h1>
      {professions.length === 0 ? (
        <p className="muted">Recipes are still being collected. Check back after the next few hourly runs.</p>
      ) : (
        <Crafts professions={professions.map(({ id, name }) => ({ id, name }))} />
      )}
    </main>
  );
}
