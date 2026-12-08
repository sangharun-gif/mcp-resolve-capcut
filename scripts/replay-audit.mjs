import fs from "node:fs";
const file = ".web-ui-audit.log";
if (!fs.existsSync(file)) {
  console.log("No audit log found.");
  process.exit(0);
}
const lines = fs.readFileSync(file, "utf8").trim().split("\n");
for (const line of lines) {
  try {
    const e = JSON.parse(line);
    console.log(`${e.ts} ${e.target} ${e.command} ${e.ok ? "OK" : "FAIL"} ${e.error || ""}`);
  } catch {
    console.log(line);
  }
}
