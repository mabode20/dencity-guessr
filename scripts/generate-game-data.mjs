import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import { point } from "@turf/helpers";
import { fromFile, Pool } from "geotiff";
import proj4 from "proj4";
import { feature } from "topojson-client";
import countriesTopology from "world-atlas/countries-110m.json" with { type: "json" };

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const defaultRasterPath = path.join(
  rootDirectory,
  "data",
  "raw",
  "GHS_POP_E2020_1KM",
  "GHS_POP_E2020_GLOBE_R2023A_54009_1000_V1_0.tif"
);
const rasterPath = process.env.GHSL_RASTER_PATH ?? defaultRasterPath;
const outputPath = path.join(rootDirectory, "data", "game-data.json");
const temporaryOutputPath = `${outputPath}.tmp`;
const regionCount = Number(process.env.REGION_COUNT ?? 200);
const randomSeed = process.env.REGION_SEED ?? "dencity-guessr-ghsl-2020-v1";
const minimumAreaKm2 = 100_000;
const maximumAreaKm2 = 10_000_000;
const minimumPopulation = 100_000;
const minimumLandFraction = 0.58;
const mollweideProjection =
  "+proj=moll +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs";

if (!fs.existsSync(rasterPath)) {
  throw new Error(`GHSL population raster not found at ${rasterPath}`);
}

function createSeededRandom(seed) {
  let hash = 1779033703 ^ seed.length;

  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }

  return () => {
    hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
    hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
    hash ^= hash >>> 16;

    return (hash >>> 0) / 4294967296;
  };
}

function randomBetween(random, minimum, maximum) {
  return minimum + random() * (maximum - minimum);
}

function randomLogBetween(random, minimum, maximum) {
  return Math.exp(randomBetween(random, Math.log(minimum), Math.log(maximum)));
}

function polygonArea(coordinates) {
  let doubledArea = 0;

  for (let index = 0; index < coordinates.length; index += 1) {
    const current = coordinates[index];
    const next = coordinates[(index + 1) % coordinates.length];
    doubledArea += current[0] * next[1] - next[0] * current[1];
  }

  return Math.abs(doubledArea) / 2;
}

function pointInPolygonCoordinates(x, y, coordinates) {
  let inside = false;

  for (
    let currentIndex = 0, previousIndex = coordinates.length - 1;
    currentIndex < coordinates.length;
    previousIndex = currentIndex, currentIndex += 1
  ) {
    const current = coordinates[currentIndex];
    const previous = coordinates[previousIndex];
    const intersects =
      current[1] > y !== previous[1] > y &&
      x <
        ((previous[0] - current[0]) * (y - current[1])) /
          (previous[1] - current[1]) +
          current[0];

    if (intersects) inside = !inside;
  }

  return inside;
}

function makeIrregularPolygon(random, centerX, centerY, targetAreaKm2) {
  const vertexCount = 18 + Math.floor(random() * 9);
  const equivalentRadiusMeters = Math.sqrt(
    (targetAreaKm2 * 1_000_000) / Math.PI
  );
  const aspectRatio = randomBetween(random, 0.68, 1.47);
  const xScale = Math.sqrt(aspectRatio);
  const yScale = 1 / xScale;
  let radiusFactors = Array.from(
    { length: vertexCount },
    () => randomBetween(random, 0.72, 1.28)
  );

  for (let pass = 0; pass < 2; pass += 1) {
    radiusFactors = radiusFactors.map((factor, index, factors) => {
      const previous = factors[(index - 1 + factors.length) % factors.length];
      const next = factors[(index + 1) % factors.length];
      return previous * 0.2 + factor * 0.6 + next * 0.2;
    });
  }

  const angleOffset = random() * Math.PI * 2;
  const coordinates = radiusFactors.map((radiusFactor, index) => {
    const angleJitter = randomBetween(
      random,
      -Math.PI / vertexCount / 3,
      Math.PI / vertexCount / 3
    );
    const angle =
      angleOffset + (index / vertexCount) * Math.PI * 2 + angleJitter;
    const radius = equivalentRadiusMeters * radiusFactor;

    return [
      centerX + Math.cos(angle) * radius * xScale,
      centerY + Math.sin(angle) * radius * yScale
    ];
  });
  const actualArea = polygonArea(coordinates);
  const correctionScale = Math.sqrt(
    (targetAreaKm2 * 1_000_000) / actualArea
  );

  return coordinates.map(([x, y]) => [
    centerX + (x - centerX) * correctionScale,
    centerY + (y - centerY) * correctionScale
  ]);
}

function geometryBoundingBox(geometry) {
  const positions = [];

  if (geometry.type === "Polygon") {
    geometry.coordinates.forEach((ring) => positions.push(...ring));
  } else if (geometry.type === "MultiPolygon") {
    geometry.coordinates.forEach((polygon) =>
      polygon.forEach((ring) => positions.push(...ring))
    );
  }

  return positions.reduce(
    (bounds, [longitude, latitude]) => ({
      minimumLongitude: Math.min(bounds.minimumLongitude, longitude),
      minimumLatitude: Math.min(bounds.minimumLatitude, latitude),
      maximumLongitude: Math.max(bounds.maximumLongitude, longitude),
      maximumLatitude: Math.max(bounds.maximumLatitude, latitude)
    }),
    {
      minimumLongitude: 180,
      minimumLatitude: 90,
      maximumLongitude: -180,
      maximumLatitude: -90
    }
  );
}

const landFeatures = feature(
  countriesTopology,
  countriesTopology.objects.countries
).features.map((landFeature) => ({
  feature: landFeature,
  bounds: geometryBoundingBox(landFeature.geometry)
}));

function isLand(longitude, latitude) {
  const location = point([longitude, latitude]);

  return landFeatures.some(({ feature: landFeature, bounds }) => {
    if (
      longitude < bounds.minimumLongitude ||
      longitude > bounds.maximumLongitude ||
      latitude < bounds.minimumLatitude ||
      latitude > bounds.maximumLatitude
    ) {
      return false;
    }

    return booleanPointInPolygon(location, landFeature);
  });
}

function estimateLandFraction(projectedCoordinates, random) {
  const xValues = projectedCoordinates.map(([x]) => x);
  const yValues = projectedCoordinates.map(([, y]) => y);
  const minimumX = Math.min(...xValues);
  const maximumX = Math.max(...xValues);
  const minimumY = Math.min(...yValues);
  const maximumY = Math.max(...yValues);
  let landSamples = 0;
  let acceptedSamples = 0;
  let attempts = 0;

  while (acceptedSamples < 90 && attempts < 900) {
    attempts += 1;
    const x = randomBetween(random, minimumX, maximumX);
    const y = randomBetween(random, minimumY, maximumY);

    if (!pointInPolygonCoordinates(x, y, projectedCoordinates)) continue;

    acceptedSamples += 1;
    const [longitude, latitude] = proj4(
      mollweideProjection,
      "EPSG:4326",
      [x, y]
    );

    if (
      Number.isFinite(longitude) &&
      Number.isFinite(latitude) &&
      isLand(longitude, latitude)
    ) {
      landSamples += 1;
    }
  }

  return acceptedSamples > 0 ? landSamples / acceptedSamples : 0;
}

function projectedPolygonToWgs84(projectedCoordinates) {
  const coordinates = projectedCoordinates.map(([x, y]) =>
    proj4(mollweideProjection, "EPSG:4326", [x, y])
  );

  if (
    coordinates.some(
      ([longitude, latitude]) =>
        !Number.isFinite(longitude) ||
        !Number.isFinite(latitude) ||
        Math.abs(latitude) > 84
    )
  ) {
    return null;
  }

  const longitudeValues = coordinates.map(([longitude]) => longitude);

  if (
    Math.max(...longitudeValues) - Math.min(...longitudeValues) > 175
  ) {
    return null;
  }

  const roundedCoordinates = coordinates.map(([longitude, latitude]) => [
    Number(longitude.toFixed(5)),
    Number(latitude.toFixed(5))
  ]);

  return [...roundedCoordinates, roundedCoordinates[0]];
}

function projectedBoundsToWindow(
  projectedCoordinates,
  rasterBounds,
  pixelSize,
  width,
  height
) {
  const xValues = projectedCoordinates.map(([x]) => x);
  const yValues = projectedCoordinates.map(([, y]) => y);
  const columnStart = Math.max(
    0,
    Math.floor((Math.min(...xValues) - rasterBounds[0]) / pixelSize)
  );
  const columnEnd = Math.min(
    width,
    Math.ceil((Math.max(...xValues) - rasterBounds[0]) / pixelSize)
  );
  const rowStart = Math.max(
    0,
    Math.floor((rasterBounds[3] - Math.max(...yValues)) / pixelSize)
  );
  const rowEnd = Math.min(
    height,
    Math.ceil((rasterBounds[3] - Math.min(...yValues)) / pixelSize)
  );

  return [columnStart, rowStart, columnEnd, rowEnd];
}

async function hasPopulationNearSeed(
  image,
  pool,
  centerX,
  centerY,
  rasterBounds,
  pixelSize,
  width,
  height
) {
  const centerColumn = Math.floor(
    (centerX - rasterBounds[0]) / pixelSize
  );
  const centerRow = Math.floor(
    (rasterBounds[3] - centerY) / pixelSize
  );
  const radius = 30;
  const window = [
    Math.max(0, centerColumn - radius),
    Math.max(0, centerRow - radius),
    Math.min(width, centerColumn + radius),
    Math.min(height, centerRow + radius)
  ];

  if (window[0] >= window[2] || window[1] >= window[3]) return false;

  const population = await image.readRasters({
    window,
    interleave: true,
    pool
  });
  let totalPopulation = 0;

  for (let index = 0; index < population.length; index += 1) {
    const value = population[index];
    if (value > 0) totalPopulation += value;
  }

  return totalPopulation >= 25_000;
}

async function calculatePopulationCenter(
  image,
  pool,
  projectedCoordinates,
  rasterBounds,
  pixelSize,
  width,
  height
) {
  const window = projectedBoundsToWindow(
    projectedCoordinates,
    rasterBounds,
    pixelSize,
    width,
    height
  );
  const windowWidth = window[2] - window[0];
  const windowHeight = window[3] - window[1];

  if (windowWidth <= 0 || windowHeight <= 0) return null;

  const population = await image.readRasters({
    window,
    interleave: true,
    pool
  });
  let totalPopulation = 0;
  let weightedX = 0;
  let weightedY = 0;

  for (let rowOffset = 0; rowOffset < windowHeight; rowOffset += 1) {
    const y =
      rasterBounds[3] - (window[1] + rowOffset + 0.5) * pixelSize;

    for (
      let columnOffset = 0;
      columnOffset < windowWidth;
      columnOffset += 1
    ) {
      const populationValue =
        population[rowOffset * windowWidth + columnOffset];
      if (!(populationValue > 0)) continue;

      const x =
        rasterBounds[0] + (window[0] + columnOffset + 0.5) * pixelSize;
      if (!pointInPolygonCoordinates(x, y, projectedCoordinates)) continue;

      totalPopulation += populationValue;
      weightedX += x * populationValue;
      weightedY += y * populationValue;
    }
  }

  if (totalPopulation < minimumPopulation) return null;

  const centerX = weightedX / totalPopulation;
  const centerY = weightedY / totalPopulation;

  if (
    !pointInPolygonCoordinates(centerX, centerY, projectedCoordinates)
  ) {
    return null;
  }

  const [longitude, latitude] = proj4(
    mollweideProjection,
    "EPSG:4326",
    [centerX, centerY]
  );

  return {
    center: [
      Number(latitude.toFixed(5)),
      Number(longitude.toFixed(5))
    ],
    totalPopulation: Math.round(totalPopulation),
    rasterCellCount: windowWidth * windowHeight
  };
}

async function main() {
  const startedAt = Date.now();
  const random = createSeededRandom(randomSeed);
  const tiff = await fromFile(rasterPath);
  const image = await tiff.getImage();
  const pool = new Pool(Math.min(4, regionCount));
  const rasterBounds = image.getBoundingBox();
  const [xResolution, yResolution] = image.getResolution();
  const pixelSize = Math.abs(xResolution);
  const width = image.getWidth();
  const height = image.getHeight();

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

  const regions = [];
  let candidateAttempts = 0;

  try {
    while (regions.length < regionCount && candidateAttempts < regionCount * 160) {
      candidateAttempts += 1;
      const centerX = randomBetween(
        random,
        rasterBounds[0] + 2_100_000,
        rasterBounds[2] - 2_100_000
      );
      const centerY = randomBetween(
        random,
        rasterBounds[1] + 1_900_000,
        rasterBounds[3] - 1_900_000
      );

      if (
        !(await hasPopulationNearSeed(
          image,
          pool,
          centerX,
          centerY,
          rasterBounds,
          pixelSize,
          width,
          height
        ))
      ) {
        continue;
      }

      const targetAreaKm2 = randomLogBetween(
        random,
        minimumAreaKm2,
        maximumAreaKm2
      );
      const projectedCoordinates = makeIrregularPolygon(
        random,
        centerX,
        centerY,
        targetAreaKm2
      );
      const wgs84Coordinates = projectedPolygonToWgs84(projectedCoordinates);

      if (!wgs84Coordinates) continue;

      const landFraction = estimateLandFraction(projectedCoordinates, random);
      if (landFraction < minimumLandFraction) continue;

      const populationResult = await calculatePopulationCenter(
        image,
        pool,
        projectedCoordinates,
        rasterBounds,
        pixelSize,
        width,
        height
      );

      if (!populationResult) continue;

      const regionNumber = regions.length + 1;

      regions.push({
        id: `ghsl-region-${String(regionNumber).padStart(3, "0")}`,
        code: `R${String(regionNumber).padStart(3, "0")}`,
        name: `Region ${String(regionNumber).padStart(3, "0")}`,
        center: populationResult.center,
        sampledPopulation: populationResult.totalPopulation,
        settlementCount: populationResult.rasterCellCount,
        areaKm2: Math.round(polygonArea(projectedCoordinates) / 1_000_000),
        landFraction: Number(landFraction.toFixed(3)),
        epoch: 2020,
        resolutionMeters: 1000,
        geometry: {
          type: "Feature",
          properties: {
            name: `Region ${String(regionNumber).padStart(3, "0")}`
          },
          geometry: {
            type: "Polygon",
            coordinates: [wgs84Coordinates]
          }
        }
      });

      const elapsedSeconds = Math.round((Date.now() - startedAt) / 1000);
      console.log(
        `[${regions.length}/${regionCount}] ${Math.round(
          targetAreaKm2
        ).toLocaleString()} km², ${populationResult.totalPopulation.toLocaleString()} people, ${elapsedSeconds}s elapsed`
      );
    }
  } finally {
    await pool.destroy();
    await tiff.close();
  }

  if (regions.length !== regionCount) {
    throw new Error(
      `Generated only ${regions.length} of ${regionCount} regions after ${candidateAttempts} attempts.`
    );
  }

  const output = {
    metadata: {
      source: "GHS-POP R2023A",
      sourceDoi: "10.2905/2FF68A52-5B5B-4A22-8F40-C41DA8332CFE",
      epoch: 2020,
      resolutionMeters: 1000,
      projection: "World Mollweide",
      regionAreaKm2: {
        minimum: minimumAreaKm2,
        maximum: maximumAreaKm2
      },
      generatorSeed: randomSeed
    },
    regions
  };

  fs.writeFileSync(temporaryOutputPath, `${JSON.stringify(output)}\n`);
  fs.renameSync(temporaryOutputPath, outputPath);
  console.log(
    `Wrote ${regions.length} GHSL regions to ${outputPath} in ${Math.round(
      (Date.now() - startedAt) / 1000
    )} seconds.`
  );
}

main().catch((error) => {
  if (fs.existsSync(temporaryOutputPath)) {
    fs.rmSync(temporaryOutputPath);
  }

  console.error(error);
  process.exit(1);
});
