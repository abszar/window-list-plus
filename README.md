# Window List Plus

GNOME's **Window List** (the taskbar at the bottom of the screen, with the workspace switcher on the right), with a few enhancements.

It is a fork of the Window List extension from [gnome-shell-extensions](https://gitlab.gnome.org/GNOME/gnome-shell-extensions), version 46.1 as shipped by Ubuntu 24.04. The first commit of this repository is the unmodified upstream code, so `git diff <first commit>` shows every change made here.

## What it adds

- **Drag to reorder.** Press a window button, hold, and drag it left or right; the other buttons move aside as you go. Drop it anywhere on the bar. A quick click still activates or minimizes the window as before.
- **Taller bar.** 56 px by default instead of about 45, with bigger icons to match. Change it in the extension's preferences (*Bar height*, 32 to 96 px).

Everything else (window grouping, all monitors, all workspaces, workspace switcher, right-click menus) works as in the original.

Known limits:

- The custom order lives in memory: it is lost when GNOME Shell restarts, or when the bar is rebuilt (changing the height, the monitor layout or grouping).
- Buttons are reordered within one monitor's bar; dragging a button to another monitor's bar does nothing.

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
