import "server-only";

import { createHmac } from "node:crypto";
import type { NextRequest } from "next/server";

export type DailyCompletion = {
  challenge_date: string;
  results: unknown;
  total_score: number;
};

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

function tableUrl(query = ""): string {
  return `${requiredEnvironment("SUPABASE_URL")}/rest/v1/daily_completions${query}`;
}

export async function findDailyCompletion(
  date: string,
  deviceHash: string,
  ipHash: string
): Promise<DailyCompletion | null> {
  const query = new URLSearchParams({
    select: "challenge_date,results,total_score",
    challenge_date: `eq.${date}`,
    or: `(device_hash.eq.${deviceHash},ip_hash.eq.${ipHash})`,
    limit: "1"
  });
  const response = await fetch(tableUrl(`?${query}`), {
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
  const response = await fetch(tableUrl(), {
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
