import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const dataPath = path.resolve(currentDirectory, "..", "data", "border-game-data.json");
const data = JSON.parse(fs.readFileSync(dataPath, "utf8"));
const previousBatches = data.metadata.appendBatches ?? [];

process.env.BORDER_APPEND_COUNT ??= "500";
process.env.BORDER_REGION_SEED ??=
  `dencity-drop-borders-2020-append-${String(previousBatches.length + 1).padStart(3, "0")}`;

await import("./generate-border-game-data.mjs");
