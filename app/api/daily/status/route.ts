import { NextRequest, NextResponse } from "next/server";
import {
  calculateDailyRegionIds,
  dailyStorageConfigured,
  dailyIdentity,
  easternDateKey,
  findDailyChallenge,
  findDailyCompletion,
  shiftDateKey,
} from "@/lib/daily-server";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!dailyStorageConfigured()) {
    const date = easternDateKey();
    return NextResponse.json({
      configured: false,
      available: true,
      date,
      regionIds: calculateDailyRegionIds(
        date,
        calculateDailyRegionIds(shiftDateKey(date, -1))
      ),
      completed: false,
      results: null,
      totalScore: null
    });
  }

  try {
    const { deviceId } = (await request.json()) as { deviceId?: string };
    if (!deviceId || deviceId.length > 200) {
      return NextResponse.json({ error: "Invalid device ID" }, { status: 400 });
    }

    const identity = dailyIdentity(request, deviceId);
    const [challenge, completion] = await Promise.all([
      findDailyChallenge(identity.date),
      findDailyCompletion(identity.date, identity.deviceHash)
    ]);
    if (!challenge) {
      return NextResponse.json({
        configured: true,
        available: false,
        date: identity.date,
        completed: Boolean(completion),
        results: completion?.results ?? null,
        totalScore: completion?.total_score ?? null,
        error: "Today's daily challenge has not been prepared."
      });
    }
    return NextResponse.json({
      configured: true,
      available: true,
      date: identity.date,
      regionIds: challenge.region_ids,
      completed: Boolean(completion),
      results: completion?.results ?? null,
      totalScore: completion?.total_score ?? null
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "Daily challenge storage is not configured" },
      { status: 503 }
    );
  }
}
