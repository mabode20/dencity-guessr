import { NextRequest, NextResponse } from "next/server";
import {
  createDailyCompletion,
  dailyStorageConfigured,
  dailyIdentity,
  findDailyChallenge,
  findDailyCompletion,
} from "@/lib/daily-server";

export const runtime = "nodejs";

type StoredResult = {
  regionId: string;
  guess: {
    point: [number, number];
    distanceKm: number;
    score: number;
  };
};

function validResults(value: unknown): value is StoredResult[] {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    value.every(
      (result) =>
        typeof result?.regionId === "string" &&
        Array.isArray(result?.guess?.point) &&
        result.guess.point.length === 2 &&
        Number.isFinite(result.guess.distanceKm) &&
        Number.isInteger(result.guess.score) &&
        result.guess.score >= 0 &&
        result.guess.score <= 1000
    )
  );
}

export async function POST(request: NextRequest) {
  if (!dailyStorageConfigured()) {
    return NextResponse.json(
      { configured: false, saved: false },
      { status: 202 }
    );
  }

  try {
    const body = (await request.json()) as {
      deviceId?: string;
      results?: unknown;
      totalScore?: number;
    };
    if (
      !body.deviceId ||
      body.deviceId.length > 200 ||
      !validResults(body.results)
    ) {
      return NextResponse.json({ error: "Invalid completion" }, { status: 400 });
    }

    const calculatedTotal = body.results.reduce(
      (sum, result) => sum + result.guess.score,
      0
    );
    if (body.totalScore !== calculatedTotal) {
      return NextResponse.json({ error: "Invalid score total" }, { status: 400 });
    }

    const identity = dailyIdentity(request, body.deviceId);
    const challenge = await findDailyChallenge(identity.date);
    if (!challenge) {
      return NextResponse.json(
        { error: "Today's daily challenge has not been prepared." },
        { status: 503 }
      );
    }
    const submittedRegionIds = body.results.map(({ regionId }) => regionId);
    if (
      submittedRegionIds.some(
        (regionId, index) => regionId !== challenge.region_ids[index]
      )
    ) {
      return NextResponse.json(
        { error: "Results do not match today's locked daily challenge." },
        { status: 409 }
      );
    }
    const existing = await findDailyCompletion(
      identity.date,
      identity.deviceHash
    );
    if (existing) {
      return NextResponse.json(
        { results: existing.results, totalScore: existing.total_score },
        { status: 409 }
      );
    }

    try {
      const completion = await createDailyCompletion({
        ...identity,
        results: body.results,
        totalScore: calculatedTotal
      });
      return NextResponse.json({
        results: completion.results,
        totalScore: completion.total_score
      });
    } catch {
      const racedCompletion = await findDailyCompletion(
        identity.date,
        identity.deviceHash
      );
      if (racedCompletion) {
        return NextResponse.json(
          {
            results: racedCompletion.results,
            totalScore: racedCompletion.total_score
          },
          { status: 409 }
        );
      }
      throw new Error("Could not save daily completion");
    }
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "Daily challenge storage is not configured" },
      { status: 503 }
    );
  }
}
