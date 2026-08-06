function easternClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const value = (type) =>
    Number(parts.find((part) => part.type === type)?.value ?? -1);
  return { hour: value("hour"), minute: value("minute") };
}

export default async function prepareDaily() {
  const { hour, minute } = easternClock();
  if (hour !== 23 || minute < 55) {
    console.log(`Skipping daily preparation at ${hour}:${String(minute).padStart(2, "0")} Eastern.`);
    return;
  }

  const siteUrl = process.env.URL;
  const secret = process.env.DAILY_SCHEDULER_SECRET;
  if (!siteUrl || !secret) {
    throw new Error("URL or DAILY_SCHEDULER_SECRET is not configured.");
  }

  const response = await fetch(`${siteUrl}/api/daily/prepare`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json"
    },
    body: "{}"
  });
  if (!response.ok) {
    throw new Error(`Daily preparation endpoint failed: ${response.status}`);
  }
  const result = await response.json();
  console.log("Prepared next daily challenge.", result);
}

// Netlify cron schedules use UTC. Eastern 23:55 is either 03:55 or 04:55
// UTC depending on daylight-saving time; the runtime guard above selects the
// correct invocation and skips the other.
export const config = {
  schedule: "55 3,4 * * *"
};
