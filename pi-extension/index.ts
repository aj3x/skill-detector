/**
 * Pi Skill Detector Extension
 *
 * Integrates skill detection directly into Pi. Provides:
 *   /detect-skills        — Scan project and update .pi/settings.json
 *   /skill-config         — Configure registry source
 *   /skill-registry       — Browse and inspect the central registry
 *   /setup-skills         — First-time setup wizard
 *   detect_skills (tool)  — LLM-callable tool for dynamic skill detection
 *
 * Auto-detection on startup can be enabled via configuration:
 *   ~/.pi/agent/skill-detector-config.json
 *   { "autoDetect": true, "registryUrl": "..." }
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";
import { Container, SelectList, Text, type SelectItem, DynamicBorder } from "@earendil-works/pi-tui";
import { loadRegistry, type RegistryData } from "./registry";
import { detectSkills, type DetectedSkill } from "./detector";

// ─── Configuration ───────────────────────────────────────────────────────────

const CONFIG_FILE = join(getAgentDir(), "skill-detector-config.json");
const SETTINGS_PATH = join(".", CONFIG_DIR_NAME, "settings.json");
const DEFAULT_REGISTRIES = [
  join(getAgentDir(), "git", "github.com", "acme", "pi-skills", "registry.json"),
  "https://raw.githubusercontent.com/acme/pi-skills/main/registry.json",
];

interface DetectorConfig {
  registryUrl?: string;
  autoDetect?: boolean;
  packageSource?: string;
}

function loadConfig(): DetectorConfig {
  try { return JSON.parse(readFileSync(CONFIG_FILE, "utf8")); } catch { return {}; }
}

function saveConfig(config: DetectorConfig): void {
  mkdirSync(getAgentDir(), { recursive: true });
  writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2) + "\n");
}

// ─── Settings Management ─────────────────────────────────────────────────────

function readSettings(): any {
  try { return JSON.parse(readFileSync(SETTINGS_PATH, "utf8")); } catch { return {}; }
}

function writeSettings(settings: any): void {
  mkdirSync(join(".", CONFIG_DIR_NAME), { recursive: true });
  writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2) + "\n");
}

function findPackageEntry(settings: any, pkgSource: string): number {
  const entries = settings.packages || [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (typeof entry === "string" && entry.includes(pkgSource)) return i;
    if (typeof entry === "object" && entry.source?.includes(pkgSource)) return i;
  }
  return -1;
}

function buildPackageEntry(registryMeta: any, detectedPaths: string[]): any {
  const version = registryMeta?.version || "main";
  const source = registryMeta?.source || "git:github.com/acme/pi-skills";
  return { source: source.includes("@") ? source : `${source}@${version}`, skills: detectedPaths };
}

function mergeSkillPackage(settings: any, newEntry: any, pkgSource: string): any {
  const s = { ...settings };
  s.packages = s.packages ? [...s.packages] : [];
  const idx = findPackageEntry(s, pkgSource);
  if (idx >= 0) s.packages[idx] = newEntry;
  else s.packages.push(newEntry);
  return s;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getPackageSource(registryMeta: any): string {
  return (registryMeta?.source || "acme/pi-skills").replace("git:", "").split("@")[0];
}

function formatDetectedSkills(skills: DetectedSkill[]): string {
  if (skills.length === 0) return "No matching skills detected.";
  return skills.map((s) => `• ${s.path}`).join("\n");
}

// ─── Registry State ──────────────────────────────────────────────────────────

let cachedRegistry: { data: RegistryData; source: string } | null = null;

async function getRegistry(ctx: ExtensionContext, forceRefresh = false): Promise<{ data: RegistryData; source: string }> {
  const config = loadConfig();
  const url = config.registryUrl;

  if (!forceRefresh && cachedRegistry) return cachedRegistry;

  try {
    cachedRegistry = await loadRegistry(url, DEFAULT_REGISTRIES, forceRefresh);
    return cachedRegistry;
  } catch (err: any) {
    ctx.ui.notify(`Registry load failed: ${err.message}`, "error");
    throw err;
  }
}

// ─── Main Extension ──────────────────────────────────────────────────────────

export default function skillDetectorExtension(pi: ExtensionAPI) {

  // ─── /detect-skills command ────────────────────────────────────────────────
  pi.registerCommand("detect-skills", {
    description: "Detect and configure skills for this project",
    handler: async (_args, ctx) => {
      try {
        ctx.ui.setStatus("skill-detector", "Detecting skills...");

        const { data: registry } = await getRegistry(ctx);
        const pkgSource = getPackageSource(registry.metadata);
        const { matched } = detectSkills(registry);

        if (matched.length === 0) {
          ctx.ui.notify("No matching skills detected for this project.", "warning");
          ctx.ui.setStatus("skill-detector", undefined);
          return;
        }

        const paths = matched.map((m) => m.path);
        const preview = `Detected ${matched.length} skill${matched.length !== 1 ? "s" : ""}:\n` + formatDetectedSkills(matched);

        const ok = await ctx.ui.confirm("Update .pi/settings.json?", preview);
        if (!ok) {
          ctx.ui.notify("Cancelled. No changes made.", "info");
          ctx.ui.setStatus("skill-detector", undefined);
          return;
        }

        const settings = readSettings();
        const newEntry = buildPackageEntry(registry.metadata, paths);
        const merged = mergeSkillPackage(settings, newEntry, pkgSource);

        if (paths.length === 0) {
          const idx = findPackageEntry(merged, pkgSource);
          if (idx >= 0) merged.packages.splice(idx, 1);
        }

        writeSettings(merged);
        ctx.ui.notify(`Updated .pi/settings.json with ${paths.length} skill${paths.length !== 1 ? "s" : ""}.`, "success");
        ctx.ui.setStatus("skill-detector", undefined);
      } catch (err: any) {
        ctx.ui.notify(`Detection failed: ${err.message}`, "error");
        ctx.ui.setStatus("skill-detector", undefined);
      }
    },
  });

  // ─── /skill-config command ─────────────────────────────────────────────────
  pi.registerCommand("skill-config", {
    description: "Configure the skill registry source",
    handler: async (_args, ctx) => {
      const config = loadConfig();
      const current = config.registryUrl || "(default: tries local clone → GitHub raw)";

      const choice = await ctx.ui.select("Skill Detector Config", [
        { value: "view", label: "View current config", description: `Registry: ${current}` },
        { value: "set-url", label: "Set registry URL" },
        { value: "set-auto", label: `Auto-detect on startup: ${config.autoDetect ? "ON" : "OFF"}` },
        { value: "clear", label: "Clear custom config (use defaults)" },
      ]);

      if (!choice) return;

      switch (choice) {
        case "view": {
          ctx.ui.notify(`Registry: ${current}\nAuto-detect: ${config.autoDetect || false}`, "info");
          break;
        }
        case "set-url": {
          const url = await ctx.ui.input("Registry URL:", config.registryUrl || "https://raw.githubusercontent.com/...");
          if (url === undefined) return;
          config.registryUrl = url || undefined;
          saveConfig(config);
          cachedRegistry = null;
          ctx.ui.notify("Registry URL set.", "success");
          break;
        }
        case "set-auto": {
          config.autoDetect = !config.autoDetect;
          saveConfig(config);
          ctx.ui.notify(`Auto-detect ${config.autoDetect ? "enabled" : "disabled"}.`, "info");
          break;
        }
        case "clear": {
          saveConfig({});
          cachedRegistry = null;
          ctx.ui.notify("Config cleared. Using defaults.", "info");
          break;
        }
      }
    },
  });

  // ─── /skill-registry command ───────────────────────────────────────────────
  pi.registerCommand("skill-registry", {
    description: "Browse the central skill registry",
    handler: async (_args, ctx) => {
      try {
        const { data: registry } = await getRegistry(ctx);
        const entries = Object.entries(registry.skills || {});

        if (entries.length === 0) {
          ctx.ui.notify("Registry is empty.", "warning");
          return;
        }

        const items: SelectItem[] = entries.map(([name, meta]) => ({
          value: name,
          label: name,
          description: meta.path,
        }));

        const result = await ctx.ui.custom<string | null>((tui, theme, _kb, done) => {
          const container = new Container();
          container.addChild(new DynamicBorder((str) => theme.fg("accent", str)));
          container.addChild(new Text(theme.fg("accent", theme.bold("Skill Registry"))));

          const list = new SelectList(items, Math.min(items.length, 15), {
            selectedPrefix: (text) => theme.fg("accent", text),
            selectedText: (text) => theme.fg("accent", text),
            description: (text) => theme.fg("muted", text),
            scrollInfo: (text) => theme.fg("dim", text),
            noMatch: (text) => theme.fg("warning", text),
          });

          list.onSelect = (item) => done(item.value);
          list.onCancel = () => done(null);

          container.addChild(list);
          container.addChild(new Text(theme.fg("dim", "↑↓ navigate • enter inspect • esc close")));
          container.addChild(new DynamicBorder((str) => theme.fg("accent", str)));

          return {
            render(width: number) { return container.render(width); },
            invalidate() { container.invalidate(); },
            handleInput(data: string) { list.handleInput(data); tui.requestRender(); },
          };
        });

        if (!result) return;
        const skill = registry.skills[result];
        if (!skill) return;
        const triggers = JSON.stringify(skill.triggers, null, 2);
        ctx.ui.notify(`${result}\nPath: ${skill.path}\nTriggers:\n${triggers}`, "info");
      } catch (err: any) {
        ctx.ui.notify(`Failed to load registry: ${err.message}`, "error");
      }
    },
  });

  // ─── /setup-skills wizard ──────────────────────────────────────────────────
  pi.registerCommand("setup-skills", {
    description: "First-time setup wizard for skill detection",
    handler: async (_args, ctx) => {
      ctx.ui.notify("Skill Detector Setup", "info");

      const step1 = await ctx.ui.confirm(
        "Step 1/3: Registry",
        "Do you have a central skill registry?\n(e.g., git repo with skills + registry.json)",
      );

      if (!step1) {
        ctx.ui.notify(
          "To create one:\n" +
          "1. Make a git repo with skills/ directory\n" +
          "2. Add registry.json (see docs)\n" +
          "3. Add package.json with 'pi' manifest\n" +
          "Then run /skill-config to set the URL.",
          "info",
        );
        return;
      }

      const url = await ctx.ui.input(
        "Step 2/3: Registry URL",
        "https://raw.githubusercontent.com/your-org/pi-skills/main/registry.json",
      );
      if (!url) return;

      const config = loadConfig();
      config.registryUrl = url;
      saveConfig(config);
      cachedRegistry = null;

      const step3 = await ctx.ui.confirm("Step 3/3: Auto-detect", "Enable auto-detection on every pi startup?");
      config.autoDetect = step3 || false;
      saveConfig(config);

      ctx.ui.notify("Setup complete! Run /detect-skills to scan this project.", "success");
    },
  });

  // ─── detect_skills tool (LLM-callable) ─────────────────────────────────────
  pi.registerTool({
    name: "detect_skills",
    label: "Detect Skills",
    description:
      "Scan the current project and detect which skills from the central registry apply. " +
      "Returns the detected skill paths and optionally updates .pi/settings.json. " +
      "Use when the user wants to configure project-specific skills or refresh skill detection.",
    parameters: Type.Object({
      apply: Type.Optional(Type.Boolean({
        description: "If true, write detected skills to .pi/settings.json. If false, only preview.",
      })),
      refreshRegistry: Type.Optional(Type.Boolean({
        description: "If true, force refresh of cached registry before detecting.",
      })),
    }),
    async execute(_toolCallId, params, _signal, onUpdate, ctx) {
      onUpdate?.({ content: [{ type: "text", text: "Loading registry..." }] });
      const { data: registry } = await getRegistry(ctx, params.refreshRegistry || false);
      const pkgSource = getPackageSource(registry.metadata);

      onUpdate?.({ content: [{ type: "text", text: "Scanning project..." }] });
      const { matched, unmatched } = detectSkills(registry);

      const summary =
        `Detected ${matched.length} skill${matched.length !== 1 ? "s" : ""}:\n` +
        (matched.length > 0 ? matched.map((m) => `  • ${m.path}`).join("\n") : "  (none)") +
        `\n\n${unmatched.length} skills did not match.`;

      if (!params.apply) {
        return { content: [{ type: "text", text: summary }], details: { matched: matched.map((m) => m.path), unmatched } };
      }

      const paths = matched.map((m) => m.path);
      const settings = readSettings();
      const newEntry = buildPackageEntry(registry.metadata, paths);
      const merged = mergeSkillPackage(settings, newEntry, pkgSource);

      if (paths.length === 0) {
        const idx = findPackageEntry(merged, pkgSource);
        if (idx >= 0) merged.packages.splice(idx, 1);
      }

      writeSettings(merged);

      return {
        content: [{ type: "text", text: summary + "\n\n✓ Updated .pi/settings.json" }],
        details: { matched: paths, unmatched, settingsUpdated: true },
      };
    },
  });

  // ─── Auto-detection on session_start ───────────────────────────────────────
  pi.on("session_start", async (_event, ctx) => {
    const config = loadConfig();
    if (!config.autoDetect || !ctx.isProjectTrusted()) return;

    try {
      const settings = readSettings();
      const { data: registry } = await getRegistry(ctx);
      const pkgSource = getPackageSource(registry.metadata);

      // Skip if already configured with skills from this registry
      const idx = findPackageEntry(settings, pkgSource);
      if (idx >= 0 && settings.packages[idx].skills?.length > 0) return;

      const { matched } = detectSkills(registry);
      if (matched.length === 0) return;

      const paths = matched.map((m) => m.path);
      const newEntry = buildPackageEntry(registry.metadata, paths);
      const merged = mergeSkillPackage(settings, newEntry, pkgSource);
      writeSettings(merged);

      ctx.ui.notify(`Auto-detected ${paths.length} skill${paths.length !== 1 ? "s" : ""} for this project.`, "info");
      ctx.ui.setStatus("skill-detector", `skills: ${paths.length}`);
    } catch {
      // Silently fail on auto-detect — user can run /detect-skills manually
    }
  });
}
