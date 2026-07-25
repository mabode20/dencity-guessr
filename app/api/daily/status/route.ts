import { NextRequest, NextResponse } from "next/server";
import {
  dailyStorageConfigured,
  dailyIdentity,
  findDailyCompletion
} from "@/lib/daily-server";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!dailyStorageConfigured()) {
    return NextResponse.json({
      configured: false,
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
    const completion = await findDailyCompletion(
      identity.date,
      identity.deviceHash,
      identity.ipHash
    );
    return NextResponse.json({
      configured: true,
      date: identity.date,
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
