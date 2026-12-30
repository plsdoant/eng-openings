import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

/* The groups of roles are named once, in words.json at the project root. Only
   their names go into the site; the word lists stay out of it. On Vercel this
   needs "Include files outside the root directory", which is on by default. */
const words = JSON.parse(fs.readFileSync(path.join(process.cwd(), "..", "words.json"), "utf-8"));
const families = [...words.families, words.plain_engineering].map(
  ({ key, label, filter }: { key: string; label: string; filter: string }) => ({ key, label, filter })
);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: { FAMILIES: JSON.stringify(families) },
};

export default nextConfig;
