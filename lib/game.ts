import type { Feature, MultiPolygon, Polygon } from "geojson";

export type RegionGeometry = Feature<Polygon | MultiPolygon, {
  name: string;
}>;

export type Region = {
  id: string;
  code: string;
  name: string;
  center: [number, number];
  sampledPopulation: number;
  settlementCount: number;
  areaKm2: number;
  landFraction: number;
  epoch: number;
  resolutionMeters: number;
  boundaryType?: "country" | "countries" | "subnational";
  memberCount?: number;
  memberBoundaryIds?: string[];
  geographicCenter?: [number, number];
  populationCenterOffsetKm?: number;
  populationCenterOffsetRatio?: number;
  centerOffsetBand?: "near" | "middle" | "far";
  areas?: string[];
  geometry: RegionGeometry;
};

export type Guess = {
  point: [number, number];
  distanceKm: number;
  score: number;
};

export type RoundResult = {
  region: Region;
  guess: Guess;
};

export const ROUND_COUNT = 5;
export const MAX_ROUND_SCORE = 1000;
const PERFECT_SCORE_TOLERANCE = 0.02;
const SCORE_CURVE_STEEPNESS = 2.6;
const SCORE_CURVE_EXPONENT = 1.25;

export function shuffle<T>(items: T[]): T[] {
  const result = [...items];

  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }

  return result;
}

export function seededShuffle<T>(items: T[], seed: string): T[] {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  const random = () => {
    hash += 0x6d2b79f5;
    let value = hash;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

export function getDistanceKm(
  first: [number, number],
  second: [number, number]
): number {
  const earthRadiusKm = 6371.0088;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = toRadians(second[0] - first[0]);
  const longitudeDelta = toRadians(second[1] - first[1]);
  const firstLatitude = toRadians(first[0]);
  const secondLatitude = toRadians(second[0]);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;

  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function getGeometrySpanKm(region: Region): number {
  const coordinates: number[][] = [];

  if (region.geometry.geometry.type === "Polygon") {
    region.geometry.geometry.coordinates.forEach((ring) =>
      coordinates.push(...ring)
    );
  } else {
    region.geometry.geometry.coordinates.forEach((polygon) =>
      polygon.forEach((ring) => coordinates.push(...ring))
    );
  }

  if (coordinates.length === 0) return 500;

  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;

  coordinates.forEach(([lng, lat]) => {
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
  });

  return Math.max(
    80,
    getDistanceKm([minLat, minLng], [maxLat, maxLng])
  );
}

export function scoreGuess(region: Region, point: [number, number]): Guess {
  const distanceKm = getDistanceKm(point, region.center);
  const regionSpanKm = getGeometrySpanKm(region);
  const normalizedDistance = distanceKm / regionSpanKm;
  const scoredDistance = Math.max(
    0,
    normalizedDistance - PERFECT_SCORE_TOLERANCE
  );
  const score = Math.round(
    MAX_ROUND_SCORE *
      Math.exp(
        -SCORE_CURVE_STEEPNESS *
          scoredDistance ** SCORE_CURVE_EXPONENT
      )
  );

  return {
    point,
    distanceKm,
    score: Math.max(0, Math.min(MAX_ROUND_SCORE, score))
  };
}

export function formatDistance(km: number): string {
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString()} km`;
}

export function scoreTone(score: number): "great" | "good" | "low" {
  if (score >= 750) return "great";
  if (score >= 400) return "good";
  return "low";
}
