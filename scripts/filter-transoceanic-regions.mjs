import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { geoArea } from "d3-geo";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const regionsPath = path.join(rootDirectory, "data", "border-game-data.json");
const citiesPath = path.join(
  rootDirectory,
  "public",
  "population-tiles",
  "region-cities.json"
);

const earthRadiusKm = 6371.0088;
const degreesToRadians = Math.PI / 180;
const maximumLocalWaterGapKm = 600;
const minimumSubstantialClusterAreaKm2 = 10_000;

function polygonParts(geometry) {
  if (geometry.type === "Polygon") return [geometry.coordinates];
  if (geometry.type === "MultiPolygon") return geometry.coordinates;
  throw new Error(`Unsupported geometry type: ${geometry.type}`);
}

function greatCircleDistanceKm(first, second) {
  const firstLatitude = first[1] * degreesToRadians;
  const secondLatitude = second[1] * degreesToRadians;
  const latitudeDelta = (second[1] - first[1]) * degreesToRadians;
  const rawLongitudeDelta = (second[0] - first[0]) * degreesToRadians;
  const longitudeDelta = Math.atan2(
    Math.sin(rawLongitudeDelta),
    Math.cos(rawLongitudeDelta)
  );
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;

  return (
    2 *
    earthRadiusKm *
    Math.asin(Math.min(1, Math.sqrt(haversine)))
  );
}

function polygonsAreLocallyConnected(first, second) {
  for (const firstPoint of first[0]) {
    for (const secondPoint of second[0]) {
      if (
        greatCircleDistanceKm(firstPoint, secondPoint) <=
        maximumLocalWaterGapKm
      ) {
        return true;
      }
    }
  }
  return false;
}

function substantialLandClusters(region) {
  const polygons = polygonParts(region.geometry.geometry);
  const parent = polygons.map((_, index) => index);

  function find(index) {
    if (parent[index] !== index) parent[index] = find(parent[index]);
    return parent[index];
  }

  function join(first, second) {
    const firstRoot = find(first);
    const secondRoot = find(second);
    if (firstRoot !== secondRoot) parent[secondRoot] = firstRoot;
  }

  for (let first = 0; first < polygons.length; first += 1) {
    for (let second = first + 1; second < polygons.length; second += 1) {
      if (polygonsAreLocallyConnected(polygons[first], polygons[second])) {
        join(first, second);
      }
    }
  }

  const clusterAreas = new Map();
  polygons.forEach((polygon, index) => {
    const areaKm2 =
      geoArea({ type: "Polygon", coordinates: polygon }) *
      earthRadiusKm ** 2;
    const root = find(index);
    clusterAreas.set(root, (clusterAreas.get(root) ?? 0) + areaKm2);
  });

  return [...clusterAreas.values()]
    .filter((area) => area >= minimumSubstantialClusterAreaKm2)
    .sort((first, second) => second - first);
}

const data = JSON.parse(fs.readFileSync(regionsPath, "utf8"));
const removedRegions = [];
const retainedRegions = data.regions.filter((region) => {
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
  const retainedIds = new Set(retainedRegions.map(({ id }) => id));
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
