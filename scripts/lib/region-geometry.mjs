import fs from "node:fs";
import path from "node:path";

export function regionGeometryDirectory(rootDirectory) {
  return path.join(rootDirectory, "public", "region-geometries");
}

export function regionGeometryPath(rootDirectory, regionId) {
  if (!/^[a-z0-9-]+$/i.test(regionId)) {
    throw new Error(`Invalid region ID for geometry path: ${regionId}`);
  }
  return path.join(regionGeometryDirectory(rootDirectory), `${regionId}.json`);
}

export function loadRegionGeometry(rootDirectory, region) {
  if (region.geometry) return region.geometry;
  const geometryPath = regionGeometryPath(rootDirectory, region.id);
  if (!fs.existsSync(geometryPath)) {
    throw new Error(`Geometry asset missing for ${region.id} at ${geometryPath}`);
  }
  return JSON.parse(fs.readFileSync(geometryPath, "utf8"));
}

export function hydrateRegion(rootDirectory, region) {
  return region.geometry
    ? region
    : { ...region, geometry: loadRegionGeometry(rootDirectory, region) };
}

export function hydrateRegions(rootDirectory, regions) {
  return regions.map((region) => hydrateRegion(rootDirectory, region));
}

export function stripRegionGeometry(region) {
  const { geometry: _geometry, ...summary } = region;
  return summary;
}
