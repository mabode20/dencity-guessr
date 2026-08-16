import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromFile, Pool } from "geotiff";
import sharp from "sharp";
import {
  buildRegionCities,
  loadGeoNamesFallbackCities,
  loadUrbanCentres
} from "./lib/region-cities.mjs";
import { hydrateRegions } from "./lib/region-geometry.mjs";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const rasterPath =
  process.env.GHSL_RASTER_PATH ??
  path.join(
    rootDirectory,
    "data",
    "raw",
    "GHS_POP_E2020_1KM",
    "GHS_POP_E2020_GLOBE_R2023A_54009_1000_V1_0.tif"
  );
const citiesPath =
  process.env.GEONAMES_CITIES_PATH ??
  path.join(rootDirectory, "data", "raw", "GeoNames", "cities500.txt");
const ucdbPath =
  process.env.GHSL_UCDB_PATH ??
  path.join(
    rootDirectory,
    "data",
    "raw",
    "GHSL_UCDB",
    "GHS_UCDB_THEME_GHSL_GLOBE_R2024A.gpkg"
  );
const regionsPath = path.join(rootDirectory, "data", "border-game-data.json");
const retiredRegionsPath = path.join(
  rootDirectory,
  "data",
  "retired-border-regions.json"
);
const populationOutputDirectory = path.join(
  rootDirectory,
  "public",
  "population-tiles"
);
const manifestPath = path.join(populationOutputDirectory, "manifest.json");
const regionCitiesPath = path.join(
  populationOutputDirectory,
  "region-cities.json"
);
const tileSize = 256;
const forceRegeneration = process.env.POPULATION_TILE_FORCE === "1";

function requiredFile(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} not found at ${filePath}`);
  }
}

function populationColor(population) {
  if (!(population > 0)) return [0, 0, 0, 0];

  const normalized = Math.min(
    1,
    Math.log1p(population) / Math.log1p(5_000)
  );
  const stops = [
    [42, 45, 138],
    [126, 39, 149],
    [220, 56, 91],
    [253, 141, 60],
    [255, 244, 143]
  ];
  const scaled = normalized * (stops.length - 1);
  const lowerIndex = Math.min(stops.length - 2, Math.floor(scaled));
  const interpolation = scaled - lowerIndex;
  const lower = stops[lowerIndex];
  const upper = stops[lowerIndex + 1];
  const color = lower.map((channel, index) =>
    Math.round(channel + (upper[index] - channel) * interpolation)
  );

  return [...color, Math.round(205 + normalized * 50)];
}

async function main() {
  requiredFile(rasterPath, "GHSL population raster");
  requiredFile(citiesPath, "GeoNames cities dataset");
  requiredFile(ucdbPath, "GHSL Urban Centre Database");
  requiredFile(regionsPath, "Border region catalogue");
  fs.mkdirSync(populationOutputDirectory, { recursive: true });

  const { regions: activeRegions } = JSON.parse(
    fs.readFileSync(regionsPath, "utf8")
  );
  const retiredRegions = fs.existsSync(retiredRegionsPath)
    ? JSON.parse(fs.readFileSync(retiredRegionsPath, "utf8")).regions ?? []
    : [];
  const activeIds = new Set(activeRegions.map(({ id }) => id));
  const regions = hydrateRegions(rootDirectory, [
    ...activeRegions,
    ...retiredRegions.filter(({ id }) => !activeIds.has(id))
  ]);
  const tiff = await fromFile(rasterPath);
  const image = await tiff.getImage();
  const pool = new Pool(4);
  const rasterBounds = image.getBoundingBox();
  const [xResolution, yResolution] = image.getResolution();
  const pixelSize = Math.abs(xResolution);
  const width = image.getWidth();
  const height = image.getHeight();
  const columns = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);

  if (
    width !== 36082 ||
    height !== 18000 ||
    pixelSize !== 1000 ||
    Math.abs(yResolution) !== 1000
  ) {
    throw new Error(
      `Unexpected GHSL raster metadata: ${width}x${height} at ${xResolution}, ${yResolution}`
    );
  }

  const populationTileKeys = [];

  try {
    for (let tileY = 0; tileY < rows; tileY += 1) {
      for (let tileX = 0; tileX < columns; tileX += 1) {
        const key = `${tileX}/${tileY}`;
        const tileDirectory = path.join(
          populationOutputDirectory,
          String(tileX)
        );
        const outputPath = path.join(populationOutputDirectory, `${key}.webp`);
        if (!forceRegeneration && fs.existsSync(outputPath)) {
          populationTileKeys.push(key);
          continue;
        }

        const left = tileX * tileSize;
        const top = tileY * tileSize;
        const tileWidth = Math.min(tileSize, width - left);
        const tileHeight = Math.min(tileSize, height - top);
        const population = await image.readRasters({
          window: [left, top, left + tileWidth, top + tileHeight],
          interleave: true,
          pool
        });
        const rgba = Buffer.alloc(tileWidth * tileHeight * 4);
        let hasPopulation = false;

        for (let index = 0; index < population.length; index += 1) {
          const [red, green, blue, alpha] = populationColor(population[index]);
          if (alpha > 0) hasPopulation = true;
          const offset = index * 4;
          rgba[offset] = red;
          rgba[offset + 1] = green;
          rgba[offset + 2] = blue;
          rgba[offset + 3] = alpha;
        }

        if (!hasPopulation) continue;
        fs.mkdirSync(tileDirectory, { recursive: true });
        await sharp(rgba, {
          raw: { width: tileWidth, height: tileHeight, channels: 4 }
        })
          .webp({ lossless: true, effort: 3 })
          .toFile(outputPath);
        populationTileKeys.push(key);
      }

      console.log(
        `[population ${tileY + 1}/${rows}] ${populationTileKeys.length} non-empty tiles`
      );
    }
  } finally {
    await pool.destroy();
    await tiff.close();
  }

  const manifest = {
    version: 1,
    source: "GHS-POP R2023A",
    epoch: 2020,
    sourceResolutionMeters: 1000,
    rasterBounds,
    pixelSize,
    width,
    height,
    tileSize,
    columns,
    rows,
    populationTiles: populationTileKeys.sort()
  };
  const urbanCentres = loadUrbanCentres(ucdbPath, manifest);
  const fallbackCities = loadGeoNamesFallbackCities(citiesPath, manifest);
  const { regionCities, stats: cityStats } = buildRegionCities(
    regions,
    urbanCentres,
    fallbackCities,
    manifest
  );

  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(manifest)}\n`
  );
  fs.writeFileSync(
    regionCitiesPath,
    `${JSON.stringify(regionCities)}\n`
  );
  console.log(
    `Wrote ${populationTileKeys.length} population tiles and labels for ` +
      `${regions.length} regions (${cityStats.regionsUsingFallback} GeoNames fallbacks).`
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
