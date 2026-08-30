#!/usr/bin/env node
/**
 * Pi Skill Detector
 * Auto-detects which skills from a central registry apply to the current project.
 *
 * Usage:
 *   node detect-skills.js [--dry-run] [--check] [--update] [--registry <url>]
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

// ─── Configuration ───────────────────────────────────────────────────────────
const REGISTRY_CACHE_TTL_MS = 1000 * 60 * 60;
const SETTINGS_PATH = path.resolve(".pi/settings.json");
const CACHE_DIR = path.join(process.env.HOME || ".", ".cache/pi-skill-detector");

// Default registries. Falls back from local clone -> raw URL.
const DEFAULT_REGISTRIES = [
  {
    type: "local",
    path: path.join(process.env.HOME || "", ".pi/agent/git/github.com/acme/pi-skills/registry.json"),
  },
  {
    type: "url",
    url: "https://raw.githubusercontent.com/acme/pi-skills/main/registry.json",
  },
];

// ─── CLI Parsing ─────────────────────────────────────────────────────────────
function parseArgs() {
  const args = process.argv.slice(2);
  const flags = {
    dryRun: args.includes("--dry-run"),
    check: args.includes("--check"),
    update: args.includes("--update"),
    verbose: args.includes("--verbose") || args.includes("-v"),
    help: args.includes("--help") || args.includes("-h"),
  };

  const registryFlag = args.findIndex((a) => a === "--registry");
  if (registryFlag !== -1 && args[registryFlag + 1]) {
    flags.customRegistry = args[registryFlag + 1];
  }

  return flags;
}

// ─── Colors ──────────────────────────────────────────────────────────────────
const c = {
  reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
  green: "\x1b[32m", yellow: "\x1b[33m", red: "\x1b[31m",
  blue: "\x1b[34m", cyan: "\x1b[36m",
};

function colorize(str, color) {
  if (process.env.NO_COLOR || !process.stdout.isTTY) return str;
  return `${c[color]}${str}${c.reset}`;
}

// ─── Logging ─────────────────────────────────────────────────────────────────
const log = {
  info: (msg) => console.log(colorize("ℹ", "blue"), msg),
  success: (msg) => console.log(colorize("✔", "green"), msg),
  warn: (msg) => console.log(colorize("⚠", "yellow"), msg),
  error: (msg) => console.error(colorize("✖", "red"), msg),
  verbose: (msg, enabled) => enabled && console.log(colorize("➜", "dim"), msg),
  header: (msg) => {
    const line = "─".repeat(Math.min(msg.length + 2, 60));
    console.log(colorize(`\n${msg}`, "bold"), `\n${line}`);
  },
  list: (items) => items.forEach(i => console.log(`  ${colorize("•", "cyan")} ${i}`)),
};

// ─── File I/O ────────────────────────────────────────────────────────────────
function readJson(filePath, defaultValue = null) {
  try { return JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { return defaultValue; }
}

function writeJson(filePath, data, dryRun) {
  const content = JSON.stringify(data, null, 2) + "\n";
  if (dryRun) { log.info("Would write:"); console.log(content); return; }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

// ─── Cache ───────────────────────────────────────────────────────────────────
function getCachePath(url) {
  const hash = Buffer.from(url).toString("base64url").slice(0, 16);
  return path.join(CACHE_DIR, `${hash}.json`);
}

function readCache(url) {
  try { return JSON.parse(fs.readFileSync(getCachePath(url), "utf8")).data; } catch { return null; }
}

function writeCache(url, data) {
  const cp = getCachePath(url);
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(cp, JSON.stringify({ fetchedAt: Date.now(), data }));
}

// ─── Registry Fetching ───────────────────────────────────────────────────────
function fetchRegistry(url) {
  try {
    if (url.startsWith("http")) {
      return JSON.parse(execSync(`curl -fsSL "${url}"`, { encoding: "utf8", timeout: 10000 }));
    }
    return readJson(url);
  } catch (err) { throw new Error(`Failed to fetch registry from ${url}: ${err.message}`); }
}

async function loadRegistry(flags) {
  if (flags.customRegistry) { log.info(`Using custom registry: ${flags.customRegistry}`); return fetchRegistry(flags.customRegistry); }

  for (const reg of DEFAULT_REGISTRIES) {
    const source = reg.type === "local" ? reg.path : reg.url;
    log.verbose(`Trying registry: ${source}`, flags.verbose);

    if (!flags.update) {
      const cached = readCache(source);
      if (cached) { log.verbose(`Loaded from cache: ${source}`, flags.verbose); return cached; }
    }

    try {
      const data = fetchRegistry(source);
      writeCache(source, data);
      log.verbose(`Fetched and cached: ${source}`, flags.verbose);
      return data;
    } catch (err) { log.verbose(`Failed: ${err.message}`, flags.verbose); continue; }
  }

  throw new Error("Could not load registry from any configured source.");
}

// ─── Project Detection ───────────────────────────────────────────────────────
function checkFileExists(pattern) {
  try {
    const regex = new RegExp("^" + pattern.replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*").replace(/\?/g, ".") + "$");
    return fs.readdirSync(".").some(f => regex.test(f));
  } catch { return false; }
}

function checkGlobExists(pattern) {
  try {
    const files = execSync(`git ls-files 2>/dev/null || find . -type f -maxdepth 3 2>/dev/null`, { encoding: "utf8", timeout: 5000 });
    const regex = new RegExp(pattern.replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*").replace(/\?/g, ".").replace(/^\//, ""));
    return files.split("\n").some(f => regex.test(f.replace(/^\.\//, "")));
  } catch { return false; }
}

function getAllDeps() {
  const deps = {};
  try {
    const pkg = readJson("package.json", {});
    Object.assign(deps, pkg.dependencies, pkg.devDependencies, pkg.peerDependencies);
  } catch {}

  try {
    const content = fs.readFileSync("pyproject.toml", "utf8");
    const match = content.match(/\[project\].*?dependencies\s*=\s*\[([\s\S]*?)\]/);
    if (match) {
      match[1].split(",").forEach(d => {
        const name = d.replace(/["']/g, "").split(/[=<>!/]/)[0].trim();
        if (name) deps[name] = true;
      });
    }
  } catch {}

  try {
    fs.readFileSync("requirements.txt", "utf8").split("\n").forEach(line => {
      const name = line.split(/[=<>!/]/)[0].trim();
      if (name && !name.startsWith("#") && !name.startsWith("-")) deps[name] = true;
    });
  } catch {}

  return deps;
}

function detectSkills(registry) {
  const allDeps = getAllDeps();
  const matched = [];
  const unmatched = [];

  for (const [name, meta] of Object.entries(registry.skills || {})) {
    const triggers = meta.triggers || {};
    let hit = false;
    let reasons = [];

    (triggers.files || []).forEach(p => { if (checkFileExists(p)) { hit = true; reasons.push(`file:${p}`); } });
    (triggers.globs || []).forEach(p => { if (checkGlobExists(p)) { hit = true; reasons.push(`glob:${p}`); } });
    (triggers.dependencies || []).forEach(dep => {
      if (allDeps[dep] || allDeps[dep.replace(/-/g, "_")] || allDeps[dep.replace(/_/g, "-")]) {
        hit = true; reasons.push(`dep:${dep}`);
      }
    });

    if (triggers.script) {
      try { execSync(triggers.script, { stdio: "pipe", timeout: 3000 }); hit = true; reasons.push("script"); } catch {}
    }

    if (hit) matched.push({ name, path: meta.path, reasons });
    else unmatched.push(name);
  }

  return { matched, unmatched };
}

// ─── Settings ────────────────────────────────────────────────────────────────
function findPackageEntry(settings, pkgSource) {
  const entries = settings.packages || [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (typeof entry === "string" && entry.includes(pkgSource)) return i;
    if (typeof entry === "object" && entry.source?.includes(pkgSource)) return i;
  }
  return -1;
}

function buildPackageEntry(registryMeta, detectedPaths) {
  const version = registryMeta.version || "main";
  const source = registryMeta.source || "git:github.com/acme/pi-skills";
  return { source: source.includes("@") ? source : `${source}@${version}`, skills: detectedPaths };
}

function mergeSettings(existingSettings, newPackageEntry, pkgSource) {
  const settings = { ...existingSettings };
  settings.packages = settings.packages ? [...settings.packages] : [];
  const idx = findPackageEntry(settings, pkgSource);
  if (idx >= 0) settings.packages[idx] = newPackageEntry;
  else settings.packages.push(newPackageEntry);
  return settings;
}

// ─── Check Mode ──────────────────────────────────────────────────────────────
function runCheck(existingSettings, detectedPaths, pkgSource) {
  const idx = findPackageEntry(existingSettings, pkgSource);
  if (idx < 0) { log.error("No central skill package found in .pi/settings.json"); return 1; }

  const currentPaths = existingSettings.packages[idx].skills || [];
  const expected = new Set(detectedPaths);
  const actual = new Set(currentPaths);
  const missing = detectedPaths.filter(p => !actual.has(p));
  const extra = currentPaths.filter(p => !expected.has(p));

  if (missing.length === 0 && extra.length === 0) {
    log.success(colorize(".pi/settings.json is up to date!", "green"));
    return 0;
  }

  log.error(colorize(".pi/settings.json is out of sync:", "red"));
  if (missing.length > 0) { console.log(colorize("\n  Missing:", "yellow")); missing.forEach(p => console.log(`    ${colorize("+", "green")} ${p}`)); }
  if (extra.length > 0) { console.log(colorize("\n  Extra:", "yellow")); extra.forEach(p => console.log(`    ${colorize("?", "cyan")} ${p}`)); }
  log.info("\nRun without --check to update .pi/settings.json.");
  return 1;
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const flags = parseArgs();

  if (flags.help) {
    console.log(`
${colorize("Pi Skill Detector", "bold")}
Auto-detects and configures Pi skills from a central registry.

Usage:
  node detect-skills.js [options]

Options:
  --dry-run            Preview changes without writing files
  --check              CI mode: exit 1 if settings don't match detected skills
  --update             Refresh cached registry data before detecting
  --registry <url>     Use a custom registry URL or local path
  -v, --verbose        Show detailed detection steps
  -h, --help           Show this help

Examples:
  node detect-skills.js                  # Generate/update .pi/settings.json
  node detect-skills.js --dry-run        # Preview what would change
  node detect-skills.js --check          # Validate in CI
  node detect-skills.js --registry ./my-registry.json
    `);
    process.exit(0);
  }

  try {
    log.header("Pi Skill Detector");

    log.info("Loading skill registry...");
    const registry = await loadRegistry(flags);
    const registryMeta = registry.metadata || {};
    const pkgSource = (registryMeta.source || "acme/pi-skills").replace("git:", "").split("@")[0];
    const skillCount = Object.keys(registry.skills || {}).length;
    log.success(`Loaded ${skillCount} skills from registry`);

    log.info("Scanning project...");
    const { matched, unmatched } = detectSkills(registry);

    if (flags.verbose) {
      log.header("Detection Details");
      matched.forEach(m => console.log(`  ${colorize("✔", "green")} ${m.name} (${m.reasons.join(", ")})`));
      unmatched.forEach(u => console.log(`  ${colorize("○", "dim")} ${u}`));
    }

    log.header("Results");
    if (matched.length === 0) {
      log.warn("No matching skills detected.");
      log.info("If this is unexpected, check your registry triggers or use --verbose.");
    } else {
      log.success(`Detected ${matched.length} skill${matched.length !== 1 ? "s" : ""}:`);
      matched.forEach(m => console.log(`  ${colorize("•", "cyan")} ${m.path}`));
    }

    const detectedPaths = matched.map(m => m.path);

    if (flags.check) {
      const existingSettings = readJson(SETTINGS_PATH, {});
      const exitCode = runCheck(existingSettings, detectedPaths, pkgSource);
      process.exit(exitCode);
    }

    const existingSettings = readJson(SETTINGS_PATH, {});
    const newPackageEntry = buildPackageEntry(registryMeta, detectedPaths);
    const newSettings = mergeSettings(existingSettings, newPackageEntry, pkgSource);

    if (newPackageEntry.skills.length === 0) {
      const idx = findPackageEntry(newSettings, pkgSource);
      if (idx >= 0) { newSettings.packages.splice(idx, 1); log.warn("Removed empty skill package from settings."); }
    }

    writeJson(SETTINGS_PATH, newSettings, flags.dryRun);

    if (!flags.dryRun) {
      if (matched.length > 0) {
        log.success(colorize(`\nUpdated ${SETTINGS_PATH}`, "green"));
        log.info(`Start pi in this directory to use the detected skills.`);
      } else {
        log.warn(`\nNo skills written to ${SETTINGS_PATH}.`);
      }
    }
  } catch (err) {
    log.error(err.message);
    if (flags.verbose) console.error(err.stack);
    process.exit(1);
  }
}

main();
