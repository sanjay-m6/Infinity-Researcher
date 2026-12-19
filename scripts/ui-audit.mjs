#!/usr/bin/env node
/**
 * Infinity Researcher — Read-Only UI Craft Audit (unslop guardrails)
 * Zero dependencies. Scans src/ (excluding src/test/) and reports counts
 * against Section 9 target thresholds from full_unslop_ui_ux_plan.md.
 *
 * Usage:
 *   node scripts/ui-audit.mjs
 *   node scripts/ui-audit.mjs --top 10
 *   node scripts/ui-audit.mjs --check   (exits 1 if any hard ceiling is exceeded)
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "src");
const args = process.argv.slice(2);
const checkMode = args.includes("--check");
const topIdx = args.indexOf("--top");
const topN = topIdx !== -1 ? Number(args[topIdx + 1]) || 10 : 8;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "test" || entry.name === "__tests__" || entry.name === "node_modules") {
        continue;
      }
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const isDemoFile = (rel) => /-demo\.tsx$|\/demo\.tsx$/i.test(rel);
const isThemeFile = (rel) =>
  /theme-presets\.ts$|tokens\.css$|theme-init\.ts$/i.test(rel);
const isAuthRibbonException = (rel) =>
  /src\/features\/auth\/(AuthView|LoginView|SignupView)\.tsx$|src\/features\/auth\/components\//i.test(
    rel
  );

const rules = [
  {
    id: "font-black-extrabold",
    label: "font-black / font-extrabold",
    regex: /\bfont-(black|extrabold)\b/g,
    budget: 0,
  },
  {
    id: "emoji",
    label: "Unicode emojis",
    regex: /[\u2600-\u27BF]|[\uD83C-\uDBFF][\uDC00-\uDFFF]/g,
    budget: 0,
    skip: isDemoFile,
  },
  {
    id: "offgrid-frac",
    label: "Off-grid fractional spacing (py-0.2, p-4.5, space-y-3.5)",
    regex: /\b(py-0\.2|p-4\.5|sm:p-4\.5|space-y-3\.5)\b/g,
    budget: 0,
  },
  {
    id: "hover-scale",
    label: "hover:scale-*",
    regex: /hover:scale-[^\s"'}]+/g,
    budget: 0,
  },
  {
    id: "transition-all",
    label: "transition-all",
    regex: /\btransition-all\b/g,
    budget: 0,
  },
  {
    id: "animate-loop",
    label: "animate-pulse / ping / bounce",
    regex: /\banimate-(pulse|ping|bounce)\b/g,
    budget: 12, // genuine loading skeletons & active in-flight indicators only
  },
  {
    id: "hype-copy",
    label: "Marketing hype / unverified claims",
    regex:
      /\b(supercharge|SOTA|world-class|unmatched|near-zero hallucination|game-changing|revolutionize|seamless|state-of-the-art|premier open foundation|global standard)\b/gi,
    budget: 0,
  },
  {
    id: "sparkles",
    label: "Sparkles icon refs",
    regex: /\bSparkles\b/g,
    budget: 10,
  },
  {
    id: "uppercase-tracking",
    label: "uppercase + tracking-*",
    regex: /uppercase[^\n"'`]*tracking-/g,
    budget: 15,
  },
  {
    id: "chromatic-hue",
    label: "Chromatic Tailwind hues bypassing tokens",
    regex:
      /\b(?:bg|text|border|ring|from|via|to|shadow)-(?:indigo|purple|violet|fuchsia|emerald|green|amber|yellow|rose|red|sky|blue|cyan|teal|orange|pink)-\d{2,3}\b/g,
    budget: 80,
    skip: (rel) => isDemoFile(rel) || isAuthRibbonException(rel),
  },
  {
    id: "neutral-hue",
    label: "Neutral Tailwind hues bypassing tokens",
    regex:
      /\b(?:bg|text|border|ring|from|via|to|shadow)-(?:slate|zinc|gray|neutral|stone)-\d{2,3}\b/g,
    budget: 100,
    skip: (rel) => isDemoFile(rel) || isAuthRibbonException(rel),
  },
  {
    id: "raw-hex",
    label: "Raw hex outside theme files",
    regex: /#[0-9a-fA-F]{3,8}\b/g,
    budget: 30,
    skip: (rel) => isThemeFile(rel) || isDemoFile(rel) || isAuthRibbonException(rel),
  },
  {
    id: "gradient",
    label: "Hue gradients / bg-clip-text",
    regex: /\b(?:bg-gradient-|bg-linear-|linear-gradient|bg-clip-text)\b/g,
    budget: 6,
    skip: (rel) => isDemoFile(rel) || isAuthRibbonException(rel),
  },
];

const files = walk(SRC_DIR);
let failed = false;

console.log(`Infinity Researcher UI Audit — ${files.length} files scanned\n`);
console.log(
  `${"Rule".padEnd(54)} ${"Hits".padStart(6)} ${"Files".padStart(6)} ${"Budget".padStart(8)}  Status`
);
console.log("-".repeat(86));

const chromaticByFile = new Map();

for (const rule of rules) {
  let total = 0;
  let fileCount = 0;
  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, "/");
    if (rule.skip && rule.skip(rel)) continue;
    const content = fs.readFileSync(file, "utf8");
    const matches = content.match(rule.regex);
    if (matches && matches.length > 0) {
      total += matches.length;
      fileCount += 1;
      if (rule.id === "chromatic-hue") {
        chromaticByFile.set(rel, matches.length);
      }
    }
  }
  const ok = total <= rule.budget;
  if (!ok) failed = true;
  console.log(
    `${rule.label.padEnd(54)} ${String(total).padStart(6)} ${String(fileCount).padStart(6)} ${String(rule.budget).padStart(8)}  ${ok ? "PASS" : "OVER"}`
  );
}

if (topN > 0 && chromaticByFile.size > 0) {
  console.log(`\nTop ${topN} chromatic-hue files:`);
  const sorted = [...chromaticByFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN);
  for (const [rel, count] of sorted) {
    console.log(`  ${String(count).padStart(4)}  ${rel}`);
  }
}

if (checkMode && failed) {
  process.exit(1);
}
