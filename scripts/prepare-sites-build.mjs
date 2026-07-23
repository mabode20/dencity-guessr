import fs from "node:fs";
import path from "node:path";

const rootDirectory = process.cwd();
const hostingConfig = path.join(rootDirectory, ".openai", "hosting.json");
const packagedConfig = path.join(
  rootDirectory,
  "dist",
  ".openai",
  "hosting.json"
);

if (!fs.existsSync(path.join(rootDirectory, "dist", "server", "index.js"))) {
  throw new Error("vinext did not create dist/server/index.js.");
}

fs.mkdirSync(path.dirname(packagedConfig), { recursive: true });
fs.copyFileSync(hostingConfig, packagedConfig);
console.log("Prepared the vinext bundle for Sites.");
