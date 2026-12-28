// The installer bundles this entry with the same server used by the CLI.
// No renderer has Node access, a preload bridge or a path to arbitrary URLs.
const { app, BrowserWindow, dialog, Menu, session } = require("electron");
const { join } = require("node:path");
const { randomBytes } = require("node:crypto");
const { startClassroom } = require("../server/classroom.ts");
const { CloudflareQuickTunnel } = require("../server/relay.ts");

const mac = process.platform === "darwin";
const hidden = app.commandLine.hasSwitch("pinboard-headless");
if (hidden && mac) app.setActivationPolicy("prohibited");
const secret = randomBytes(32).toString("hex");
const rooms = new Map();
const teachers = new Map();
const windows = new Set();
let quitting = false;
let practiceStart;

function failure(error) {
  console.error(error);
  if (hidden) app.exit(1);
  else dialog.showErrorBox("PinBoard couldn’t start", "Please check that you can write to your application data folder and try again.");
}

async function start(practice) {
  const room = await startClassroom({
    desktopSecret: secret,
    practice,
    databasePath: join(app.getPath("userData"), practice ? "practice.sqlite" : "library.sqlite"),
    clientDir: join(__dirname, "client"),
    makeRelay: () => new CloudflareQuickTunnel(join(process.resourcesPath, "cloudflared" + (mac ? "" : ".exe"))),
  });
  rooms.set(practice, room);
  return room;
}

function studio(practice) {
  const existing = teachers.get(practice);
  if (existing && !existing.isDestroyed()) {
    if (!hidden) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
    }
    return;
  }
  const room = rooms.get(practice);
  if (room) {
    const win = openWindow(room, room.teacherOrigin + "/", "studio");
    teachers.set(practice, win);
    win.on("closed", () => teachers.delete(practice));
  } else if (practice) {
    practiceStart ??= start(true).finally(() => { practiceStart = undefined; });
    practiceStart.then(() => studio(true)).catch(failure);
  }
}

function openWindow(room, url, kind) {
  const student = kind === "student";
  const origin = student ? room.participantOrigin : room.teacherOrigin;
  const win = new BrowserWindow({
    width: student ? 435 : 1216,
    height: student ? 810 : 850,
    minWidth: student ? 320 : 640,
    minHeight: 480,
    show: false,
    backgroundColor: "#fcfbf8",
    autoHideMenuBar: !mac,
    webPreferences: {
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, spellcheck: false,
      partition: student ? "pinboard-students" : "pinboard-studio",
    },
  });
  windows.add(win);
  win.on("closed", () => windows.delete(win));
  const contents = win.webContents;
  const guard = (event, destination) => {
    if (new URL(destination).origin !== origin) event.preventDefault();
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  contents.setWindowOpenHandler(({ url: destination }) => {
    if (!student) {
      const target = new URL(destination);
      if (target.origin === room.teacherOrigin && /^\/board\/[a-f0-9-]+$/.test(target.pathname)) {
        openWindow(room, target.href, "board");
      } else if (target.href === room.teacherOrigin + "/practice") {
        studio(true);
      } else if (room === rooms.get(true) && target.origin === room.participantOrigin && /^\/join\/[\w-]{32}$/.test(target.pathname)) {
        openWindow(room, target.href, "student");
      }
    }
    return { action: "deny" };
  });
  win.once("ready-to-show", () => { if (!hidden) win.show(); });
  win.loadURL(url).catch(error => { if (!win.isDestroyed()) failure(error); });
  return win;
}

function setupSession(partition, teacher) {
  const profile = session.fromPartition(partition);
  profile.setPermissionCheckHandler(() => false);
  profile.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  profile.on("will-download", event => event.preventDefault());
  profile.webRequest.onBeforeSendHeaders((details, respond) => {
    const origin = new URL(details.url).origin;
    const allowed = [...rooms.values()].some(room =>
      origin === (teacher ? room.teacherOrigin : room.participantOrigin));
    if (!allowed) return respond({ cancel: true });
    if (teacher) details.requestHeaders["X-PinBoard-Desktop"] = secret;
    respond({ requestHeaders: details.requestHeaders });
  });
}

async function ready() {
  setupSession("pinboard-studio", true);
  setupSession("pinboard-students", false);
  await start(false);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: "appMenu" }] : []),
    { label: "File", submenu: [
      { label: "Teacher Studio", accelerator: "CommandOrControl+1", click: () => studio(false) },
      { label: "Practice library", accelerator: "CommandOrControl+2", click: () => studio(true) },
      { type: "separator" }, { role: "close" }, ...(!mac ? [{ role: "quit" }] : []),
    ] },
    { role: "editMenu" },
    { label: "View", submenu: [
      { role: "reload" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" },
    ] },
    { role: "windowMenu" },
  ]));
  studio(false);
  app.on("activate", () => studio(false));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => studio(false));
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", event => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    Promise.allSettled([...rooms.values()].map(room => room.stop())).then(() => app.exit(0));
  });
  app.whenReady().then(ready).catch(error => { failure(error); app.quit(); });
}
