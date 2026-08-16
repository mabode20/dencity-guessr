import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  maximumLocalWaterGapKm,
  minimumSubstantialClusterAreaKm2,
  substantialLandClusters
} from "./lib/region-validation.mjs";
import { hydrateRegions } from "./lib/region-geometry.mjs";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const regionsPath = path.join(rootDirectory, "data", "border-game-data.json");
const retiredRegionsPath = path.join(
  rootDirectory,
  "data",
  "retired-border-regions.json"
);
const citiesPath = path.join(
  rootDirectory,
  "public",
  "population-tiles",
  "region-cities.json"
);

const data = JSON.parse(fs.readFileSync(regionsPath, "utf8"));
const removedRegions = [];
const retainedRegions = hydrateRegions(rootDirectory, data.regions).filter((region) => {
  const clusters = substantialLandClusters(region);
  if (clusters.length < 2) return true;

  removedRegions.push({
    id: region.id,
    code: region.code,
    substantialClusterAreasKm2: clusters.map(Math.round)
  });
  return false;
});

const previouslyRemoved =
  data.metadata.transoceanicFilter?.removedRegionIds ?? [];
const removedRegionIds = [
  ...new Set([
    ...previouslyRemoved,
    ...removedRegions.map(({ id }) => id)
  ])
];

data.metadata.regionCount = retainedRegions.length;
data.metadata.generatorSeed = data.metadata.generatorSeed.replace(
  "dencity-guessr",
  "dencity-drop"
);
data.metadata.transoceanicFilter = {
  maximumLocalWaterGapKm,
  minimumSubstantialClusterAreaKm2,
  removedRegionCount: removedRegionIds.length,
  removedRegionIds
};
data.regions = retainedRegions;

fs.writeFileSync(regionsPath, JSON.stringify(data));

if (fs.existsSync(citiesPath)) {
  const cities = JSON.parse(fs.readFileSync(citiesPath, "utf8"));
  const retiredRegions = fs.existsSync(retiredRegionsPath)
    ? JSON.parse(fs.readFileSync(retiredRegionsPath, "utf8")).regions ?? []
    : [];
  const retainedIds = new Set([
    ...retainedRegions.map(({ id }) => id),
    ...retiredRegions.map(({ id }) => id)
  ]);
  const retainedCities = Object.fromEntries(
    Object.entries(cities).filter(([regionId]) => retainedIds.has(regionId))
  );
  fs.writeFileSync(citiesPath, JSON.stringify(retainedCities));
}

console.log(
  `Retained ${retainedRegions.length} regions and removed ${removedRegions.length} transoceanic regions.`
);
if (removedRegions.length > 0) {
  console.log(
    removedRegions.map(({ id, code }) => `${id}: ${code}`).join("\n")
  );
}
