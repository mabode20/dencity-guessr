import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import borderGameData from "@/data/border-game-data.json";
import {
  dailyStorageConfigured,
  easternDateKey,
  findDailyChallenge,
  nextEasternDateKey
} from "@/lib/daily-server";
import { createCenterMixRounds, type Region } from "@/lib/game";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rootDirectory = process.cwd();
const regionsPath = path.join(rootDirectory, "data", "border-game-data.json");
const reviewPath = path.join(rootDirectory, "data", "region-review-status.json");
const retiredPath = path.join(rootDirectory, "data", "retired-border-regions.json");
const overlapReportPath = path.join(
  rootDirectory,
  "data",
  "region-overlap-report.json"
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

type OverlapConflict = {
  otherRegionId: string;
  containment: number;
  jaccard: number;
  classification: "near-duplicate" | "containment" | "review";
  recommendation: "keep" | "retire" | "manual-review";
};

type OverlapReport = {
  metadata: Record<string, unknown>;
  clusterIdByRegionId: Record<string, string>;
  recommendationsByRegionId: Record<string, {
    action: "keep" | "retire";
    reason: string;
    comparedToRegionId: string | null;
    containment: number | null;
    jaccard: number | null;
  }>;
  conflictsByRegionId: Record<string, OverlapConflict[]>;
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

async function lockedDailyRegions(regions: Region[]) {
  const currentDate = easternDateKey();
  if (dailyStorageConfigured()) {
    const nextDate = nextEasternDateKey();
    const challenges = await Promise.all([
      findDailyChallenge(currentDate),
      findDailyChallenge(nextDate)
    ]);
    const protectedDatesByRegionId: Record<string, string[]> = {};
    challenges.forEach((challenge) => {
      challenge?.region_ids.forEach((regionId) => {
        protectedDatesByRegionId[regionId] = [
          ...(protectedDatesByRegionId[regionId] ?? []),
          challenge.challenge_date
        ];
      });
    });
    return protectedDatesByRegionId;
  }
  return Object.fromEntries(
    createCenterMixRounds(regions, `daily:${currentDate}`).map(({ id }) => [
      id,
      [currentDate]
    ])
  );
}

async function reviewPayload() {
  const data = readJson<typeof borderGameData>(regionsPath);
  const review = readJson<ReviewState>(reviewPath);
  const activeIds = new Set(data.regions.map(({ id }) => id));
  const overlapReport = fs.existsSync(overlapReportPath)
    ? readJson<OverlapReport>(overlapReportPath)
    : null;
  const protectedDatesByRegionId = await lockedDailyRegions(
    data.regions as Region[]
  );
  return {
    regions: data.regions,
    approvedRegionIds: Object.keys(review.approved),
    protectedDatesByRegionId,
    overlapReport: overlapReport
      ? {
          metadata: overlapReport.metadata,
          clusterIdByRegionId: Object.fromEntries(
            Object.entries(overlapReport.clusterIdByRegionId).filter(([id]) =>
              activeIds.has(id)
            )
          ),
          recommendationsByRegionId: Object.fromEntries(
            Object.entries(overlapReport.recommendationsByRegionId).filter(
              ([id]) => activeIds.has(id)
            )
          ),
          conflictCountByRegionId: Object.fromEntries(
            Object.entries(overlapReport.conflictsByRegionId).flatMap(
              ([id, conflicts]) =>
                activeIds.has(id)
                  ? [[
                      id,
                      conflicts.filter(({ otherRegionId }) =>
                        activeIds.has(otherRegionId)
                      ).length
                    ]]
                  : []
            )
          ),
          conflictsByRegionId: Object.fromEntries(
            Object.entries(overlapReport.conflictsByRegionId).flatMap(
              ([id, conflicts]) => {
                if (!activeIds.has(id)) return [];
                const activeConflicts = conflicts
                  .filter(({ otherRegionId }) => activeIds.has(otherRegionId))
                  .slice(0, 12);
                return activeConflicts.length ? [[id, activeConflicts]] : [];
              }
            )
          )
        }
      : null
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

  const protectedDatesByRegionId = await lockedDailyRegions(regions);
  const protectedDates = protectedDatesByRegionId[region.id] ?? [];
  if (protectedDates.length > 0) {
    return NextResponse.json(
      {
        error: `This region is locked for the ${protectedDates.join(" and ")} daily challenge and cannot be rejected.`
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

  return NextResponse.json({ ok: true, decision: "reject" });
}
