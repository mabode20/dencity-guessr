import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  createDailyChallengeIfMissing,
  dailyStorageConfigured,
  nextEasternDateKey
} from "@/lib/daily-server";

export const runtime = "nodejs";

function authorized(request: NextRequest): boolean {
  const configuredSecret = process.env.DAILY_SCHEDULER_SECRET;
  const suppliedSecret = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");
  if (!configuredSecret || !suppliedSecret) return false;
  const configured = Buffer.from(configuredSecret);
  const supplied = Buffer.from(suppliedSecret);
  return configured.length === supplied.length && timingSafeEqual(configured, supplied);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!dailyStorageConfigured()) {
    return NextResponse.json(
      { error: "Daily challenge storage is not configured." },
      { status: 503 }
    );
  }

  const body = (await request.json().catch(() => ({}))) as { date?: string };
  const date = body.date ?? nextEasternDateKey();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Invalid challenge date." }, { status: 400 });
  }

  try {
    const challenge = await createDailyChallengeIfMissing(date);
    return NextResponse.json({
      date: challenge.challenge_date,
      regionIds: challenge.region_ids,
      selectionVersion: challenge.selection_version
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "Unable to prepare the daily challenge." },
      { status: 503 }
    );
  }
}
