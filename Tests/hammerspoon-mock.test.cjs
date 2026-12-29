// SPDX-License-Identifier: MIT
// Run with Node 20 or later:
//   node --test Tests/hammerspoon-mock.test.cjs
// This uses the real Spoon with an in-memory Hammerspoon mock. It never starts
// osascript or lsappinfo, writes user preferences, or draws on the real Dock.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const base = path.join(__dirname, "../DockDots.spoon2");
const source = fs.readFileSync(path.join(base, "init.js"), "utf8");
const metadata = fs.readFileSync(path.join(base, "spoon.json"), "utf8");

function app(name, bundleID = "test." + name, bundlePath = "/Applications/" + name + ".app") {
    return { name, kind: "standard", bundleID, bundlePath, isRunning: true };
}

function tile(a) {
    return {
        "tile-type": "file-tile",
        "tile-data": {
            "file-data": { _CFURLString: "file://" + encodeURI(a.bundlePath) + "/" },
            "bundle-identifier": a.bundleID,
            "file-label": a.name
        }
    };
}

function screen(edge = "bottom", x = 0, y = 0, w = 1352, h = 878, depth = 62) {
    return {
        fullFrame: { x, y, w, h },
        currentSpace: { type: "desktop" },
        frame: {
            x: x + (edge === "left" ? depth : 0),
            y: y + 25,
            w: w - (edge !== "bottom" ? depth : 0),
            h: h - 25 - (edge === "bottom" ? depth : 0)
        }
    };
}

function setup(t, options = {}) {
    const edge = options.edge || "bottom";
    const pins = options.pins || [app("One"), app("Two")];
    const state = {
        apps: options.apps || [...pins],
        screens: options.screens || [screen(edge)],
        dock: {
            orientation: edge, tilesize: 42,
            "persistent-apps": pins.map(tile),
            "persistent-others": [],
            "show-recents": false,
            ...options.dock
        },
        writes: [], panels: [], tasks: [], timers: [], warnings: [],
        listeners: new Map()
    };

    // Individual callbacks are triggered by the tests. No wall-clock sleeps.
    function timer(seconds, fn, repeat) {
        const item = {
            seconds, repeat, stopped: false,
            stop() { this.stopped = true; },
            fire() {
                if (this.stopped) return;
                if (!repeat) this.stop();
                fn();
            }
        };
        state.timers.push(item);
        return item;
    }

    const events = {
        on(name, fn) {
            assert(!state.listeners.has(name), "duplicate listener " + name);
            state.listeners.set(name, fn);
        },
        off(name, fn) {
            assert.equal(state.listeners.get(name), fn);
            state.listeners.delete(name);
        }
    };

    function createPanel(frame) {
        const panel = {
            frame, shown: false, draws: 0, elements: [],
            clickActivating(v) { this.activate = v; },
            ignoreMouseEvents(v) { this.ignore = v; },
            levelValue(v) { this.level = v; },
            behaviorList(v) { this.behavior = v; },
            setFrame(rect) { this.frame = rect; },
            replaceElements(elements) { this.elements = elements; this.draws++; },
            isShowing() { return this.shown; },
            show() { this.shown = true; },
            hide() { this.shown = false; },
            destroy() { this.destroyed = true; this.shown = false; }
        };
        state.panels.push(panel);
        return panel;
    }

    function createTask(executable, args, done, env, output) {
        const task = {
            executable, args, done, output, started: false, finished: false,
            start() { this.started = true; return this; },
            terminate() { this.terminated = true; },
            terminateProcessGroup() { this.terminated = true; },
            emit(text) { output("stdout", text); },
            finish(text) {
                if (text) this.emit(text);
                this.finished = true;
                done(0, "exit", "");
            }
        };
        state.tasks.push(task);
        return task;
    }

    const hs = {
        appinfo: { configDir: "/config" },
        fs: {
            homeDirectory: () => "/home",
            exists: () => options.preferences != null,
            read: p => p.endsWith("spoon.json") ? metadata : options.preferences,
            write(p, value) {
                if (options.writeFail) return false;
                state.writes.push(JSON.parse(value));
                return true;
            },
            pathToAbsolute: options.realpath || (p => p)
        },
        application: { ...events, runningApplications: () => state.apps },
        screen: { ...events, all: () => state.screens },
        plist: { fromFile: () => state.dock },
        canvas: { create: createPanel },
        menubar: {
            create() {
                state.menu = {
                    setMenu(fn) { this.items = fn; },
                    setTooltip() {},
                    destroy() { this.destroyed = true; }
                };
                return state.menu;
            }
        },
        timer: {
            doAfter: (n, fn) => timer(n, fn, false),
            doEvery: (n, fn) => timer(n, fn, true)
        },
        task: { create: createTask }
    };

    const ctx = {
        module: { exports: {} }, __dirname: base, hs,
        console: { warn: m => state.warnings.push(m) }
    };
    vm.runInNewContext(source, ctx, { filename: path.join(base, "init.js") });
    state.spoon = ctx.module.exports;
    state.spoon.start();
    t.after(() => state.spoon.stop());

    state.click = (title, child) => {
        let row = state.menu.items().find(item => item.title === title);
        assert(row, "missing menu item " + title);
        if (child) row = row.menu.find(item => item.title === child);
        assert(row && row.fn, "missing action " + (child || title));
        row.fn();
    };
    state.panel = () => state.panels.find(p => !p.destroyed && p.elements[0]?.action === "strokeAndFill");
    state.dots = () => {
        const p = state.panel();
        if (!p || !p.shown) return [];
        return Array.from(p.elements, e => [p.frame.x + e.center.x, p.frame.y + e.center.y]);
    };
    state.fire = seconds => {
        for (const t of [...state.timers]) if (t.seconds === seconds) t.fire();
    };
    state.refresh = () => state.fire(0.65);
    state.watcher = () => state.tasks.filter(t => t.executable === "/usr/bin/osascript").at(-1);
    state.listings = () => state.tasks.filter(t => t.executable === "/bin/sh");
    return state;
}

for (const edge of ["left", "right", "bottom"]) {
    test(edge + " Dock shows Finder and open pins, with click-through enabled", t => {
        const x = setup(t, { edge });
        const axis = edge === "bottom" ? 0 : 1;
        const depth = { left: 11, right: 1341, bottom: 867 }[edge];
        assert.equal(x.dots().length, 3);
        assert.equal(x.panel().ignore, true);
        assert.equal(x.panel().activate, false);
        assert.equal(x.dots()[0][1 - axis], depth);
        assert.equal(x.dots()[1][axis] - x.dots()[0][axis], 44);
        // A closed pinned app still occupies one slot.
        x.apps.shift();
        x.refresh();
        assert.equal(x.dots().length, 2);
        assert.equal(x.dots()[1][axis] - x.dots()[0][axis], 88);
    });
}

test("start and stop can be repeated and stale watcher output is ignored", t => {
    const x = setup(t);
    x.spoon.start();
    assert.equal(x.tasks.length, 2);
    const old = x.watcher(), menu = x.menu;
    x.spoon.stop();
    x.spoon.stop();
    assert(old.terminated && menu.destroyed);
    assert.equal(x.dots().length, 0);
    assert(x.timers.every(t => t.stopped));
    assert.equal(x.listeners.size, 0);
    x.spoon.start();
    old.emit("hidden\n");
    assert.equal(x.dots().length, 3);
});

test("pause, resume and skip unchanged redraws", t => {
    const x = setup(t);
    x.refresh();
    assert.equal(x.panel().draws, 1);
    x.click("Pause dots");
    x.refresh();
    assert.equal(x.dots().length, 0);
    x.click("Resume dots");
    assert.equal(x.dots().length, 3);
});

test("preferences, row spacing and reset", t => {
    const x = setup(t);
    x.click("Cyan");
    x.click("Dot size", "7 pt");
    x.click("Alignment", "1 pt up");
    x.click("Adjust rows", "Wider by 1 pt");
    assert.deepEqual(x.writes.at(-1), { colour: "Cyan", size: 7, offset: -1, vertical: 0, pitch: 45 });
    x.click("Reset appearance");
    assert.equal(x.panel().elements[0].radius, 2.5);
    assert.equal(x.writes.at(-1).pitch, null);
});

test("invalid JSON is left untouched", t => {
    const x = setup(t, { preferences: "invalid" });
    x.click("Cyan");
    assert.equal(x.writes.length, 0);
    assert(x.menu.items().some(i => i.title.includes("session only")));
});

test("normal full-screen messages and Space changes hide and restore the dots", t => {
    const x = setup(t);
    x.watcher().emit("hidden\n");
    x.refresh();
    assert.equal(x.dots().length, 0);
    x.watcher().emit("shown\n");
    assert.equal(x.dots().length, 3);
    x.screens[0].currentSpace = { type: "fullscreen" };
    x.refresh();
    assert.equal(x.dots().length, 0);
    x.screens[0].currentSpace = { type: "desktop" };
    x.refresh();
    assert.equal(x.dots().length, 3);
});

const exited = '  bundle path="/Applications/One.app"\n  type="Foreground" (exited-with-subordinates)\n\nend\n';

test("a helper keeps the app dot, reopening does not duplicate it, then it clears", t => {
    const x = setup(t, { apps: [app("Two")] });
    const listing = x.listings()[0];
    listing.emit(exited.slice(0, 17));
    listing.finish(exited.slice(17));
    assert.equal(x.dots().length, 3);
    x.apps.push(app("One"));
    x.refresh();
    assert.equal(x.dots().length, 3);
    x.apps.pop();
    x.fire(5);
    x.listings().at(-1).finish("\nend\n");
    assert.equal(x.dots().length, 2);
});

test("no screen reserves space for the Dock", t => {
    const x = setup(t, { screens: [screen("bottom", 0, 0, 1352, 878, 0)] });
    assert.equal(x.dots().length, 0);
    assert.equal(x.menu.items()[1].title, "Waiting for a visible Dock");
});

test("the single eligible display can have a negative origin", t => {
    const x = setup(t, {
        screens: [screen("bottom", 0, 0, 1352, 878, 0), screen("bottom", -1680, -150, 1680, 1050)]
    });
    assert.equal(x.dots().length, 3);
    assert(x.dots().every(([a, b]) => a < 0 && b === 889));
});

test("only open recent apps have dots", t => {
    const x = setup(t);
    x.dock["show-recents"] = true;
    x.dock["recent-apps"] = [tile(app("Closed")), tile(app("New"))];
    x.apps.push(app("New"));
    x.refresh();
    assert.equal(x.dots().length, 4);
});

test("a half spacer moves the next pin by half a row", t => {
    const x = setup(t);
    x.dock["persistent-apps"].splice(1, 0, { "tile-type": "small-spacer-tile" });
    x.refresh();
    assert.equal(x.dots()[2][0] - x.dots()[1][0], 66);
});

test("a hidden and shown message delivered together leaves the Dock visible", t => {
    const x = setup(t);
    x.watcher().emit("hidden\nshown\n");
    assert.equal(x.dots().length, 3);
});

test("two installations with the same bundle ID on a case-insensitive volume", t => {
    const first = app("Browser"), second = app("Browser", first.bundleID, "/Volumes/Dev/Browser.app");
    const running = app("Browser", first.bundleID, "/volumes/dev/browser.app");
    const paths = new Set([first, second].map(a => a.bundlePath.toLowerCase()));
    const x = setup(t, {
        pins: [first, second], apps: [running],
        realpath: name => paths.has(name.toLowerCase()) ? name : null
    });
    assert.equal(x.dots().length, 2);
    assert.equal(x.dots()[1][0] - x.dots()[0][0], 2 * 44,
        "the dot belongs beside the second pin, despite the different case");
});

// Regression cases for problems found in 1.1.3.
test("a slow but successful helper lookup eventually affects the dots", t => {
    const x = setup(t, { apps: [app("Two")] });
    assert.equal(x.dots().length, 2);
    // The lookup takes six seconds. A new five-second tick occurs before
    // each result. Complete the oldest pending request after that tick.
    for (let i = 0; i < 4 && x.dots().length === 2; i++) {
        const pending = x.listings().find(q => !q.finished && !q.terminated);
        x.fire(5);
        if (pending) pending.finish(exited);
        x.refresh();
    }
    assert.equal(x.dots().length, 3, "an app with a surviving helper should have its dot");
});

test("a shown line split between stdout callbacks restores the dots", t => {
    const x = setup(t);
    x.watcher().emit("hidden\n");
    assert.equal(x.dots().length, 0);
    x.watcher().emit("sho");
    x.watcher().emit("wn\n");
    x.refresh();
    assert.equal(x.dots().length, 3, "the visible Dock must recover without another transition");
});

test("two installations with the same bundle ID on a case-sensitive volume", t => {
    const pin = app("Browser"), running = app("Browser", pin.bundleID, "/Volumes/Dev/Browser.app");
    const paths = new Set([pin.bundlePath, running.bundlePath]);
    const x = setup(t, {
        pins: [pin, app("Closed")], apps: [running],
        realpath: name => paths.has(name) ? name : null
    });
    // Finder, closed pinned Browser, another closed pin, running unpinned Browser.
    assert.equal(x.dots()[1][0] - x.dots()[0][0], 3 * 44,
        "the dot belongs in the unpinned slot, three rows after Finder");
});

test("only one helper lookup runs at a time, with at most one queued", t => {
    const x = setup(t);
    x.fire(5);
    x.fire(5);
    assert.equal(x.listings().length, 1);
    x.listings()[0].finish("\nend\n");
    assert.equal(x.listings().length, 2);
    x.listings()[1].finish("\nend\n");
    assert.equal(x.listings().length, 2);
});

test("a stuck helper lookup is stopped, its late output is ignored and the next one works", t => {
    const x = setup(t, { apps: [app("Two")] });
    const stuck = x.listings()[0];
    x.fire(10);
    assert(stuck.terminated);
    assert.equal(x.listings().length, 1);
    x.fire(5);
    assert.equal(x.listings().length, 2);
    stuck.finish(exited);
    assert.equal(x.dots().length, 2);
    x.fire(5);
    assert.equal(x.listings().length, 2, "a late exit must not release the new lookup");
    x.listings()[1].finish(exited);
    assert.equal(x.dots().length, 3);
});

test("helper lookups stop while paused and run again on resume", t => {
    const x = setup(t);
    x.listings()[0].finish("\nend\n");
    x.click("Pause dots");
    x.fire(5);
    assert.equal(x.listings().length, 1);
    x.click("Resume dots");
    assert.equal(x.listings().length, 2);
});

test("stopping ends a helper lookup in progress", t => {
    const x = setup(t);
    x.spoon.stop();
    assert(x.listings()[0].terminated);
});

// An auto-hidden Dock reserves no space.
function autoHidden(t, edge = "bottom", dock = {}, screens = [screen(edge, 0, 0, 1352, 878, 0)]) {
    return setup(t, { edge, screens, dock: { autohide: true, ...dock } });
}
const status = x => x.menu.items()[1].title;

for (const edge of ["left", "right", "bottom"]) {
    test(`an auto-hidden ${edge} Dock has the same dots as a visible one`, t => {
        const visible = setup(t, { edge }), x = autoHidden(t, edge);
        assert.equal(x.dots().length, 0, "no dots before the helper reports");
        x.watcher().emit("shown\n");
        assert.equal(x.dots().length, 0, "the Dock is still sliding in");
        x.fire(0.2);
        assert.deepEqual(x.dots(), visible.dots());
        x.watcher().emit("hidden\n");
        assert.equal(x.dots().length, 0, "the dots hide without a delay");
        assert.equal(status(x), "Dock is hidden");
    });
}

test("an auto-hidden Dock that hides again before the delay ends shows no dots", t => {
    const x = autoHidden(t);
    x.watcher().emit("shown\n");
    x.refresh();
    x.watcher().emit("hidden\n");
    x.fire(0.2);
    assert.equal(x.dots().length, 0);
});

test("dots hide as the pointer leaves the Dock and return at once if it stays", t => {
    const x = autoHidden(t);
    x.watcher().emit("shown\n");
    x.fire(0.2);
    x.watcher().emit("leaving\n");
    assert.equal(x.dots().length, 0);
    assert.equal(status(x), "Dock is hidden");
    x.watcher().emit("shown\n");
    assert.equal(x.dots().length, 3);
});

test("dots appear at once when the auto-hide animation is off", t => {
    const x = autoHidden(t, "bottom", { "autohide-time-modifier": 0 });
    x.watcher().emit("shown\n");
    assert.equal(x.dots().length, 3);
});

test("auto-hide works without a saved Dock size", t => {
    const x = autoHidden(t, "bottom", { tilesize: undefined });
    x.watcher().emit("shown\n");
    x.fire(0.2);
    assert.equal(x.dots()[1][0] - x.dots()[0][0], 50);
});

test("turning auto-hide on and off is noticed", t => {
    const x = setup(t), visible = x.screens;
    x.watcher().emit("shown\n");
    x.dock.autohide = true;
    x.screens = [screen("bottom", 0, 0, 1352, 878, 0)];
    x.watcher().emit("hidden\n");
    assert.equal(status(x), "Dock is hidden");
    x.dock.autohide = false;
    x.screens = visible;
    x.watcher().emit("shown\n");
    x.fire(0.2);
    assert.equal(x.dots().length, 3);
});

test("auto-hidden Docks keep the dots hidden in full screen, with several displays and if the helper fails", t => {
    const x = autoHidden(t);
    x.watcher().emit("shown\n");
    x.fire(0.2);
    x.screens[0].currentSpace = { type: "fullscreen" };
    x.refresh();
    assert.equal(status(x), "Hidden in full screen");
    x.screens[0].currentSpace = { type: "desktop" };
    x.screens.push(screen("bottom", 1352, 0, 1352, 878, 0));
    x.refresh();
    assert.equal(x.dots().length, 0);
    assert.equal(status(x), "Auto-hide needs a single display");
    x.screens.pop();
    x.refresh();
    assert.equal(x.dots().length, 3);
    x.watcher().done(1, "exit", "");
    assert.equal(x.dots().length, 0);
});

test("moving the Dock is noticed before the saved file changes", t => {
    const x = setup(t, { edge: "left" });
    x.screens = [screen("bottom")];
    x.watcher().emit('shown {"orientation":"bottom","autohide":false,"tilesize":62}\n');
    assert.equal(x.dock.orientation, "left");
    assert(x.dots().every(dot => dot[1] === 867));
    assert.equal(x.dots()[1][0] - x.dots()[0][0], 64);
    x.watcher().emit('hidden {"orientation":"bottom","autohide":true}\n');
    assert.equal(status(x), "Dock is hidden");
});

test("stopping cancels the auto-hide delay", t => {
    const x = autoHidden(t);
    x.watcher().emit("shown\n");
    x.spoon.stop();
    assert(x.timers.every(t => t.stopped));
});

// Runs the real helper script with a simulated clock, pointer and window list.
// pointer gives the distance from the Dock's edge at a time in milliseconds.
function helper(t, { pointer = () => 400, shown = () => false, menu = () => false, until = 10000, ...dock }) {
    const settings = { orientation: "bottom", autohide: true, tilesize: 41, ...dock };
    const script = setup(t).watcher().args.at(-1);
    const checks = [], states = [];
    let now = 0;
    const $ = text => ({ dataUsingEncoding: () => text });
    Object.assign($, {
        getppid: () => 1,
        kill: () => now < until ? 0 : -1,
        NSFileHandle: { fileHandleWithStandardOutput: { writeData: s => states.push([now, s.split(" ")[0]]) } },
        NSRunningApplication: { runningApplicationsWithBundleIdentifier: () =>
            ({ count: 1, objectAtIndex: () => ({ processIdentifier: 7 }) }) },
        NSUserDefaults: { alloc: { initWithSuiteName: () => ({
            boolForKey: k => Boolean(settings[k]),
            doubleForKey: k => settings[k] || 0,
            stringForKey: k => ({ js: settings[k] })
        }) } },
        CGMainDisplayID: () => 1,
        CGDisplayBounds: () => ({ size: { width: 1352, height: 878 } }),
        CGWindowListCopyWindowInfo() {
            checks.push(now);
            const list = [{ kCGWindowOwnerPID: 1, kCGWindowOwnerName: "Other", kCGWindowLayer: 0 }];
            if (shown(now)) list.push({ kCGWindowOwnerPID: 7, kCGWindowOwnerName: "Dock", kCGWindowLayer: 20 });
            if (menu(now)) list.push({ kCGWindowOwnerPID: 8, kCGWindowOwnerName: "DockHelper", kCGWindowLayer: 101 });
            return list;
        },
        NSEvent: { get mouseLocation() {
            const d = pointer(now), edge = settings.orientation;
            return { x: edge === "left" ? d : edge === "right" ? 1352 - d : 600, y: edge === "bottom" ? d : 400 };
        } },
        NSThread: { sleepForTimeInterval(seconds) { now += seconds * 1000; } }
    });
    vm.runInNewContext(script + ";run()", {
        $, ObjC: { import() {}, deepUnwrap: v => v, castRefToObject: v => v }, Date: { now: () => now }
    });
    return { checks, states };
}

test("the helper lists windows often only while the Dock is showing or the pointer is near", t => {
    const perSecond = options => helper(t, options).checks.length / 10;
    assert.equal(perSecond({}), 2, "hidden, pointer away");
    assert.equal(perSecond({ pointer: () => 30 }), 20, "hidden, pointer near");
    assert.equal(perSecond({ shown: () => true }), 20, "showing");
    assert.equal(perSecond({ shown: () => true, autohide: false }), 2, "auto-hide off");
});

test("the helper notices the pointer within 50 ms and a Dock shown from the keyboard within 500 ms", t => {
    for (let at = 5000; at < 5500; at += 70) {
        const near = helper(t, { pointer: now => now >= at ? 0 : 400 });
        assert(near.checks.find(c => c >= at) - at <= 50);
        const keyboard = helper(t, { shown: now => now >= at });
        assert(keyboard.states.find(s => s[1] === "shown")[0] - at <= 500);
    }
});

test("the helper reports the pointer leaving, unless a Dock menu is open", t => {
    const options = { pointer: now => now < 2000 ? 30 : 400, shown: now => now < 6000 };
    assert.deepEqual(helper(t, options).states,
        [[0, "shown"], [2000, "leaving"], [3000, "shown"], [6000, "hidden"]]);
    assert.deepEqual(helper(t, { ...options, menu: now => now > 1000 && now < 5500 }).states,
        [[0, "shown"], [5500, "leaving"], [6000, "hidden"]]);
});

// Distances at which a real Dock was still showing and had started to hide.
for (const [name, dock, stays, hides] of [
    ["41 pt icons", { tilesize: 41 }, 64.8, 65.2],
    ["40 pt icons magnified to 61 pt", { tilesize: 40, magnification: true, largesize: 61 }, 79.2, 80.2]
]) {
    test(`the helper matches the measured hiding edge with ${name}`, t => {
        for (const orientation of ["left", "right", "bottom"]) {
            const left = distance => helper(t, {
                ...dock, orientation, shown: () => true, pointer: now => now < 2000 ? 30 : distance
            }).states.some(s => s[1] === "leaving");
            assert.equal(left(stays), false, orientation);
            assert.equal(left(hides), true, orientation);
        }
    });
}

// Icon centres measured from screenshots of a left Dock on one 1352 x 878 pt
// display, in points from the top. null marks an icon that wasn't measured.
const pinned = Array.from({ length: 10 }, (_, i) => app("Pin" + i));
const openPins = [0, 1, 2, 8, 9].map(i => pinned[i]);
const unpinned = n => Array.from({ length: n }, (_, i) => app("Extra" + i));
const px = values => values.map(y => y === null ? null : y / 2); // Two pixels per point

function leftDock(t, apps, depth, tilesize = 41) {
    const x = setup(t, { edge: "left", pins: pinned, apps, screens: [{
        fullFrame: { x: 0, y: 0, w: 1352, h: 878 }, currentSpace: { type: "desktop" },
        frame: { x: depth, y: 29, w: 1352 - depth, h: 849 }
    }] });
    x.dock.tilesize = tilesize;
    x.refresh();
    return x;
}

function assertCentres(x, expected) {
    const got = x.dots().map(dot => dot[1]);
    assert.equal(got.length, expected.length);
    expected.forEach((y, i) => assert(y === null || Math.abs(got[i] - y) <= 1.5,
        `dot ${i + 1} is at ${got[i]} pt, measured ${y} pt`));
}

for (const [icons, depth, expected] of [
    [16, 61, [87, 173, 259, 345, null, 947, 1032.5, 1119, 1205, 1292.5, 1376.5].map(y => y === null ? null : 56 + y / 2)],
    [17, 62, px([172, 256, 340, 424, null, 1014, 1098, 1182, 1266, null, 1436, null])],
    [18, 59, [54, 134, 214, 296, 776, 858, 938, 1018, 1098, 1178, 1259, 1338, 1420].map(y => 56 + y / 2)],
    [21, 62, px([151, 221, 293, 363, null, 855, 927, 997, 1067, null, 1207, null, 1349, 1419, 1489, 1563])]
]) {
    test(`dots match a measured left Dock with ${icons} icons`, t => {
        assertCentres(leftDock(t, [...openPins, ...unpinned(icons - 11)], depth), expected);
    });
}

for (const [tilesize, eleventh, last] of [[30, 519.9, 662.9], [42, 543.9, 739.9], [72, 546.8, 749.8]]) {
    test(`dots match a measured left Dock with recent apps at size ${tilesize}`, t => {
        const extras = unpinned(4);
        const x = leftDock(t, [...pinned, ...extras], 62, tilesize);
        x.dock["show-recents"] = true;
        x.dock["recent-apps"] = extras.slice(1).map(tile);
        x.refresh();
        assertCentres(x, Array.from({ length: 15 }, (_, i) => i === 10 ? eleventh : i === 14 ? last : null));
    });
}

test("dots match a measured left Dock when a quit app stays in it", t => {
    const x = leftDock(t, [0, 1, 8, 9].map(i => pinned[i]).concat(unpinned(1)), 61);
    x.listings().at(-1).finish(exited);
    assertCentres(x, px([330, 416, 502, 1104, 1190, 1276, 1362]));
});
