---
name: pr-reel
description: Record a short, clean demo reel (3D Blender via device-reel or crisp 2D via ffmpeg) of a Pine feature for a pull request description and release changelog. Use when a contributor asks for a PR demo video, mini-reel, or animated showcase of a UI change.
---

# Pine PR Reel

Produces a short demo MP4 of a Pine feature for a PR description so reviewers can see the interaction at a glance and `scripts/changelog.mjs` picks up its contact sheet automatically in GitHub Releases and `CHANGELOG.md`.

Every default below is a starting point — override any of them in your prompt (length, theme, 2D vs 3D, look, hosting, or skipping the X post).

## Defaults (all overridable)

| Setting | Default | Override example |
|---|---|---|
| Mode | `3d` via pinned `device-reel` + Blender EEVEE Next (auto-falls back to `2d` if Blender is absent) | "use `2d` mode" (fast, crisp, zero Blender) |
| Delivery | `6–8 s`, `1280x720`, `30 fps`, silent, no end card, `MP4` | "10 s, 1920x1080" |
| Look (3D) | `nocturne-desk` (`looks/nocturne-desk.md` beside this skill) | Any look from `reel-looks list` or custom `.md` |
| 3D model | MacBook Pro 16 silver (`CC-BY-4.0` by `sugcx`), fetched once to `.scratch/reel-assets/` via `scripts/ensure-model.mjs` | Set `PINE_REEL_LAPTOP_GLB=/path/to/model.glb` or pass `--model` |
| Pine theme | A bundled theme distinct from recent PR reels (e.g. `tokyo-night`, `github-dark`, `catppuccin-mocha`, `dracula`, `pmndre`) | "use `github-light`" |
| Framing | Arrive directly on the feature (no slow intro zoom), 2–3 tight readable shots | "1 wide establishing shot + 1 close-up" |
| App state | Real Pine desktop (`desktop/scripts/preview.ts`) on a throwaway daemon with open sidebar and realistic repos/conversations (never `Echo:` or stubs) | Custom seeded threads for your feature |
| Hosting | Public or secret GitHub Gist via `gh` (MP4 + clickable `sheet.jpg` in PR `## Screenshots`) | "keep local for manual GitHub drag-and-drop" |
| Social | Offer a 1-sentence X post draft at the end | "skip X post" |

## Film directory

Keep working files under `<repo>/reel/<slug>/` (already gitignored by `/reel/` in `.gitignore`) so nothing leaks into git.

## Workflow

### 1. Choose 3D vs 2D and check tools

- Restore the pinned `device-reel` skill from `skills-lock.json` if it is not installed locally yet (gitignored so it stays out of the repository):

```bash
[ -d .agents/skills/device-reel ] || npx --yes skills install --frozen-lockfile -a universal -a claude-code
```

- Check `blender --version` and `ffmpeg -version`.
- Use **3D** unless the user asked for `2d` or Blender is unavailable (in which case use **2D** automatically and note it in one line).
- For **3D**, resolve the laptop `.glb` (uses `PINE_REEL_LAPTOP_GLB` if set, otherwise downloads once into `.scratch/reel-assets/` with SHA-256 verification and prints the `credits` entry):

```bash
node .agents/skills/pr-reel/scripts/ensure-model.mjs
```

The restored `device-reel` commands live in `.agents/skills/device-reel/bin/` (`reel-contact-sheet`, `reel-render-shot`, `reel-assemble`, `reel-brief-check`).

### 2. Capture real footage (`shots/<name>/edit/`)

Copy `templates/capture.ts` into `<film>/capture.ts` and adapt the seeded conversations, theme, and scripted beats to the feature being demonstrated.

Capture rules:
- Run Pine desktop against a throwaway daemon home + mock model server (`baseline/tests/mock.mjs`) with realistic replies — never touch the contributor's real Pine home or Chrome profile.
- Launch **Chrome for Testing** headed and in the background (`open -g -n -a ... --args --use-mock-keychain --password-store=basic --user-data-dir=<tmp> --remote-debugging-port=<port>`), never `bringToFront()`.
- Set viewport `1280x820` at `2x` (`2560x1640` pixels) and hide the mouse pointer during keyboard-driven shots.
- Write `<film>/cuts.json` (`{"fps": 30, "shots": [{"name": "...", "frames": 90}, ...]}`) and `<film>/brief.json` (include the `credits` entry printed by `ensure-model.mjs` when using the default GLB).
- Build the storyboard sheet:

```bash
cd <film> && ../../.agents/skills/device-reel/bin/reel-contact-sheet --stage edit --out storyboard.jpg
```

### 3. Single human gate (before final render)

Show the user:
1. A **3-line brief** (mode 3D/2D, theme, duration, and the 2–3 beats).
2. The storyboard image (`storyboard.jpg`) so framing, text legibility, and privacy are verified before spending render time.

Wait for approval before rendering.

### 4. Render & assemble

**3D mode (`nocturne-desk`):**
1. Write `<film>/shots.json` (camera aim/distance/yaw/pitch per shot, starting from the preset in `templates/build_shots.py`) and build each `shot.blend`:

```bash
blender --background --python .agents/skills/pr-reel/templates/build_shots.py -- \
  --film-dir <film> --model <glb-path> --shots <film>/shots.json
```

2. Render each shot in the background with `reel-render-shot --fresh`, assemble with `reel-assemble --out <slug>.mp4`, and generate `sheet.jpg` with `reel-contact-sheet --out sheet.jpg`.
3. Inspect `sheet.jpg` (check legibility, screen colour fidelity, and every cut).

**2D mode (explicit option or Blender-free fallback):**

```bash
cd <film> && ../../.agents/skills/device-reel/bin/reel-assemble --stage edit --out <slug>.mp4
cd <film> && ../../.agents/skills/device-reel/bin/reel-contact-sheet --stage edit --out sheet.jpg
```

Pass `--size <WxH>`, `--pad <px>`, or `--bg <color>` to override the default `1280x720` canvas (`32px` pad, `#0e1118` backdrop). Inspect `sheet.jpg` and confirm the MP4 plays cleanly (`ffprobe`).

### 5. Attach to the PR & close out

1. Unless the user asked for local files only, publish `<slug>.mp4` and `sheet.jpg` to a GitHub Gist (`gh gist create` + `git push` of the binary files) and get the immutable raw commit URLs.
2. Add the reel under `## Screenshots` (or `## Evidence`) in the PR body via `gh pr edit` using a clickable contact sheet so `scripts/changelog.mjs` automatically picks up the thumbnail in GitHub Releases and `CHANGELOG.md`:

```markdown
https://gist.githubusercontent.com/<user>/<id>/raw/<sha>/<slug>.mp4

[![<short description> — click to watch MP4](https://gist.githubusercontent.com/<user>/<id>/raw/<sha>/sheet.jpg)](https://gist.githubusercontent.com/<user>/<id>/raw/<sha>/<slug>.mp4)
```

3. Deliver the local MP4 path, PR link, credits (when using third-party 3D assets), and — unless skipped — a 1-sentence X post draft.
