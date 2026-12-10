---
name: pr-reel
description: Record a short demo reel of a Pine feature (2D or 3D via pinned device-reel) for a pull request description and release changelog. Use when a contributor asks for a PR demo video, mini-reel, or animated showcase of a UI change.
---

# Pine PR Reel

Pine-specific adapter for [`device-reel`](../device-reel/SKILL.md): how to capture Pine on throwaway state, optional Pine looks and assets, and how to attach the finished reel to a PR with `<!-- pr-reel -->` markers so `scripts/changelog.mjs` picks it up in GitHub Releases and `CHANGELOG.md`.

All film mechanics — brief (`brief.json`), look resolution (`reel-looks`), human gates, legibility checks, rendering (`reel-render-shot`), and assembly (`reel-assemble`) — belong to `device-reel`. Follow `device-reel/SKILL.md` verbatim rather than overriding its workflow or hardcoding a single look, device, or camera rig.

## 1. Restore and load `device-reel`

Restore the pinned `device-reel` skill from `skills-lock.json` if it is not installed locally yet (gitignored so it stays out of git):

```bash
[ -d .agents/skills/device-reel ] || npx --yes skills install --frozen-lockfile -a universal -a claude-code
```

Read `.agents/skills/device-reel/SKILL.md` and run its workflow in `<repo>/reel/<slug>/` (gitignored by `/reel/`). Its commands live in `.agents/skills/device-reel/bin/` (`reel-doctor`, `reel-config`, `reel-looks`, `reel-brief-check`, `reel-contact-sheet`, `reel-render-shot`, `reel-assemble`).

## 2. Brief choices for Pine PRs

During `device-reel`'s brief step, choose mode, devices, look, and theme to fit the feature rather than repeating one template across PRs:

- **3D first (default):** Default to **3D** (Blender with a curated device model from the catalog below) for PR reels — do **not** propose or pick 2D (`reel-assemble --stage edit`) unless the contributor explicitly asks for 2D, or as a last-resort fallback when Blender is absent or 3D rendering fails unrecoverably. Keep dense UI controls or text legible in 3D via closer camera framing and high-DPI (`2x`) capture rather than dropping to 2D.
- **Devices & variety:** Match where the feature lives — Desktop, Mobile (`mobile/`), Web (`web/`), or TUI — and when several devices fit the feature, actively rotate across models, brands (Apple, Samsung, Google, Lenovo, Dell), and form factors (laptops, standalone/ultrawide displays, phones, foldables, tablets) rather than defaulting to the same MacBook across consecutive PRs.
- **Looks:** Show available looks from `reel-looks list` (`~/.agents/looks/`, `device-reel/looks/`, and Pine's optional looks in `.agents/skills/pr-reel/looks/`), or author a fresh look for the film from `device-reel/looks/TEMPLATE.md`. To make Pine's own `looks/` folder discoverable by `reel-looks`, either register it once (`reel-config add looks <repo>/.agents/skills/pr-reel/looks`) or copy the chosen `.md` into `<film>/looks/`.
- **Pine UI theme:** Pick a bundled theme that complements the feature and look (light or dark, e.g. `github-light`, `catppuccin-latte`, `tokyo-night`, `github-dark`, `catppuccin-mocha`, `dracula`, `pmndre`) and vary across consecutive PRs so release galleries stay visually distinct.

## 3. Pine app-launch and capture recipe

- **Desktop:** Copy `templates/capture.ts` into `<film>/capture.ts` and adapt the seeded threads, theme, viewport/scale, and scripted beats to the brief.
  - Run Pine desktop (`desktop/scripts/preview.ts`) against a throwaway daemon home and mock model server (`baseline/tests/mock.mjs`) — never touch the contributor's real Pine home or Chrome profile.
  - Launch **Chrome for Testing** headed and in the background (`open -g -n -a ... --args --use-mock-keychain --password-store=basic --user-data-dir=<tmp> --remote-debugging-port=<port>`), never `bringToFront()`.
  - Seed realistic repositories, sidebar groups, and formatted replies (never `Echo:` or placeholder stubs).
- **Mobile / Web / TUI:** Capture from the real client on a throwaway daemon home using the same privacy and isolation rules.

## 4. Optional 3D device models

If a 3D brief calls for a device model and the contributor has not supplied a local `.glb`, fetch any SHA-256-verified model from Pine's multi-brand catalog (14 devices: laptops, displays, phones, foldables, and tablets across Apple, Samsung, Google, Lenovo, and Dell) once into gitignored `.scratch/reel-assets/` (or override via `PINE_REEL_DEVICE_GLB` / `PINE_REEL_LAPTOP_GLB` / `--model`):

```bash
node .agents/skills/pr-reel/scripts/ensure-model.mjs --list
node .agents/skills/pr-reel/scripts/ensure-model.mjs --device <id>   # defaults to macbook-pro-16
```

Copy the printed `credit` object into `<film>/brief.json`'s `credits`, and use the returned `screenMaterial` / `screenMesh` (and `outerScreenMaterial` for foldables) to bind the captured footage cleanly in Blender. Models flagged `nonCommercial: true` (`CC-BY-NC` / `CC-BY-NC-SA`) are suitable for open-source PR/release demos; stick to `nonCommercial: false` models for commercial promotional assets. Build Blender scenes directly from the brief and the chosen look `.md` per `device-reel` steps 5–6.

## 5. Attach to the PR (`## Screenshots`)

After `device-reel` finishes and `sheet.jpg` passes local review:

1. **Choose the PR thumbnail** (shown at `210px` wide in GitHub Releases and `CHANGELOG.md` via `scripts/changelog.mjs`). Ask the contributor if not already specified, defaulting to whichever reads best for the PR:
   - a compact 16:9 animated `preview.gif` (kept under GitHub Camo's 5 MB limit) when motion tells the story:
     ```bash
     ffmpeg -y -v error -i <slug>.mp4 \
       -vf "fps=10,scale=420:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3" \
       -loop 0 preview.gif
     ```
   - or a single crisp hero frame (`poster.png` / `.jpg`) when one frame communicates the UI more clearly.
   - Reserve `sheet.jpg` for internal cut review unless the contributor asks for it (its tiles shrink to ~70px in the release gallery).
2. **Host** `<slug>.mp4` and the chosen thumbnail on a GitHub Gist (`gh gist create` + `git push` of the binary files) to obtain immutable raw commit URLs — unless the contributor prefers local files for manual GitHub drag-and-drop.
3. **Update the PR body** under `## Screenshots` (or `## Evidence`) via `gh pr edit`, wrapped in `<!-- pr-reel --> ... <!-- /pr-reel -->` so `scripts/changelog.mjs` picks up only `pr-reel` demos in GitHub Releases and `CHANGELOG.md`:

```markdown
<!-- pr-reel -->
[![<short description> — click to watch HD MP4](https://gist.githubusercontent.com/<user>/<id>/raw/<sha>/<thumbnail>)](https://gist.githubusercontent.com/<user>/<id>/raw/<sha>/<slug>.mp4)
<!-- /pr-reel -->
```

4. **Deliver** the local MP4 path, PR link, asset credits from `brief.json`, and — if useful and not skipped — a 1-sentence X post draft.
