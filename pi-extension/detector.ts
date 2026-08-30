/**
 * Project detection logic — scans files, dependencies, and globs.
 */
import { readFileSync, readdirSync } from "node:fs";
import { execSync } from "node:child_process";
import type { RegistryData, SkillEntry } from "./registry";

export interface DetectedSkill {
  name: string;
  path: string;
  reasons: string[];
}

function readJson(filePath: string, defaultValue: Record<string, unknown> = {}): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return defaultValue;
  }
}

function checkFileExists(pattern: string): boolean {
  try {
    const regex = new RegExp(
      "^" + pattern.replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*").replace(/\?/g, ".") + "$",
    );
    return readdirSync(".").some((f) => regex.test(f));
  } catch {
    return false;
  }
}

function checkGlobExists(pattern: string): boolean {
  try {
    const files = execSync(`git ls-files 2>/dev/null || find . -type f -maxdepth 3 2>/dev/null`, {
      encoding: "utf8",
      timeout: 5000,
    });
    const regex = new RegExp(
      pattern.replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*").replace(/\?/g, ".").replace(/^\//, ""),
    );
    return files.split("\n").some((f) => regex.test(f.replace(/^\.\//, "")));
  } catch {
    return false;
  }
}

function getAllDeps(): Record<string, boolean> {
  const deps: Record<string, boolean> = {};

  // package.json
  try {
    const pkg = readJson("package.json") as any;
    for (const section of ["dependencies", "devDependencies", "peerDependencies"]) {
      if (pkg[section]) {
        for (const key of Object.keys(pkg[section])) deps[key] = true;
      }
    }
  } catch {}

  // pyproject.toml
  try {
    const content = readFileSync("pyproject.toml", "utf8");
    const match = content.match(/\[project\].*?dependencies\s*=\s*\[([\s\S]*?)\]/);
    if (match) {
      match[1].split(",").forEach((d) => {
        const name = d.replace(/["']/g, "").split(/[=<>!/]/)[0].trim();
        if (name) deps[name] = true;
      });
    }
  } catch {}

  // requirements.txt
  try {
    readFileSync("requirements.txt", "utf8")
      .split("\n")
      .forEach((line) => {
        const name = line.split(/[=<>!/]/)[0].trim();
        if (name && !name.startsWith("#") && !name.startsWith("-")) deps[name] = true;
      });
  } catch {}

  return deps;
}

export function detectSkills(registry: RegistryData): { matched: DetectedSkill[]; unmatched: string[] } {
  const allDeps = getAllDeps();
  const matched: DetectedSkill[] = [];
  const unmatched: string[] = [];

  for (const [name, meta] of Object.entries(registry.skills)) {
    const triggers = meta.triggers || {};
    let hit = false;
    let reasons: string[] = [];

    (triggers.files || []).forEach((p) => {
      if (checkFileExists(p)) {
        hit = true;
        reasons.push(`file:${p}`);
      }
    });

    (triggers.globs || []).forEach((p) => {
      if (checkGlobExists(p)) {
        hit = true;
        reasons.push(`glob:${p}`);
      }
    });

    (triggers.dependencies || []).forEach((dep) => {
      if (allDeps[dep] || allDeps[dep.replace(/-/g, "_")] || allDeps[dep.replace(/_/g, "-")]) {
        hit = true;
        reasons.push(`dep:${dep}`);
      }
    });

    if (triggers.script) {
      try {
        execSync(triggers.script, { stdio: "pipe", timeout: 3000 });
        hit = true;
        reasons.push("script");
      } catch {}
    }

    if (hit) {
      matched.push({ name, path: meta.path, reasons });
    } else {
      unmatched.push(name);
    }
  }

  return { matched, unmatched };
}

export function detectSingleSkill(name: string, meta: SkillEntry): DetectedSkill | null {
  const { matched } = detectSkills({ skills: { [name]: meta } } as any);
  return matched[0] || null;
}
