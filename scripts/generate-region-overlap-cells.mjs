import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { geoContains } from "d3-geo";
import proj4 from "proj4";
import { loadRegionGeometry } from "./lib/region-geometry.mjs";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const activePath = path.join(rootDirectory, "data", "border-game-data.json");
const retiredPath = path.join(rootDirectory, "data", "retired-border-regions.json");
const cellSizeMeters = 100_000;
const earthRadiusKm = 6371.0088;
const mollweideProjection =
  "+proj=moll +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs";
const maximumX = Math.abs(
  proj4("EPSG:4326", mollweideProjection, [180, 0])[0]
);
const maximumY = Math.abs(
  proj4("EPSG:4326", mollweideProjection, [0, 90])[1]
);
const minimumX = -maximumX;
const minimumY = -maximumY;
const columnCount = Math.ceil((maximumX * 2) / cellSizeMeters);
const rowCount = Math.ceil((maximumY * 2) / cellSizeMeters);
const gridVersion = 1;

function writeJsonAtomically(filePath, value) {
  const temporaryPath = `${filePath}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(value)}\n`);
  fs.renameSync(temporaryPath, filePath);
}

function polygonsFromGeometry(geometry) {
  if (geometry.type === "Polygon") return [geometry.coordinates];
  if (geometry.type === "MultiPolygon") return geometry.coordinates;
  throw new Error(`Unsupported region geometry: ${geometry.type}`);
}

function projectedBounds(polygon) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;

  for (const ring of polygon) {
    for (const coordinate of ring) {
      const [x, y] = proj4("EPSG:4326", mollweideProjection, coordinate);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      west = Math.min(west, x);
      south = Math.min(south, y);
      east = Math.max(east, x);
      north = Math.max(north, y);
    }
  }

  return { west, south, east, north };
}

function boundedIndex(value, minimum, maximum) {
  return Math.max(0, Math.min(maximum, Math.floor((value - minimum) / cellSizeMeters)));
}

function territoryCells(region) {
  const result = new Set();
  const geometry = loadRegionGeometry(rootDirectory, region).geometry;

  for (const polygon of polygonsFromGeometry(geometry)) {
    const bounds = projectedBounds(polygon);
    if (!Number.isFinite(bounds.west)) continue;
    const firstColumn = boundedIndex(bounds.west, minimumX, columnCount - 1);
    const lastColumn = boundedIndex(bounds.east, minimumX, columnCount - 1);
    const firstRow = boundedIndex(bounds.south, minimumY, rowCount - 1);
    const lastRow = boundedIndex(bounds.north, minimumY, rowCount - 1);
    const polygonGeometry = { type: "Polygon", coordinates: polygon };

    for (let row = firstRow; row <= lastRow; row += 1) {
      const y = minimumY + (row + 0.5) * cellSizeMeters;
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const x = minimumX + (column + 0.5) * cellSizeMeters;
        let longitude;
        let latitude;
        try {
          [longitude, latitude] = proj4(mollweideProjection, "EPSG:4326", [x, y]);
        } catch {
          continue;
        }
        if (
          Number.isFinite(longitude) &&
          Number.isFinite(latitude) &&
          geoContains(polygonGeometry, [longitude, latitude])
        ) {
          result.add(row * columnCount + column);
        }
      }
    }
  }

  if (result.size === 0) {
    const [latitude, longitude] = region.geographicCenter ?? region.center;
    const [x, y] = proj4("EPSG:4326", mollweideProjection, [longitude, latitude]);
    const column = boundedIndex(x, minimumX, columnCount - 1);
    const row = boundedIndex(y, minimumY, rowCount - 1);
    result.add(row * columnCount + column);
  }

  return [...result].sort((first, second) => first - second);
}

function populateRegions(regions, label, forceRebuild = false) {
  let generatedCount = 0;
  const populated = regions.map((region, index) => {
    if (!forceRebuild && region.territoryCells?.length) return region;
    const cells = territoryCells(region);
    generatedCount += 1;
    if ((index + 1) % 50 === 0 || index === regions.length - 1) {
      console.log(`${label}: ${index + 1}/${regions.length}`);
    }
    return { ...region, territoryCells: cells };
  });
  return { regions: populated, generatedCount };
}

const active = JSON.parse(fs.readFileSync(activePath, "utf8"));
const forceRebuild =
  process.env.OVERLAP_FORCE_REBUILD === "1" ||
  active.metadata.territoryOverlapGrid?.gridVersion !== gridVersion ||
  active.metadata.territoryOverlapGrid?.cellSizeMeters !== cellSizeMeters;
const activeResult = populateRegions(active.regions, "Active regions", forceRebuild);
active.regions = activeResult.regions;
active.metadata.territoryOverlapGrid = {
  gridVersion,
  projection: "World Mollweide",
  cellSizeMeters,
  approximateCellAreaKm2: (cellSizeMeters / 1000) ** 2,
  columnCount,
  rowCount,
  earthRadiusKm,
  generatedAt: new Date().toISOString()
};
writeJsonAtomically(activePath, active);

if (fs.existsSync(retiredPath)) {
  const retired = JSON.parse(fs.readFileSync(retiredPath, "utf8"));
  retired.regions = populateRegions(
    retired.regions ?? [],
    "Retired regions",
    forceRebuild
  ).regions;
  writeJsonAtomically(retiredPath, retired);
}

console.log(
  `Stored ${cellSizeMeters / 1000} km equal-area overlap cells for ${active.regions.length} active regions (${activeResult.generatedCount} generated).`
);
