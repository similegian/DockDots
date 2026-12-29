# DockDots

<img src="assets/dockdots-logo.png" alt="DockDots logo: three white dots on a dark tile" width="112" align="right">

**Make your Dock indicators yours.**

**Hammerspoon 2 · macOS 27**

DockDots makes running apps easier to spot on a dark Mac desktop. It draws a bright dot next to each open app, including Finder. The dots sit over the built-in indicators and let clicks pass through to the Dock.

<img src="assets/screenshot.png" width="400" alt="Before and after: the black dots under Finder, Brave and Thunderbird are hard to see on a dark Dock. With DockDots they are bright white. Photos and Firefox are closed and have no dots.">

Use **●** in the menu bar to choose one of six colours, change the dot size or fine-tune the alignment. The default is **white, 5 pt**.

DockDots is a Hammerspoon 2 Spoon, so you can [install it](#installation) by adding one line to your configuration.

## Before you start

DockDots runs inside [Hammerspoon 2](https://www.hammerspoon.org/) (version 2.0.0 or later) on macOS 27. It supports a **Dock on the left, bottom or right** of the screen. With more than one display, dots appear on only one: the first that reserves space for the Dock. If the Dock hides automatically, DockDots works with a single display only.

DockDots has been tested on one 1352 × 878 pt display. On other screen sizes you may need **Adjust rows**, especially when the Dock is full.

**DockDots works without Accessibility permission.** It estimates where icons sit, so you may need to [line up the dots](#line-up-the-dots) for your display.

## Installation

1. Install [Hammerspoon 2](https://github.com/Hammerspoon/Hammerspoon2/releases/latest) and open it once to create your `init.js` file. If you use Homebrew, you can install it with `brew install --cask hammerspoon/tap/hammerspoon2`.
2. In **System Settings → Desktop & Dock**, leave **Show indicators for open applications** on for alignment.
3. In Finder, press **Shift–Command–G** and enter `~/.config/Hammerspoon2/`. If you chose a different folder during setup, use that folder. To find it, run `console.log(hs.appinfo.configDir)` in the Hammerspoon 2 console.
4. Open `init.js` in a plain-text editor, keep your existing code and add this line once.

   ```js
   hs.spoons.use("DockDots", { source: "similegian/DockDots", start: true })
   ```

5. Save `init.js` and choose **Reload Config** from the Hammerspoon 2 menu. The first time, Hammerspoon 2 downloads DockDots from GitHub and tells you when it's ready. Click **●** and look for **DockDots** and its version number at the top. Keep Hammerspoon 2 running while you use DockDots.

**Quick check.** Open an app that was closed. A dot should appear beside its icon. Quit the app with **Command–Q** and the dot should disappear. Closing a window can leave the app running. A few apps, such as VMware Fusion, keep their icon and dot after you quit because a helper is still running.

### Upgrading from DockDots.js

If you installed version 1.0.0, remove `require("./DockDots.js")` from `init.js` and delete `DockDots.js` before following the steps above. Otherwise you'll see two **●** menus. Your colour, size and alignment settings are kept.

### Updating

Run `hs.spoons.update("DockDots")` in the Hammerspoon 2 console, then choose **Reload Config**.

### Starting and stopping from your own code

`hs.spoons.DockDots.stop()` removes the dots and the menu, and `hs.spoons.DockDots.start()` brings them back.

## Customise the dots

Open **●** in the menu bar. The first few lines show the current status and estimated spacing.

<img src="assets/menu.png" width="295" alt="The DockDots menu, with status lines, Adjust rows, six dot colours, Dot size, Alignment, Reset appearance and Pause dots">

| Menu item | What it does |
| --- | --- |
| White, Cyan, Mint, Gold, Coral or Lilac | Changes the colour of all dots. |
| Dot size | Sets the diameter to 4, 5, 6 or 7 pt. |
| Alignment | Moves the dots up to 3 pt towards or away from the edge of the screen. **Centred** restores the default. |
| Adjust rows | Moves all the dots along the Dock, or changes the gap between them. |
| Reset appearance | Restores white, 5 pt dots, centred alignment and the default rows. |
| Pause dots / Resume dots | Hides or shows the overlay. Reloading also resumes it. |

## Line up the dots

Move the pointer away from the Dock so the icons settle. Choose **Cyan** temporarily if it helps you compare the coloured dots with the built-in ones. Check an app near each end of the Dock.

| What you see | What to change |
| --- | --- |
| Every dot is off by the same amount along the Dock | In **Adjust rows**, move the dots half a row towards the icons, then fine-tune in 1 pt steps. |
| The dots are spread wider than the icons | Choose **Adjust rows → Closer by 1 pt**. |
| The dots are closer together than the icons | Choose **Adjust rows → Wider by 1 pt**. |
| The built-in dots peek out to one side | Use **Alignment** to move the coloured dots towards the built-in ones. |

Spacing follows your Dock size until you adjust it. **Adjust rows → Reset rows** restores automatic spacing and clears any movement along the Dock, without changing the colour, size or alignment. If you adjusted the rows, reset them after moving the Dock to another edge.

If you still see both sets of dots, you can turn off **Show indicators for open applications**. With that setting off, you'll only see dots while DockDots is running.

## Troubleshooting

- **No ● in the menu bar.** Check the `hs.spoons.use` line, including `start: true`, and look for errors in the Hammerspoon 2 console. The first install needs an internet connection. Reload the configuration.
- **The menu appears but the dots don't.** Choose **Resume dots** if available, then **Test overlay (4 seconds)**. Three cyan dots should appear near the edge with the Dock. If they appear, drawing works. Check the status at the top of **●** for the next clue.
- **Waiting for a visible Dock.** No display is reserving space for the Dock. If you have just changed the Dock's settings, wait a few seconds, then choose **Check Dock again**.
- **Dock is hidden.** The Dock has hidden automatically. The dots return as it slides into view. If you show the Dock from the keyboard with the pointer elsewhere, the dots may appear up to about 0.7 seconds after it and linger briefly as it hides.
- **Auto-hide needs a single display.** DockDots can't tell which display an auto-hidden Dock is on. Turn off **Automatically hide and show the Dock** to use it with several displays.
- **No visible rows**. Choose **Adjust rows → Reset rows** to bring the dots back into view.
- **Dock preferences unavailable.** DockDots couldn't read the saved Dock layout. Try **Check Dock again** after the Dock settles. If the message persists, check the console for errors.
- **Hidden in full screen.** DockDots hides while an app covers the Dock in full screen, including players such as VLC. The dots return when the Dock does.
- **Last change could not be saved.** Check that the configuration folder is writable. DockDots tries again the next time you change a setting.
- **Changes apply to this session only.** The preferences file is damaged. Move it aside, reload and choose your settings again.
- **The dots move out of line when you minimise a window.** Turn on **Minimise windows into application icon** in **System Settings → Desktop & Dock**. Windows from apps without a Dock icon, such as the Hammerspoon 2 console, still take up a space, so close them instead of minimising them.
- **The dots lag after rearranging the Dock's icons.** They can take a few seconds to catch up while macOS saves the change.

## How it works

DockDots reads the screen dimensions, the list of running apps and the Dock layout saved in `~/Library/Preferences/com.apple.dock.plist`. It recalculates positions when apps launch or quit and checks again every 0.65 seconds.

A small background helper (`osascript`) checks whether the Dock is on screen, so the dots can hide when the Dock does. It checks every half second. If the Dock hides automatically, it checks 20 times a second while the Dock is showing or the pointer is near it. The pointer position also tells it when you leave the Dock, so the dots can hide as the Dock starts to slide away. The helper also reads the Dock's position, size and auto-hide setting, which can take a few seconds to reach the saved file. It stops when Hammerspoon 2 reloads or quits.

Some apps, such as VMware Fusion, stay in the Dock after you quit because a helper is still running. DockDots finds them with the built-in `lsappinfo` tool when an app launches or quits, and every five seconds.

The default spacing follows the Dock size and allows for macOS shrinking the icons when the Dock is full. If you set the spacing yourself, changing the Dock size or display scaling may require another adjustment. The dots stay in place when icons magnify under the pointer. Minimised windows that appear beside the Bin aren't counted, so they shift the icons away from the dots.

## Privacy

DockDots makes no Accessibility calls, takes no screenshots and sends no network requests. Hammerspoon 2 contacts GitHub to install or update it. To detect a hidden Dock or full screen, it checks which app owns each on-screen window and its layer. If the Dock hides automatically, it also checks the pointer position. It doesn't use window titles or contents. To find apps that stay in the Dock after quitting, it reads the list of apps from macOS's `lsappinfo` tool. It only saves your colour, dot size, alignment and row settings in `DockDots.preferences.json` beside `init.js`. It leaves your wallpaper and macOS settings unchanged.

## Uninstall

1. If you disabled the built-in indicators, turn **Show indicators for open applications** back on.
2. Run `hs.spoons.uninstall("DockDots")` in the Hammerspoon 2 console.
3. Remove the `hs.spoons.use` line for DockDots from `init.js`, save and choose **Reload Config**. Keep `DockDots.preferences.json` if you want to reuse your settings later.

## Alternatives

[DockGlow](https://github.com/KarstenRodgers/DockGlow) is a standalone app that adds white dots over dark wallpapers. It doesn't need Hammerspoon, and can read exact icon positions if you allow Accessibility access.

## Related guides

[Hammerspoon 2 setup](https://www.hammerspoon.org/2/latest/js/getting-started.html) · [Desktop & Dock settings](https://support.apple.com/en-au/guide/mac-help/mchlp1119/mac)

## Licence

Copyright (c) 2026 Simi Legian. DockDots is available under the [MIT License](LICENSE).
