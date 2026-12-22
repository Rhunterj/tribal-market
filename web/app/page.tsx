import { isHouseStale } from "@tribal-market/core";
import { getHouseInfo, getMovers } from "@tribal-market/core/db";
import ItemTable from "@/components/ItemTable";
import Search from "@/components/Search";
import Watchlist from "@/components/Watchlist";
import { db, faction, houseId } from "@/lib/db";
import { toRow } from "@/lib/rows";
import { ageText, collectingNote, historyText, staleBanner } from "@/lib/text";

export const dynamic = "force-dynamic";

export default async function Home() {
  const now = new Date();
  const house = await getHouseInfo(db(), houseId(), now);
  const movers = (await getMovers(db(), houseId(), 20, now)).map((item) => toRow(item, house, now));
  const banner = staleBanner(house.lastHour, now);

  return (
    <main className="page">
      <header>
        <span className="brand">Tribal Market</span>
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
            <p className="muted">{isHouseStale(house.lastHour, now) ? "No movers while the data is out of date." : collectingNote(house.firstHour)}</p>
          )}
        </section>
      </div>
      <p className="footer">
        {house.lastHour
          ? `Latest data: ${ageText(house.lastHour, now)}. ${historyText(house.weeksOfData)}. `
          : "No data yet. "}
        Prices are listings, not completed sales. Times are EU server time.
      </p>
    </main>
  );
}
