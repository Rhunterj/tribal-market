"use client";

import { useEffect, useState } from "react";
import { ageText, staleBanner } from "@/lib/text";

/**
 * The viewer's clock once mounted, ticking every minute; the server's render time before that, so the first paint
 * matches the cached HTML. Pages are cached between collections, so the render time can be an hour old or more.
 */
function useNow(renderedAt: string): Date {
  const [now, setNow] = useState(() => new Date(renderedAt));
  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** "Data is 26 h old. Collection may have stopped.", judged against the viewer's clock, not the cached render. */
export function StaleBanner({ dataHour, renderedAt }: { dataHour: string | null; renderedAt: string }) {
  const now = useNow(renderedAt);
  const banner = staleBanner(dataHour === null ? null : new Date(dataHour), now);
  if (!banner) return null;
  return (
    <p className="banner" role="alert">
      {banner}
    </p>
  );
}

/** "12 min ago" for the hour the prices come from, against the viewer's clock. */
export function DataAge({ dataHour, renderedAt }: { dataHour: string; renderedAt: string }) {
  const now = useNow(renderedAt);
  return <>{ageText(new Date(dataHour), now)}</>;
}
