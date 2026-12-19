# Adaptive Workout Planner

Pick the gear you have, your remaining time, and how you feel. Get a 3-day split session that fits your time budget, swaps exercises you cannot do, and keeps your log on your device. Works offline.

- Live: https://jjoljjol.github.io/adaptive-workout/
- Brand: AIorSI
- Language: English
- Processing: no server, static GitHub Pages, data stays in the browser

## Features

| Feature | Detail |
|---|---|
| Exercise DB | Static JSON with 76 exercises across chest, back, legs, shoulders, arms and core; gear tags, substitutions, base sets/reps/rest, seconds per rep and `unit` (`reps` or `sec` for timed holds such as plank) |
| Inputs | Gear check chips, time budget 20/40/60 min (custom 10–90), condition fresh/normal/tired/sore, 3-day split A/B/C with auto rotation, sore-area exclusions |
| `buildSession(state)` | Template → gear and substitution mapping → condition scaling → time-budget greedy adjust → total estimated time check. Sore caps sets per exercise at 2 and never grows sets; the session shows why. |
| Builder chips | Any chip change (gear, time, condition, split, sore areas) rebuilds the session immediately |
| Today's session | Set check-off per set, rest timer, progress bar, add/remove a set, finish to log |
| Logs | Date-keyed workout logs in `localStorage`, weekly summary, JSON export/import |
| Offline PWA | Installable app shell and cached exercise database (sw.js, network-first with offline cache fallback) |
| Safety | Exercise intensity guidance notice, sore set-growth cap, hidden empty ad slots (2), no ad scripts |

### Splits

- A · Push + Core: chest, shoulders, arms, core
- B · Pull + Core: back, arms, core
- C · Legs + Core: legs, core

Auto rotation uses `dayIndex % 3`, where `dayIndex` is the number of saved logs.

## Structure

| File | Role |
|---|---|
| `index.html`, `styles.css` | UI, SEO meta, JSON-LD, hidden ad slots |
| `app.js`, `app-core.js` | DOM wiring, localStorage, rest timer, export/import, service worker registration |
| `session-core.js` | `buildSession(state)`, `verifySession()`, condition scaling, substitution search, DB validation |
| `tracker-core.js` | Set tracking, progress, finish, logs, weekly summary, export/import |
| `data/exercises.json` | Exercise database (76 exercises) |

## Run

No build step. Serve the folder as a static site.

```bash
python3 -m http.server 8080
# open http://localhost:8080/ in a browser
```

## Test

```bash
node --test
```

- Exercise DB schema and substitution integrity
- Matrix: 20/40/60 min × 4 conditions × split days × gear sets (including bodyweight only): time ≤ budget, planned muscles covered, no forbidden gear
- Tracker, logs, weekly summary, export/import, no-network and SEO checks

## Privacy · Terms

- Privacy policy: [privacy.html](./privacy.html)
- Terms of use: [terms.html](./terms.html)

All processing happens in your browser. Inputs and logs are never sent to a server. This app gives general home-workout guidance only; adjust intensity to how you feel.

## License

MIT · [LICENSE](./LICENSE)
