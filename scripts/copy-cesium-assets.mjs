import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const cesiumBuild = join(
  projectRoot,
  "node_modules",
  "cesium",
  "Build",
  "Cesium"
);
const publicCesium = join(projectRoot, "public", "cesium");

mkdirSync(publicCesium, { recursive: true });

for (const directory of ["Assets", "ThirdParty", "Widgets", "Workers"]) {
  cpSync(join(cesiumBuild, directory), join(publicCesium, directory), {
    recursive: true,
    force: true
  });
}
