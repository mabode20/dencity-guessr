import type { Region, RegionGeometry } from "@/lib/game";

const geometryCache = new Map<string, Promise<RegionGeometry>>();

export function loadRegionGeometry(regionId: string): Promise<RegionGeometry> {
  const cached = geometryCache.get(regionId);
  if (cached) return cached;

  const request = fetch(`/region-geometries/${encodeURIComponent(regionId)}.json`, {
    cache: "force-cache"
  }).then(async (response) => {
    if (!response.ok) {
      throw new Error(`Unable to load the outline for ${regionId}.`);
    }
    return (await response.json()) as RegionGeometry;
  });
  geometryCache.set(regionId, request);
  request.catch(() => geometryCache.delete(regionId));
  return request;
}

export async function hydrateRegion(region: Region): Promise<Region> {
  if (region.geometry) return region;
  return { ...region, geometry: await loadRegionGeometry(region.id) };
}

export function hydrateRegions(regions: Region[]): Promise<Region[]> {
  return Promise.all(regions.map(hydrateRegion));
}

export function preloadRegionGeometry(regionId: string): void {
  void loadRegionGeometry(regionId).catch(() => undefined);
}
