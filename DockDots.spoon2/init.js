// SPDX-License-Identifier: MIT
// DockDots for Hammerspoon 2 on macOS 27.
// Add this to your own init.js and choose Reload Config:
//   hs.spoons.use("DockDots", { source: "similegian/DockDots", start: true })
// Then use the ● menu to adjust the dots.
// DockDots estimates icon positions from the Dock preferences, running apps
// and screen dimensions. It saves settings in DockDots.preferences.json.

const palette = {
    White: "#FFFFFF", Cyan: "#63E6FF", Mint: "#62FFB3",
    Gold: "#FFD65C", Coral: "#FF8275", Lilac: "#CDB3FF"
};
const sizes = [4, 5, 6, 7]; // Display points
const offsets = [-3, -2, -1, 0, 1, 2, 3];
const defaults = { colour: "White", size: 5, offset: 0, vertical: 0, pitch: null }; // null follows the Dock size
const prefs = { ...defaults };
const path = hs.appinfo.configDir + "/DockDots.preferences.json";
let prefsDamaged = false, saveFailed = false, autoPitch = 44;
let paused = false, status = "Starting", panel = null;
let previous = "", pending = [], menu = null, test = null;
let hint = "", testError = "", edge = "bottom";
let dockState = "", showTimer = null; // "shown", "leaving", "hidden" or "" until the helper reports
let live = {}; // Dock settings from the helper, as the saved file can be seconds behind
let autoHide = false, autoDepth = 68, showDelay = 0;
let running = false, ticker = null, watcher = null, retryTimer = null;
let background = [], lister = null, listTicker = null, listTimeout = null, listAgain = false;

module.exports = { start, stop };

let version = ""; // Shown in the menu
try { version = JSON.parse(hs.fs.read(__dirname + "/spoon.json")).version || ""; } catch (_) {}

try {
    if (hs.fs.exists(path)) {
        const saved = JSON.parse(hs.fs.read(path));
        if (Object.keys(palette).includes(saved.colour)) prefs.colour = saved.colour;
        if (sizes.includes(saved.size)) prefs.size = saved.size;
        if (offsets.includes(saved.offset)) prefs.offset = saved.offset;
        if (Number.isFinite(saved.vertical) && Math.abs(saved.vertical) <= 270)
            prefs.vertical = saved.vertical;
        if (Number.isFinite(saved.pitch) && saved.pitch >= 14 && saved.pitch <= 144)
            prefs.pitch = saved.pitch;
    }
} catch (_) { prefsDamaged = true; } // Leave a damaged file untouched

function pitch() { return prefs.pitch === null ? autoPitch : prefs.pitch; }

function choose(change) {
    Object.assign(prefs, change);
    prefs.vertical = Math.max(-270, Math.min(270, prefs.vertical));
    if (prefs.pitch !== null) prefs.pitch = Math.max(14, Math.min(144, prefs.pitch));
    if (!prefsDamaged) {
        try { saveFailed = !hs.fs.write(path, JSON.stringify(prefs) + "\n"); }
        catch (_) { saveFailed = true; }
    }
    refresh();
}

function hide(reason) {
    if (panel && panel.isShowing()) panel.hide();
    previous = "";
    status = reason;
}

// How far the Dock reserves space from its edge of a screen. An auto-hidden
// Dock reserves none, so this gives its estimated depth instead.
function inset(s) {
    if (autoHide) return autoDepth;
    const full = s.fullFrame, free = s.frame;
    if (edge === "left") return free.x - full.x;
    if (edge === "right") return full.x + full.w - free.x - free.w;
    return full.y + full.h - free.y - free.h;
}

// Read the saved Dock layout, and note its edge and auto-hide settings.
function readDock() {
    const saved = hs.plist.fromFile(hs.fs.homeDirectory() + "/Library/Preferences/com.apple.dock.plist");
    const dock = saved && {...saved, ...live};
    // macOS puts the Dock at the bottom until another position is chosen.
    if (dock) edge = ["left", "right"].includes(dock.orientation) ? dock.orientation : "bottom";
    if (dock) {
        autoHide = Boolean(dock.autohide);
        // The Dock is about 20 pt deeper than its icons. Assume 48 pt icons if no size is saved.
        autoDepth = (Number(dock.tilesize) || 48) + 20;
        // Give the Dock time to slide in, unless its animation is turned off.
        showDelay = autoHide && dock["autohide-time-modifier"] !== 0 ? 0.2 : 0;
    }
    return dock;
}

function menuItems() {
    try { readDock(); } catch (_) {} // The edge may have changed while paused
    // Rows run down a side Dock and across a bottom one.
    const across = edge === "bottom";
    const [back, forward] = across ? ["left", "right"] : ["up", "down"];
    const [less, more] = across ? ["up", "down"] : ["left", "right"];
    return [
        { title: "DockDots" + (version ? " · " + version : ""), disabled: true },
        { title: status, disabled: true },
        ...(hint ? [{title: hint, disabled: true}] : []),
        ...(testError ? [{title: testError, disabled: true}] : []),
        { title: "Check Dock again", fn: () => { previous = ""; refresh(); } },
        { title: "Test overlay (4 seconds)", fn: testOverlay },
        { title: "Adjust rows", menu: [
            {title: "Move " + back + " half a row", fn: () => choose({vertical: prefs.vertical - pitch() / 2})},
            {title: "Move " + forward + " half a row", fn: () => choose({vertical: prefs.vertical + pitch() / 2})},
            {title: "Move " + back + " 1 pt", fn: () => choose({vertical: prefs.vertical - 1})},
            {title: "Move " + forward + " 1 pt", fn: () => choose({vertical: prefs.vertical + 1})},
            {title: "-"},
            {title: "Spacing " + Math.round(pitch() * 10) / 10 + " pt" + (prefs.pitch === null ? " (automatic)" : ""), disabled: true},
            {title: "Closer by 1 pt", fn: () => choose({pitch: pitch() - 1})},
            {title: "Wider by 1 pt", fn: () => choose({pitch: pitch() + 1})},
            {title: "Reset rows", fn: () => choose({vertical: 0, pitch: null})}
        ]},
        ...(prefsDamaged ? [{title: "Changes apply to this session only", disabled: true}] : []),
        ...(saveFailed ? [{title: "Last change could not be saved", disabled: true}] : []),
        { title: "-" },
        ...Object.keys(palette).map(colour => ({
            title: colour, checked: prefs.colour === colour, fn: () => choose({colour})
        })),
        { title: "-" },
        { title: "Dot size", menu: sizes.map(size => ({
            title: size + " pt", checked: size === prefs.size, fn: () => choose({size})
        })) },
        { title: "Alignment", menu: offsets.map(offset => ({
            title: offset === 0 ? "Centred" : Math.abs(offset) + " pt " + (offset < 0 ? less : more),
            checked: offset === prefs.offset, fn: () => choose({offset})
        })) },
        { title: "Reset appearance", fn: () => choose(defaults) },
        { title: paused ? "Resume dots" : "Pause dots", fn: () => { paused = !paused; refresh(); checkBackground(); } }
    ];
}

function overlay(frame) {
    const c = hs.canvas.create(frame);
    c.clickActivating(false);
    c.ignoreMouseEvents(true);
    c.levelValue(21); // Just above the Dock (20), below the menu bar and menus
    c.behaviorList(["canJoinAllSpaces", "stationary"]);
    return c;
}

function testOverlay() {
    testError = "";
    try {
        if (test) { test.destroy(); test = null; }
        const screens = hs.screen.all();
        const s = screens.find(d => inset(d) >= 19) || screens[0];
        const f = s.fullFrame;
        const midX = Math.round(f.x + f.w / 2), midY = Math.round(f.y + f.h / 2);
        const sample = overlay(edge === "bottom"
            ? {x: midX - 30, y: f.y + f.h - 125, w: 60, h: 125}
            : {x: edge === "left" ? f.x : f.x + f.w - 125, y: midY - 30, w: 125, h: 60});
        test = sample;
        sample.replaceElements([11, 52, 104].map(d => ({
            type: "circle", action: "fill",
            center: edge === "bottom" ? {x: 30, y: 125 - d} : {x: edge === "left" ? d : 125 - d, y: 30},
            radius: 7, fillColor: {red: 0.05, green: 0.92, blue: 1, alpha: 1}
        })));
        sample.show();
        hs.timer.doAfter(4, () => {
            if (test === sample) { sample.destroy(); test = null; }
        });
    } catch (e) {
        testError = "Overlay test failed · " + String(e.message).slice(0, 65);
    }
}

// Finder and the Bin normally sit outside the list of pinned apps.
// Unpinned running apps follow the pinned apps. When the Dock shows recent
// apps, both share a section after a divider, in the Dock's saved order.
function estimate(dock, screen) {
    // The size may be missing until the user changes it. The Dock then reserves
    // about 20 pt more than its icons, measured on left and bottom Docks at 41-42 pt.
    const tileSize = Number(dock.tilesize) || inset(screen.screen) - 20;
    const active = new Set(); // One entry per process, as each has its own icon
    const clean = value => String(value || "").replace(/\/$/, "");
    const norm = value => clean(value).toLowerCase(); // For comparing only, as a disk may be case-sensitive
    const finder = "com.apple.finder";
    for (const app of hs.application.runningApplications()) {
        if (app.kind !== "standard" || app.isRunning === false) continue;
        const id = norm(app.bundleID), path = norm(app.bundlePath), name = norm(app.name);
        if (id !== finder && (path || id || name)) active.add({id, path, name, bundle: clean(app.bundlePath)});
    }
    // Skip any that have been opened again since the last check.
    for (const bundle of background)
        if (![...active].some(app => app.path === norm(bundle)))
            active.add({id: "", path: norm(bundle), name: "", bundle: clean(bundle)});
    const pins = dock["static-only"] ? [] : dock["persistent-apps"];
    const divider = 0.46; // Height of a Dock divider, in rows
    const tiles = [{ width: 1, open: true }]; // Finder
    const pinned = new Set();
    function tilePath(tile) {
        let url = String((((tile["tile-data"] || {})["file-data"]) || {})._CFURLString || "");
        try { url = decodeURIComponent(url); } catch (_) {}
        return clean(url.replace(/^file:\/\/(localhost)?/i, ""));
    }
    const recents = Array.isArray(dock["recent-apps"]) ? dock["recent-apps"] : [];
    const files = new Set([...pins, ...recents].map(tile => norm(tilePath(tile))));
    // Two versions of an app can share a bundle ID, so a tile whose own file
    // exists only matches that file. Links and translocated copies still count.
    function sameFile(file, path) {
        if (!file || !path || /\/apptranslocation\//i.test(path)) return true;
        const real = hs.fs.pathToAbsolute(file);
        return !real || norm(real) === norm(hs.fs.pathToAbsolute(path) || path);
    }
    function tileInfo(tile) {
        const info = tile["tile-data"] || {};
        const id = norm(info["bundle-identifier"]);
        const saved = tilePath(tile), file = norm(saved), name = norm(info["file-label"]);
        const apps = [...active];
        // Fall back to the ID or name, unless the app has a tile of its own.
        const match = apps.find(app => file && app.path === file) || apps.find(app =>
            !(app.path && files.has(app.path)) &&
            (id ? id === app.id : name && name === app.name) && sameFile(saved, app.bundle));
        return { id, file, match, open: Boolean(match) };
    }
    for (const t of pins) {
        const app = tileInfo(t);
        if (app.id === finder || /\/finder\.app$/.test(app.file)) continue;
        if (app.file || app.id) pinned.add(app.file || app.id);
        tiles.push({width: t["tile-type"] === "small-spacer-tile" ? 0.5 : 1, open:app.open});
        active.delete(app.match);
    }
    // macOS shows recent apps unless this setting has been turned off.
    const showRecents = !dock["static-only"] && Boolean(dock["show-recents"] ?? true);
    const recent = [];
    if (showRecents) {
        for (const t of recents) {
            const app = tileInfo(t);
            if (app.id === finder || pinned.has(app.file || app.id)) continue;
            recent.push({width: 1, open: app.open});
            active.delete(app.match);
        }
    }
    for (const _ of active) recent.push({width: 1, open: true});
    // Closed apps only fill the section up to three. The saved list can lag a
    // few seconds behind the Dock, so drop the oldest extras here.
    while (recent.length > 3 && recent.some(t => !t.open))
        recent.splice(recent.findIndex(t => !t.open), 1);
    if (showRecents && recent.length) tiles.push({width: divider, open: false});
    tiles.push(...recent);
    const extras = dock["persistent-others"] || [];
    const tail = extras.reduce((n,t) => n + (t["tile-type"] === "small-spacer-tile" ? .5 : 1), 0);

    // Positions run from start to end along the Dock's edge. A side Dock is
    // centred in the space below the menu bar. A divider, any folders and the
    // Bin follow the apps, which moves the apps back by half their length. The
    // extra 1 pt was measured on a left Dock at 32 and 44 pt spacing.
    const count = tiles.reduce((n, tile) => n + tile.width, 0);
    // macOS shrinks the icons when the Dock is full, leaving about two rows less
    // 13 pt free. Measured with 15 to 23 icons on a left Dock on one
    // 878 pt high display.
    const fits = (screen.end - screen.start + 13) / (count + tail + 1 + divider + 2);
    autoPitch = Math.min(tileSize >= 16 && tileSize <= 128 ? tileSize + 2 : 44, fits);
    const step = pitch();
    const nudge = edge === "bottom" ? 0 : 1;
    const mid = (screen.start + screen.end) / 2 + nudge - (tail + 1 + divider) * step / 2 + prefs.vertical;
    let position = mid - count * step / 2;
    const centres = [];
    for (const tile of tiles) {
        const centre = position + tile.width * step / 2;
        if (tile.open && centre > screen.start + 3 && centre < screen.end - 3)
            centres.push(Math.round(centre * 2) / 2);
        position += tile.width * step;
    }
    if (!centres.length) return hide("No visible rows · reset row alignment");
    draw(screen, centres);
    hint = "Estimated positions · " + Math.round(step * 10) / 10 + " pt spacing";
}

function draw(display, centres) {
    // The original dots sit 11 pt from the edge of the screen.
    const full = display.screen.fullFrame, depth = Math.min(11, inset(display.screen) / 2);
    const line = prefs.offset + (edge === "left" ? full.x + depth
        : edge === "right" ? full.x + full.w - depth : full.y + full.h - depth);
    const radius = prefs.size / 2;
    const first = Math.floor(centres[0] - radius - 2);
    const length = Math.ceil(centres[centres.length - 1] + radius + 2) - first;
    const across = edge === "bottom";
    const frame = across ? { x: first, y: line - 6, w: length, h: 12 }
        : { x: line - 6, y: first, w: 12, h: length };
    const key = [edge, line, first, length, prefs.colour, prefs.size, ...centres].join("|");
    if (key === previous && panel && panel.isShowing()) return;

    if (!panel) {
        panel = overlay(frame);
    } else {
        panel.setFrame(frame);
    }
    panel.replaceElements(centres.map(c => ({
        type: "circle", action: "strokeAndFill", center: across ? {x: c - first, y: 6} : {x: 6, y: c - first},
        radius, fillColor: palette[prefs.colour], strokeWidth: 0.55, strokeColor: "#10151BB3"
    })));
    panel.show();
    previous = key;
    status = centres.length === 1 ? "1 running app" : centres.length + " running apps";
}

function refresh() {
    if (!running) return;
    hint = "";
    if (paused) return hide("Paused");
    try {
        const dock = readDock();
        // Without the helper, assume that only a Dock without auto-hide is showing.
        if (dockState === "hidden" || dockState === "leaving" || (autoHide && !dockState))
            return hide(autoHide ? "Dock is hidden" : "Hidden in full screen");
        if (!dock || !Array.isArray(dock["persistent-apps"])) {
            return hide("Dock preferences unavailable");
        }
        const all = hs.screen.all();
        // Nothing shows which display an auto-hidden Dock is on.
        if (autoHide && all.length > 1) return hide("Auto-hide needs a single display");
        const screens = all.filter(s => inset(s) >= 19 && inset(s) <= 230).map(s => {
            const full = s.fullFrame, free = s.frame;
            return edge === "bottom" ? {start: full.x, end: full.x + full.w, screen: s}
                : {start: free.y, end: free.y + free.h, screen: s};
        });
        if (!screens.length) return hide("Waiting for a visible Dock");
        const space = screens[0].screen.currentSpace; // null if Spaces are unavailable
        if (space && space.type === "fullscreen") return hide("Hidden in full screen");
        estimate(dock, screens[0]);
    } catch (err) {
        const message = "DockDots error";
        hint = String(err.message).slice(0, 80);
        if (status !== message) console.warn("DockDots — " + err.message);
        hide(message);
    }
}

// The Dock's own window leaves the screen when the Dock auto-hides. It also does
// when players such as VLC go full screen without creating a Space. A small helper
// watches for that every half second. With auto-hide on, it checks 20 times a second
// while the Dock is showing or the pointer is near it, so the dots keep up.
// It reads window owners and layers, which needs no permission.
// The window only leaves after an auto-hidden Dock has slid away, so the helper
// reports "leaving" when the pointer moves off the Dock. If the Dock is still
// there a second later, something else is keeping it open and it's "shown" again.
// It exits after about five minutes to keep its memory use small.
const dockWatcher = String.raw`
    ObjC.import("AppKit"); ObjC.import("CoreGraphics"); ObjC.import("signal"); ObjC.import("unistd");
    function run() {
        const out = $.NSFileHandle.fileHandleWithStandardOutput, parent = $.getppid();
        const docks = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.apple.dock");
        if (!docks.count) throw new Error("Dock is not running");
        const dock = docks.objectAtIndex(0).processIdentifier;
        const settings = $.NSUserDefaults.alloc.initWithSuiteName("com.apple.dock");
        const end = Date.now() + 300000;
        let edge, depth, width;
        function measureDock() {
            const icon = settings.doubleForKey("tilesize") || 48;
            const large = settings.boolForKey("magnification") ? settings.doubleForKey("largesize") : 0;
            // The Dock hides once the pointer is 24 pt past the icon size, or 19 pt past the
            // magnified size if that is further. Measured at 41 pt, and at 40 pt magnified to 61 pt.
            depth = Math.max(icon + 24, large + 19);
            edge = settings.stringForKey("orientation").js || "bottom";
            width = $.CGDisplayBounds($.CGMainDisplayID()).size.width;
        }
        function pointerOnDock() {
            const at = $.NSEvent.mouseLocation;
            return (edge === "left" ? at.x : edge === "right" ? width - at.x : at.y) < depth;
        }
        let last = "", held = false, left = 0;
        while (Date.now() < end && $.getppid() === parent && $.kill(dock, 0) === 0) {
            const autoHide = settings.boolForKey("autohide");
            measureDock();
            const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) || [];
            const shown = !list.length ||
                list.some(w => w.kCGWindowOwnerPID === dock && w.kCGWindowLayer === 20);
            // An open Dock menu, which belongs to DockHelper, also keeps it showing.
            const hold = autoHide && shown && (pointerOnDock() ||
                list.some(w => w.kCGWindowOwnerName === "DockHelper"));
            if (hold || !shown || !autoHide) left = 0;
            else if (held) left = Date.now();
            held = hold;
            const now = !shown ? "hidden" : left && Date.now() - left < 1000 ? "leaving" : "shown";
            const line = now + " " + JSON.stringify({
                orientation: edge, autohide: autoHide,
                tilesize: settings.doubleForKey("tilesize") || undefined
            });
            if (line !== last) out.writeData($(line + "\n").dataUsingEncoding(4));
            last = line;
            // While the Dock is hidden, only follow the pointer until it comes near.
            let naps = autoHide && !shown ? 10 : 1;
            do $.NSThread.sleepForTimeInterval(autoHide ? 0.05 : 0.5);
            while (--naps && !pointerOnDock());
        }
    }`;
function dockChanged(state) {
    if (showTimer) showTimer.stop();
    showTimer = null;
    if (state === "shown" && (dockState === "hidden" || !dockState) && showDelay) {
        showTimer = hs.timer.doAfter(showDelay, () => {
            showTimer = null;
            dockState = state;
            refresh();
        });
        return;
    }
    dockState = state;
    refresh();
}

function watchDock() {
    let task = null, partial = "";
    const retry = failed => {
        if (watcher !== task) return; // Stopped, or replaced by a newer helper
        if (failed) { // The state is unknown if the helper can't run
            live = {};
            dockChanged("");
        }
        retryTimer = hs.timer.doAfter(failed ? 30 : 1, watchDock);
    };
    try {
        task = hs.task.create("/usr/bin/osascript", ["-l", "JavaScript", "-e", dockWatcher],
            code => retry(code !== 0), null, (stream, data) => {
                if (watcher !== task || stream !== "stdout") return;
                const lines = (partial + data).split("\n");
                partial = lines.pop(); // Output can arrive in pieces, so keep an unfinished line
                const [, state, settings] = /^(shown|leaving|hidden)(?: (\{.*\}))?$/.exec(lines.pop()) || [];
                if (!state) return;
                live = settings ? JSON.parse(settings) : {};
                readDock(); // The delay below depends on the settings
                dockChanged(state);
            });
        watcher = task;
        task.start();
    } catch (err) {
        console.warn("DockDots — " + err.message);
        watcher = task;
        retry(true);
    }
}

// The Dock keeps the icon and indicator of an app that has quit while one of
// its helpers still runs, such as VMware Fusion. Hammerspoon no longer lists
// the app, but macOS's lsappinfo tool does, and it needs no permission.
const listBackground = `/usr/bin/lsappinfo list |
    /usr/bin/grep -B 4 'type="Foreground".*(exited-with-subordinates)'; echo; echo end`;
function checkBackground() {
    if (!running || paused) return;
    if (lister) { listAgain = true; return; } // One check at a time
    let task = null, output = "";
    const finish = () => {
        if (lister !== task) return; // Stopped or timed out
        lister = null;
        if (listTimeout) listTimeout.stop();
        listTimeout = null;
        const again = listAgain;
        listAgain = false;
        if (again) checkBackground();
    };
    try {
        task = hs.task.create("/bin/sh", ["-c", listBackground], finish, null, (stream, data) => {
            if (lister !== task || stream !== "stdout") return;
            output += data;
            if (!/^end$/m.test(output)) return;
            background = [...output.matchAll(/^\s*bundle path="(.+)"\s*$/gm)].map(m => m[1]);
            refresh();
        });
        lister = task;
        task.start();
        listTimeout = hs.timer.doAfter(10, () => {
            if (lister !== task) return;
            listAgain = false; // The next regular check tries again
            finish();
            task.terminateProcessGroup(); // The shell and the tools it started
        });
    } catch (err) {
        lister = null;
        listAgain = false;
        console.warn("DockDots — " + err.message);
    }
}

// Follow launches and quits as the Dock rearranges. A slower check also
// catches reordered icons, size changes, display changes and Dock restarts.
function changed() {
    for (const t of pending) t.stop();
    pending = [0.06, 0.18, 0.36, 0.65].map(t => hs.timer.doAfter(t, refresh));
    checkBackground();
    pending.push(hs.timer.doAfter(1, checkBackground)); // In case macOS was slow to update
}

function spaceChanged() { refresh(); changed(); }

function start() {
    if (running) return this;
    running = true;
    paused = false;
    dockState = "";
    live = {};
    hs.application.on("didLaunch", changed);
    hs.application.on("didTerminate", changed);
    try {
        hs.screen.on("spaceChange", spaceChanged);
    } catch (err) { console.warn("DockDots — " + err.message); } // The timer still checks
    ticker = hs.timer.doEvery(0.65, refresh);
    listTicker = hs.timer.doEvery(5, checkBackground); // Helpers quit without an event
    refresh();
    checkBackground();
    watchDock();

    menu = hs.menubar.create(false, "DockDots");
    menu.title = "●";
    menu.setTooltip("DockDots");
    menu.setMenu(menuItems);
    return this;
}

function stop() {
    if (!running) return this;
    running = false;
    hs.application.off("didLaunch", changed);
    hs.application.off("didTerminate", changed);
    try { hs.screen.off("spaceChange", spaceChanged); } catch (_) {}
    for (const t of [ticker, listTicker, listTimeout, retryTimer, showTimer, ...pending]) if (t) t.stop();
    ticker = listTicker = listTimeout = retryTimer = showTimer = null;
    const check = lister;
    lister = null; // Its callbacks now do nothing
    listAgain = false;
    if (check) check.terminateProcessGroup();
    background = [];
    pending = [];
    const helper = watcher;
    watcher = null; // Its callbacks now do nothing
    if (helper) helper.terminate();
    for (const item of [panel, test, menu]) if (item) item.destroy();
    panel = test = menu = null;
    previous = "";
    return this;
}

/*
MIT License

Copyright (c) 2026 Simi Legian

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
