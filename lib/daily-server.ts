import "server-only";

import { createHmac } from "node:crypto";
import type { NextRequest } from "next/server";
import borderGameData from "@/data/border-game-data.json";
import retiredBorderRegions from "@/data/retired-border-regions.json";
import { createCenterMixRounds, type Region } from "@/lib/game";

export type DailyCompletion = {
  challenge_date: string;
  results: unknown;
  total_score: number;
};

export type DailyChallenge = {
  challenge_date: string;
  region_ids: string[];
  selection_version: string;
};

const minimumRegionAreaKm2 = 100_000;
const playableRegions = (borderGameData.regions as Region[]).filter(
  ({ areaKm2 }) => areaKm2 >= minimumRegionAreaKm2
);
const regionsById = new Map(
  [
    ...playableRegions,
    ...(retiredBorderRegions.regions as Region[])
  ].map((region) => [region.id, region])
);
const dailySelectionVersion = "seven-day-equal-area-overlap-v4";
const dailyChallengeLookbackDays = 7;

export function dailyStorageConfigured(): boolean {
  return Boolean(
    process.env.SUPABASE_URL &&
      (process.env.SUPABASE_SECRET_KEY ||
        process.env.SUPABASE_SERVICE_ROLE_KEY) &&
      process.env.DAILY_HASH_SECRET
  );
}

export function easternDateKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function nextEasternDateKey(date = new Date()): string {
  return shiftDateKey(easternDateKey(date), 1);
}

export function shiftDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days, 12))
    .toISOString()
    .slice(0, 10);
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

function dailyHash(date: string, kind: string, value: string): string {
  return createHmac("sha256", requiredEnvironment("DAILY_HASH_SECRET"))
    .update(`${date}:${kind}:${value}`)
    .digest("hex");
}

export function dailyIdentity(request: NextRequest, deviceId: string) {
  const date = easternDateKey();
  const forwardedFor = request.headers.get("x-forwarded-for");
  const ip =
    request.headers.get("x-nf-client-connection-ip") ??
    forwardedFor?.split(",")[0]?.trim() ??
    "local-development";

  return {
    date,
    deviceHash: dailyHash(date, "device", deviceId),
    ipHash: dailyHash(date, "ip", ip)
  };
}

function supabaseHeaders(prefer?: string): HeadersInit {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const legacyServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const key =
    secretKey ??
    legacyServiceRoleKey ??
    requiredEnvironment("SUPABASE_SECRET_KEY");
  return {
    apikey: key,
    ...(legacyServiceRoleKey && !secretKey
      ? { authorization: `Bearer ${legacyServiceRoleKey}` }
      : {}),
    "content-type": "application/json",
    ...(prefer ? { prefer } : {})
  };
}

function completionTableUrl(query = ""): string {
  return `${requiredEnvironment("SUPABASE_URL")}/rest/v1/daily_completions${query}`;
}

function challengeTableUrl(query = ""): string {
  return `${requiredEnvironment("SUPABASE_URL")}/rest/v1/daily_challenges${query}`;
}

export function calculateDailyRegionIds(
  date: string,
  avoidRegionIds: string[] = []
): string[] {
  const avoidRegions = avoidRegionIds.flatMap((id) => {
    const region = regionsById.get(id);
    return region ? [region] : [];
  });
  return createCenterMixRounds(
    playableRegions,
    `daily:${date}`,
    avoidRegions
  ).map(
    ({ id }) => id
  );
}

export async function findDailyChallenge(
  date: string
): Promise<DailyChallenge | null> {
  const query = new URLSearchParams({
    select: "challenge_date,region_ids,selection_version",
    challenge_date: `eq.${date}`,
    limit: "1"
  });
  const response = await fetch(challengeTableUrl(`?${query}`), {
    headers: supabaseHeaders(),
    cache: "no-store"
  });
  if (!response.ok) {
    throw new Error(`Supabase challenge lookup failed: ${response.status}`);
  }
  const rows = (await response.json()) as DailyChallenge[];
  return rows[0] ?? null;
}

export async function createDailyChallengeIfMissing(
  date: string
): Promise<DailyChallenge> {
  const existing = await findDailyChallenge(date);
  if (existing) return existing;

  const previousDates = Array.from(
    { length: dailyChallengeLookbackDays },
    (_, index) => shiftDateKey(date, -(index + 1))
  );
  const previousChallenges = await Promise.all(
    previousDates.map((previousDate) => findDailyChallenge(previousDate))
  );
  const previousRegionIds = [
    ...new Set(
      previousChallenges.flatMap((challenge) => challenge?.region_ids ?? [])
    )
  ];
  const regionIds = calculateDailyRegionIds(date, previousRegionIds);
  if (regionIds.length !== 5 || new Set(regionIds).size !== 5) {
    throw new Error("Daily challenge generation did not produce five unique regions.");
  }

  const response = await fetch(challengeTableUrl(), {
    method: "POST",
    headers: supabaseHeaders("resolution=ignore-duplicates,return=representation"),
    body: JSON.stringify({
      challenge_date: date,
      region_ids: regionIds,
      selection_version: dailySelectionVersion
    }),
    cache: "no-store"
  });
  if (!response.ok) {
    throw new Error(`Supabase challenge insert failed: ${response.status}`);
  }
  const inserted = (await response.json()) as DailyChallenge[];
  if (inserted[0]) return inserted[0];

  const racedChallenge = await findDailyChallenge(date);
  if (!racedChallenge) {
    throw new Error("Could not read the daily challenge after creating it.");
  }
  return racedChallenge;
}

export async function findDailyCompletion(
  date: string,
  deviceHash: string
): Promise<DailyCompletion | null> {
  const query = new URLSearchParams({
    select: "challenge_date,results,total_score",
    challenge_date: `eq.${date}`,
    device_hash: `eq.${deviceHash}`,
    limit: "1"
  });
  const response = await fetch(completionTableUrl(`?${query}`), {
    headers: supabaseHeaders(),
    cache: "no-store"
  });
  if (!response.ok) throw new Error(`Supabase lookup failed: ${response.status}`);
  const rows = (await response.json()) as DailyCompletion[];
  return rows[0] ?? null;
}

export async function createDailyCompletion(input: {
  date: string;
  deviceHash: string;
  ipHash: string;
  results: unknown;
  totalScore: number;
}): Promise<DailyCompletion> {
  const response = await fetch(completionTableUrl(), {
    method: "POST",
    headers: supabaseHeaders("return=representation"),
    body: JSON.stringify({
      challenge_date: input.date,
      device_hash: input.deviceHash,
      ip_hash: input.ipHash,
      results: input.results,
      total_score: input.totalScore
    }),
    cache: "no-store"
  });
  if (!response.ok) throw new Error(`Supabase insert failed: ${response.status}`);
  const rows = (await response.json()) as DailyCompletion[];
  return rows[0];
}
