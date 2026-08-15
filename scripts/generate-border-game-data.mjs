import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromFile, Pool } from "geotiff";
import proj4 from "proj4";
import { geoCentroid } from "d3-geo";
import { feature, merge, neighbors } from "topojson-client";
import { topology } from "topojson-server";
import { presimplify, simplify } from "topojson-simplify";
import * as shapefile from "shapefile";
import countriesTopology from "world-atlas/countries-110m.json" with { type: "json" };
import statesTopology from "us-atlas/states-10m.json" with { type: "json" };
import countriesMetadata from "world-countries/countries.json" with { type: "json" };
import {
  isTransoceanicRegion,
  regionSignature
} from "./lib/region-validation.mjs";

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
const outputPath = path.join(rootDirectory, "data", "border-game-data.json");
const admin1ShapefilePath = path.join(
  rootDirectory,
  "data",
  "raw",
  "NaturalEarth_Admin1",
  "ne_10m_admin_1_states_provinces.shp"
);
const temporaryOutputPath = `${outputPath}.tmp`;
const cachePath = path.join(
  rootDirectory,
  "data",
  "border-component-cache-admin1.json"
);
const previousCachePath = path.join(
  rootDirectory,
  "data",
  "border-component-cache-dateline-fixed.json"
);
const legacyCachePath = path.join(
  rootDirectory,
  "data",
  "border-component-cache-solid-regions.json"
);
const appendRegionCount = Number(process.env.BORDER_APPEND_COUNT ?? 0);
const regionCount = Number(process.env.BORDER_REGION_COUNT ?? 500);
const requestedRegionCount = appendRegionCount || regionCount;
const appendMode = appendRegionCount > 0;
const granularOnly = process.env.BORDER_GRANULAR_ONLY === "1";
const minimumRegionAreaKm2 = 100_000;
const maximumGranularRegionAreaKm2 = 10_000_000;
const randomSeed =
  process.env.BORDER_REGION_SEED ?? "dencity-drop-borders-2020-v2";
const fullResolutionComponentKeys = new Set(
  (process.env.GHSL_FULL_RESOLUTION_COMPONENTS ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean)
);
const mollweideProjection =
  "+proj=moll +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs";
const excludedStateIds = new Set(["02", "15", "60", "66", "69", "72", "78"]);
const continentSlug = {
  Africa: "africa",
  Americas: null,
  Asia: "asia",
  Europe: "europe",
  Oceania: "oceania"
};
const largeAdminCountriesByArea = new Map([
  ["north-america", new Set(["CAN", "MEX", "USA"])],
  ["south-america", new Set(["ARG", "BOL", "BRA", "CHL", "COL", "PER", "VEN"])],
  ["europe", new Set(["ESP", "FIN", "NOR", "POL", "ROU", "SWE", "UKR"])],
  ["africa", new Set(["DZA", "AGO", "COD", "ETH", "LBY", "MLI", "NER", "NGA", "SDN", "TCD", "ZAF"])],
  ["asia", new Set(["CHN", "IND", "IDN", "IRN", "KAZ", "MNG", "PAK", "RUS", "SAU", "TUR"])],
  ["oceania", new Set(["AUS"])]
]);

if (!fs.existsSync(rasterPath)) {
  throw new Error(`GHSL population raster not found at ${rasterPath}`);
}
if (!fs.existsSync(admin1ShapefilePath)) {
  throw new Error(`Natural Earth Admin-1 shapefile not found at ${admin1ShapefilePath}`);
}

const countryMetadataByNumericId = new Map(
  countriesMetadata
    .filter((country) => country.ccn3)
    .map((country) => [country.ccn3, country])
);
const countryGeometries = countriesTopology.objects.countries.geometries;
const countryNeighbors = neighbors(countryGeometries);
const countryComponents = countryGeometries
  .map((topologyGeometry, index) => {
    const numericId = String(topologyGeometry.id).padStart(3, "0");
    const metadata = countryMetadataByNumericId.get(numericId);
    if (!metadata || metadata.cca3 === "ATA") return null;

    return {
      key: `country:${metadata.cca3}`,
      id: metadata.cca3,
      numericId,
      name: metadata.name.common,
      index,
      topologyGeometry,
      geometry: feature(countriesTopology, topologyGeometry).geometry
      ,
      area:
        metadata.region === "Americas"
          ? metadata.subregion === "South America"
            ? "south-america"
            : "north-america"
          : continentSlug[metadata.region]
    };
  })
  .filter(Boolean);
const countryComponentByIndex = new Map(
  countryComponents.map((component) => [component.index, component])
);
const stateGeometries = statesTopology.objects.states.geometries;
const stateNeighbors = neighbors(stateGeometries);
const stateComponents = stateGeometries
  .map((topologyGeometry, index) => {
    const id = String(topologyGeometry.id).padStart(2, "0");
    if (excludedStateIds.has(id)) return null;

    return {
      key: `state:${id}`,
      id,
      name: topologyGeometry.properties?.name ?? `State ${id}`,
      index,
      topologyGeometry,
      geometry: feature(statesTopology, topologyGeometry).geometry,
      area: "north-america",
      countryId: "USA",
      numericId: "840"
    };
  })
  .filter(Boolean);
const stateComponentByIndex = new Map(
  stateComponents.map((component) => [component.index, component])
);

function cleanDbfText(value) {
  return typeof value === "string" ? value.replaceAll("\u0000", "").trim() : value;
}

async function loadAdmin1Boundaries() {
  const source = await shapefile.read(admin1ShapefilePath);
  const features = source.features
    .map((adminFeature) => {
      const properties = Object.fromEntries(
        Object.entries(adminFeature.properties).map(([key, value]) => [
          key,
          cleanDbfText(value)
        ])
      );
      const countryId = properties.adm0_a3;
      const metadata = countriesMetadata.find(({ cca3 }) => cca3 === countryId);
      if (
        !metadata ||
        countryId === "ATA" ||
        !properties.adm1_code ||
        !adminFeature.geometry
      ) {
        return null;
      }
      const area =
        countryId === "RUS"
          ? "asia"
          : metadata.region === "Americas"
          ? metadata.subregion === "South America"
            ? "south-america"
            : "north-america"
          : continentSlug[metadata.region];
      if (!area) return null;

      return {
        type: "Feature",
        properties: {
          id: properties.adm1_code,
          name: properties.name_en || properties.name,
          countryId,
          numericId: metadata.ccn3,
          area
        },
        geometry: adminFeature.geometry
      };
    })
    .filter(Boolean);
  const rawTopology = topology(
    {
      admin1: {
        type: "FeatureCollection",
        features
      }
    },
    1e6
  );
  const admin1Topology = simplify(presimplify(rawTopology), 0.00005);
  const geometries = admin1Topology.objects.admin1.geometries;
  const adjacency = neighbors(geometries);
  const components = geometries.map((topologyGeometry, index) => ({
    key: `admin1:${topologyGeometry.properties.id}`,
    id: topologyGeometry.properties.id,
    name: topologyGeometry.properties.name,
    countryId: topologyGeometry.properties.countryId,
    numericId: topologyGeometry.properties.numericId,
    area: topologyGeometry.properties.area,
    index,
    topologyGeometry,
    geometry: feature(admin1Topology, topologyGeometry).geometry
  }));

  return {
    topology: admin1Topology,
    components,
    adjacency,
    componentByIndex: new Map(
      components.map((component) => [component.index, component])
    )
  };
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

function polygonParts(geometry) {
  if (geometry.type === "Polygon") return [geometry.coordinates];
  if (geometry.type === "MultiPolygon") return geometry.coordinates;
  throw new Error(`Unsupported geometry type: ${geometry.type}`);
}

function hasDatelineCrossing(geometry) {
  return polygonParts(geometry).some((polygon) => {
    const longitudes = polygon[0].map(([longitude]) => longitude);
    return Math.max(...longitudes) - Math.min(...longitudes) > 180;
  });
}

function unwrapRing(ring) {
  const unwrapped = [ring[0]];

  for (let index = 1; index < ring.length; index += 1) {
    const [, latitude] = ring[index];
    let longitude = ring[index][0];
    const previousLongitude = unwrapped[index - 1][0];

    while (longitude - previousLongitude > 180) longitude -= 360;
    while (longitude - previousLongitude < -180) longitude += 360;
    unwrapped.push([longitude, latitude]);
  }

  return unwrapped;
}

function clipRingAtLongitude(ring, boundary, keepGreater) {
  const vertices = ring.slice(0, -1);
  const clipped = [];

  for (
    let currentIndex = 0, previousIndex = vertices.length - 1;
    currentIndex < vertices.length;
    previousIndex = currentIndex, currentIndex += 1
  ) {
    const previous = vertices[previousIndex];
    const current = vertices[currentIndex];
    const previousInside = keepGreater
      ? previous[0] >= boundary
      : previous[0] <= boundary;
    const currentInside = keepGreater
      ? current[0] >= boundary
      : current[0] <= boundary;

    if (previousInside !== currentInside) {
      const interpolation =
        (boundary - previous[0]) / (current[0] - previous[0]);
      clipped.push([
        boundary,
        previous[1] + (current[1] - previous[1]) * interpolation
      ]);
    }
    if (currentInside) clipped.push(current);
  }

  return clipped.length >= 3 ? [...clipped, clipped[0]] : [];
}

function projectPolygonParts(polygon) {
  const outerRing = polygon[0];
  const longitudes = outerRing.map(([longitude]) => longitude);
  const crossesDateline =
    Math.max(...longitudes) - Math.min(...longitudes) > 180;

  if (!crossesDateline) {
    return [
      polygon.map((ring) =>
        ring.map(([longitude, latitude]) =>
          proj4("EPSG:4326", mollweideProjection, [longitude, latitude])
        )
      )
    ];
  }

  const unwrappedRing = unwrapRing(outerRing);
  const unwrappedLongitudes = unwrappedRing.map(([longitude]) => longitude);
  const minimumBand = Math.floor(
    (Math.min(...unwrappedLongitudes) + 180) / 360
  );
  const maximumBand = Math.floor(
    (Math.max(...unwrappedLongitudes) + 180) / 360
  );
  const parts = [];

  for (let band = minimumBand; band <= maximumBand; band += 1) {
    const minimumLongitude = -180 + band * 360;
    const maximumLongitude = 180 + band * 360;
    const leftClipped = clipRingAtLongitude(
      unwrappedRing,
      minimumLongitude,
      true
    );
    const clipped = clipRingAtLongitude(
      leftClipped,
      maximumLongitude,
      false
    );
    if (clipped.length === 0) continue;

    parts.push([
      clipped.map(([longitude, latitude]) =>
        proj4("EPSG:4326", mollweideProjection, [
          longitude - band * 360,
          latitude
        ])
      )
    ]);
  }

  return parts;
}

function pointInRing(x, y, ring) {
  let inside = false;

  for (
    let current = 0, previous = ring.length - 1;
    current < ring.length;
    previous = current, current += 1
  ) {
    const [currentX, currentY] = ring[current];
    const [previousX, previousY] = ring[previous];
    const intersects =
      currentY > y !== previousY > y &&
      x <
        ((previousX - currentX) * (y - currentY)) /
          (previousY - currentY) +
          currentX;
    if (intersects) inside = !inside;
  }

  return inside;
}

function pointInProjectedPolygon(x, y, polygon) {
  return pointInRing(x, y, polygon[0]);
}

function removeInteriorRings(geometry) {
  if (geometry.type === "Polygon") {
    return {
      type: "Polygon",
      coordinates: [geometry.coordinates[0]]
    };
  }

  return {
    type: "MultiPolygon",
    coordinates: geometry.coordinates.map((polygon) => [polygon[0]])
  };
}

function calculateGeographicCenter(geometry) {
  const [longitude, latitude] = geoCentroid({
    type: "Feature",
    properties: {},
    geometry
  });
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  return [
    Number(latitude.toFixed(5)),
    Number(longitude.toFixed(5))
  ];
}

function getDistanceKm(first, second) {
  const earthRadiusKm = 6371.0088;
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = toRadians(second[0] - first[0]);
  const longitudeDelta = toRadians(second[1] - first[1]);
  const firstLatitude = toRadians(first[0]);
  const secondLatitude = toRadians(second[0]);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;

  return (
    earthRadiusKm *
    2 *
    Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
  );
}

function rasterWindowForPolygon(
  polygon,
  rasterBounds,
  pixelSize,
  width,
  height
) {
  const xValues = polygon[0].map(([x]) => x);
  const yValues = polygon[0].map(([, y]) => y);

  return [
    Math.max(0, Math.floor((Math.min(...xValues) - rasterBounds[0]) / pixelSize)),
    Math.max(0, Math.floor((rasterBounds[3] - Math.max(...yValues)) / pixelSize)),
    Math.min(width, Math.ceil((Math.max(...xValues) - rasterBounds[0]) / pixelSize)),
    Math.min(height, Math.ceil((rasterBounds[3] - Math.min(...yValues)) / pixelSize))
  ];
}

async function calculatePopulationStats(
  image,
  pool,
  geometry,
  rasterBounds,
  pixelSize,
  width,
  height,
  forceFullResolution = false
) {
  let totalPopulation = 0;
  let weightedX = 0;
  let weightedY = 0;
  let includedCellCount = 0;

  for (const polygon of polygonParts(geometry)) {
    for (const projectedPolygon of projectPolygonParts(polygon)) {
      const window = rasterWindowForPolygon(
        projectedPolygon,
        rasterBounds,
        pixelSize,
        width,
        height
      );
      const windowWidth = window[2] - window[0];
      const windowHeight = window[3] - window[1];
      if (windowWidth <= 0 || windowHeight <= 0) continue;

      const windowCellCount = windowWidth * windowHeight;
      const samplingStride = forceFullResolution
        ? 1
        : windowCellCount > 8_000_000
          ? 6
          : windowCellCount > 3_000_000
            ? 4
            : windowCellCount > 1_000_000
              ? 3
              : windowCellCount > 250_000
                ? 2
                : 1;
      const sampleWidth = Math.ceil(windowWidth / samplingStride);
      const sampleHeight = Math.ceil(windowHeight / samplingStride);
      const cellWidth = windowWidth / sampleWidth;
      const cellHeight = windowHeight / sampleHeight;
      const representedCellCount = cellWidth * cellHeight;
      const population = await image.readRasters({
        window,
        width: sampleWidth,
        height: sampleHeight,
        interleave: true,
        pool
      });

      for (let rowOffset = 0; rowOffset < sampleHeight; rowOffset += 1) {
        const y =
          rasterBounds[3] -
          (window[1] + (rowOffset + 0.5) * cellHeight) * pixelSize;

        for (
          let columnOffset = 0;
          columnOffset < sampleWidth;
          columnOffset += 1
        ) {
          const x =
            rasterBounds[0] +
            (window[0] + (columnOffset + 0.5) * cellWidth) * pixelSize;
          if (!pointInProjectedPolygon(x, y, projectedPolygon)) continue;

          includedCellCount += representedCellCount;
          const populationValue =
            population[rowOffset * sampleWidth + columnOffset] *
            representedCellCount;
          if (!(populationValue > 0)) continue;

          totalPopulation += populationValue;
          weightedX += x * populationValue;
          weightedY += y * populationValue;
        }
      }
    }
  }

  if (!(totalPopulation > 0)) return null;
  return {
    totalPopulation,
    weightedX,
    weightedY,
    includedCellCount
  };
}

function saveCache(cache) {
  fs.writeFileSync(cachePath, `${JSON.stringify(cache)}\n`);
}

async function populateComponentStats(
  components,
  image,
  pool,
  rasterBounds,
  pixelSize,
  width,
  height,
  cache,
  concurrency = 1
) {
  for (let offset = 0; offset < components.length; offset += concurrency) {
    const batch = components.slice(offset, offset + concurrency);
    const results = await Promise.all(
      batch.map(async (component) => {
        let stats = cache[component.key];
        const forceFullResolution = fullResolutionComponentKeys.has(
          component.key
        );
        if (!stats || forceFullResolution) {
          stats = await calculatePopulationStats(
            image,
            pool,
            component.geometry,
            rasterBounds,
            pixelSize,
            width,
            height,
            forceFullResolution
          );
        }
        return { component, stats };
      })
    );

    let cacheChanged = false;
    results.forEach(({ component, stats }, batchIndex) => {
      component.stats = stats;
      if (stats && cache[component.key] !== stats) {
        cache[component.key] = stats;
        cacheChanged = true;
      }
      console.log(
        `[components ${offset + batchIndex + 1}/${components.length}] ${component.name}${
          stats ? "" : " (no population)"
        }`
      );
    });
    if (cacheChanged) saveCache(cache);
  }
}

async function populateGroupStats(
  groups,
  image,
  pool,
  rasterBounds,
  pixelSize,
  width,
  height,
  cache
) {
  for (const [index, group] of groups.entries()) {
    const key = `admin-group:${group.components.map(({ id }) => id).join("|")}`;
    const geometry = merge(
      group.topology,
      group.components.map(({ topologyGeometry }) => topologyGeometry)
    );
    let stats = cache[key];
    if (!stats) {
      stats = await calculatePopulationStats(
        image,
        pool,
        geometry,
        rasterBounds,
        pixelSize,
        width,
        height
      );
      if (stats) {
        cache[key] = stats;
        saveCache(cache);
      }
    }
    group.geometry = geometry;
    group.stats = stats;
    console.log(
      `[admin groups ${index + 1}/${groups.length}] ${group.area}${
        stats ? "" : " (no population)"
      }`
    );
  }
}

function validNeighborIndices(index, adjacency, componentByIndex) {
  return adjacency[index].filter((neighborIndex) => {
    const component = componentByIndex.get(neighborIndex);
    return Boolean(component?.stats);
  });
}

function createConnectedGroups({
  components,
  componentByIndex,
  adjacency,
  count,
  minimumSize,
  maximumSize,
  random
}) {
  const validComponents = components.filter(({ stats }) => stats);
  const groups = [];
  const seen = new Set();
  let attempts = 0;

  while (groups.length < count && attempts < count * 500) {
    attempts += 1;
    const start =
      validComponents[Math.floor(random() * validComponents.length)];
    const targetSize =
      minimumSize +
      Math.floor(random() * (maximumSize - minimumSize + 1));
    const selectedIndices = new Set([start.index]);

    while (selectedIndices.size < targetSize) {
      const options = [
        ...new Set(
          [...selectedIndices].flatMap((index) =>
            validNeighborIndices(index, adjacency, componentByIndex)
          )
        )
      ].filter((index) => !selectedIndices.has(index));
      if (options.length === 0) break;
      selectedIndices.add(options[Math.floor(random() * options.length)]);
    }

    if (selectedIndices.size < minimumSize) continue;
    const selected = [...selectedIndices]
      .map((index) => componentByIndex.get(index))
      .sort((first, second) => first.id.localeCompare(second.id));
    const key = selected.map(({ id }) => id).join("-");
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push(selected);
  }

  if (groups.length !== count) {
    throw new Error(`Generated only ${groups.length} of ${count} connected groups.`);
  }

  return groups;
}

function createCandidateConnectedGroups({
  components,
  componentByIndex,
  adjacency,
  count,
  minimumSize,
  maximumSize,
  random,
  allowedArea
}) {
  const eligible = components.filter(
    (component) => !allowedArea || component.area === allowedArea
  );
  const eligibleIndices = new Set(eligible.map(({ index }) => index));
  const groups = [];
  const seen = new Set();
  let attempts = 0;

  while (groups.length < count && attempts < count * 1000) {
    attempts += 1;
    const start = eligible[Math.floor(random() * eligible.length)];
    const targetSize =
      minimumSize + Math.floor(random() * (maximumSize - minimumSize + 1));
    const selectedIndices = new Set([start.index]);

    while (selectedIndices.size < targetSize) {
      const options = [
        ...new Set(
          [...selectedIndices].flatMap((index) => adjacency[index] ?? [])
        )
      ].filter(
        (index) =>
          eligibleIndices.has(index) && !selectedIndices.has(index)
      );
      if (options.length === 0) break;
      selectedIndices.add(options[Math.floor(random() * options.length)]);
    }

    if (selectedIndices.size < minimumSize) continue;
    const selected = [...selectedIndices]
      .map((index) => componentByIndex.get(index))
      .sort((first, second) => first.id.localeCompare(second.id));
    const key = selected.map(({ id }) => id).join("-");
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push(selected);
  }

  if (groups.length < count) {
    console.warn(
      `Generated ${groups.length}/${count} candidate groups for ${allowedArea ?? "all areas"}.`
    );
  }
  return groups;
}

function combineStats(components) {
  return components.reduce(
    (combined, component) => ({
      totalPopulation:
        combined.totalPopulation + component.stats.totalPopulation,
      weightedX: combined.weightedX + component.stats.weightedX,
      weightedY: combined.weightedY + component.stats.weightedY,
      includedCellCount:
        combined.includedCellCount + component.stats.includedCellCount
    }),
    {
      totalPopulation: 0,
      weightedX: 0,
      weightedY: 0,
      includedCellCount: 0
    }
  );
}

function createRegion({
  id,
  code,
  name,
  boundaryType,
  components,
  geometry,
  memberBoundaryIds,
  areas,
  statsOverride
}) {
  const stats = statsOverride ?? combineStats(components);
  const [longitude, latitude] = proj4(
    mollweideProjection,
    "EPSG:4326",
    [stats.weightedX / stats.totalPopulation, stats.weightedY / stats.totalPopulation]
  );
  const solidGeometry = removeInteriorRings(geometry);
  const populationCenter = [
    Number(latitude.toFixed(5)),
    Number(longitude.toFixed(5))
  ];
  const geographicCenter =
    calculateGeographicCenter(solidGeometry) ?? populationCenter;
  const populationCenterOffsetKm = getDistanceKm(
    geographicCenter,
    populationCenter
  );
  const equivalentRadiusKm = Math.sqrt(
    Math.max(1, stats.includedCellCount) / Math.PI
  );

  return {
    id,
    code,
    name,
    boundaryType,
    memberCount: components.length,
    componentIds: components.map(({ id }) => id),
    countryIds: [
      ...new Set(
        components.map(({ numericId }) => numericId).filter(Boolean)
      )
    ],
    memberBoundaryIds,
    areas: ["whole-world", ...areas],
    center: populationCenter,
    geographicCenter,
    populationCenterOffsetKm: Number(populationCenterOffsetKm.toFixed(2)),
    populationCenterOffsetRatio: Number(
      (populationCenterOffsetKm / equivalentRadiusKm).toFixed(5)
    ),
    sampledPopulation: Math.round(stats.totalPopulation),
    settlementCount: Math.round(stats.includedCellCount),
    areaKm2: Math.round(stats.includedCellCount),
    landFraction: 1,
    epoch: 2020,
    resolutionMeters: 1000,
    geometry: {
      type: "Feature",
      properties: { name },
      geometry: solidGeometry
    }
  };
}

async function main() {
  const startedAt = Date.now();
  const random = createSeededRandom(randomSeed);
  const existingData = appendMode
    ? JSON.parse(fs.readFileSync(outputPath, "utf8"))
    : null;
  const existingRegions = existingData?.regions ?? [];
  const existingSignatures = new Set(existingRegions.map(regionSignature));
  const desiredCountryCount = granularOnly
    ? 0
    : Math.round(requestedRegionCount * (406 / 500));
  const desiredStateCount = granularOnly
    ? 0
    : Math.round(requestedRegionCount * (80 / 500));
  const desiredAdminCount =
    requestedRegionCount - desiredCountryCount - desiredStateCount;
  const countryCandidateCount = desiredCountryCount
    ? desiredCountryCount + Math.max(60, Math.ceil(desiredCountryCount * 0.18))
    : 0;
  const stateCandidateCount = desiredStateCount
    ? desiredStateCount + Math.max(24, Math.ceil(desiredStateCount * 0.25))
    : 0;
  const admin1 = await loadAdmin1Boundaries();
  const granularAreaWeights = new Map([
    ["north-america", 0.15],
    ["south-america", 0.14],
    ["europe", 0.15],
    ["africa", 0.18],
    ["asia", 0.28],
    ["oceania", 0.1]
  ]);
  const normalAdminTargets = new Map([
    ["north-america", 2],
    ["south-america", 2],
    ["europe", 1],
    ["africa", 2],
    ["asia", 2],
    ["oceania", 5]
  ]);
  const adminTargets = granularOnly
    ? new Map(
        [...granularAreaWeights].map(([area, weight], index, entries) => [
          area,
          index === entries.length - 1
            ? 0
            : Math.floor(desiredAdminCount * weight)
        ])
      )
    : normalAdminTargets;
  if (granularOnly) {
    adminTargets.set(
      "oceania",
      desiredAdminCount -
        [...adminTargets.values()].reduce((total, count) => total + count, 0)
    );
  }
  const adminCandidateGroups = [...adminTargets].flatMap(([area, target]) =>
    createCandidateConnectedGroups({
      components: admin1.components.filter(({ countryId }) =>
        largeAdminCountriesByArea.get(area)?.has(countryId)
      ),
      componentByIndex: admin1.componentByIndex,
      adjacency: admin1.adjacency,
      count: granularOnly
        ? Math.ceil(target * 1.9) + 30
        : Math.max(12, target + 10),
      minimumSize: 2,
      maximumSize: granularOnly
        ? area === "europe"
          ? 14
          : 10
        : 6,
      random,
      allowedArea: area
    }).map((components) => ({ area, components, topology: admin1.topology }))
  );
  const tiff = await fromFile(rasterPath);
  const image = await tiff.getImage();
  const pool = new Pool(4);
  const rasterBounds = image.getBoundingBox();
  const [xResolution, yResolution] = image.getResolution();
  const pixelSize = Math.abs(xResolution);
  const width = image.getWidth();
  const height = image.getHeight();
  const hasCurrentCache = fs.existsSync(cachePath);
  const cache = {
    ...(fs.existsSync(legacyCachePath)
      ? JSON.parse(fs.readFileSync(legacyCachePath, "utf8"))
      : {}),
    ...(fs.existsSync(previousCachePath)
      ? JSON.parse(fs.readFileSync(previousCachePath, "utf8"))
      : {}),
    ...(hasCurrentCache ? JSON.parse(fs.readFileSync(cachePath, "utf8")) : {})
  };
  if (!hasCurrentCache) {
    [...countryComponents, ...stateComponents]
      .filter(({ geometry }) => hasDatelineCrossing(geometry))
      .forEach(({ key }) => delete cache[key]);
  }
  saveCache(cache);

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

  try {
    if (granularOnly) {
      const granularComponents = [
        ...new Map(
          adminCandidateGroups
            .flatMap(({ components }) => components)
            .map((component) => [component.id, component])
        ).values()
      ];
      await populateComponentStats(
        granularComponents,
        image,
        pool,
        rasterBounds,
        pixelSize,
        width,
        height,
        cache,
        4
      );
      adminCandidateGroups.forEach((group) => {
        group.geometry = merge(
          group.topology,
          group.components.map(({ topologyGeometry }) => topologyGeometry)
        );
        group.stats = group.components.every(({ stats }) => stats)
          ? combineStats(group.components)
          : null;
      });
    } else {
      await populateComponentStats(
        countryComponents,
        image,
        pool,
        rasterBounds,
        pixelSize,
        width,
        height,
        cache
      );
      await populateComponentStats(
        stateComponents,
        image,
        pool,
        rasterBounds,
        pixelSize,
        width,
        height,
        cache
      );
      await populateGroupStats(
        adminCandidateGroups,
        image,
        pool,
        rasterBounds,
        pixelSize,
        width,
        height,
        cache
      );
    }
  } finally {
    await pool.destroy();
    await tiff.close();
  }

  const playableCountries = countryComponents.filter(
    ({ stats }) =>
      stats &&
      stats.totalPopulation >= 250_000 &&
      stats.includedCellCount >= 10_000
  );
  const countryGroupCount = desiredCountryCount;
  const stateGroupCount = desiredStateCount;
  const countryGroupCandidates = countryCandidateCount > 0 ? createConnectedGroups({
    components: playableCountries,
    componentByIndex: countryComponentByIndex,
    adjacency: countryNeighbors,
    count: countryCandidateCount,
    minimumSize: 2,
    maximumSize: 7,
    random
  }) : [];
  const stateGroupCandidates = stateCandidateCount > 0 ? createConnectedGroups({
    components: stateComponents,
    componentByIndex: stateComponentByIndex,
    adjacency: stateNeighbors,
    count: stateCandidateCount,
    minimumSize: 2,
    maximumSize: 8,
    random
  }) : [];
  const countryGroups = countryGroupCandidates
    .filter(
      (components) =>
        combineStats(components).includedCellCount >= minimumRegionAreaKm2
    );
  const stateGroups = stateGroupCandidates
    .filter(
      (components) =>
        combineStats(components).includedCellCount >= minimumRegionAreaKm2
    );

  if (countryGroups.length < countryGroupCount) {
    throw new Error(
      `Only ${countryGroups.length}/${countryGroupCount} country groups meet the ${minimumRegionAreaKm2.toLocaleString()} km² minimum.`
    );
  }
  if (stateGroups.length < stateGroupCount) {
    throw new Error(
      `Only ${stateGroups.length}/${stateGroupCount} state groups meet the ${minimumRegionAreaKm2.toLocaleString()} km² minimum.`
    );
  }

  const adminGroups = [...adminTargets].flatMap(([area, target]) => {
    const valid = adminCandidateGroups.filter(
      (candidate) =>
        candidate.area === area &&
        candidate.stats?.includedCellCount >= minimumRegionAreaKm2 &&
        (!granularOnly ||
          candidate.stats.includedCellCount <= maximumGranularRegionAreaKm2)
    );
    if (!granularOnly && valid.length < target) {
      throw new Error(
        `Only ${valid.length}/${target} Admin-1 groups for ${area} meet the ${minimumRegionAreaKm2.toLocaleString()} km² minimum.`
      );
    }
    if (granularOnly) {
      console.log(
        `${area}: ${valid.length} valid granular candidates (diversity target ${target}).`
      );
    }
    return valid;
  });
  if (granularOnly) {
    for (let index = adminGroups.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [adminGroups[index], adminGroups[swapIndex]] = [
        adminGroups[swapIndex],
        adminGroups[index]
      ];
    }
  }
  const candidateRegions = [
    ...countryGroups.map((components, index) =>
      createRegion({
        id: `countries-${String(index + 1).padStart(3, "0")}`,
        code: components.map(({ id }) => id).join("-"),
        name: `Country group ${String(index + 1).padStart(3, "0")}`,
        boundaryType: "countries",
        components,
        geometry: merge(
          countriesTopology,
          components.map(({ topologyGeometry }) => topologyGeometry)
        ),
        memberBoundaryIds: components.map(({ numericId }) => numericId),
        areas:
          new Set(components.map(({ area }) => area)).size === 1
            ? [components[0].area]
            : []
      })
    ),
    ...stateGroups.map((components, index) =>
      createRegion({
        id: `states-${String(index + 1).padStart(3, "0")}`,
        code: components.map(({ id }) => id).join("-"),
        name: `State group ${String(index + 1).padStart(3, "0")}`,
        boundaryType: "subnational",
        components,
        geometry: merge(
          statesTopology,
          components.map(({ topologyGeometry }) => topologyGeometry)
        ),
        memberBoundaryIds: ["840"],
        areas: ["usa", "north-america"]
      })
    ),
    ...adminGroups.map(({ area, components, geometry, stats }, index) =>
      createRegion({
        id: `admin1-${String(index + 1).padStart(3, "0")}`,
        code: components.map(({ id }) => id).join("-"),
        name: `Subdivision group ${String(index + 1).padStart(3, "0")}`,
        boundaryType: "subnational",
        components,
        geometry,
        memberBoundaryIds: [
          ...new Set(components.map(({ numericId }) => numericId))
        ],
        areas: [
          area,
          ...(components.every(({ countryId }) => countryId === "USA")
            ? ["usa"]
            : [])
        ],
        statsOverride: stats
      })
    )
  ];

  const usedSignatures = new Set(existingSignatures);
  function selectRegions(candidates, count, prefix, label) {
    const accepted = [];
    let rejectedDuplicates = 0;
    let rejectedTransoceanic = 0;

    for (const candidate of candidates) {
      const signature = regionSignature(candidate);
      if (usedSignatures.has(signature)) {
        rejectedDuplicates += 1;
        continue;
      }
      if (isTransoceanicRegion(candidate)) {
        rejectedTransoceanic += 1;
        continue;
      }
      usedSignatures.add(signature);
      accepted.push(candidate);
      if (accepted.length === count) break;
    }

    if (accepted.length < count) {
      throw new Error(
        `Only ${accepted.length}/${count} unique, non-transoceanic ${label.toLowerCase()} regions were available. ` +
          `Rejected ${rejectedDuplicates} duplicates and ${rejectedTransoceanic} transoceanic candidates.`
      );
    }

    const lastSequence = existingRegions.reduce((maximum, region) => {
      const match = region.id.match(new RegExp(`^${prefix}-(\\d+)$`));
      return match ? Math.max(maximum, Number(match[1])) : maximum;
    }, 0);

    return accepted.map((region, index) => {
      const sequence = lastSequence + index + 1;
      const displaySequence = String(sequence).padStart(3, "0");
      const name = `${label} group ${displaySequence}`;
      return {
        ...region,
        id: `${prefix}-${displaySequence}`,
        name,
        geometry: {
          ...region.geometry,
          properties: { name }
        }
      };
    });
  }

  const generatedRegions = [
    ...selectRegions(
      candidateRegions.filter(({ id }) => id.startsWith("countries-")),
      desiredCountryCount,
      "countries",
      "Country"
    ),
    ...selectRegions(
      candidateRegions.filter(({ id }) => id.startsWith("states-")),
      desiredStateCount,
      "states",
      "State"
    ),
    ...selectRegions(
      candidateRegions.filter(({ id }) => id.startsWith("admin1-")),
      desiredAdminCount,
      "admin1",
      "Subdivision"
    )
  ];
  const regions = [...existingRegions, ...generatedRegions];

  [...regions]
    .sort(
      (first, second) =>
        first.populationCenterOffsetRatio -
        second.populationCenterOffsetRatio
    )
    .forEach((region, index) => {
      const percentile = index / regions.length;
      region.centerOffsetBand =
        percentile < 1 / 3
          ? "near"
          : percentile < 2 / 3
            ? "middle"
            : "far";
    });

  if (generatedRegions.length !== requestedRegionCount) {
    throw new Error(
      `Generated ${generatedRegions.length}, expected ${requestedRegionCount}.`
    );
  }
  if (regions.some(({ areaKm2 }) => areaKm2 < minimumRegionAreaKm2)) {
    throw new Error(
      `Generated a region below the ${minimumRegionAreaKm2.toLocaleString()} km² minimum.`
    );
  }
  if (
    granularOnly &&
    generatedRegions.some(
      ({ areaKm2 }) => areaKm2 > maximumGranularRegionAreaKm2
    )
  ) {
    throw new Error(
      `Generated a granular region above the ${maximumGranularRegionAreaKm2.toLocaleString()} km² maximum.`
    );
  }

  const generatedMetadata = {
      source: "GHS-POP R2023A",
      sourceDoi: "10.2905/2FF68A52-5B5B-4A22-8F40-C41DA8332CFE",
      epoch: 2020,
      resolutionMeters: 1000,
      projection: "World Mollweide",
      regionCount: regions.length,
      minimumRegionAreaKm2,
      generatorSeed: randomSeed,
      boundarySources: [
        "Natural Earth via world-atlas",
        "Natural Earth Admin-1 states and provinces",
        "U.S. Census Bureau via us-atlas"
      ]
  };
  const output = {
    metadata: appendMode
      ? {
          ...existingData.metadata,
          regionCount: regions.length,
          minimumRegionAreaKm2,
          appendBatches: [
            ...(existingData.metadata.appendBatches ?? []),
            {
              seed: randomSeed,
              regionCount: generatedRegions.length,
              mode: granularOnly ? "admin1-granular" : "mixed-borders",
              appendedAt: new Date().toISOString()
            }
          ]
        }
      : generatedMetadata,
    regions
  };

  fs.writeFileSync(temporaryOutputPath, `${JSON.stringify(output)}\n`);
  fs.renameSync(temporaryOutputPath, outputPath);
  console.log(
    `${appendMode ? `Appended ${generatedRegions.length} regions; ${regions.length} total` : `Wrote ${regions.length} regions`} to ${outputPath} in ${Math.round(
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
