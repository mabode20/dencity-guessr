import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const activePath = path.join(rootDirectory, "data", "border-game-data.json");
const retiredPath = path.join(rootDirectory, "data", "retired-border-regions.json");
const reviewPath = path.join(rootDirectory, "data", "region-review-status.json");
const reportPath = path.join(rootDirectory, "data", "region-overlap-report.json");
const applyChanges = process.argv.includes("--apply");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeFilesAtomically(entries) {
  const temporaryEntries = entries.map(([filePath, value]) => {
    const temporaryPath = `${filePath}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(value)}\n`);
    return [filePath, temporaryPath];
  });
  for (const [filePath, temporaryPath] of temporaryEntries) {
    try {
      fs.renameSync(temporaryPath, filePath);
    } catch (error) {
      if (error?.code !== "EPERM") throw error;
      fs.copyFileSync(temporaryPath, filePath);
      fs.unlinkSync(temporaryPath);
    }
  }
}

const active = readJson(activePath);
const retired = readJson(retiredPath);
const review = readJson(reviewPath);
const report = readJson(reportPath);
const activeById = new Map(active.regions.map((region) => [region.id, region]));
const recommendations = report.recommendationsByRegionId ?? {};
const recommendedIds = Object.entries(recommendations)
  .filter(([, recommendation]) => recommendation.action === "retire")
  .map(([regionId]) => regionId)
  .filter((regionId) => activeById.has(regionId));
const approvedRecommendedIds = recommendedIds.filter(
  (regionId) => review.approved?.[regionId]
);

if (approvedRecommendedIds.length) {
  throw new Error(
    `Refusing to retire ${approvedRecommendedIds.length} approved regions: ${approvedRecommendedIds.join(", ")}`
  );
}
if (!recommendedIds.length) {
  console.log("No active regions are currently recommended for retirement.");
  process.exit(0);
}

const countsByFamily = Object.fromEntries(
  ["countries", "states", "admin1"].map((family) => [
    family,
    recommendedIds.filter((id) => id.startsWith(`${family}-`)).length
  ])
);
console.log(
  `Dry run: ${recommendedIds.length} active regions would be retired (${JSON.stringify(countsByFamily)}).`
);

if (!applyChanges) {
  console.log("No files changed. Pass --apply to perform this retirement batch.");
  process.exit(0);
}

const retiredAt = new Date().toISOString();
const recommendedIdSet = new Set(recommendedIds);
const regionsToRetire = recommendedIds.map((regionId) => {
  const region = activeById.get(regionId);
  const recommendation = recommendations[regionId];
  return {
    ...region,
    retirement: {
      reason: "catalog-overlap",
      retiredAt,
      comparedToRegionId: recommendation.comparedToRegionId,
      containment: recommendation.containment,
      jaccard: recommendation.jaccard,
      reportGeneratedAt: report.metadata?.generatedAt ?? null
    }
  };
});
active.regions = active.regions.filter(({ id }) => !recommendedIdSet.has(id));
active.metadata.regionCount = active.regions.length;
active.metadata.overlapRetirementBatches = [
  ...(active.metadata.overlapRetirementBatches ?? []),
  {
    retiredAt,
    regionCount: regionsToRetire.length,
    reportGeneratedAt: report.metadata?.generatedAt ?? null,
    thresholds: report.metadata?.thresholds ?? null
  }
];

const retiredIds = new Set(retired.regions.map(({ id }) => id));
retired.regions.push(
  ...regionsToRetire.filter(({ id }) => !retiredIds.has(id))
);
review.rejected.push(
  ...regionsToRetire
    .filter(({ id }) => !review.rejected.some((entry) => entry.id === id))
    .map(({ id, code, name, retirement }) => ({
      id,
      code,
      name,
      rejectedAt: retiredAt,
      reason: retirement.reason,
      comparedToRegionId: retirement.comparedToRegionId,
      containment: retirement.containment,
      jaccard: retirement.jaccard
    }))
);

writeFilesAtomically([
  [activePath, active],
  [retiredPath, retired],
  [reviewPath, review]
]);
console.log(
  `Retired ${regionsToRetire.length} regions. ${active.regions.length} active regions remain.`
);
