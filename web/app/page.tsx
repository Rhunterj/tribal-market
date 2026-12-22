import { isHouseStale } from "@tribal-market/core";
import { getHouseInfo, getMovers } from "@tribal-market/core/db";
import ItemTable from "@/components/ItemTable";
import Search from "@/components/Search";
import SiteNav from "@/components/SiteNav";
import Watchlist from "@/components/Watchlist";
import { db, faction, houseId } from "@/lib/db";
import { toRow } from "@/lib/rows";
import { ageText, collectingNote, historyText, staleBanner } from "@/lib/text";

export const dynamic = "force-dynamic";

export default async function Home() {
  const now = new Date();
  const house = await getHouseInfo(db(), houseId(), now);
  const movers = (await getMovers(db(), houseId(), 20, now)).map((item) => toRow(item, house, now));
  const banner = staleBanner(house.dataHour, now);

  return (
    <main className="page">
      <header>
        <div className="headLeft">
          <span className="brand">
            <img src="/icon.svg" alt="" width={24} height={24} className="brandIcon" />
            Tribal Market
          </span>
          <SiteNav />
        </div>
        <span className="muted">{faction()} auction house</span>
      </header>
      {banner && (
        <p className="banner" role="alert">
          {banner}
        </p>
      )}
      <div className="stack">
        <Search />
        <section>
          <h2>Your watchlist</h2>
          <Watchlist />
        </section>
        <section>
          <h2>Biggest movers</h2>
          {movers.length > 0 ? (
            <ItemTable rows={movers} />
          ) : (
            <p className="muted">{isHouseStale(house.dataHour, now) ? "No movers while the data is out of date." : collectingNote(house.firstHour)}</p>
          )}
        </section>
      </div>
      <p className="footer">
        {house.dataHour
          ? `Latest data: ${ageText(house.dataHour, now)}. ${historyText(house.weeksOfData)}. `
          : "No data yet. "}
        Prices are listings, not completed sales. Times are EU server time.
      </p>
    </main>
  );
}
