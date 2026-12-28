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
            "show-recents": false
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
    const pin = app("Browser"), running = app("Browser", pin.bundleID, "/Volumes/Dev/Browser.app");
    const x = setup(t, { pins: [pin, app("Closed")], apps: [running] });
    assert.equal(x.dots()[1][0] - x.dots()[0][0], 3 * 44);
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
