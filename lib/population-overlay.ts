import {
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  SRGBColorSpace
} from "three";
import proj4 from "proj4";
import type { Region } from "@/lib/game";

type PopulationManifest = {
  version: number;
  source: string;
  epoch: number;
  sourceResolutionMeters: number;
  rasterBounds: [number, number, number, number];
  pixelSize: number;
  width: number;
  height: number;
  tileSize: number;
  columns: number;
  rows: number;
  populationTiles: string[];
};

type City = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  population: number;
};

export type PopulationCityLabel = City & {
  kind: "city" | "population-center";
  actualLat: number;
  actualLng: number;
};

export type PopulationCityLeader = {
  start: [number, number];
  end: [number, number];
};

type ProjectedPolygon = number[][][];

export type PopulationOverlay = {
  objects: Object3D[];
  labels: PopulationCityLabel[];
  leaders: PopulationCityLeader[];
};

const MOLLWEIDE_PROJECTION =
  "+proj=moll +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs";
const GLOBE_RADIUS = 100;
const OVERLAY_ALTITUDE = 0.0015;
const MESH_SUBDIVISIONS = 16;
const LOAD_CONCURRENCY = 8;
const PREPARED_OVERLAY_LIMIT = 2;
let manifestPromise: Promise<PopulationManifest> | null = null;
let regionCitiesPromise: Promise<Record<string, City[]>> | null = null;
const preparedOverlayPromises = new Map<
  string,
  Promise<PopulationOverlay>
>();

function loadManifest(): Promise<PopulationManifest> {
  manifestPromise ??= fetch("/population-tiles/manifest.json").then(
    (response) => {
      if (!response.ok) {
        throw new Error(`Population manifest returned ${response.status}.`);
      }
      return response.json() as Promise<PopulationManifest>;
    }
  );
  return manifestPromise;
}

function loadRegionCities(): Promise<Record<string, City[]>> {
  regionCitiesPromise ??= fetch(
    "/population-tiles/region-cities.json"
  ).then((response) => {
    if (!response.ok) {
      throw new Error(`Region cities returned ${response.status}.`);
    }
    return response.json() as Promise<Record<string, City[]>>;
  });
  return regionCitiesPromise;
}

function polygonParts(region: Region) {
  const geometry = region.geometry.geometry;
  return geometry.type === "Polygon"
    ? [geometry.coordinates]
    : geometry.coordinates;
}

function unwrapRing(ring: number[][]): number[][] {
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

function clipRingAtLongitude(
  ring: number[][],
  boundary: number,
  keepGreater: boolean
): number[][] {
  const vertices = ring.slice(0, -1);
  const clipped: number[][] = [];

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

function mollweideForward(longitude: number, latitude: number) {
  return proj4(
    "EPSG:4326",
    MOLLWEIDE_PROJECTION,
    [longitude, latitude]
  );
}

function mollweideInverse(x: number, y: number) {
  const [longitude, latitude] = proj4(
    MOLLWEIDE_PROJECTION,
    "EPSG:4326",
    [x, y]
  );
  if (
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    Math.abs(longitude) > 180.000001 ||
    Math.abs(latitude) > 90.000001
  ) {
    return null;
  }
  return [longitude, latitude];
}

function projectPolygon(polygon: number[][][]): ProjectedPolygon[] {
  const outerRing = polygon[0];
  const longitudes = outerRing.map(([longitude]) => longitude);
  const crossesDateline =
    Math.max(...longitudes) - Math.min(...longitudes) > 180;

  if (!crossesDateline) {
    return [
      polygon.map((ring) =>
        ring.map(([longitude, latitude]) =>
          mollweideForward(longitude, latitude)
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
  const parts: ProjectedPolygon[] = [];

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
        mollweideForward(longitude - band * 360, latitude)
      )
    ]);
  }

  return parts;
}

function projectedRegion(region: Region): ProjectedPolygon[] {
  return polygonParts(region).flatMap((polygon) =>
    projectPolygon(polygon as number[][][])
  );
}

function pointInProjectedRing(x: number, y: number, ring: number[][]) {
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

function orientation(
  first: number[],
  second: number[],
  third: number[]
) {
  return (
    (second[1] - first[1]) * (third[0] - second[0]) -
    (second[0] - first[0]) * (third[1] - second[1])
  );
}

function segmentsIntersect(
  firstStart: number[],
  firstEnd: number[],
  secondStart: number[],
  secondEnd: number[]
) {
  const firstOrientation = orientation(
    firstStart,
    firstEnd,
    secondStart
  );
  const secondOrientation = orientation(
    firstStart,
    firstEnd,
    secondEnd
  );
  const thirdOrientation = orientation(
    secondStart,
    secondEnd,
    firstStart
  );
  const fourthOrientation = orientation(
    secondStart,
    secondEnd,
    firstEnd
  );

  return (
    firstOrientation * secondOrientation <= 0 &&
    thirdOrientation * fourthOrientation <= 0
  );
}

function polygonIntersectsTile(
  polygon: ProjectedPolygon,
  left: number,
  right: number,
  bottom: number,
  top: number
) {
  const ring = polygon[0];
  if (
    ring.some(
      ([x, y]) => x >= left && x <= right && y >= bottom && y <= top
    )
  ) {
    return true;
  }

  const corners = [
    [left, bottom],
    [left, top],
    [right, bottom],
    [right, top]
  ];
  if (
    corners.some(([x, y]) => pointInProjectedRing(x, y, ring))
  ) {
    return true;
  }

  const edges = [
    [[left, bottom], [left, top]],
    [[left, top], [right, top]],
    [[right, top], [right, bottom]],
    [[right, bottom], [left, bottom]]
  ];

  for (let index = 1; index < ring.length; index += 1) {
    if (
      edges.some(([start, end]) =>
        segmentsIntersect(ring[index - 1], ring[index], start, end)
      )
    ) {
      return true;
    }
  }

  return false;
}

function candidateTileKeys(
  polygons: ProjectedPolygon[],
  manifest: PopulationManifest
) {
  const keys = new Set<string>();

  for (const polygon of polygons) {
    const xValues = polygon[0].map(([x]) => x);
    const yValues = polygon[0].map(([, y]) => y);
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
        const left =
          manifest.rasterBounds[0] +
          tileX * manifest.tileSize * manifest.pixelSize;
        const right = Math.min(
          manifest.rasterBounds[2],
          left + manifest.tileSize * manifest.pixelSize
        );
        const top =
          manifest.rasterBounds[3] -
          tileY * manifest.tileSize * manifest.pixelSize;
        const bottom = Math.max(
          manifest.rasterBounds[1],
          top - manifest.tileSize * manifest.pixelSize
        );
        if (polygonIntersectsTile(polygon, left, right, bottom, top)) {
          keys.add(`${tileX}/${tileY}`);
        }
      }
    }
  }

  return keys;
}

function tileDimensions(key: string, manifest: PopulationManifest) {
  const [tileX, tileY] = key.split("/").map(Number);
  return {
    tileX,
    tileY,
    width: Math.min(
      manifest.tileSize,
      manifest.width - tileX * manifest.tileSize
    ),
    height: Math.min(
      manifest.tileSize,
      manifest.height - tileY * manifest.tileSize
    )
  };
}

function drawRegionMask(
  context: CanvasRenderingContext2D,
  polygons: ProjectedPolygon[],
  tileX: number,
  tileY: number,
  manifest: PopulationManifest
) {
  const path = new Path2D();

  for (const polygon of polygons) {
    for (const ring of polygon) {
      ring.forEach(([x, y], index) => {
        const localX =
          (x - manifest.rasterBounds[0]) / manifest.pixelSize -
          tileX * manifest.tileSize;
        const localY =
          (manifest.rasterBounds[3] - y) / manifest.pixelSize -
          tileY * manifest.tileSize;
        if (index === 0) path.moveTo(localX, localY);
        else path.lineTo(localX, localY);
      });
      path.closePath();
    }
  }

  context.globalCompositeOperation = "destination-in";
  context.fillStyle = "white";
  context.fill(path, "evenodd");
  context.globalCompositeOperation = "source-over";
}

function globePosition(
  longitude: number,
  latitude: number,
  altitude = OVERLAY_ALTITUDE
) {
  const phi = ((90 - latitude) * Math.PI) / 180;
  const theta = ((90 - longitude) * Math.PI) / 180;
  const radius = GLOBE_RADIUS * (1 + altitude);
  const sinePhi = Math.sin(phi);

  return [
    radius * sinePhi * Math.cos(theta),
    radius * Math.cos(phi),
    radius * sinePhi * Math.sin(theta)
  ];
}

function createTileMesh(
  key: string,
  texture: CanvasTexture,
  manifest: PopulationManifest
) {
  const { tileX, tileY, width, height } = tileDimensions(key, manifest);
  const vertices: number[] = [];
  const uvs: number[] = [];
  const valid: boolean[] = [];

  for (let row = 0; row <= MESH_SUBDIVISIONS; row += 1) {
    for (let column = 0; column <= MESH_SUBDIVISIONS; column += 1) {
      const u = column / MESH_SUBDIVISIONS;
      const v = row / MESH_SUBDIVISIONS;
      const x =
        manifest.rasterBounds[0] +
        (tileX * manifest.tileSize + u * width) * manifest.pixelSize;
      const y =
        manifest.rasterBounds[3] -
        (tileY * manifest.tileSize + v * height) * manifest.pixelSize;
      const coordinates = mollweideInverse(x, y);
      valid.push(Boolean(coordinates));

      if (coordinates) {
        vertices.push(...globePosition(coordinates[0], coordinates[1]));
      } else {
        vertices.push(0, 0, 0);
      }
      uvs.push(u, 1 - v);
    }
  }

  const indices: number[] = [];
  const rowWidth = MESH_SUBDIVISIONS + 1;

  for (let row = 0; row < MESH_SUBDIVISIONS; row += 1) {
    for (let column = 0; column < MESH_SUBDIVISIONS; column += 1) {
      const topLeft = row * rowWidth + column;
      const topRight = topLeft + 1;
      const bottomLeft = (row + 1) * rowWidth + column;
      const bottomRight = bottomLeft + 1;
      if (
        valid[topLeft] &&
        valid[topRight] &&
        valid[bottomLeft] &&
        valid[bottomRight]
      ) {
        indices.push(
          topLeft,
          bottomLeft,
          topRight,
          topRight,
          bottomLeft,
          bottomRight
        );
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute(vertices, 3)
  );
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const material = new MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    side: DoubleSide
  });
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 4;
  return mesh;
}

async function loadPopulationTile(
  key: string,
  polygons: ProjectedPolygon[],
  manifest: PopulationManifest
) {
  const response = await fetch(`/population-tiles/${key}.webp`);
  if (!response.ok) return null;
  const bitmap = await createImageBitmap(await response.blob());
  const { tileX, tileY, width, height } = tileDimensions(key, manifest);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Unable to create population mask canvas.");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  drawRegionMask(context, polygons, tileX, tileY, manifest);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return createTileMesh(key, texture, manifest);
}

async function mapWithConcurrency<T, R>(
  items: T[],
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index]);
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(LOAD_CONCURRENCY, items.length) },
      () => worker()
    )
  );
  return results;
}

function createCityPresentation(cities: City[]) {
  const labels: PopulationCityLabel[] = [];
  const leaders: PopulationCityLeader[] = [];

  cities.forEach((city) => {
    const labelLatitude =
      city.lat > 88.8 ? city.lat - 0.28 : city.lat + 0.28;
    const baseLabel = {
      ...city,
      kind: "city" as const,
      lat: labelLatitude,
      lng: city.lng,
      actualLat: city.lat,
      actualLng: city.lng
    };
    labels.push(baseLabel);

    leaders.push({
      start: [city.lat, city.lng],
      end: [labelLatitude, city.lng]
    });
  });

  return { labels, leaders };
}

export async function loadPopulationOverlay(
  region: Region
): Promise<PopulationOverlay> {
  const manifest = await loadManifest();
  const polygons = projectedRegion(region);
  const candidateKeys = candidateTileKeys(polygons, manifest);
  const populationKeys = new Set(manifest.populationTiles);
  const relevantPopulationKeys = [...candidateKeys].filter((key) =>
    populationKeys.has(key)
  );
  const [objects, cities] = await Promise.all([
    mapWithConcurrency(relevantPopulationKeys, (key) =>
      loadPopulationTile(key, polygons, manifest)
    ).then((meshes) =>
      meshes.filter(
        (mesh): mesh is NonNullable<typeof mesh> => mesh !== null
      )
    ),
    loadRegionCities().then(
      (citiesByRegion) => citiesByRegion[region.id] ?? []
    )
  ]);

  return { objects, ...createCityPresentation(cities) };
}

export function preparePopulationOverlay(
  region: Region
): Promise<PopulationOverlay> {
  const existing = preparedOverlayPromises.get(region.id);
  if (existing) return existing;

  const prepared = loadPopulationOverlay(region).catch((error) => {
    if (preparedOverlayPromises.get(region.id) === prepared) {
      preparedOverlayPromises.delete(region.id);
    }
    throw error;
  });
  preparedOverlayPromises.set(region.id, prepared);

  while (preparedOverlayPromises.size > PREPARED_OVERLAY_LIMIT) {
    const oldestRegionId = preparedOverlayPromises.keys().next().value as
      | string
      | undefined;
    if (!oldestRegionId) break;
    const evicted = preparedOverlayPromises.get(oldestRegionId);
    preparedOverlayPromises.delete(oldestRegionId);
    void evicted
      ?.then(({ objects }) => disposePopulationOverlay(objects))
      .catch(() => undefined);
  }

  return prepared;
}

export function consumePreparedPopulationOverlay(
  region: Region
): Promise<PopulationOverlay> {
  const prepared = preparePopulationOverlay(region);
  preparedOverlayPromises.delete(region.id);
  return prepared;
}

export function disposePopulationOverlay(objects: Object3D[]) {
  objects.forEach((object) => {
    if (object instanceof Mesh) object.geometry.dispose();
    if (!(object instanceof Mesh)) return;
    const objectMaterial = object.material;
    const materials = Array.isArray(objectMaterial)
      ? objectMaterial
      : [objectMaterial];
    materials.forEach((material) => {
      if (material instanceof MeshBasicMaterial) material.map?.dispose();
      material.dispose();
    });
  });
}
