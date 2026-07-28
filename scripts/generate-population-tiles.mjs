import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { geoContains } from "d3-geo";
import { fromFile, Pool } from "geotiff";
import proj4 from "proj4";
import sharp from "sharp";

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
const regionsPath = path.join(rootDirectory, "data", "border-game-data.json");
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
const mollweideProjection =
  "+proj=moll +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs";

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

function mollweideForward(longitude, latitude) {
  return proj4(
    "EPSG:4326",
    mollweideProjection,
    [longitude, latitude]
  );
}

function cityTile(city, rasterBounds, pixelSize, columns, rows) {
  const [x, y] = mollweideForward(city.lng, city.lat);
  const column = Math.floor((x - rasterBounds[0]) / pixelSize);
  const row = Math.floor((rasterBounds[3] - y) / pixelSize);
  const tileX = Math.floor(column / tileSize);
  const tileY = Math.floor(row / tileSize);

  if (tileX < 0 || tileY < 0 || tileX >= columns || tileY >= rows) {
    return null;
  }
  return `${tileX}/${tileY}`;
}

function loadCities(rasterBounds, pixelSize, columns, rows) {
  const cities = [];

  for (const line of fs.readFileSync(citiesPath, "utf8").split(/\r?\n/)) {
    if (!line) continue;
    const columnsInLine = line.split("\t");
    const city = {
      id: columnsInLine[0],
      name: columnsInLine[2] || columnsInLine[1],
      lat: Number(columnsInLine[4]),
      lng: Number(columnsInLine[5]),
      population: Number(columnsInLine[14])
    };
    if (
      !Number.isFinite(city.lat) ||
      !Number.isFinite(city.lng) ||
      !(city.population > 0)
    ) {
      continue;
    }

    const key = cityTile(city, rasterBounds, pixelSize, columns, rows);
    if (!key) continue;
    cities.push({ ...city, tileKey: key });
  }

  return cities;
}

function candidateCityTiles(region, manifest) {
  const geometry = region.geometry.geometry;
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const candidates = new Set();

  for (const polygon of polygons) {
    const projected = polygon[0].map(([longitude, latitude]) =>
      mollweideForward(longitude, latitude)
    );
    const xValues = projected.map(([x]) => x);
    const yValues = projected.map(([, y]) => y);
    const minimumTileX = Math.max(
      0,
      Math.floor(
        (Math.min(...xValues) - manifest.rasterBounds[0]) /
          manifest.pixelSize /
          tileSize
      )
    );
    const maximumTileX = Math.min(
      manifest.columns - 1,
      Math.floor(
        (Math.max(...xValues) - manifest.rasterBounds[0]) /
          manifest.pixelSize /
          tileSize
      )
    );
    const minimumTileY = Math.max(
      0,
      Math.floor(
        (manifest.rasterBounds[3] - Math.max(...yValues)) /
          manifest.pixelSize /
          tileSize
      )
    );
    const maximumTileY = Math.min(
      manifest.rows - 1,
      Math.floor(
        (manifest.rasterBounds[3] - Math.min(...yValues)) /
          manifest.pixelSize /
          tileSize
      )
    );

    for (let tileY = minimumTileY; tileY <= maximumTileY; tileY += 1) {
      for (let tileX = minimumTileX; tileX <= maximumTileX; tileX += 1) {
        candidates.add(`${tileX}/${tileY}`);
      }
    }
  }

  return candidates;
}

function pointInRing(longitude, latitude, ring) {
  let inside = false;

  for (
    let current = 0, previous = ring.length - 1;
    current < ring.length;
    previous = current, current += 1
  ) {
    const [currentLongitude, currentLatitude] = ring[current];
    const [previousLongitude, previousLatitude] = ring[previous];
    const intersects =
      currentLatitude > latitude !== previousLatitude > latitude &&
      longitude <
        ((previousLongitude - currentLongitude) *
          (latitude - currentLatitude)) /
          (previousLatitude - currentLatitude) +
          currentLongitude;
    if (intersects) inside = !inside;
  }

  return inside;
}

function prepareRegionPolygons(region) {
  const geometry = region.geometry.geometry;
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;

  return polygons.map((polygon) => {
    const ring = polygon[0];
    const longitudes = ring.map(([longitude]) => longitude);
    return {
      polygon,
      ring,
      crossesDateline:
        Math.max(...longitudes) - Math.min(...longitudes) > 180
    };
  });
}

function preparedRegionContainsCity(preparedPolygons, city) {
  return preparedPolygons.some(({ polygon, ring, crossesDateline }) => {
    if (crossesDateline) {
      return geoContains(
        {
          type: "Feature",
          properties: {},
          geometry: { type: "Polygon", coordinates: polygon }
        },
        [city.lng, city.lat]
      );
    }
    return pointInRing(city.lng, city.lat, ring);
  });
}

function buildRegionCities(regions, cities, manifest) {
  const regionsByTile = new Map();
  const regionCities = Object.fromEntries(
    regions.map(({ id }) => [id, []])
  );
  let regionsWithFiveCities = 0;

  for (const region of regions) {
    const preparedRegion = {
      id: region.id,
      polygons: prepareRegionPolygons(region)
    };
    for (const key of candidateCityTiles(region, manifest)) {
      const tileRegions = regionsByTile.get(key) ?? [];
      tileRegions.push(preparedRegion);
      regionsByTile.set(key, tileRegions);
    }
  }

  for (const city of [...cities].sort(
    (first, second) => second.population - first.population
  )) {
    for (const region of regionsByTile.get(city.tileKey) ?? []) {
      const selectedCities = regionCities[region.id];
      if (
        selectedCities.length >= 5 ||
        !preparedRegionContainsCity(region.polygons, city)
      ) {
        continue;
      }
      selectedCities.push({
        id: city.id,
        name: city.name,
        lat: city.lat,
        lng: city.lng,
        population: city.population
      });
      if (selectedCities.length === 5) regionsWithFiveCities += 1;
    }
    if (regionsWithFiveCities === regions.length) break;
  }

  for (const region of regions) {
    if (regionCities[region.id].length === 0) {
      throw new Error(`No GeoNames city found inside ${region.id}.`);
    }
  }

  return regionCities;
}

async function main() {
  requiredFile(rasterPath, "GHSL population raster");
  requiredFile(citiesPath, "GeoNames cities dataset");
  requiredFile(regionsPath, "Border region catalogue");
  fs.mkdirSync(populationOutputDirectory, { recursive: true });

  const { regions } = JSON.parse(fs.readFileSync(regionsPath, "utf8"));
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
  const cities = loadCities(
    rasterBounds,
    pixelSize,
    columns,
    rows
  );
  const regionCities = buildRegionCities(regions, cities, manifest);

  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(manifest)}\n`
  );
  fs.writeFileSync(
    regionCitiesPath,
    `${JSON.stringify(regionCities)}\n`
  );
  console.log(
    `Wrote ${populationTileKeys.length} population tiles and city labels for ${regions.length} regions.`
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
