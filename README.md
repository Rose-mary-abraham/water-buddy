# Water Buddy 💧

A friendly desktop water-drinking reminder. Instead of a boring notification, a cartoon avatar slides up from the bottom-right of your screen, waves, and asks you to drink — with **I drank!**, **Snooze (5/10/15m)**, and **Dismiss** buttons.

## Run it (dev mode)

```bash
npm install
npm start
```

## Install it for daily use (recommended)

Build a real installer for your OS, then install it like any normal app — this also makes the **Launch at startup** toggle fully reliable:

```bash
npm install
npm run dist          # builds for your current OS
```

Then look in the `dist/` folder:

- **Windows** — run the `Water Buddy Setup 1.0.0.exe` one-click installer.
- **macOS** — open the `.dmg` and drag Water Buddy to Applications. (Unsigned build: right-click → Open the first time to get past Gatekeeper.)
- **Linux** — use the `.AppImage` (make it executable and run) or install the `.deb`. The startup toggle writes an autostart entry to `~/.config/autostart` automatically.

You can also target a specific platform with `npm run dist:win`, `dist:mac`, or `dist:linux` (cross-building generally works best from that same OS).

Once installed, enable **Settings → Launch at startup** and Water Buddy will be there every time you log in — no manual starting needed.

Water Buddy lives in your **system tray / menu bar** (look for the blue droplet). There's no dock/taskbar window — everything happens from the tray and the avatar popup.

## Features

- **Avatar reminders** — a cartoon girl pops up at a configurable interval (default: every 60 min) with a speech bubble and action buttons. Auto-hides after 30 s if ignored (counts as dismiss).
- **Snooze** — quick-pick 5/10/15 minute delays (durations configurable in Settings).
- **Daily goal counter** — default 8 glasses; droplet progress in the popup, bar in Settings, count in the tray tooltip. Confetti celebration when you hit the goal. Resets at midnight.
- **Active hours** — quiet outside 8:00–22:00 by default (configurable, supports windows that cross midnight).
- **Pause mode** — tray menu: pause 30 min / 1 h / 2 h / until resumed.
- **Tray menu** — log a drink, remind me now, pause/resume, settings, quit.
- **Launch at startup** — toggle in Settings.
- Settings and daily progress persist to a JSON file in your user-data folder.

## Project layout

```
main.js                  Main process: tray, timer engine, windows, persistence
preload.js               Safe IPC bridge (contextIsolation on)
renderer/reminder.html   Frameless transparent avatar popup (SVG avatar + CTAs)
renderer/settings.html   Settings & daily progress window
assets/                  Tray and app icons
```

## Customizing the avatar (future)

The avatar is an inline SVG in `renderer/reminder.html` and the settings store already carries an `avatar` field — swapping in a personalized avatar (your own image, different characters) is a planned v2 feature and only touches the popup renderer.
