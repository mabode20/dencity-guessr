import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import { point } from "@turf/helpers";
import { feature } from "topojson-client";
import countriesTopology from "world-atlas/countries-110m.json" with { type: "json" };
import countries from "world-countries";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const sourcePath =
  process.env.GEONAMES_CITIES_PATH ??
  path.resolve(
    process.env.LOCALAPPDATA ?? "",
    "Temp",
    "route-runner-reference",
    "data",
    "cities-geonames.json"
  );
const outputPath = path.join(rootDirectory, "data", "game-data.json");

if (!fs.existsSync(sourcePath)) {
  throw new Error(
    `GeoNames source not found at ${sourcePath}. Set GEONAMES_CITIES_PATH to a parsed cities15000 JSON file.`
  );
}

const cityRows = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
const countryByCode = new Map(countries.map((country) => [country.cca2, country]));
const accumulators = new Map();

for (const city of cityRows) {
  const population = Number(city.facts?.population ?? 0);
  if (!population || !countryByCode.has(city.country)) continue;

  const latitude = (Number(city.lat) * Math.PI) / 180;
  const longitude = (Number(city.lng) * Math.PI) / 180;
  const entry = accumulators.get(city.country) ?? {
    x: 0,
    y: 0,
    z: 0,
    population: 0,
    settlements: 0
  };

  entry.x += Math.cos(latitude) * Math.cos(longitude) * population;
  entry.y += Math.cos(latitude) * Math.sin(longitude) * population;
  entry.z += Math.sin(latitude) * population;
  entry.population += population;
  entry.settlements += 1;
  accumulators.set(city.country, entry);
}

const worldFeatures = feature(
  countriesTopology,
  countriesTopology.objects.countries
).features;
const featureByNumericCode = new Map(
  worldFeatures.map((countryFeature) => [
    String(countryFeature.id).padStart(3, "0"),
    countryFeature
  ])
);
const regions = [];

for (const [code, entry] of accumulators) {
  const country = countryByCode.get(code);
  if (!country?.ccn3 || entry.population < 300_000) continue;

  const magnitude = Math.sqrt(entry.x ** 2 + entry.y ** 2 + entry.z ** 2);
  const latitude = (Math.asin(entry.z / magnitude) * 180) / Math.PI;
  const longitude = (Math.atan2(entry.y, entry.x) * 180) / Math.PI;
  const countryFeature = featureByNumericCode.get(country.ccn3);

  if (!countryFeature) continue;
  if (!booleanPointInPolygon(point([longitude, latitude]), countryFeature)) continue;

  regions.push({
    id: country.ccn3,
    code,
    name: country.name.common,
    center: [
      Number(latitude.toFixed(5)),
      Number(longitude.toFixed(5))
    ],
    sampledPopulation: entry.population,
    settlementCount: entry.settlements,
    geometry: {
      type: "Feature",
      properties: { name: country.name.common },
      geometry: countryFeature.geometry
    }
  });
}

regions.sort((first, second) => first.name.localeCompare(second.name));
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify({ regions })}\n`);
console.log(`Wrote ${regions.length} playable country regions to ${outputPath}`);
