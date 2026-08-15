import { geoContains } from "d3-geo";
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
  componentIds?: string[];
  countryIds?: string[];
  memberBoundaryIds?: string[];
  geographicCenter?: [number, number];
  populationCenterOffsetKm?: number;
  populationCenterOffsetRatio?: number;
  centerOffsetBand?: "near" | "middle" | "far";
  areas?: string[];
  territoryCells?: number[];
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
const SIGNIFICANT_TERRITORY_OVERLAP = 0.35;

type RegionComponentFamily = "countries" | "states" | "admin1" | "unknown";

function regionComponentFamily(region: Region): RegionComponentFamily {
  if (region.id.startsWith("countries-")) return "countries";
  if (region.id.startsWith("states-")) return "states";
  if (region.id.startsWith("admin1-")) return "admin1";
  return "unknown";
}

function regionComponentIds(region: Region): string[] {
  if (region.componentIds?.length) return region.componentIds;
  const family = regionComponentFamily(region);
  if (family === "countries" || family === "states") {
    return region.code.split("-").filter(Boolean);
  }
  if (family === "admin1") {
    return region.code.match(/[A-Z]{3}-\d+/g) ?? [];
  }
  return [region.code];
}

function sharedFraction<T extends string | number>(first: T[], second: T[]): number {
  if (first.length === 0 || second.length === 0) return 0;
  const secondIds = new Set(second);
  const sharedCount = new Set(first.filter((id) => secondIds.has(id))).size;
  return sharedCount / Math.min(first.length, second.length);
}

export function territoryOverlapScore(first: Region, second: Region): number {
  if (first.territoryCells?.length && second.territoryCells?.length) {
    return sharedFraction(first.territoryCells, second.territoryCells);
  }

  const firstFamily = regionComponentFamily(first);
  const secondFamily = regionComponentFamily(second);

  if (firstFamily === secondFamily) {
    return sharedFraction(
      regionComponentIds(first),
      regionComponentIds(second)
    );
  }

  const oneIsCountryGroup =
    firstFamily === "countries" || secondFamily === "countries";
  if (oneIsCountryGroup) {
    const countryRegion = firstFamily === "countries" ? first : second;
    const subnationalRegion = firstFamily === "countries" ? second : first;
    return sharedFraction(
      countryRegion.countryIds ?? countryRegion.memberBoundaryIds ?? [],
      subnationalRegion.countryIds ?? subnationalRegion.memberBoundaryIds ?? []
    );
  }

  const firstCenterInsideSecond = geoContains(
    second.geometry,
    [first.geographicCenter?.[1] ?? first.center[1], first.geographicCenter?.[0] ?? first.center[0]]
  );
  const secondCenterInsideFirst = geoContains(
    first.geometry,
    [second.geographicCenter?.[1] ?? second.center[1], second.geographicCenter?.[0] ?? second.center[0]]
  );
  return firstCenterInsideSecond || secondCenterInsideFirst ? 0.75 : 0;
}

function significantlyOverlapsAny(region: Region, selected: Region[]): boolean {
  return selected.some(
    (other) =>
      territoryOverlapScore(region, other) >= SIGNIFICANT_TERRITORY_OVERLAP
  );
}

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

export function createCenterMixRounds(
  regions: Region[],
  seed?: string,
  avoidRegions: Region[] = []
): Region[] {
  const stableSeededOrder = (items: Region[], suffix: string) => {
    const rank = (region: Region) => {
      const value = `${seed}:${suffix}:${region.id}`;
      let hash = 2166136261;
      for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
      }
      return hash >>> 0;
    };
    return [...items].sort(
      (first, second) =>
        rank(first) - rank(second) || first.id.localeCompare(second.id)
    );
  };
  const randomize = (items: Region[], suffix: string) =>
    seed ? stableSeededOrder(items, suffix) : shuffle(items);
  const hasOffsetBands = regions.some(({ centerOffsetBand }) =>
    Boolean(centerOffsetBand)
  );
  let farRegions = regions.filter(
    ({ centerOffsetBand }) => centerOffsetBand === "far"
  );
  let nearRegions = regions.filter(
    ({ centerOffsetBand }) => centerOffsetBand === "near"
  );
  if (regions.length < ROUND_COUNT) {
    return randomize(regions, "unbanded").slice(0, ROUND_COUNT);
  }
  if (!hasOffsetBands || farRegions.length < 3 || nearRegions.length < 1) {
    const ranked = [...regions].sort(
      (first, second) =>
        (first.populationCenterOffsetRatio ?? 0) -
        (second.populationCenterOffsetRatio ?? 0)
    );
    nearRegions = ranked.slice(0, 1);
    farRegions = ranked.slice(-3);
  }

  const chooseLowOverlap = (
    candidates: Region[],
    count: number,
    alreadySelected: Region[],
    suffix: string
  ) => {
    const selectedIds = new Set(alreadySelected.map(({ id }) => id));
    const ordered = randomize(
      candidates.filter(({ id }) => !selectedIds.has(id)),
      suffix
    );
    const chosen: Region[] = [];

    for (const candidate of ordered) {
      if (!significantlyOverlapsAny(candidate, [...alreadySelected, ...chosen])) {
        chosen.push(candidate);
        if (chosen.length === count) return chosen;
      }
    }

    const chosenIds = new Set(chosen.map(({ id }) => id));
    const fallback = ordered
      .filter(({ id }) => !chosenIds.has(id))
      .map((candidate, order) => ({
        candidate,
        order,
        overlap: [...alreadySelected, ...chosen].reduce(
          (total, selected) => total + territoryOverlapScore(candidate, selected),
          0
        )
      }))
      .sort(
        (first, second) =>
          first.overlap - second.overlap || first.order - second.order
      );

    chosen.push(
      ...fallback.slice(0, count - chosen.length).map(({ candidate }) => candidate)
    );
    return chosen;
  };

  if (seed) {
    const crossDayEligibleRegions = regions.filter(
      (region) => !significantlyOverlapsAny(region, avoidRegions)
    );
    const eligibleFarRegions = farRegions.filter((region) =>
      crossDayEligibleRegions.includes(region)
    );
    const eligibleNearRegions = nearRegions.filter((region) =>
      crossDayEligibleRegions.includes(region)
    );
    if (
      crossDayEligibleRegions.length < ROUND_COUNT ||
      eligibleFarRegions.length < 3 ||
      eligibleNearRegions.length < 1
    ) {
      throw new Error(
        "Not enough regions remain after excluding overlap with the previous daily challenge."
      );
    }

    const selectedFar = chooseLowOverlap(eligibleFarRegions, 3, [], "far");
    const selectedNear = chooseLowOverlap(
      eligibleNearRegions,
      1,
      selectedFar,
      "near"
    );
    const selected = [...selectedFar, ...selectedNear];
    const finalRegion = chooseLowOverlap(
      crossDayEligibleRegions,
      1,
      selected,
      "final"
    )[0];
    return randomize([...selected, finalRegion], "order");
  }

  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidateRounds = randomize(regions, `attempt-${attempt}`).slice(
      0,
      ROUND_COUNT
    );
    const farRegionCount = candidateRounds.filter(
      ({ centerOffsetBand }) => centerOffsetBand === "far"
    ).length;
    const hasNearRegion = candidateRounds.some(
      ({ centerOffsetBand }) => centerOffsetBand === "near"
    );

    if (farRegionCount >= 3 && hasNearRegion) return candidateRounds;
  }

  const guaranteedRegions = [
    ...randomize(farRegions, "far").slice(0, 3),
    ...randomize(nearRegions, "near").slice(0, 1)
  ];
  const guaranteedIds = new Set(guaranteedRegions.map(({ id }) => id));
  const finalRegion = randomize(
    regions.filter(({ id }) => !guaranteedIds.has(id)),
    "final"
  )[0];

  return randomize([...guaranteedRegions, finalRegion], "order");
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
