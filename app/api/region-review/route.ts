import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import borderGameData from "@/data/border-game-data.json";
import {
  dailyStorageConfigured,
  easternDateKey,
  findDailyChallenge
} from "@/lib/daily-server";
import { createCenterMixRounds, type Region } from "@/lib/game";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rootDirectory = process.cwd();
const regionsPath = path.join(rootDirectory, "data", "border-game-data.json");
const reviewPath = path.join(rootDirectory, "data", "region-review-status.json");
const retiredPath = path.join(rootDirectory, "data", "retired-border-regions.json");
const citiesPath = path.join(
  rootDirectory,
  "public",
  "population-tiles",
  "region-cities.json"
);

type ReviewState = {
  approved: Record<string, string>;
  rejected: Array<{
    id: string;
    code: string;
    name: string;
    rejectedAt: string;
  }>;
};

function localOnlyResponse() {
  return NextResponse.json(
    { error: "Region review is available only through the local dev server." },
    { status: 404 }
  );
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function writeJsonAtomically(filePath: string, value: unknown) {
  const temporaryPath = `${filePath}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(value)}\n`);
  fs.renameSync(temporaryPath, filePath);
}

async function currentDailyRegionIds(regions: Region[]) {
  const date = easternDateKey();
  if (dailyStorageConfigured()) {
    const challenge = await findDailyChallenge(date);
    if (!challenge) {
      throw new Error(`The ${date} daily challenge has not been prepared.`);
    }
    return { date, ids: challenge.region_ids };
  }
  return {
    date,
    ids: createCenterMixRounds(regions, `daily:${date}`).map(({ id }) => id)
  };
}

async function reviewPayload() {
  const data = readJson<typeof borderGameData>(regionsPath);
  const review = readJson<ReviewState>(reviewPath);
  const daily = await currentDailyRegionIds(data.regions as Region[]);
  return {
    regions: data.regions,
    approvedRegionIds: Object.keys(review.approved),
    currentDailyRegionIds: daily.ids,
    currentDailyDate: daily.date
  };
}

export async function GET() {
  if (process.env.NODE_ENV !== "development") return localOnlyResponse();
  try {
    return NextResponse.json(await reviewPayload());
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to load daily lock." },
      { status: 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (process.env.NODE_ENV !== "development") return localOnlyResponse();

  const body = (await request.json()) as {
    regionId?: string;
    decision?: "approve" | "reject";
  };
  if (!body.regionId || !["approve", "reject"].includes(body.decision ?? "")) {
    return NextResponse.json({ error: "Invalid review decision." }, { status: 400 });
  }

  const data = readJson<typeof borderGameData>(regionsPath);
  const regions = data.regions as Region[];
  const region = regions.find(({ id }) => id === body.regionId);
  if (!region) {
    return NextResponse.json({ error: "Region no longer exists." }, { status: 404 });
  }

  const review = readJson<ReviewState>(reviewPath);
  const reviewedAt = new Date().toISOString();

  if (body.decision === "approve") {
    review.approved[region.id] = reviewedAt;
    writeJsonAtomically(reviewPath, review);
    return NextResponse.json({ ok: true, decision: "approve" });
  }

  const daily = await currentDailyRegionIds(regions);
  if (daily.ids.includes(region.id)) {
    return NextResponse.json(
      {
        error: `This region is one of the five rounds in the ${daily.date} daily challenge and cannot be rejected today.`
      },
      { status: 409 }
    );
  }

  data.regions = data.regions.filter(({ id }) => id !== region.id);
  data.metadata.regionCount = data.regions.length;
  delete review.approved[region.id];
  review.rejected.push({
    id: region.id,
    code: region.code,
    name: region.name,
    rejectedAt: reviewedAt
  });

  const retired = readJson<{ regions: Region[] }>(retiredPath);
  if (!retired.regions.some(({ id }) => id === region.id)) {
    retired.regions.push(region);
  }

  writeJsonAtomically(regionsPath, data);
  writeJsonAtomically(reviewPath, review);
  writeJsonAtomically(retiredPath, retired);

  if (fs.existsSync(citiesPath)) {
    const cities = readJson<Record<string, unknown>>(citiesPath);
    delete cities[region.id];
    writeJsonAtomically(citiesPath, cities);
  }

  return NextResponse.json({ ok: true, decision: "reject" });
}
