# Look: nocturne-desk

Architectural dark-desk look for dark-mode developer tools: tactile satin-slate
tabletop, fluted walnut slats against a midnight backdrop, warm amber rim
contrast with cool skylight fill, crisp screen fidelity, immediate close framing.

## Film

| Field         | Value                                                               |
| ------------- | ------------------------------------------------------------------- |
| Film length   | 6–12 seconds                                                        |
| Shot count    | 2–4 shots                                                           |
| Shot length   | 1.8–4.0 seconds                                                     |
| Sound         | None                                                                |
| Text on film  | None; the live app interface carries every word                     |
| End card      | None                                                                |
| Delivery test | Dark UI text reads razor-sharp while brushed aluminium catches warm/cool sculptural light |

## Studio and light

| Field    | Value                                                                                     |
| -------- | ----------------------------------------------------------------------------------------- |
| Backdrop | Satin dark charcoal-slate tabletop (roughness 0.16–0.30, subtle micro-bump) in front of fluted dark walnut slats on a midnight plaster wall (`#0c1018`) with a warm amber cove light bar |
| Lights   | 1) Soft overhead cool-white key strip (`5600K`, 20 W) shaping the chassis; 2) Warm amber architectural rim (`3000K`, 68 W, right-rear) grazing the aluminium lid edge and wall; 3) Cool steel-blue skylight fill (`7200K`, 14 W, upper-left); 4) Warm wall-grazing strip (34 W); 5) Subtle screen-spill bounce area in front of the glass casting authentic UI glow onto the keyboard deck |
| World    | Deep dusk slate (`#030508`), strength 0.35                                                |
| Exposure | +0.15 EV with `AgX - Medium High Contrast`                                                |
| Devices  | MacBook Pro 16 silver at real scale (0.3557 m wide), resting flush on the slate tabletop  |

## Colour

| Field        | Value                                                               |
| ------------ | ------------------------------------------------------------------- |
| Screens      | Principled glass with pure sRGB emission (`strength 1.24`), subtle clearcoat reflection |
| Tone mapping | AgX Medium High Contrast for cinematic desk depth while keeping UI crisp |

## Camera

| Field     | Value                                                               |
| --------- | ------------------------------------------------------------------- |
| Lenses    | Opening 58–60 mm; detail/close-up 66–72 mm                          |
| Apertures | f/2.8–f/3.6 with 7-blade subtle bokeh, focus locked on the active UI region |
| Focus     | Tracked aim empty on the screen plane                               |

## Motion limits

| Field            | Value                                                               |
| ---------------- | ------------------------------------------------------------------- |
| Aim travel       | 2–6% of screen width                                                |
| Swing            | 3–4 degrees yaw per shot                                            |
| Distance         | <= 0.03 m per shot (open already close; no slow intro zoom-in)      |
| Speed profile    | Linear drift across each shot                                       |
| Device movement  | Static on the tabletop                                              |

## Cuts

| Field       | Value                                                               |
| ----------- | ------------------------------------------------------------------- |
| Transition  | Straight hard cuts                                                  |
| Coverage    | Alternate yaw sides across cuts (-10° -> +8° -> -7°)                |
| Open, close | Open already close on the feature; end cleanly on the settled state |
| Lead-in     | 0.1–0.25 s before first interaction                                 |

## Screen footage

| Field         | Value                                                               |
| ------------- | ------------------------------------------------------------------- |
| Capture scale | 2x Retina (`1280x820` viewport, `2560x1640` pixels)                 |
| Pointer       | Hidden during keyboard-driven shots                                 |
| Typing        | Brisk natural developer pace (1–3 frames per character at 30 fps)   |
| Data          | Realistic real-world sidebar, history, and formatted replies; zero Echo or stubs |

## Render

| Field    | Value                                                               |
| -------- | ------------------------------------------------------------------- |
| Animatic | EEVEE 8 samples, 50%                                                |
| Test     | EEVEE 16 samples, 50%                                               |
| Final    | EEVEE 32 samples, 100% (`1280x720`)                                 |
