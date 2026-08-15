import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const dataPath = path.resolve(currentDirectory, "..", "data", "border-game-data.json");
const data = JSON.parse(fs.readFileSync(dataPath, "utf8"));
const previousGranularBatches = (data.metadata.appendBatches ?? []).filter(
  ({ mode }) => mode === "admin1-granular"
);

process.env.BORDER_APPEND_COUNT ??= "800";
process.env.BORDER_GRANULAR_ONLY = "1";
process.env.BORDER_REGION_SEED ??=
  `dencity-drop-admin1-granular-${String(previousGranularBatches.length + 1).padStart(3, "0")}`;

await import("./generate-border-game-data.mjs");
