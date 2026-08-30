# Pi Skill Detector — Operations Guide

This document covers everything needed to deploy, maintain, and operate the Pi Skill Detector across your organization. Read this after you've read `README.md`.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Phase 1: Central Registry Setup](#phase-1-central-registry-setup)
- [Phase 2: Registry CI/CD](#phase-2-registry-cicd)
- [Phase 3: Project Onboarding](#phase-3-project-onboarding)
- [Phase 4: Team Workflow](#phase-4-team-workflow)
- [Phase 5: Maintenance](#phase-5-maintenance)
- [Migration from Copied Skills](#migration-from-copied-skills)
- [Troubleshooting](#troubleshooting)
- [Security](#security)

---

## Architecture Overview

```
Central Skill Repository
  github.com/acme/pi-skills
  |-- package.json         ← pi package manifest
  |-- registry.json        ← detection rules
  |-- skills/
  |     frontend/react-v19/SKILL.md
  |     testing/playwright-e2e/SKILL.md
  |     ...
  |-- .github/workflows/
        validate.yml

Per-Project
  .pi/settings.json
  { "packages": [{
      "source": "git:.../pi-skills@v2.1.0",
      "skills": ["skills/frontend/react-v19"]
  }]}

Detection Script
  detect-skills.js
  |-- fetches registry.json (cached 1hr)
  |-- scans project files, deps, globs
  |-- writes .pi/settings.json
```

**Key principle:** The registry is the single source of truth. Projects declare what they need via detection, not by copying files.

---

## Phase 1: Central Registry Setup

### 1.1 Create the Repository

```bash
mkdir pi-skills && cd pi-skills
git init
git remote add origin git@github.com:acme/pi-skills.git
```

### 1.2 Add `package.json`

This makes your repo a valid **Pi Package**.

```json
{
  "name": "@acme/pi-skills",
  "version": "2.1.0",
  "description": "Acme organization Pi skills",
  "keywords": ["pi-package"],
  "license": "MIT",
  "pi": {
    "skills": ["./skills"]
  }
}
```

### 1.3 Add `registry.json`

Copy the `registry.json` from the detector repo and customize for your organization.

**Trigger Design Rules:**
- **Dependencies first.** `react` in `package.json` is stronger than `vite.config.*`.
- **Files should be distinctive.** `package.json` alone is too generic. Pair with framework-specific files.
- **Globs are expensive.** They run `git ls-files` or `find`. Use sparingly.
- **Scripts are last resort.** Slow and environment-dependent.

**Bad trigger:**
```json
"files": ["package.json"]
```
Every Node.js project matches. Useless.

**Good trigger:**
```json
"triggers": {
  "dependencies": ["react"],
  "files": ["vite.config.*", "next.config.*"]
}
```
Narrows to React projects specifically.

### 1.4 Directory Structure

```
pi-skills/
├── package.json
├── registry.json
├── README.md
├── skills/
│   ├── frontend/
│   │   ├── react-v19/SKILL.md
│   │   └── vue-composition/SKILL.md
│   ├── api/
│   │   └── fastapi-crud/SKILL.md
│   ├── testing/
│   │   └── playwright-e2e/SKILL.md
│   └── meta/
│       └── code-review/SKILL.md
└── .github/
    └── workflows/
        └── validate.yml
```

### 1.5 Validate Locally

```bash
# Test registry JSON is valid
node -e "JSON.parse(require('fs').readFileSync('registry.json'))"

# Test against a real project
cd ../my-react-project
node ../pi-skills/scripts/detect-skills.js --registry ../pi-skills/registry.json --dry-run
```

### 1.6 Commit and Tag

```bash
git add .
git commit -m "feat: initial skill registry"
git tag v2.1.0
git push origin main --tags
```

**Tagging convention:** Use semver. Tags are what projects pin in their `source:` field.

---

## Phase 2: Registry CI/CD

### 2.1 Validate Skill Frontmatter

Every `SKILL.md` must have valid [Agent Skills](https://agentskills.io/specification) frontmatter.

### 2.2 GitHub Actions Workflow

```yaml
# .github/workflows/validate.yml
name: Validate Registry
on: [push, pull_request]
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Validate registry.json schema
        run: |
          node -e "
            const reg = JSON.parse(require('fs').readFileSync('registry.json'));
            if (!reg.schemaVersion) throw new Error('Missing schemaVersion');
            if (!reg.metadata?.source) throw new Error('Missing metadata.source');
            if (!reg.metadata?.version) throw new Error('Missing metadata.version');
            for (const [name, skill] of Object.entries(reg.skills || {})) {
              if (!skill.path) throw new Error('Skill ' + name + ' missing path');
              if (!skill.triggers || Object.keys(skill.triggers).length === 0) {
                throw new Error('Skill ' + name + ' has no triggers');
              }
            }
            console.log('Registry schema valid');
          "

      - name: Check every skill path exists
        run: |
          node -e "
            const reg = JSON.parse(require('fs').readFileSync('registry.json'));
            const fs = require('fs');
            for (const [name, skill] of Object.entries(reg.skills || {})) {
              const skillFile = skill.path + '/SKILL.md';
              if (!fs.existsSync(skillFile)) {
                throw new Error('Missing: ' + skillFile);
              }
            }
            console.log('All skill paths valid');
          "

      - name: Validate SKILL.md frontmatter
        run: |
          find skills -name 'SKILL.md' | while read skill; do
            front=$(sed -n '/^---$/,/^---$/p' "$skill" | sed '1d;$d')
            if [ -z "$front" ]; then echo "Missing frontmatter: $skill"; exit 1; fi
            if ! echo "$front" | grep -q '^name:'; then echo "Missing name: $skill"; exit 1; fi
            if ! echo "$front" | grep -q '^description:'; then echo "Missing description: $skill"; exit 1; fi
            echo "✓ $skill"
          done
```

### 2.3 Canary Testing

Add a nightly job that tests detection against real projects:

```yaml
# .github/workflows/canary.yml
name: Canary Detection Tests
on:
  schedule:
    - cron: '0 6 * * *'
jobs:
  canary:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: |
          git clone https://github.com/acme/react-app.git /tmp/react-app
          cd /tmp/react-app
          node $GITHUB_WORKSPACE/scripts/detect-skills.js --registry $GITHUB_WORKSPACE/registry.json --check
```

---

## Phase 3: Project Onboarding

### 3.1 New Project

```bash
# In new project directory
# Step 1: Copy the detector
curl -fsSL https://raw.githubusercontent.com/acme/pi-skills/main/scripts/detect-skills.js -o detect-skills.js

# Step 2: Run detection
node detect-skills.js --registry https://raw.githubusercontent.com/acme/pi-skills/main/registry.json

# Step 3: Review and commit
git add .pi/settings.json detect-skills.js
git commit -m "chore: configure Pi skills for $(basename $(pwd))"
```

### 3.2 Existing Project: Migration

```bash
# Backup existing skills
if [ -d ".pi/skills" ]; then
  cp -r .pi/skills ".pi/skills.backup.$(date +%s)"
  rm -rf .pi/skills
fi

# Detect and configure
node detect-skills.js

# Review .pi/settings.json
git add .pi/settings.json
git commit -m "chore: migrate to central skill registry"
```

### 3.3 Git Pre-Commit Hook

```bash
# .git/hooks/pre-commit
#!/bin/bash
if [ -f ".pi/settings.json" ]; then
  node detect-skills.js --check || {
    echo "Pi skills out of sync. Run 'node detect-skills.js' to fix."
    exit 1
  }
fi
```

---

## Phase 4: Team Workflow

### 4.1 Skills Champion

Designate 1-2 engineers per team:

| Responsibility | cadence |
|---------------|---------|
| Review skill PRs | As needed |
| Update project settings after registry bumps | Bi-weekly |
| Debug detection issues | As needed |
| Monthly registry audit | Monthly |

### 4.2 Adding a New Skill

```
1. Write SKILL.md + registry entry
   ↓
2. PR to central registry
   CI validates schema, paths, frontmatter
   ↓
3. Merge + tag new version
   ↓
4. Skills Champion updates critical project
   cd project-a
   node detect-skills.js --update
   git add .pi/settings.json && git commit
   ↓
5. Other projects pick up in normal update cycle
```

### 4.3 When Detection Is Wrong

**Never** hand-edit the `skills` array in `.pi/settings.json`.

Fix the root cause instead:

| Problem | Fix |
|---------|-----|
| False positive | Make triggers more specific in `registry.json` |
| False negative | Add more specific triggers (e.g., `globs: ["**/*.prisma"]`) |
| Custom edge case | Use local `.pi/skills/` for project-only skills |

---

## Phase 5: Maintenance

### 5.1 Deprecating a Skill

1. Add `deprecated: true` to registry entry
2. Keep in registry for 2-3 versions
3. Remove after all projects have migrated

```json
{
  "skills": {
    "old-testing-pattern": {
      "path": "skills/testing/old-pattern",
      "deprecated": true,
      "replacement": "testing/jest-unit",
      "triggers": { ... }
    }
  }
}
```

### 5.2 Version Pinning Policy

| Environment | Strategy |
|-------------|----------|
| Production services | Pin exact tag, update via PR |
| Internal tools | Pin minor version, auto-patch |
| Prototypes/experiments | Can use `main` branch |

### 5.3 Bulk Updates

```bash
# bump-all-projects.sh
NEW_VERSION="v2.2.0"
for dir in ~/projects/*; do
  if [ -f "$dir/.pi/settings.json" ]; then
    sed -i '' "s/v[0-9]*\.[0-9]*\.[0-9]*/$NEW_VERSION/g" "$dir/.pi/settings.json"
    cd "$dir" && git diff --quiet || git commit -am "chore: bump pi-skills to $NEW_VERSION"
  fi
done
```

---

## Migration from Copied Skills

### Before (Anti-Pattern)

```
project-a/
└── .pi/
    └── skills/
        ├── react-v19/         ← copy
        ├── testing/           ← copy
        └── docker-compose/    ← copy

project-b/
└── .pi/
    └── skills/
        ├── react-v19/         ← stale copy, outdated
        ├── testing/           ← copy
        └── fastapi/           ← copy
```

Problems:
- 75 skills × N projects = hundreds of copies
- Updates require editing every project
- Drift between copies
- No single source of truth

### After (Correct Pattern)

```
project-a/
└── .pi/
    └── settings.json          ← 10 lines, declarative

project-b/
└── .pi/
    └── settings.json          ← 8 lines, declarative

~/.pi/agent/git/github.com/acme/pi-skills/
└── skills/                    ← single copy on disk
```

Benefits:
- One registry update affects all projects
- Deterministic via version pinning
- Detection keeps settings in sync with actual project contents

### Migration Checklist

- [ ] Audit current `.pi/skills/` directories across repos
- [ ] Identify unique skills (may be fewer than you think)
- [ ] Create central registry with those skills
- [ ] Write detection triggers for each
- [ ] Run `detect-skills.js --dry-run` on each project
- [ ] Fix false positives/negatives in triggers
- [ ] Commit `settings.json` to each project
- [ ] Remove old `.pi/skills/` directories
- [ ] Set up CI validation (`detect-skills.js --check`)
- [ ] Document for team

---

## Troubleshooting

| Problem | Cause | Fix |
|---------|-------|-----|
| "Could not load registry" | Network or bad URL | Check `--registry` path; use local path for offline |
| Skill not detected | Weak triggers | Add `dependencies`, `files`, or `globs`. Use `--verbose` to see evaluation |
| False positive (skill matches wrong project) | Triggers too broad | Add more specific triggers. E.g., `dependencies: ["vue"]` not just `files: ["vite.config.*"]` |
| `.pi/settings.json` gets overwritten | Expected — it's generated | Commit it, don't hand-edit the skills array |
| CI `--check` fails after skill update | Detection drift between settings and project | New skill was added to registry that matches this project. Run `detect-skills.js` to regenerate |
| Old projects can't find new skills | Version pinned too old | Bump `v2.1.0` → `v2.2.0` in `source:` field, then `pi update --extensions` |

---

## Security

- **Registry is code.** Review skill PRs like any production code change.
- **Scripts in triggers run during detection.** Only allow shell scripts in your own registry, never from untrusted sources.
- **Git URLs use your SSH keys.** The `git:` source type in Pi respects `~/.ssh/config`.
- **No secrets in registry.** Don't put API keys or credentials in `SKILL.md` or `registry.json`.
- **Custom local skills** in `.pi/skills/` are not validated by the central CI. Team should review those too.

---

## Quick Reference

| Command | Purpose |
|---------|---------|
| `node detect-skills.js` | Generate/update `.pi/settings.json` |
| `node detect-skills.js --dry-run` | Preview without writing |
| `node detect-skills.js --check` | CI validation |
| `node detect-skills.js --update` | Refresh cached registry |
| `node detect-skills.js --verbose` | Show trigger evaluation |
| `pi update --extensions` | Update all packages to pinned refs |
| `pi install git:github.com/acme/pi-skills@v2.1.0` | Manual package install |
| `pi list` | Show installed packages |
| `pi config` | Enable/disable specific package resources |
