import { geoArea } from "d3-geo";

export const maximumLocalWaterGapKm = 600;
export const minimumSubstantialClusterAreaKm2 = 10_000;

const earthRadiusKm = 6371.0088;
const degreesToRadians = Math.PI / 180;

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

  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

function polygonsAreLocallyConnected(first, second) {
  for (const firstPoint of first[0]) {
    for (const secondPoint of second[0]) {
      if (greatCircleDistanceKm(firstPoint, secondPoint) <= maximumLocalWaterGapKm) {
        return true;
      }
    }
  }
  return false;
}

export function substantialLandClusters(region) {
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
      geoArea({ type: "Polygon", coordinates: polygon }) * earthRadiusKm ** 2;
    const root = find(index);
    clusterAreas.set(root, (clusterAreas.get(root) ?? 0) + areaKm2);
  });

  return [...clusterAreas.values()]
    .filter((area) => area >= minimumSubstantialClusterAreaKm2)
    .sort((first, second) => second - first);
}

export function isTransoceanicRegion(region) {
  return substantialLandClusters(region).length >= 2;
}

export function regionSignature(region) {
  return `${region.boundaryType ?? "unknown"}:${region.code}`;
}
