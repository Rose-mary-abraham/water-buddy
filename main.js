// Water Buddy — main process
// Tray-resident reminder engine + frameless avatar popup + settings window.

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------
const DATA_FILE = () => path.join(app.getPath("userData"), "waterbuddy.json");

const DEFAULTS = {
  settings: {
    intervalMinutes: 60,        // main reminder interval
    snoozeOptions: [5, 10, 15], // quick-pick snooze durations
    dailyGoal: 8,               // glasses per day
    activeStart: "08:00",       // quiet outside this window
    activeEnd: "22:00",
    launchAtStartup: false,
    avatar: "girl-1"            // future: "custom" + image path
  },
  state: {
    date: todayStr(),
    drinks: 0,
    goalCelebrated: false
  }
};

let db = null;

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function loadDb() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE(), "utf8"));
    db = {
      settings: { ...DEFAULTS.settings, ...(raw.settings || {}) },
      state: { ...DEFAULTS.state, ...(raw.state || {}) }
    };
  } catch {
    db = JSON.parse(JSON.stringify(DEFAULTS));
  }
}

function saveDb() {
  try {
    fs.writeFileSync(DATA_FILE(), JSON.stringify(db, null, 2));
  } catch (err) {
    console.error("Failed to save data:", err);
  }
}

// ---------------------------------------------------------------------------
// Autostart (cross-platform)
// ---------------------------------------------------------------------------
// setLoginItemSettings works on Windows/macOS. On Linux we write a .desktop
// file into ~/.config/autostart instead.
function applyAutostart(enabled) {
  if (process.platform === "linux") {
    const dir = path.join(os.homedir(), ".config", "autostart");
    const file = path.join(dir, "water-buddy.desktop");
    try {
      if (enabled) {
        fs.mkdirSync(dir, { recursive: true });
        const execPath = process.env.APPIMAGE || process.execPath;
        fs.writeFileSync(
          file,
          [
            "[Desktop Entry]",
            "Type=Application",
            "Name=Water Buddy",
            `Exec="${execPath}"`,
            "Comment=Water drinking reminders",
            "X-GNOME-Autostart-enabled=true",
            ""
          ].join("\n")
        );
      } else {
        fs.rmSync(file, { force: true });
      }
    } catch (err) {
      console.error("Failed to update Linux autostart entry:", err);
    }
  } else {
    app.setLoginItemSettings({ openAtLogin: !!enabled });
  }
}

// ---------------------------------------------------------------------------
// Timer engine
// ---------------------------------------------------------------------------
let nextReminderAt = null; // timestamp (ms)
let pausedUntil = null;    // timestamp (ms), Infinity for "until I resume", or null
let tickHandle = null;

function scheduleNext(minutes) {
  nextReminderAt = Date.now() + minutes * 60 * 1000;
  refreshTray();
}

function minutesOfDay(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function inActiveHours(now = new Date()) {
  const cur = now.getHours() * 60 + now.getMinutes();
  const start = minutesOfDay(db.settings.activeStart);
  const end = minutesOfDay(db.settings.activeEnd);
  if (start === end) return true;            // degenerate: always active
  if (start < end) return cur >= start && cur < end;
  return cur >= start || cur < end;          // window crosses midnight
}

function rolloverIfNewDay() {
  const t = todayStr();
  if (db.state.date !== t) {
    db.state.date = t;
    db.state.drinks = 0;
    db.state.goalCelebrated = false;
    saveDb();
    pushStateToWindows();
    refreshTray();
  }
}

function tick() {
  rolloverIfNewDay();

  if (pausedUntil !== null) {
    if (pausedUntil !== Infinity && Date.now() >= pausedUntil) {
      pausedUntil = null;
      scheduleNext(db.settings.intervalMinutes);
    } else {
      return; // still paused
    }
  }

  if (nextReminderAt !== null && Date.now() >= nextReminderAt) {
    if (!inActiveHours()) {
      // Quiet hours: push the reminder to re-check soon; it will fire once
      // the active window opens again.
      nextReminderAt = Date.now() + 5 * 60 * 1000;
      return;
    }
    nextReminderAt = null; // wait for the user's response (or timeout)
    showReminder();
  }
}

// ---------------------------------------------------------------------------
// Reminder window (frameless avatar popup)
// ---------------------------------------------------------------------------
let reminderWin = null;
let reminderTimeout = null;
const REMINDER_W = 380;
const REMINDER_H = 460;
const AUTO_HIDE_MS = 30 * 1000;

function createReminderWindow() {
  reminderWin = new BrowserWindow({
    width: REMINDER_W,
    height: REMINDER_H,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  reminderWin.loadFile(path.join(__dirname, "renderer", "reminder.html"));
  reminderWin.on("closed", () => (reminderWin = null));
}

function positionReminder() {
  const { workArea } = screen.getPrimaryDisplay();
  const x = workArea.x + workArea.width - REMINDER_W - 16;
  const y = workArea.y + workArea.height - REMINDER_H; // sits on the taskbar edge
  reminderWin.setBounds({ x, y, width: REMINDER_W, height: REMINDER_H });
}

const MESSAGES = [
  "Time for some water!",
  "Hydration check — take a sip!",
  "Your body called. It wants water.",
  "Quick water break? You've earned it.",
  "Glug glug time! Let's drink up.",
  "A glass now beats a headache later."
];

function reminderPayload() {
  const goalHit = db.state.drinks >= db.settings.dailyGoal;
  const message = goalHit
    ? "Goal smashed! One more for bonus points?"
    : MESSAGES[Math.floor(Math.random() * MESSAGES.length)];
  return {
    message,
    drinks: db.state.drinks,
    goal: db.settings.dailyGoal,
    snoozeOptions: db.settings.snoozeOptions,
    celebrate: false
  };
}

function showReminder() {
  if (!reminderWin) createReminderWindow();
  positionReminder();
  reminderWin.webContents.send("reminder:show", reminderPayload());
  reminderWin.showInactive(); // don't steal keyboard focus from the user's work

  clearTimeout(reminderTimeout);
  reminderTimeout = setTimeout(() => {
    // Ignored: treat as a dismiss.
    hideReminder();
    scheduleNext(db.settings.intervalMinutes);
  }, AUTO_HIDE_MS);
}

function hideReminder() {
  clearTimeout(reminderTimeout);
  if (reminderWin && reminderWin.isVisible()) {
    reminderWin.webContents.send("reminder:hide");
    setTimeout(() => reminderWin && reminderWin.hide(), 350); // let exit animation play
  }
}

// ---------------------------------------------------------------------------
// Settings window
// ---------------------------------------------------------------------------
let settingsWin = null;

function openSettings() {
  if (settingsWin) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 480,
    height: 640,
    title: "Water Buddy — Settings",
    resizable: false,
    maximizable: false,
    icon: path.join(__dirname, "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  settingsWin.setMenuBarVisibility(false);
  settingsWin.loadFile(path.join(__dirname, "renderer", "settings.html"));
  settingsWin.on("closed", () => (settingsWin = null));
}

function pushStateToWindows() {
  const payload = {
    settings: db.settings,
    state: db.state,
    paused: pausedUntil !== null,
    pausedUntil: pausedUntil === Infinity ? "manual" : pausedUntil,
    nextReminderAt
  };
  if (settingsWin) settingsWin.webContents.send("state:update", payload);
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------
let tray = null;

function trayIcon() {
  const file = process.platform === "darwin" ? "trayTemplate.png" : "tray.png";
  const img = nativeImage.createFromPath(path.join(__dirname, "assets", file));
  if (process.platform === "darwin") img.setTemplateImage(true);
  return img;
}

function refreshTray() {
  if (!tray) return;
  const { drinks } = db.state;
  const { dailyGoal } = db.settings;
  const status =
    pausedUntil !== null
      ? "paused"
      : nextReminderAt
      ? `next in ~${Math.max(1, Math.round((nextReminderAt - Date.now()) / 60000))} min`
      : "reminder on screen";
  tray.setToolTip(`Water Buddy — ${drinks}/${dailyGoal} glasses (${status})`);
  tray.setContextMenu(buildTrayMenu());
}

function pauseFor(minutes) {
  hideReminder();
  pausedUntil = minutes === Infinity ? Infinity : Date.now() + minutes * 60 * 1000;
  refreshTray();
  pushStateToWindows();
}

function resumeReminders() {
  pausedUntil = null;
  scheduleNext(db.settings.intervalMinutes);
  pushStateToWindows();
}

function logDrink() {
  rolloverIfNewDay();
  db.state.drinks += 1;
  const justHitGoal =
    db.state.drinks >= db.settings.dailyGoal && !db.state.goalCelebrated;
  if (justHitGoal) db.state.goalCelebrated = true;
  saveDb();
  refreshTray();
  pushStateToWindows();
  return justHitGoal;
}

function buildTrayMenu() {
  const paused = pausedUntil !== null;
  return Menu.buildFromTemplate([
    {
      label: `Today: ${db.state.drinks} / ${db.settings.dailyGoal} glasses`,
      enabled: false
    },
    { type: "separator" },
    {
      label: "Log a drink",
      click: () => {
        logDrink();
        if (pausedUntil === null) scheduleNext(db.settings.intervalMinutes);
      }
    },
    { label: "Remind me now", click: () => showReminder() },
    { type: "separator" },
    paused
      ? { label: "Resume reminders", click: resumeReminders }
      : {
          label: "Pause reminders",
          submenu: [
            { label: "For 30 minutes", click: () => pauseFor(30) },
            { label: "For 1 hour", click: () => pauseFor(60) },
            { label: "For 2 hours", click: () => pauseFor(120) },
            { label: "Until I resume", click: () => pauseFor(Infinity) }
          ]
        },
    { type: "separator" },
    { label: "Settings…", click: openSettings },
    { label: "Quit Water Buddy", click: () => app.quit() }
  ]);
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle("app:getData", () => ({
  settings: db.settings,
  state: db.state,
  paused: pausedUntil !== null,
  pausedUntil: pausedUntil === Infinity ? "manual" : pausedUntil,
  nextReminderAt
}));

ipcMain.handle("app:saveSettings", (_e, patch) => {
  db.settings = { ...db.settings, ...patch };
  saveDb();
  applyAutostart(db.settings.launchAtStartup);
  // Re-schedule with the new interval unless paused or a reminder is on screen.
  if (pausedUntil === null && nextReminderAt !== null) {
    scheduleNext(db.settings.intervalMinutes);
  }
  refreshTray();
  pushStateToWindows();
  return db.settings;
});

ipcMain.on("reminder:action", (_e, action) => {
  switch (action.type) {
    case "drank": {
      const celebrate = logDrink();
      if (celebrate && reminderWin) {
        reminderWin.webContents.send("reminder:celebrate", {
          drinks: db.state.drinks,
          goal: db.settings.dailyGoal
        });
        clearTimeout(reminderTimeout);
        reminderTimeout = setTimeout(() => {
          hideReminder();
        }, 3500); // linger on the celebration, then slide away
      } else {
        hideReminder();
      }
      scheduleNext(db.settings.intervalMinutes);
      break;
    }
    case "snooze":
      hideReminder();
      scheduleNext(action.minutes || 10);
      break;
    case "dismiss":
      hideReminder();
      scheduleNext(db.settings.intervalMinutes);
      break;
  }
});

ipcMain.on("app:resume", resumeReminders);
ipcMain.on("app:pause", (_e, minutes) => pauseFor(minutes === "manual" ? Infinity : minutes));

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.whenReady().then(() => {
    loadDb();
    rolloverIfNewDay();

    if (process.platform === "darwin") app.dock.hide(); // tray-only app

    tray = new Tray(trayIcon());
    tray.on("click", () => refreshTray());

    createReminderWindow(); // pre-create hidden, so first popup is instant
    scheduleNext(db.settings.intervalMinutes);
    refreshTray();

    applyAutostart(db.settings.launchAtStartup);

    tickHandle = setInterval(tick, 15 * 1000);
  });

  // Tray app: keep running when all windows are closed.
  app.on("window-all-closed", (e) => {
    // no-op — do not quit
  });

  app.on("before-quit", () => {
    clearInterval(tickHandle);
    saveDb();
  });
}
