import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildRegionCities,
  loadGeoNamesFallbackCities,
  loadUrbanCentres
} from "./lib/region-cities.mjs";
import { hydrateRegions } from "./lib/region-geometry.mjs";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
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
const manifestPath = path.join(
  rootDirectory,
  "public",
  "population-tiles",
  "manifest.json"
);
const regionCitiesPath = path.join(
  rootDirectory,
  "public",
  "population-tiles",
  "region-cities.json"
);

function requiredFile(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} not found at ${filePath}`);
  }
}

function main() {
  requiredFile(citiesPath, "GeoNames cities dataset");
  requiredFile(ucdbPath, "GHSL Urban Centre Database");
  requiredFile(regionsPath, "Border region catalogue");
  requiredFile(manifestPath, "Population tile manifest");

  const { regions: activeRegions } = JSON.parse(
    fs.readFileSync(regionsPath, "utf8")
  );
  const retiredRegions = fs.existsSync(retiredRegionsPath)
    ? JSON.parse(fs.readFileSync(retiredRegionsPath, "utf8")).regions ?? []
    : [];
  const regions = hydrateRegions(rootDirectory, [
    ...activeRegions,
    ...retiredRegions.filter(
      (retiredRegion) =>
        !activeRegions.some(({ id }) => id === retiredRegion.id)
    )
  ]);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const urbanCentres = loadUrbanCentres(ucdbPath, manifest);
  const fallbackCities = loadGeoNamesFallbackCities(citiesPath, manifest);
  const { regionCities, stats } = buildRegionCities(
    regions,
    urbanCentres,
    fallbackCities,
    manifest
  );

  fs.writeFileSync(
    regionCitiesPath,
    `${JSON.stringify(regionCities)}\n`
  );
  console.log(
    `Wrote labels for ${stats.regions} regions from ${stats.urbanCentres} ` +
      `GHSL urban centres (${stats.regionsUsingFallback} GeoNames fallbacks).`
  );
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
