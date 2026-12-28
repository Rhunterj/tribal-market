import { notFound } from "next/navigation";
import Link from "next/link";
import { CONFIG, rhythmWindows, saleSignal } from "@tribal-market/core";
import { getHouseInfo, getItemDetail, getSaleStats } from "@tribal-market/core/db";
import PriceChart, { type ChartPoint } from "@/components/PriceChart";
import RhythmHeatmap from "@/components/RhythmHeatmap";
import SiteNav from "@/components/SiteNav";
import VerdictBadge from "@/components/VerdictBadge";
import WatchButton from "@/components/WatchButton";
import { withDayGaps } from "@/lib/daily";
import { db, faction, houseId } from "@/lib/db";
import { parseItemId } from "@/lib/ids";
import { toRow } from "@/lib/rows";
import { heatmapStatus } from "@/lib/heat";
import { saleTag } from "@/lib/sale";
import { listedThinLabel } from "@/lib/thin";
import { collectingNote, coverageText, dayLabel, hourLabel, itemName, qualityColor, rhythmSentence, staleBanner, verdictLine } from "@/lib/text";

export const dynamic = "force-dynamic";

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseItemId((await params).id);
  if (id === null) notFound();

  const now = new Date();
  const [detail, house, sales] = await Promise.all([
    getItemDetail(db(), houseId(), id, now),
    getHouseInfo(db(), houseId(), now),
    // An extra: without it the page is still worth showing.
    getSaleStats(db(), houseId(), [id], now).catch((err: unknown) => {
      console.error("Could not load sale counts", err);
      return null;
    }),
  ]);
  if (!detail) notFound();

  const { summary, rhythm } = detail;
  const row = toRow(summary, house, now);
  const thinMarket = listedThinLabel(row);
  const sale = saleTag(saleSignal(sales?.get(id)));
  const banner = staleBanner(house.dataHour, now);
  const windows = rhythm ? rhythmWindows({ ...rhythm, weeksOfData: house.weeksOfData }) : null;

  // Hours before the first recorded listing are not "gaps", just time before collection began.
  const firstListed = detail.hourly.findIndex((h) => h.market !== null || h.low !== null || h.qty !== null);
  const hourly: ChartPoint[] =
    firstListed === -1
      ? []
      : detail.hourly.slice(firstListed).map((h) => ({ tick: hourLabel(h.t), label: hourLabel(h.t), line: h.market, lower: h.low, upper: null, qty: h.qty }));
  const daily: ChartPoint[] = withDayGaps(detail.daily).map(({ day, point }) => ({
    tick: dayLabel(day),
    label: dayLabel(day),
    line: point?.typical ?? null,
    lower: point?.low ?? null,
    upper: point?.high ?? null,
    qty: point?.avgQty ?? null,
  }));
  const heat = heatmapStatus(house.weeksOfData, windows !== null);
  const coverage = coverageText(detail.hourly.map((h) => ({ t: h.t, has: h.market !== null || h.low !== null || h.qty !== null })), now.getTime());
  const thin = row.verdict === "insufficient" || house.weeksOfData < CONFIG.rhythmMinWeeks;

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

      <div className="itemHead">
        <h1 style={{ color: qualityColor(summary.quality) }}>{itemName(summary)}</h1>
        <WatchButton id={id} />
      </div>
      <div className="verdictRow">
        <span>{verdictLine(row)}</span>
        <VerdictBadge verdict={row.verdict} />
        {thinMarket && (
          <span className="muted" title={thinMarket.title}>
            {thinMarket.text}
          </span>
        )}
      </div>
      {sale && <p style={{ color: sale.tone === "warn" ? "var(--loss)" : "#6fdc8c" }}>{sale.title}</p>}
      <p>{rhythmSentence(windows)}</p>
      <p className="muted">Prices are listings, not completed sales. Times are EU server time.</p>
      {thin && <p className="muted">{collectingNote(house.firstHour)}</p>}

      <h2>Price, hourly</h2>
      <p className="muted">{coverage}</p>
      {hourly.length > 0 ? (
        <PriceChart points={hourly} kind="hourly" caption="Listed at (line), lowest buyout (faint line), quantity (bars)" />
      ) : (
        <p className="muted">No listings recorded for this item yet.</p>
      )}

      <h2>Daily history</h2>
      {daily.length > 0 ? (
        <PriceChart points={daily} kind="daily" caption="Typical price (line) with the day's low to high (band), average quantity (bars)" />
      ) : (
        <p className="muted">No completed days yet.</p>
      )}

      <h2>Weekly pattern</h2>
      <RhythmHeatmap rhythm={rhythm} muted={heat.muted} note={heat.note} />
    </main>
  );
}
