# Window List Plus

GNOME's **Window List** (the taskbar at the bottom of the screen, with the workspace switcher on the right), with a few enhancements.

It is a fork of the Window List extension from [gnome-shell-extensions](https://gitlab.gnome.org/GNOME/gnome-shell-extensions), version 46.1 as shipped by Ubuntu 24.04. The first commit of this repository is the unmodified upstream code, so `git diff <first commit>` shows every change made here.

## What it adds

- **Drag to reorder.** Press a window button, hold, and drag it left or right; the other buttons move aside as you go. Drop it anywhere on the bar. A quick click still activates or minimizes the window as before.
- **Remembered order.** The order is saved after each drag and comes back after a GNOME Shell restart or a new login. After a restart each window returns to its own place; after a new login, windows of an app take that app's places in turn. Windows the bar has never seen dragged go at the end.
- **Taller bar.** 56 px by default instead of about 45, with bigger icons to match.
- **Live window previews.** Rest the pointer on a button for half a second and a live preview of the window appears above it (a playing video keeps playing in it). Slide along the bar and the preview follows at once. Click a preview to bring that window forward. A button that groups several windows shows them side by side.
- **Move and Resize from the bar.** Right-click a window button and choose *Move*: the pointer jumps to the window and the window follows it until you click. The arrow keys move it too, Enter drops it, Escape puts it back. *Resize* works the same way. A window that is mostly off the screens is first brought to the middle of the screen you are on, so you can always reach it.
- **Drop files into any window.** Drag a file over a window button and hold it there for half a second: that window comes to the front so you can drop the file into it. Upstream only handles drags from apps that tell GNOME Shell about them (GTK apps); this works from any app (Chrome, Electron apps…), even when a click-through overlay window covers the screen.
- **Clock with a seconds line.** At the right end of the bar: the time in bold, the date under it. The seconds are a line that runs around the clock like the hand of a watch, one lap per minute: it starts at the middle of the top edge, is at the middle of the right edge after 15 seconds, of the bottom edge after 30 and of the left edge after 45. When the minute is over the outline is complete; it empties and a new lap starts. The seconds are also there as small digits next to the time. It follows GNOME's 12/24-hour setting.
- **Settings from the bar.** Right-click an empty part of the bar and choose *Window List Plus Settings*.
- **Task Manager from the bar.** The same right-click menu opens GNOME System Monitor on its Processes tab, to find and force-quit a frozen app. **Ctrl+Shift+Esc** opens it too, like on Windows, even when the bar is out of reach.
- **Close one window or quit the whole app.** A window button's right-click menu has *Close Window* and *Quit (app name)*: with three Chrome windows open, the first closes only that one, the second closes all of Chrome.

Everything else (window grouping, all monitors, all workspaces, workspace switcher, right-click menus) works as in the original.

## Settings

| Setting | Default |
|---|---|
| Bar height | 56 px (32 to 96) |
| Show window previews | on |
| Preview delay | 500 ms (0 to 2000) |
| Preview size | 240 px wide (120 to 480) |
| Show the clock | on |
| Show the date (in the clock) | on (needs a bar of 48 px or more) |
| Show the seconds as digits (in the clock) | on |
| Open the Task Manager with Ctrl+Shift+Esc | on |

Plus the original options: window grouping, show on all monitors, show windows from all workspaces.

Known limits:

- Buttons are reordered within one monitor's bar; dragging a button to another monitor's bar does nothing.
- A minimized window's preview shows its last image: Linux stops drawing minimized windows.

## Requirements

- GNOME Shell 46 (Ubuntu 24.04). Other versions are untested.

## Install

```bash
git clone https://github.com/abszar/window-list-plus.git
cd window-list-plus
scripts/install.sh
```

The script:

- compiles the settings schema and symlinks the folder into `~/.local/share/gnome-shell/extensions/`;
- copies your current Window List settings, the first time only;
- enables Window List Plus and disables the stock Window List, so you never get two bars.

Then restart GNOME Shell: on X11 press Alt+F2, type `r`, press Enter; on Wayland log out and back in. It then starts with every session, like any enabled extension.

To go back to the stock Window List:

```bash
gnome-extensions disable window-list-plus@abszar.github.io
gnome-extensions enable window-list@gnome-shell-extensions.gcampax.github.com
```

## Development

GNOME Shell caches extension code, so after editing a `.js` or `.css` file restart the shell (X11: Alt+F2, `r`) to see the change. Logs:

```bash
journalctl --user -f -o cat /usr/bin/gnome-shell
```

Tests for the pure helpers in `lib.js`:

```bash
gjs -m tests/lib.test.js
```

## License

GPL-2.0-or-later, like the upstream extension. See `LICENSE`.
