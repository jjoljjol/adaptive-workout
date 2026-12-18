# Adaptive Workout Planner

Pick the gear you have, your remaining time, and how you feel. Get a 3-day split session that fits your budget and works offline.

- Live: https://jjoljjol.github.io/adaptive-workout/
- Brand: AIorSI
- Language: English
- Processing: no server, static GitHub Pages, data stays in the browser

## Features (design baseline)

| Feature | Detail |
|---|---|
| Adaptive session | Gear, time budget (20/40/60 min), and condition scaling |
| Exercise DB | Static JSON with muscle groups and substitutions |
| Session tracker | Set check-off, rest timer, local logs and export |
| Offline PWA | Installable app shell and cached data |

> This repository is at the Phase 0 common scaffold state. App features are built in Phase 2.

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

## Privacy · Terms

- Privacy policy: [privacy.html](./privacy.html)
- Terms of use: [terms.html](./terms.html)

All processing happens in your browser. Files, location, and inputs are never sent to a server.

## License

MIT · [LICENSE](./LICENSE)
