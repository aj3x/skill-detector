# Pi Skill Detector

Auto-detects which skills from a central registry apply to the current project, then generates or validates `.pi/settings.json` with the correct skill filters.

## Why?

If your organization maintains **~75 skills** in a central repository but each project only needs **10-15**, this tool bridges the gap. It:

- Scans the project (files, dependencies, globs)
- Matches against a registry of skill triggers
- Produces a `.pi/settings.json` with **only the relevant skills** filtered in
- Runs in CI to ensure settings don't drift from the project's actual tech stack

## Install

Copy `detect-skills.js` into your project or make it available globally:

```bash
# One project
cp detect-skills.js ./scripts/

# Globally for all projects (optional)
sudo cp detect-skills.js /usr/local/bin/pi-skill-detect
chmod +x /usr/local/bin/pi-skill-detect
```

No dependencies. Requires Node.js >= 18.

## Usage

### Generate / Update Settings

```bash
node detect-skills.js
```

Scans the current directory, detects matching skills, and writes `.pi/settings.json`.

### Preview (Dry Run)

```bash
node detect-skills.js --dry-run
```

Shows what would be written without modifying any files.

### CI Validation

```bash
node detect-skills.js --check
```

Exit codes:
- `0` — `.pi/settings.json` matches detected skills
- `1` — mismatch (missing or extra skills)

Use in GitHub Actions, pre-commit hooks, or PR checks.

### Force Registry Refresh

```bash
node detect-skills.js --update
```

Bypasses the local cache and re-fetches the registry.

### Custom Registry

```bash
node detect-skills.js --registry ./my-registry.json
node detect-skills.js --registry https://internal.example.com/pi-registry.json
```

## Registry Format

The registry is a JSON file that declares all available skills and how to detect them.

```json
{
  "schemaVersion": "1.0",
  "metadata": {
    "source": "git:github.com/acme/pi-skills",
    "version": "v2.1.0"
  },
  "skills": {
    "react-v19": {
      "path": "skills/frontend/react-v19",
      "triggers": {
        "files": ["package.json", "vite.config.*"],
        "dependencies": ["react", "next"],
        "globs": ["src/**/*.tsx"]
      }
    },
    "docker-compose": {
      "path": "skills/infra/docker-compose",
      "triggers": {
        "files": ["docker-compose.yml", "Dockerfile"]
      }
    }
  }
}
```

### Trigger Types

| Trigger | Checks | Example |
|---------|--------|---------|
| `files` | File names in project root | `["package.json"]` matches if `package.json` exists |
| `globs` | File paths anywhere in project | `["src/**/*.tsx"]` matches via `git ls-files` or `find` |
| `dependencies` | npm/pyproject/requirements | `["react"]` scans `package.json`, `pyproject.toml`, `requirements.txt` |
| `script` | Custom shell command | `"test -d .git"` exits 0 = match |

A skill matches if **any** of its triggers hit.

## How It Works

1. **Load registry**. Tries local clone first, then raw URL. Caches for 1 hour.
2. **Scan project**. Reads `package.json`, `pyproject.toml`, `requirements.txt`, file tree.
3. **Match skills**. Each skill's triggers are evaluated against the project.
4. **Write settings**. Produces a `.pi/settings.json` entry like:

```json
{
  "packages": [
    {
      "source": "git:github.com/acme/pi-skills@v2.1.0",
      "skills": [
        "skills/frontend/react-v19",
        "skills/testing/playwright-e2e"
      ]
    }
  ]
}
```

## Merging Behavior

The script **merges** with existing `.pi/settings.json`:

- Existing packages not matching the central repo are left untouched
- The central repo entry is updated in-place if it exists, or appended
- Other settings (themes, prompts, extensions) are preserved

## CI Example: GitHub Actions

```yaml
# .github/workflows/pi-skills-check.yml
name: Pi Skills Check
on: [push, pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Download detector
        run: curl -fsSL https://raw.githubusercontent.com/acme/pi-skills/main/scripts/detect-skills.js -o detect-skills.js
      - name: Validate .pi/settings.json
        run: node detect-skills.js --check
```

Or commit the detector to each repo:

```yaml
      - name: Validate harness config
        run: node scripts/detect-skills.js --check
```

## Configuration

Edit the `DEFAULT_REGISTRIES` array at the top of the script to set your organization's defaults:

```js
const DEFAULT_REGISTRIES = [
  {
    type: "local",
    path: path.join(process.env.HOME, ".pi/agent/git/github.com/my-org/pi-skills/registry.json"),
  },
  {
    type: "url",
    url: "https://raw.githubusercontent.com/my-org/pi-skills/main/registry.json",
  },
];
```

Alternatively, always pass `--registry <url>` in your wrapper scripts.

## Workflow: New Project Setup

```bash
# Maintainer runs once
cd new-project
node ../pi-skill-detector/detect-skills.js --dry-run   # preview
node ../pi-skill-detector/detect-skills.js               # generate

# Commit the result
git add .pi/settings.json
git commit -m "chore: configure Pi skills for $(basename $(pwd))"
```

## Workflow: Skill Drift Detection

When your team's central registry adds new skills or improves triggers:

```bash
# In CI or locally
node detect-skills.js --check
# Fails if project now matches skills not in its settings
```

## Tips

- **The script is stateless**. It reads the project fresh every time. No hidden state files.
- **Caches registries** in `~/.cache/pi-skill-detector/` for 1 hour. Use `--update` to bust.
- **Safe to run multiple times**. Idempotent merging means no duplicate package entries.
- **Custom skills** in `.pi/skills/` still work. This tool only manages the **central package** entry.
- **Verbose mode** (`-v`) shows every trigger evaluation — useful for debugging why a skill didn't match.

## Troubleshooting

| Problem | Fix |
|---------|-----|
| "Could not load registry" | Check network or pass `--registry` with a local path |
| Skill not detected | Run with `--verbose` to see trigger results; check dependency name matches |
| CI fails on fresh clone | Ensure `--check` runs after the package is cloned (not before) |
| `detect-skills.js` modifies unrelated settings | It merges; check that your `settings.json` is valid JSON before running |

## License

MIT — copy and customize for your organization.
