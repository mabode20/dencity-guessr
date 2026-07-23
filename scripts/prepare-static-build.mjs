import fs from "node:fs";
import path from "node:path";

const rootDirectory = process.cwd();
const exportDirectory = path.join(rootDirectory, "out");
const distributionDirectory = path.join(rootDirectory, "dist");

if (!fs.existsSync(exportDirectory)) {
  throw new Error("Next.js export directory was not created.");
}

fs.rmSync(distributionDirectory, { recursive: true, force: true });
fs.cpSync(exportDirectory, distributionDirectory, { recursive: true });
console.log(`Prepared static deployment in ${distributionDirectory}`);
