import { isHouseStale } from "@tribal-market/core";
import { getHouseInfo, getMovers } from "@tribal-market/core/db";
import { DataAge, StaleBanner } from "@/components/HouseClock";
import ItemTable from "@/components/ItemTable";
import Search from "@/components/Search";
import SiteNav from "@/components/SiteNav";
import Watchlist from "@/components/Watchlist";
import { db, faction, houseId } from "@/lib/db";
import { toRow } from "@/lib/rows";
import { collectingNote, historyText } from "@/lib/text";

// Cached between collections: the collect workflow calls /api/revalidate after each write. The hourly limit is the
// fallback when that call is missing or fails. Anything that depends on the viewer's clock lives in HouseClock.
export const revalidate = 3600;

export default async function Home() {
  const now = new Date();
  const house = await getHouseInfo(db(), houseId(), now);
  const movers = (await getMovers(db(), houseId(), 20, now)).map((item) => toRow(item, house, now));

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
      <StaleBanner dataHour={house.dataHour?.toISOString() ?? null} renderedAt={now.toISOString()} />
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
        {house.dataHour ? (
          <>
            Latest data: <DataAge dataHour={house.dataHour.toISOString()} renderedAt={now.toISOString()} />. {historyText(house.weeksOfData)}.{" "}
          </>
        ) : (
          "No data yet. "
        )}
        Prices are listings, not completed sales. Times are EU server time.
      </p>
    </main>
  );
}
