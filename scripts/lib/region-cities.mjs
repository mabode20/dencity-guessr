import fs from "node:fs";
import Database from "better-sqlite3";
import { geoContains } from "d3-geo";
import proj4 from "proj4";

const mollweideProjection =
  "+proj=moll +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs";
const urbanCentresTable =
  "GHSL_UCDB_THEME_GHSL_GLOBE_R2024A";

function mollweideForward(longitude, latitude) {
  return proj4(
    "EPSG:4326",
    mollweideProjection,
    [longitude, latitude]
  );
}

function mollweideInverse(x, y) {
  return proj4(
    mollweideProjection,
    "EPSG:4326",
    [x, y]
  );
}

function cityTile(city, manifest) {
  const [x, y] = mollweideForward(city.lng, city.lat);
  const column = Math.floor(
    (x - manifest.rasterBounds[0]) / manifest.pixelSize
  );
  const row = Math.floor(
    (manifest.rasterBounds[3] - y) / manifest.pixelSize
  );
  const tileX = Math.floor(column / manifest.tileSize);
  const tileY = Math.floor(row / manifest.tileSize);

  if (
    tileX < 0 ||
    tileY < 0 ||
    tileX >= manifest.columns ||
    tileY >= manifest.rows
  ) {
    return null;
  }
  return `${tileX}/${tileY}`;
}

export function loadUrbanCentres(ucdbPath, manifest) {
  const database = new Database(ucdbPath, { readonly: true });

  try {
    const rows = database
      .prepare(
        `
          SELECT
            urban.ID_UC_G0 AS id,
            urban.GC_UCN_MAI_2025 AS name,
            urban.GH_POP_TOT_2020 AS population,
            centroids.GC_UCC_LON_2025 AS projectedLongitude,
            centroids.GC_UCC_LAT_2025 AS projectedLatitude
          FROM ${urbanCentresTable} AS urban
          INNER JOIN UC_centroids AS centroids
            ON centroids.ID_UC_G0 = urban.ID_UC_G0
          WHERE urban.GH_POP_TOT_2020 > 0
            AND urban.GC_UCN_MAI_2025 IS NOT NULL
        `
      )
      .all();

    return rows.flatMap((row) => {
      const [lng, lat] = mollweideInverse(
        row.projectedLongitude,
        row.projectedLatitude
      );
      const city = {
        id: `ucdb-${row.id}`,
        name: row.name.trim(),
        lat,
        lng,
        population: Math.round(row.population),
        source: "ucdb"
      };
      const tileKey = cityTile(city, manifest);
      return tileKey ? [{ ...city, tileKey }] : [];
    });
  } finally {
    database.close();
  }
}

export function loadGeoNamesFallbackCities(citiesPath, manifest) {
  const cities = [];

  for (const line of fs.readFileSync(citiesPath, "utf8").split(/\r?\n/)) {
    if (!line) continue;
    const columns = line.split("\t");
    const city = {
      id: `geonames-${columns[0]}`,
      name: columns[2] || columns[1],
      lat: Number(columns[4]),
      lng: Number(columns[5]),
      population: Number(columns[14]),
      source: "geonames"
    };
    if (
      !Number.isFinite(city.lat) ||
      !Number.isFinite(city.lng) ||
      !(city.population > 0)
    ) {
      continue;
    }

    const tileKey = cityTile(city, manifest);
    if (!tileKey) continue;
    cities.push({ ...city, tileKey });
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
          manifest.tileSize
      )
    );
    const maximumTileX = Math.min(
      manifest.columns - 1,
      Math.floor(
        (Math.max(...xValues) - manifest.rasterBounds[0]) /
          manifest.pixelSize /
          manifest.tileSize
      )
    );
    const minimumTileY = Math.max(
      0,
      Math.floor(
        (manifest.rasterBounds[3] - Math.max(...yValues)) /
          manifest.pixelSize /
          manifest.tileSize
      )
    );
    const maximumTileY = Math.min(
      manifest.rows - 1,
      Math.floor(
        (manifest.rasterBounds[3] - Math.min(...yValues)) /
          manifest.pixelSize /
          manifest.tileSize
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

function publicCity(city) {
  return {
    id: city.id,
    name: city.name,
    lat: city.lat,
    lng: city.lng,
    population: city.population
  };
}

export function buildRegionCities(
  regions,
  urbanCentres,
  fallbackCities,
  manifest
) {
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

  for (const city of [...urbanCentres].sort(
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
      selectedCities.push(publicCity(city));
      if (selectedCities.length === 5) regionsWithFiveCities += 1;
    }
    if (regionsWithFiveCities === regions.length) break;
  }

  const regionsNeedingFallback = new Set(
    regions
      .filter(({ id }) => regionCities[id].length === 0)
      .map(({ id }) => id)
  );
  for (const city of [...fallbackCities].sort(
    (first, second) => second.population - first.population
  )) {
    for (const region of regionsByTile.get(city.tileKey) ?? []) {
      if (
        !regionsNeedingFallback.has(region.id) ||
        !preparedRegionContainsCity(region.polygons, city)
      ) {
        continue;
      }
      regionCities[region.id].push(publicCity(city));
      regionsNeedingFallback.delete(region.id);
    }
    if (regionsNeedingFallback.size === 0) break;
  }

  if (regionsNeedingFallback.size > 0) {
    throw new Error(
      `No urban centre or GeoNames fallback found inside: ${[
        ...regionsNeedingFallback
      ].join(", ")}`
    );
  }

  return {
    regionCities,
    stats: {
      urbanCentres: urbanCentres.length,
      regions: regions.length,
      regionsUsingFallback: regions.filter(
        ({ id }) => regionCities[id][0]?.id.startsWith("geonames-")
      ).length
    }
  };
}
