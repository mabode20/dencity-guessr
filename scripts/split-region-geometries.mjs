import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  regionGeometryDirectory,
  regionGeometryPath,
  stripRegionGeometry
} from "./lib/region-geometry.mjs";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(currentDirectory, "..");
const activePath = path.join(rootDirectory, "data", "border-game-data.json");
const retiredPath = path.join(rootDirectory, "data", "retired-border-regions.json");
const geometryDirectory = regionGeometryDirectory(rootDirectory);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJsonAtomically(filePath, value) {
  const temporaryPath = `${filePath}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(value)}\n`);
  try {
    fs.renameSync(temporaryPath, filePath);
  } catch (error) {
    if (error?.code !== "EPERM") throw error;
    fs.copyFileSync(temporaryPath, filePath);
    fs.unlinkSync(temporaryPath);
  }
}

function splitCatalog(catalog, label) {
  let written = 0;
  const regions = catalog.regions.map((region) => {
    const geometryPath = regionGeometryPath(rootDirectory, region.id);
    if (region.geometry) {
      writeJsonAtomically(geometryPath, region.geometry);
      written += 1;
    } else if (!fs.existsSync(geometryPath)) {
      throw new Error(`${label} region ${region.id} has no embedded or stored geometry.`);
    }
    return stripRegionGeometry(region);
  });
  return { ...catalog, regions, written };
}

fs.mkdirSync(geometryDirectory, { recursive: true });
const active = splitCatalog(readJson(activePath), "Active");
const retired = splitCatalog(readJson(retiredPath), "Retired");
const splitAt = new Date().toISOString();
active.metadata = {
  ...active.metadata,
  geometryAssets: {
    format: "GeoJSON Feature",
    publicPathTemplate: "/region-geometries/{regionId}.json",
    splitAt
  }
};
const activeWritten = active.written;
const retiredWritten = retired.written;
delete active.written;
delete retired.written;
writeJsonAtomically(activePath, active);
writeJsonAtomically(retiredPath, retired);
writeJsonAtomically(path.join(geometryDirectory, "manifest.json"), {
  version: 1,
  generatedAt: splitAt,
  regionIds: [...active.regions, ...retired.regions].map(({ id }) => id).sort()
});

console.log(
  `Stored ${active.regions.length + retired.regions.length} geometry assets ` +
    `(${activeWritten + retiredWritten} written) and removed geometry from both catalogs.`
);
