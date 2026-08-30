/**
 * Registry loading and caching utilities.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

const CACHE_DIR = join(process.env.HOME || process.env.USERPROFILE || ".", ".cache/pi-skill-detector");
const CACHE_TTL_MS = 1000 * 60 * 60; // 1 hour

export interface SkillTrigger {
  files?: string[];
  globs?: string[];
  dependencies?: string[];
  script?: string;
}

export interface SkillEntry {
  path: string;
  triggers: SkillTrigger;
  deprecated?: boolean;
  replacement?: string;
}

export interface RegistryMetadata {
  source?: string;
  version?: string;
  description?: string;
}

export interface RegistryData {
  schemaVersion?: string;
  metadata?: RegistryMetadata;
  skills: Record<string, SkillEntry>;
}

function getCachePath(url: string): string {
  const hash = Buffer.from(url).toString("base64url").slice(0, 16);
  return join(CACHE_DIR, `${hash}.json`);
}

function isCacheValid(cachePath: string): boolean {
  try {
    const stat = statSync(cachePath);
    return Date.now() - stat.mtime.getTime() < CACHE_TTL_MS;
  } catch {
    return false;
  }
}

function readCache(url: string): RegistryData | null {
  try {
    const raw = readFileSync(getCachePath(url), "utf8");
    return JSON.parse(raw).data;
  } catch {
    return null;
  }
}

function writeCache(url: string, data: RegistryData): void {
  const cp = getCachePath(url);
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(cp, JSON.stringify({ fetchedAt: Date.now(), data }));
}

function fetchRegistry(url: string): RegistryData {
  try {
    if (url.startsWith("http")) {
      const result = execSync(`curl -fsSL "${url}"`, { encoding: "utf8", timeout: 10000 });
      return JSON.parse(result);
    }
    return JSON.parse(readFileSync(url, "utf8"));
  } catch (err: any) {
    throw new Error(`Failed to fetch registry from ${url}: ${err.message}`);
  }
}

export async function loadRegistry(
  registryUrl: string | undefined,
  defaultSources: string[],
  forceRefresh: boolean,
): Promise<{ data: RegistryData; source: string }> {
  // If explicit URL provided, use it directly
  if (registryUrl) {
    if (!forceRefresh) {
      const cached = readCache(registryUrl);
      if (cached) return { data: cached, source: registryUrl };
    }
    const data = fetchRegistry(registryUrl);
    writeCache(registryUrl, data);
    return { data, source: registryUrl };
  }

  // Try default sources in order
  for (const source of defaultSources) {
    if (!forceRefresh) {
      const cached = readCache(source);
      if (cached) return { data: cached, source };
    }
    try {
      const data = fetchRegistry(source);
      writeCache(source, data);
      return { data, source };
    } catch {
      continue;
    }
  }

  throw new Error(
    "Could not load registry from any configured source. " +
      "Use /skill-config to set a registry URL, or ensure default sources are available.",
  );
}
