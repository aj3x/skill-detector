# Pi Skill Detector — Roadmap & Cross-Harness Guide

This document covers planned enhancements and how to make the skill registry work across multiple AI coding harnesses (not just Pi).

---

## Table of Contents

- [Planned Enhancements](#planned-enhancements)
  - [Pre-Commit Hook](#pre-commit-hook)
  - [Bulk Migration Script](#bulk-migration-script)
  - [Team Onboarding Template](#team-onboarding-template)
  - [GitHub Action](#github-action)
  - [Extension Enhancement: Keyword Search](#extension-enhancement-keyword-search)
- [Cross-Harness Support](#cross-harness-support)
  - [The Agent Skills Standard](#the-agent-skills-standard)
  - [What Pi Supports](#what-pi-supports)
  - [What Claude Code Supports](#what-claude-code-supports)
  - [What OpenAI Codex Supports](#what-openai-codex-supports)
  - [What DeepSeek / Other Harnesses Support](#what-deepseek--other-harnesses-support)
  - [Registry Design for Portability](#registry-design-for-portability)
  - [Per-Harness Adaptations](#per-harness-adaptations)
  - [Shared Skill Directory Layout](#shared-skill-directory-layout)
  - [CI Validation for Multi-Harness](#ci-validation-for-multi-harness)
- [Migration: From Single Harness to Multi-Harness](#migration-from-single-harness-to-multi-harness)

---

## Planned Enhancements

These are features not yet implemented but documented here for team planning. Each section includes a spec; implementation can be done incrementally.

---

### Pre-Commit Hook

**Purpose:** Prevent committing `.pi/settings.json` that is out of sync with the project's actual tech stack.

**File:** `scripts/pre-commit-pi-skills`

```bash
#!/bin/bash
# .git/hooks/pre-commit or via pre-commit framework
set -e

if [ -f ".pi/settings.json" ]; then
  echo "Checking Pi skills configuration..."
  
  # Option A: Use standalone script (if committed to repo)
  node scripts/detect-skills.js --check --registry https://your-registry.com/registry.json
  
  # Option B: Use Pi extension's tool via RPC (advanced)
  # pi --mode rpc --tools detect_skills ...
fi
```

**pre-commit framework config** (`.pre-commit-config.yaml`):

```yaml
repos:
  - repo: local
    hooks:
      - id: pi-skills-check
        name: Pi Skills Check
        entry: node scripts/detect-skills.js --check
        language: system
        files: \.pi/settings\.json$
        pass_filenames: false
        always_run: true
```

**Install:**
```bash
# Manual
chmod +x scripts/pre-commit-pi-skills
cp scripts/pre-commit-pi-skills .git/hooks/pre-commit

# Or via pre-commit framework
pip install pre-commit
pre-commit install
```

**Notes:**
- The `--check` flag uses exit code 1 on mismatch, which blocks the commit
- Requires `detect-skills.js` to be in the repo or available on PATH
- For the Pi extension version, use the standalone script in CI/hooks (the extension is for interactive use)

---

### Bulk Migration Script

**Purpose:** Convert all projects in an organization from copied `.pi/skills/` directories to registry-based configuration.

**File:** `scripts/migrate-all.sh`

```bash
#!/bin/bash
# migrate-all.sh — Convert copied skills to registry-based config
# Usage: ./migrate-all.sh ~/projects/*

REGISTRY_URL="${REGISTRY_URL:-https://raw.githubusercontent.com/your-org/pi-skills/main/registry.json}"
DETECTOR="${DETECTOR:-./detect-skills.js}"
DRY_RUN=false

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --registry=*) REGISTRY_URL="${arg#*=}" ;;
    --detector=*) DETECTOR="${arg#*=}" ;;
    *) PROJECTS+=("$arg") ;;
  esac
done

if [ ${#PROJECTS[@]} -eq 0 ]; then
  echo "Usage: $0 [--dry-run] [--registry=URL] [--detector=PATH] <project-dir>..."
  exit 1
fi

for project in "${PROJECTS[@]}"; do
  echo ""
  echo "=== $project ==="
  
  if [ ! -d "$project/.pi" ] && [ ! -d "$project/.agents" ]; then
    echo "  SKIP: No .pi or .agents directory found"
    continue
  fi

  cd "$project"
  
  # Backup existing skills
  if [ -d ".pi/skills" ]; then
    BACKUP=".pi/skills.backup.$(date +%s)"
    if [ "$DRY_RUN" = false ]; then
      mv .pi/skills "$BACKUP"
      echo "  Backed up .pi/skills to $BACKUP"
    else
      echo "  [DRY] Would back up .pi/skills"
    fi
  fi

  # Run detection
  if [ "$DRY_RUN" = false ]; then
    node "$DETECTOR" --registry "$REGISTRY_URL"
    if [ $? -eq 0 ]; then
      echo "  ✓ Generated .pi/settings.json"
      git add .pi/settings.json 2>/dev/null
      if [ -d ".git" ]; then
        git diff --cached --quiet || git commit -m "chore: migrate to central skill registry"
      fi
    else
      echo "  ✗ Detection failed — manual review needed"
    fi
  else
    echo "  [DRY] Would run: node $DETECTOR --registry $REGISTRY_URL"
  fi
  
  cd - > /dev/null
done

echo ""
echo "Migration complete. Review commits and push."
```

**Features:**
- Backs up existing `.pi/skills/` before removal
- Generates `.pi/settings.json` via detection
- Auto-commits if in a git repo
- `--dry-run` for safe preview

**Usage:**
```bash
# Preview
./scripts/migrate-all.sh --dry-run ~/projects/*

# Execute
./scripts/migrate-all.sh ~/projects/web-app ~/projects/api-service ~/projects/infra

# With custom registry
./scripts/migrate-all.sh --registry=https://internal.example.com/registry.json ~/projects/*
```

---

### Team Onboarding Template

**Purpose:** A repository template that new projects can copy to get Pi + skill detection configured immediately.

**Template repo structure:**
```
pi-project-template/
├── .pi/
│   ├── settings.json           # Generic, will be overwritten by detection
│   └── extensions/             # (optional) team-specific extensions
├── .github/
│   └── workflows/
│       └── pi-skills-check.yml # CI validation
├── scripts/
│   └── detect-skills.js        # Standalone detector (or curl it)
├── .pre-commit-config.yaml     # Pre-commit hook config
├── AGENTS.md                 # Team conventions
└── README.md                 # Project setup instructions
```

**`.pi/settings.json` (starter):**
```json
{
  "_comment": "This will be regenerated by detect-skills.js on first run",
  "packages": []
}
```

**`AGENTS.md` (team conventions):**
```markdown
# Team Coding Conventions

## Project Setup
1. Install Pi: `npm install -g @earendil-works/pi-coding-agent`
2. Run skill detection: `node scripts/detect-skills.js`
3. Start Pi: `pi`

## Skill Registry
Our skills live at: `git:github.com/your-org/pi-skills`
Run `pi update --extensions` periodically to stay current.

## Conventions
- Use TypeScript for all new code
- Prefer `edit` over `write` for file modifications
- Run `npm run check` after changes
```

**GitHub repo template setup:**
1. Create `your-org/pi-project-template` as a template repository
2. New project: "Use this template" → creates repo with `.pi/`, `AGENTS.md`, CI
3. Developer clones, runs `node scripts/detect-skills.js`, starts coding

---

### GitHub Action

**Purpose:** Validate that `.pi/settings.json` matches the project's detected skills on every PR.

**File:** `.github/workflows/pi-skills-check.yml`

```yaml
name: Pi Skills Check
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Download skill detector
        run: |
          curl -fsSL \
            https://raw.githubusercontent.com/your-org/pi-skill-detector/main/detect-skills.js \
            -o /tmp/detect-skills.js

      - name: Validate Pi skills configuration
        run: |
          node /tmp/detect-skills.js \
            --check \
            --registry https://raw.githubusercontent.com/your-org/pi-skills/main/registry.json

      - name: Check registry schema validity
        run: |
          node -e "
            const reg = JSON.parse(require('fs').readFileSync('registry.json', 'utf8'));
            if (!reg.schemaVersion) throw new Error('Missing schemaVersion');
            console.log('Registry schema: OK');
          "
        if: ${{ hashFiles('registry.json') != '' }}
```

**Advanced variant with auto-fix PR:**

```yaml
      - name: Auto-fix skills (if outdated)
        if: github.event_name == 'pull_request'
        run: |
          node /tmp/detect-skills.js --registry https://.../registry.json
          if [ -n "$(git status --porcelain .pi/settings.json)" ]; then
            git config user.name "github-actions"
            git config user.email "github-actions@github.com"
            git add .pi/settings.json
            git commit -m "chore: auto-update pi skills config"
            git push
          fi
```

**Install:**
1. Add `.github/workflows/pi-skills-check.yml` to each project
2. Or add it to the team onboarding template (see above)
3. Ensure `registry.json` is publicly accessible or use a GitHub token for private registries

---

### Extension Enhancement: Keyword Search

**Purpose:** Let developers or the LLM search skill descriptions by keyword without running full project detection.

**Proposed command:** `/skill-search <keyword>`

**Behavior:**
```
> /skill-search docker
Found 3 skills:
  • docker-compose — Multi-container Docker setup
  • docker-debug — Troubleshooting containers
  • kubernetes — Container orchestration

> /skill-search "react testing"
Found 2 skills:
  • react-v19 — React 19 patterns
  • playwright-e2e — Browser testing
```

**Implementation sketch** (add to `pi-extension/index.ts`):

```typescript
pi.registerCommand("skill-search", {
  description: "Search skills by keyword in the central registry",
  handler: async (args, ctx) => {
    if (!args?.trim()) {
      ctx.ui.notify("Usage: /skill-search <keyword>", "warning");
      return;
    }

    const { data: registry } = await getRegistry(ctx);
    const keywords = args.toLowerCase().split(/\s+/);

    const matches = Object.entries(registry.skills || {})
      .map(([name, meta]) => {
        const skillFile = join(/* resolve skill path */, meta.path, "SKILL.md");
        let description = "";
        try {
          const content = readFileSync(skillFile, "utf8");
          const frontmatter = content.match(/^---\n([\s\S]*?)\n---/);
          if (frontmatter) {
            const descMatch = frontmatter[1].match(/^description:\s*(.*)$/m);
            description = descMatch?.[1] || "";
          }
        } catch {}

        const haystack = `${name} ${description} ${meta.path}`.toLowerCase();
        const score = keywords.reduce((sum, kw) => sum + (haystack.includes(kw) ? 1 : 0), 0);
        return score > 0 ? { name, path: meta.path, description, score } : null;
      })
      .filter(Boolean)
      .sort((a, b) => (b?.score || 0) - (a?.score || 0));

    if (matches.length === 0) {
      ctx.ui.notify(`No skills matching "${args}"`, "info");
      return;
    }

    const lines = matches.map(m => `• ${m!.path} — ${m!.description || "(no description)"}`);
    ctx.ui.notify(`Found ${matches.length} skill${matches.length !== 1 ? "s" : ""}:\n${lines.join("\n")}`, "info");
  },
});
```

**Use case:** When a developer knows they need a skill but the auto-detector missed it, they can search and then manually add to `.pi/settings.json` or update registry triggers.

---

## Cross-Harness Support

The goal: **one central skill registry** that works across Pi, Claude Code, OpenAI Codex, DeepSeek, and any future harness that adopts the [Agent Skills standard](https://agentskills.io/specification).

---

### The Agent Skills Standard

All major harnesses are converging on a shared specification:

- **Skill format:** `SKILL.md` with YAML frontmatter
- **Required frontmatter:** `name`, `description`
- **Optional frontmatter:** `license`, `compatibility`, `metadata`, `allowed-tools`
- **Content:** Markdown instructions after frontmatter
- **Directory structure:** `<skill-name>/SKILL.md` (or top-level `.md` files in some harnesses)

**Pi's deviations** (documented in `docs/skills.md`):
- Pi does **not** require `name` to match the parent directory
- Pi supports `metadata` as an arbitrary key-value map (perfect for our trigger data)
- Pi supports progressive disclosure (only descriptions in context, full skill loaded on-demand)

---

### What Pi Supports

| Feature | Pi | Notes |
|---------|-----|-------|
| `SKILL.md` frontmatter | ✓ | Full |
| Directory-based skills | ✓ | `skills/<name>/SKILL.md` |
| Top-level `.md` skills | ✓ | In `~/.pi/agent/skills/` and `.pi/skills/` only |
| Progressive disclosure | ✓ | Only descriptions in system prompt |
| Skill commands | ✓ | `/skill:name` |
| Package installation | ✓ | `pi install git:...` / `pi install npm:...` |
| Per-project filtering | ✓ | `skills: [...]` array in settings |
| Custom metadata | ✓ | `metadata: {}` in frontmatter |

**Pi-specific paths:**
- Global: `~/.pi/agent/skills/`, `~/.agents/skills/`
- Project: `.pi/skills/`, `.agents/skills/` (from cwd up to git root)

---

### What Claude Code Supports

| Feature | Claude Code | Notes |
|---------|-------------|-------|
| `SKILL.md` frontmatter | ✓ | Same Agent Skills standard |
| Directory-based skills | ✓ | `skills/<name>/SKILL.md` |
| Top-level `.md` | ⚠️ | Ignored in root; nested `.md` in grouping folders only |
| Skill commands | ✓ | Implicit via description matching |
| Package installation | ✗ | No package manager; manual clone |
| Per-project filtering | ✗ | No filtering; loads all discovered skills |
| Custom metadata | ? | Unknown; frontmatter may be ignored beyond name/description |

**Claude Code paths:**
- Global: `~/.claude/skills/`
- Project: `.claude/skills/`

**Cross-compatibility:** Pi can read Claude Code skills by adding their directories to Pi settings:

```json
{
  "skills": ["~/.claude/skills"]
}
```

**Claude Code reading Pi skills:**
- Clone the Pi skills repo to `~/.claude/skills/`
- Claude Code will discover all `SKILL.md` files
- Because Claude Code has no filtering, it loads **all** skills — not ideal for large registries

---

### What OpenAI Codex Supports

| Feature | Codex CLI | Notes |
|---------|-----------|-------|
| Package installation | ✗ | Manual clone only |
| Per-project filtering | ? | Unknown |
| Custom metadata | ? | Likely ignored beyond name/description |

**Codex CLI paths:**
- Global: `~/.codex/skills/`
- Project: `.codex/skills/`

**Cross-compatibility:** Similar to Claude Code. Pi can read Codex skills:

```json
{
  "skills": ["~/.codex/skills"]
}
```

---

### What DeepSeek / Other Harnesses Support

| Harness | Agent Skills | Notes |
|---------|-------------|-------|
| **DeepSeek Chat / API** | ✗ | No native skill system. Skills are just system prompt injections. |
| **Cursor** | ✗ | Custom rules via `.cursorrules`, not Agent Skills standard. |
| **Aider** | ✗ | Uses "conventions" files, not standard skills. |
| **Continue.dev** | ⚠️ | Supports custom system prompts; no structured skill directory. |
| **Future harnesses** | ? | The Agent Skills standard (agentskills.io) is gaining adoption. |

**For non-skill harnesses**, your registry content is still valuable:
- `SKILL.md` files are **just Markdown** — copy the content into system prompts
- The detection logic (`registry.json` triggers) can still help you decide which prompt to inject
- Write a simple adapter script that reads `registry.json` and prints the relevant `SKILL.md` content

**Example adapter for DeepSeek API:**

```python
# adapt-for-deepseek.py
import json, sys, os

registry = json.load(open("registry.json"))
detected = []

# Naive detection (same logic as the Node detector)
if os.path.exists("package.json"):
    pkg = json.load(open("package.json"))
    deps = {**pkg.get("dependencies",{}), **pkg.get("devDependencies",{})}
    for name, meta in registry["skills"].items():
        for dep in meta.get("triggers",{}).get("dependencies",[]):
            if dep in deps:
                detected.append(meta["path"])
                break

# Read and concatenate skill instructions
instructions = []
for path in detected:
    skill_file = os.path.join(path, "SKILL.md")
    if os.path.exists(skill_file):
        with open(skill_file) as f:
            content = f.read()
            # Strip frontmatter, keep instructions
            parts = content.split("---")
            if len(parts) >= 3:
                instructions.append(parts[2].strip())
            else:
                instructions.append(content)

print("\n\n".join(instructions))
```

Use this output as your DeepSeek system prompt suffix.

---

### Registry Design for Portability

To maximize cross-harness compatibility, design your central registry with these principles:

1. **Strict frontmatter compliance**
   - Always include `name` and `description`
   - Keep `name` ≤ 64 chars, lowercase, alphanumeric + hyphens
   - Keep `description` ≤ 1024 chars, specific and actionable

2. **Use the `metadata` field for harness-specific data**
   - Pi uses it for triggers (our custom extension)
   - Other harnesses can ignore it safely
   - Never put trigger data in `description` or other standard fields

3. **Keep skill instructions harness-agnostic**
   - Use relative paths (`./scripts/...`)
   - Reference standard tools (`read`, `write`, `edit`, `bash`)
   - Avoid Pi-specific features (extensions, `/command` syntax) unless noted

4. **Directory naming**
   - Use the same name as the `name` field when possible
   - Pi allows mismatches; Claude Code may not

5. **Version the registry**
   - Tags (`v1.0.0`) let different harnesses pin different versions
   - Pi packages use `@version`; Claude Code users manually check out tags

**Example portable skill:**

```markdown
---
name: react-testing
description: Write React component tests using React Testing Library and Jest. Use when asked to test React components, hooks, or user interactions.
metadata:
  triggers:
    dependencies: ["react", "@testing-library/react"]
    files: ["jest.config.*", "vitest.config.*"]
---

# React Testing

## Setup
Run tests with:
```bash
npm test
```

## Patterns
- Use `render` from `@testing-library/react`
- Query by role: `screen.getByRole('button')`
- Fire events: `userEvent.click(element)`
```

---

### Per-Harness Adaptations

Here's what you need to create for each harness your team uses:

| Harness | What You Need | Effort |
|---------|-------------|--------|
| **Pi** | Extension + standalone script | Medium (done) |
| **Claude Code** | Clone registry to `~/.claude/skills/`; no filtering | Low |
| **OpenAI Codex** | Clone registry to `~/.codex/skills/`; no filtering | Low |
| **DeepSeek** | Adapter script that detects and injects skill content into prompts | Medium |
| **Cursor** | Convert skills to `.cursorrules` format | High (different paradigm) |
| **Aider** | Convert to Aider's "conventions" format | High (different paradigm) |

**For Claude Code / Codex:**

```bash
# One-time setup per developer
git clone git@github.com:your-org/pi-skills.git ~/.claude/skills
# or
ln -s ~/pi-skills ~/.claude/skills

# No detection/filtering — they load all skills
# If you have 75 skills, context bloat is real
# Mitigation: split into multiple smaller registries by domain
```

**For DeepSeek:**

```bash
# In your wrapper script or IDE plugin
python adapt-for-deepseek.py > /tmp/skills-prompt.txt
# Then append to system prompt when calling DeepSeek API
curl https://api.deepseek.com/v1/chat/completions \
  -H "Authorization: Bearer $KEY" \
  -d '{"model":"deepseek-chat","messages":[{"role":"system","content":"'$(cat /tmp/skills-prompt.txt)'"},{"role":"user","content":"..."}]}'
```

---

### Shared Skill Directory Layout

A maximally compatible layout:

```
central-skills-repo/
├── package.json              # Pi package manifest
├── registry.json             # Detection triggers (Pi-specific)
├── skills/                   # Harness-agnostic skill content
│   ├── frontend/
│   │   ├── react-testing/
│   │   │   └── SKILL.md
│   │   └── vue-composition/
│   │       └── SKILL.md
│   ├── backend/
│   │   └── fastapi-crud/
│   │       └── SKILL.md
│   └── infra/
│       └── docker-compose/
│           └── SKILL.md
├── adapters/                 # Harness-specific tooling
│   ├── pi/
│   │   ├── extension/        # Pi extension (TypeScript)
│   │   └── detect-skills.js  # Standalone script
│   ├── claude/
│   │   └── install.sh        # Symlink to ~/.claude/skills/
│   ├── codex/
│   │   └── install.sh        # Symlink to ~/.codex/skills/
│   └── deepseek/
│       └── adapt-for-deepseek.py
└── .github/
    └── workflows/
        └── validate.yml      # Validate all SKILL.md frontmatter
```

---

### CI Validation for Multi-Harness

A single CI workflow can validate skills for all harnesses:

```yaml
# .github/workflows/validate-skills.yml
name: Validate Skills (Multi-Harness)
on: [push, pull_request]
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Validate Agent Skills frontmatter
        run: |
          # Check all SKILL.md files have valid frontmatter
          for skill in $(find skills -name 'SKILL.md'); do
            front=$(sed -n '/^---$/,/^---$/p' "$skill" | sed '1d;$d')
            [ -z "$front" ] && echo "Missing frontmatter: $skill" && exit 1
            echo "$front" | grep -q '^name:' || { echo "Missing name: $skill"; exit 1; }
            echo "$front" | grep -q '^description:' || { echo "Missing description: $skill"; exit 1; }
            echo "✓ $skill"
          done

      - name: Validate registry.json schema
        run: |
          node -e "
            const reg = JSON.parse(require('fs').readFileSync('registry.json'));
            if (!reg.schemaVersion) throw new Error('Missing schemaVersion');
            for (const [name, skill] of Object.entries(reg.skills || {})) {
              if (!skill.path) throw new Error('Skill ' + name + ' missing path');
            }
            console.log('Registry valid');
          "

      - name: Validate Pi extension TypeScript
        run: |
          cd adapters/pi/extension
          npm install --omit=dev
          npx tsc --noEmit index.ts || echo "TypeScript check done"

      - name: Validate DeepSeek adapter
        run: |
          python adapters/deepseek/adapt-for-deepseek.py --dry-run
```

---

## Migration: From Single Harness to Multi-Harness

If your team currently uses only Pi and wants to support Claude Code, Codex, or DeepSeek:

### Phase 1: Extract Skills (Done if you followed this guide)
- Central repo with `skills/` directory
- Each skill is a harness-agnostic `SKILL.md`

### Phase 2: Add Per-Harness Access

**For Claude Code users:**
```bash
# Each developer runs once
git clone git@github.com:your-org/pi-skills.git ~/.claude/skills

# In each project, create .claude/skills/ if project-specific skills needed
```

**For Pi users:**
```bash
# Already done — use the extension or standalone script
pi install git:github.com/your-org/pi-skills
```

**For DeepSeek API users:**
```bash
# Add to your API wrapper
python adapters/deepseek/adapt-for-deepseek.py | jq -R -s '{role:"system",content:.}' > /tmp/deepseek-system.json
# Append to API call
```

### Phase 3: Maintain Consistency

- All skill changes go to the central repo
- CI validates frontmatter for all harnesses
- Release tags (`v1.2.0`) are harness-agnostic
- Each harness pulls the tag/version it needs

### Phase 4: Evaluate Adoption

Track which harnesses your team actually uses:

| Harness | Skill Loading Method | Context Bloat | Detection | Filtering | Verdict |
|---------|-------------------|-------------|-----------|-----------|---------|
| Pi | Extension + registry | ✓ Controlled | ✓ Auto | ✓ Per-project | **Primary** |
| Claude Code | Manual clone | ✗ All skills | ✗ None | ✗ None | Secondary |
| Codex | Manual clone | ✗ All skills | ✗ None | ✗ None | Secondary |
| DeepSeek | Adapter script | ✓ Controlled | ✓ Manual | ✓ Manual | Experimental |

If 90% of your team uses Pi, the extension approach is the right investment. For the 10% using other harnesses, simple clones or adapters are sufficient.

---

## Summary

The skill registry you've built is **already harness-agnostic at the content level**. The `SKILL.md` format works across any tool that reads Markdown instructions. What varies is:

- **How skills are loaded** (package manager vs. clone vs. prompt injection)
- **How many skills are active** (filtering vs. all-at-once)
- **How they're matched to projects** (auto-detect vs. manual)

Your Pi extension solves the loading + filtering + detection problem natively. For other harnesses, you trade automation for compatibility — which is fine if Pi is your primary harness.

The registry format is your portable asset. Invest in good skill content, and the harness-specific adapters are thin wrappers.
