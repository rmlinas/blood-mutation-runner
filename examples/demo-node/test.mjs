import { readFileSync } from "node:fs";

const value = readFileSync("value.txt", "utf8").trim();
if (value === "wrong-answer") process.exit(1);
process.exit(0);
