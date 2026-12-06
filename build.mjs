#!/usr/bin/env node
// Build dist/ artifacts from the canonical userscript source.
//   node build.mjs   ->  dist/cinemark-imdb-ratings-override.js
//                        dist/bookmarklet.txt
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const SRC = "cinemark-imdb-ratings.user.js";
let body = readFileSync(SRC, "utf8").replace(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\s*/, "");

mkdirSync("dist", { recursive: true });

// Local Overrides build: appendable after any minified response body
writeFileSync("dist/cinemark-imdb-ratings-override.js", ";\n" + body);

// Bookmarklet build: strip comments, wrap as void(<expr>); — semicolon OUTSIDE void()
const lines = body.split("\n")
  .filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l))
  .map(l => l.trim()).filter(Boolean);
let mini = lines.join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
const expr = mini.trim().replace(/;+$/, "");
if (!expr.startsWith("(function") || !expr.endsWith("})()")) {
  console.error("unexpected source shape; refusing to build bookmarklet");
  process.exit(1);
}
const bm = "javascript:void(" + encodeURIComponent(expr) + ");";
writeFileSync("dist/bookmarklet.txt", bm);
console.log("built dist/cinemark-imdb-ratings-override.js (" + body.length + " B)");
console.log("built dist/bookmarklet.txt (" + bm.length + " B)");
