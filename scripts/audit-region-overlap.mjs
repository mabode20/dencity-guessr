import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const regionsPath = path.join(rootDirectory, "data", "border-game-data.json");
const reviewPath = path.join(rootDirectory, "data", "region-review-status.json");
const reportPath = path.join(rootDirectory, "data", "region-overlap-report.json");
const reportThreshold = Number(process.env.OVERLAP_REPORT_THRESHOLD ?? 0.6);
const nearDuplicateContainment = Number(
  process.env.OVERLAP_NEAR_DUPLICATE_CONTAINMENT ?? 0.8
);
const nearDuplicateJaccard = Number(
  process.env.OVERLAP_NEAR_DUPLICATE_JACCARD ?? 0.6
);
const dominatedContainment = Number(
  process.env.OVERLAP_DOMINATED_CONTAINMENT ?? 0.9
);

function writeJsonAtomically(filePath, value) {
  const temporaryPath = `${filePath}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(value)}\n`);
  fs.renameSync(temporaryPath, filePath);
}

function roundScore(value) {
  return Math.round(value * 10_000) / 10_000;
}

function classification(containment, jaccard) {
  if (
    containment >= nearDuplicateContainment &&
    jaccard >= nearDuplicateJaccard
  ) {
    return "near-duplicate";
  }
  if (containment >= dominatedContainment) return "containment";
  return "review";
}

function disjointSet(size) {
  const parent = Array.from({ length: size }, (_, index) => index);
  const find = (index) => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    while (parent[index] !== index) {
      const next = parent[index];
      parent[index] = root;
      index = next;
    }
    return root;
  };
  const union = (first, second) => {
    const firstRoot = find(first);
    const secondRoot = find(second);
    if (firstRoot !== secondRoot) parent[secondRoot] = firstRoot;
  };
  return { find, union };
}

const data = JSON.parse(fs.readFileSync(regionsPath, "utf8"));
const review = fs.existsSync(reviewPath)
  ? JSON.parse(fs.readFileSync(reviewPath, "utf8"))
  : { approved: {} };
const regions = data.regions;
const regionCount = regions.length;
const regionIndexById = new Map(
  regions.map((region, index) => [region.id, index])
);
const cellRegions = new Map();

for (let regionIndex = 0; regionIndex < regionCount; regionIndex += 1) {
  const region = regions[regionIndex];
  if (!region.territoryCells?.length) {
    throw new Error(
      `${region.id} has no territory cells. Run npm run generate:overlap-cells first.`
    );
  }
  for (const cell of region.territoryCells) {
    const indexes = cellRegions.get(cell);
    if (indexes) indexes.push(regionIndex);
    else cellRegions.set(cell, [regionIndex]);
  }
}

const sharedCounts = new Uint16Array(regionCount * regionCount);
for (const indexes of cellRegions.values()) {
  for (let first = 0; first < indexes.length; first += 1) {
    const firstIndex = indexes[first];
    for (let second = first + 1; second < indexes.length; second += 1) {
      sharedCounts[firstIndex * regionCount + indexes[second]] += 1;
    }
  }
}

const pairs = [];
const conflictDegree = new Uint16Array(regionCount);
for (let firstIndex = 0; firstIndex < regionCount; firstIndex += 1) {
  const first = regions[firstIndex];
  for (let secondIndex = firstIndex + 1; secondIndex < regionCount; secondIndex += 1) {
    const sharedCells = sharedCounts[firstIndex * regionCount + secondIndex];
    if (!sharedCells) continue;
    const second = regions[secondIndex];
    const containment =
      sharedCells /
      Math.min(first.territoryCells.length, second.territoryCells.length);
    if (containment < reportThreshold) continue;
    const jaccard =
      sharedCells /
      (first.territoryCells.length + second.territoryCells.length - sharedCells);
    const kind = classification(containment, jaccard);
    if (kind === "near-duplicate") {
      conflictDegree[firstIndex] += 1;
      conflictDegree[secondIndex] += 1;
    }
    pairs.push({
      firstRegionId: first.id,
      secondRegionId: second.id,
      sharedCells,
      containment: roundScore(containment),
      jaccard: roundScore(jaccard),
      classification: kind
    });
  }
}

function preferredRegion(firstId, secondId, kind) {
  if (kind !== "near-duplicate") return null;
  const firstIndex = regionIndexById.get(firstId);
  const secondIndex = regionIndexById.get(secondId);
  const firstApproved = Boolean(review.approved?.[firstId]);
  const secondApproved = Boolean(review.approved?.[secondId]);
  if (firstApproved !== secondApproved) return firstApproved ? firstId : secondId;
  if (conflictDegree[firstIndex] !== conflictDegree[secondIndex]) {
    return conflictDegree[firstIndex] < conflictDegree[secondIndex]
      ? firstId
      : secondId;
  }
  const firstCells = regions[firstIndex].territoryCells.length;
  const secondCells = regions[secondIndex].territoryCells.length;
  if (firstCells !== secondCells) return firstCells > secondCells ? firstId : secondId;
  return firstId.localeCompare(secondId) <= 0 ? firstId : secondId;
}

for (const pair of pairs) {
  pair.recommendedKeepRegionId = preferredRegion(
    pair.firstRegionId,
    pair.secondRegionId,
    pair.classification
  );
  pair.recommendedRetireRegionId = pair.recommendedKeepRegionId
    ? pair.recommendedKeepRegionId === pair.firstRegionId
      ? pair.secondRegionId
      : pair.firstRegionId
    : null;
}

const nearDuplicateNeighbors = Array.from({ length: regionCount }, () => []);
for (const pair of pairs) {
  if (pair.classification !== "near-duplicate") continue;
  const firstIndex = regionIndexById.get(pair.firstRegionId);
  const secondIndex = regionIndexById.get(pair.secondRegionId);
  nearDuplicateNeighbors[firstIndex].push({ index: secondIndex, pair });
  nearDuplicateNeighbors[secondIndex].push({ index: firstIndex, pair });
}
const approvedIndexes = regions
  .map((region, index) => (review.approved?.[region.id] ? index : -1))
  .filter((index) => index >= 0);
const unapprovedIndexes = regions
  .map((_, index) => index)
  .filter((index) => !review.approved?.[regions[index].id])
  .sort(
    (first, second) =>
      conflictDegree[first] - conflictDegree[second] ||
      regions[second].territoryCells.length - regions[first].territoryCells.length ||
      regions[first].id.localeCompare(regions[second].id)
  );
const keptIndexes = new Set(approvedIndexes);
const recommendationsByRegionId = {};
for (const index of approvedIndexes) {
  recommendationsByRegionId[regions[index].id] = {
    action: "keep",
    reason: "manually-approved",
    comparedToRegionId: null,
    containment: null,
    jaccard: null
  };
}
for (const index of unapprovedIndexes) {
  const blockingConflict = nearDuplicateNeighbors[index]
    .filter(({ index: neighborIndex }) => keptIndexes.has(neighborIndex))
    .sort(
      (first, second) =>
        second.pair.containment - first.pair.containment ||
        second.pair.jaccard - first.pair.jaccard
    )[0];
  if (!blockingConflict) {
    keptIndexes.add(index);
    recommendationsByRegionId[regions[index].id] = {
      action: "keep",
      reason: "non-redundant-representative",
      comparedToRegionId: null,
      containment: null,
      jaccard: null
    };
    continue;
  }
  recommendationsByRegionId[regions[index].id] = {
    action: "retire",
    reason: "near-duplicate",
    comparedToRegionId: regions[blockingConflict.index].id,
    containment: blockingConflict.pair.containment,
    jaccard: blockingConflict.pair.jaccard
  };
}

pairs.sort(
  (first, second) =>
    second.containment - first.containment ||
    second.jaccard - first.jaccard ||
    first.firstRegionId.localeCompare(second.firstRegionId) ||
    first.secondRegionId.localeCompare(second.secondRegionId)
);

const sets = disjointSet(regionCount);
for (const pair of pairs) {
  if (pair.classification !== "near-duplicate") continue;
  sets.union(
    regionIndexById.get(pair.firstRegionId),
    regionIndexById.get(pair.secondRegionId)
  );
}
const clusterMembers = new Map();
for (let index = 0; index < regionCount; index += 1) {
  if (!conflictDegree[index]) continue;
  const root = sets.find(index);
  const members = clusterMembers.get(root);
  if (members) members.push(regions[index].id);
  else clusterMembers.set(root, [regions[index].id]);
}
const clusters = [...clusterMembers.values()]
  .sort((first, second) => second.length - first.length || first[0].localeCompare(second[0]))
  .map((regionIds, index) => ({
    id: `overlap-${String(index + 1).padStart(4, "0")}`,
    regionIds: regionIds.sort(),
    approvedRegionIds: regionIds.filter((id) => Boolean(review.approved?.[id]))
  }));
const clusterIdByRegionId = Object.fromEntries(
  clusters.flatMap((cluster) =>
    cluster.regionIds.map((regionId) => [regionId, cluster.id])
  )
);
const conflictsByRegionId = {};
for (const pair of pairs) {
  const entries = [
    [pair.firstRegionId, pair.secondRegionId],
    [pair.secondRegionId, pair.firstRegionId]
  ];
  for (const [regionId, otherRegionId] of entries) {
    (conflictsByRegionId[regionId] ??= []).push({
      otherRegionId,
      containment: pair.containment,
      jaccard: pair.jaccard,
      classification: pair.classification,
      recommendation:
        pair.recommendedKeepRegionId === regionId
          ? "keep"
          : pair.recommendedRetireRegionId === regionId
            ? "retire"
            : "manual-review"
    });
  }
}

const report = {
  metadata: {
    generatedAt: new Date().toISOString(),
    regionCount,
    gridVersion: data.metadata.territoryOverlapGrid?.gridVersion ?? null,
    thresholds: {
      reportContainment: reportThreshold,
      nearDuplicateContainment,
      nearDuplicateJaccard,
      dominatedContainment
    },
    pairCount: pairs.length,
    nearDuplicatePairCount: pairs.filter(
      ({ classification: kind }) => kind === "near-duplicate"
    ).length,
    containmentPairCount: pairs.filter(
      ({ classification: kind }) => kind === "containment"
    ).length,
    manualReviewPairCount: pairs.filter(
      ({ classification: kind }) => kind === "review"
    ).length,
    conflictRegionCount: Object.keys(conflictsByRegionId).length,
    clusterCount: clusters.length,
    recommendedKeepCount: Object.values(recommendationsByRegionId).filter(
      ({ action }) => action === "keep"
    ).length,
    recommendedRetireCount: Object.values(recommendationsByRegionId).filter(
      ({ action }) => action === "retire"
    ).length
  },
  clusters,
  clusterIdByRegionId,
  recommendationsByRegionId,
  conflictsByRegionId,
  pairs
};

writeJsonAtomically(reportPath, report);
console.log(
  `Wrote ${pairs.length} overlap pairs affecting ${report.metadata.conflictRegionCount} regions in ${clusters.length} near-duplicate clusters.`
);
console.log(
  `${report.metadata.nearDuplicatePairCount} near-duplicate, ${report.metadata.containmentPairCount} containment, ${report.metadata.manualReviewPairCount} manual-review pairs.`
);
console.log(
  `Dry-run recommendation: keep ${report.metadata.recommendedKeepCount}, retire ${report.metadata.recommendedRetireCount}. Manually approved regions are always kept.`
);
