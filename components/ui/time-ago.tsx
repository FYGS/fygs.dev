"use client";

import { formatDistanceToNow } from "date-fns";

/**
 * A relative date ("5 minutes ago"). The text depends on the clock: the server renders it at one moment and the browser
 * hydrates it a little later, so a minute boundary in between gives two different texts and React throws error #418.
 * The difference is expected and harmless here, the browser's text simply wins.
 */
export function TimeAgo({ date, addSuffix = true, suffix }: { date: Date | string | number; addSuffix?: boolean; suffix?: string }) {
  const value = new Date(date);
  return (
    <time dateTime={value.toISOString()} suppressHydrationWarning>
      {formatDistanceToNow(value, { addSuffix })}
      {suffix}
    </time>
  );
}
