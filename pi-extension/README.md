# Pi Skill Detector — Pi Extension

This is the **Pi harness extension** version of the skill detector. It integrates directly into Pi's UI and provides commands, tools, and auto-detection capabilities.

For the standalone Node.js script (useful in CI or non-Pi environments), see `../detect-skills.js`.

---

## Installation

### As a Pi Package (Recommended for Teams)

Install globally so all projects can use it:

```bash
# From the directory containing this extension
pi install .

# Or from a git repo
pi install git:github.com/your-org/pi-skill-detector
```

### As a Local Extension (Development)

```bash
# Symlink or copy to pi's global extensions directory
mkdir -p ~/.pi/agent/extensions/pi-skill-detector
cp index.ts detector.ts registry.ts ~/.pi/agent/extensions/pi-skill-detector/
```

### Project-Local (Specific Team/Repo)

```bash
mkdir -p .pi/extensions/pi-skill-detector
cp index.ts detector.ts registry.ts .pi/extensions/pi-skill-detector/
```

Then restart pi or run `/reload`.

---

## What You Get

| Feature | Type | Description |
|---------|------|-------------|
| `/detect-skills` | Command | Interactive scan + preview + write `.pi/settings.json` |
| `/skill-config` | Command | Configure registry URL, toggle auto-detect |
| `/skill-registry` | Command | Browse all skills in the central registry |
| `/setup-skills` | Command | First-time setup wizard |
| `detect_skills` | Tool | LLM-callable tool for dynamic detection |
| Auto-detect | Event | On `session_start`, silently configures new projects |

---

## Quick Start

### 1. Configure Your Registry

```bash
# Inside pi
/setup-skills

# Or directly
/skill-config → Set registry URL
```

### 2. Detect Skills for Current Project

```bash
# Inside pi, in a project directory
/detect-skills

# Or ask the LLM to do it:
> Please detect and configure the right skills for this project
# The model will call the detect_skills tool
```

### 3. Verify

```bash
# Check what was configured
/skill-config → View current config

# Or browse the registry
/skill-registry
```

---

## Configuration

Stored in `~/.pi/agent/skill-detector-config.json`:

```json
{
  "registryUrl": "https://raw.githubusercontent.com/your-org/pi-skills/main/registry.json",
  "autoDetect": true
}
```

- `registryUrl`: Overrides the default registry location
- `autoDetect`: If `true`, every `pi` startup in a trusted project will auto-scan and configure skills (only if not already configured)

Set via `/skill-config` or edit the file directly.

---

## Commands Reference

### `/detect-skills`

Scans the current project, shows a preview of matched skills, and asks for confirmation before writing `.pi/settings.json`.

**Safety:** Always previews before writing. Never destructive.

### `/skill-config`

Interactive menu:
- **View current config** — Shows registry URL and auto-detect status
- **Set registry URL** — Point to your organization's registry
- **Toggle auto-detect** — Enable/disable startup auto-detection
- **Clear custom config** — Reset to defaults

### `/skill-registry`

Opens a browsable list of all skills in the central registry. Select one to see its path and detection triggers.

### `/setup-skills`

Three-step wizard for first-time users:
1. Confirm you have a central registry
2. Enter the registry URL
3. Enable/disable auto-detection

---

## LLM Tool: `detect_skills`

The LLM can call this tool directly. Parameters:

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `apply` | boolean | false | If true, writes `.pi/settings.json`. If false, only previews. |
| `refreshRegistry` | boolean | false | If true, bypasses cache and re-fetches registry. |

**Example tool call from LLM:**
```json
{
  "tool": "detect_skills",
  "params": { "apply": true }
}
```

**Typical use cases:**
- "Set up the right skills for this project" → `detect_skills(apply: true)`
- "What skills would apply here?" → `detect_skills(apply: false)`
- "Refresh skills after I added TypeScript" → `detect_skills(apply: true, refreshRegistry: true)`

---

## Auto-Detection Behavior

When `autoDetect: true` in config:

1. Every time `pi` starts in a **trusted** project...
2. Extension checks if `.pi/settings.json` already has skills from the central registry
3. If not (or empty), runs detection
4. If skills found, silently writes `.pi/settings.json` and shows a notification
5. Sets a status indicator: `skills: 4`

**Non-destructive:** Only runs once per project (when unconfigured). Never overwrites an existing configuration.

---

## How It Works

```
┌─────────────────────────────────────────────┐
│  Central Registry (your git repo)             │
│  ├── registry.json (detection rules)        │
│  └── skills/.../SKILL.md                    │
└─────────────────────────────────────────────┘
              │
              │ fetched by extension (cached 1hr)
              ▼
┌─────────────────────────────────────────────┐
│  Pi Extension                               │
│  ├─ Session start → auto-detect?            │
│  ├─ /detect-skills → interactive detect    │
│  ├─ detect_skills tool → LLM-driven        │
│  └─ Writes .pi/settings.json               │
└─────────────────────────────────────────────┘
              │
              ▼
┌─────────────────────────────────────────────┐
│  .pi/settings.json                          │
│  { packages: [{                             │
│      source: "git:.../pi-skills@v2.1.0",   │
│      skills: ["skills/frontend/react-v19"]  │
│  }] }                                       │
└─────────────────────────────────────────────┘
              │
              ▼
┌─────────────────────────────────────────────┐
│  Pi Native Package System                   │
│  ├─ Auto-installs package on first use    │
│  ├─ Filters to only declared skills        │
│  └─ Progressive disclosure (descriptions)   │
└─────────────────────────────────────────────┘
```

---

## Differences from Standalone Script

| | Standalone `detect-skills.js` | Pi Extension |
|---|---|---|
| **Usage** | `node detect-skills.js` | `/detect-skills` or tool call |
| **CI mode** | `--check` flag | Not provided (use standalone script in CI) |
| **Interaction** | CLI text | Native Pi UI (select, confirm, custom components) |
| **LLM integration** | None | `detect_skills` tool callable by model |
| **Auto-detect** | Manual only | Optional on every startup |
| **Dependencies** | None (pure Node) | Uses Pi's built-in extension APIs |

**Recommendation:** Install the extension for daily use. Keep the standalone script in CI pipelines.

---

## Troubleshooting

| Problem | Check |
|---------|-------|
| "Registry load failed" | Run `/skill-config` and verify the URL. Check network access. |
| No skills detected | Verify the project has recognizable files (package.json, etc.). Check registry triggers. |
| Auto-detect not running | Is the project trusted? Is `autoDetect` enabled in `/skill-config`? |
| Extension not loading | Check `~/.pi/agent/extensions/` path. Run `/reload`. Check pi startup messages. |
| Wrong skills detected | Update triggers in central `registry.json`. Use `--verbose` in standalone script to debug. |

---

## Development

### Test the Extension

```bash
# Load temporarily without installing
pi -e ./pi-extension/index.ts

# Then inside that pi session:
/detect-skills
/skill-config
```

### Edit and Reload

```bash
# Edit the extension files, then inside pi:
/reload
```

Pi extensions are loaded via [jiti](https://github.com/unjs/jiti) so TypeScript works without compilation.

---

## Architecture

```
pi-extension/
├── index.ts       # Main extension: commands, tool, event handlers
├── registry.ts    # Registry fetching and caching
├── detector.ts    # Project scanning and skill matching
└── package.json   # Pi package manifest
```

All state is either:
- **Session-local** (`cachedRegistry` variable)
- **Global config** (`~/.pi/agent/skill-detector-config.json`)
- **Project settings** (`.pi/settings.json`, written by the extension)

No background processes. No file watchers. Clean shutdown on `/reload` or quit.
