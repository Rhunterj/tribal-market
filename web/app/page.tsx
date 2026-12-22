import { getHouseInfo, getMovers } from "@wowah/core/db";
import ItemTable from "@/components/ItemTable";
import Search from "@/components/Search";
import Watchlist from "@/components/Watchlist";
import { db, houseId } from "@/lib/db";
import { toRow } from "@/lib/rows";
import { ageText, collectingNote, historyText } from "@/lib/text";

export const dynamic = "force-dynamic";

export default async function Home() {
  const now = new Date();
  const house = await getHouseInfo(db(), houseId(), now);
  const movers = (await getMovers(db(), houseId(), 20, now)).map((item) => toRow(item, house.hoursObserved14d));

  return (
    <main className="page">
      <header>
        <span className="brand">WowAH</span>
        <span className="muted">Horde auction house</span>
      </header>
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
            <p className="muted">{collectingNote(house.firstHour)}</p>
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
