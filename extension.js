// SPDX-FileCopyrightText: 2012 Florian Müllner <fmuellner@gnome.org>
// SPDX-FileCopyrightText: 2013 Giovanni Campagna <gcampagna@src.gnome.org>
// SPDX-FileCopyrightText: 2014 Sylvain Pasche <sylvain.pasche@gmail.com>
//
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Util from 'resource:///org/gnome/shell/misc/util.js';
import * as PointerWatcher from 'resource:///org/gnome/shell/ui/pointerWatcher.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Clock} from './clock.js';
import {WorkspaceIndicator} from './workspaceIndicator.js';
import {centerIn, iconSizeFor, orderByMemory, orderKey, reorderIndex, visibleFraction} from './lib.js';
import {WindowPreviews} from './preview.js';

// Set from the panel-height setting before the window lists are built.
let iconSize = iconSizeFor(56);
const DND_ACTIVATE_TIMEOUT = 500;
const DRAG_POLL_INTERVAL = 100; // ms, only while the pointer moves

const TOOLTIP_OFFSET = 6;
const TOOLTIP_ANIMATION_TIME = 150;

const GroupingMode = {
    NEVER: 0,
    AUTO: 1,
    ALWAYS: 2,
};

/**
 * Open GNOME System Monitor on its Processes tab, where a frozen app can be
 * ended or killed. A running instance just comes forward.
 */
function openTaskManager() {
    Util.spawn(['gnome-system-monitor', '--show-processes-tab']);
}

/**
 * @param {Shell.App} app - the app of a window, or null
 * @returns {boolean} - whether "Quit app" makes sense for it
 */
function canQuitApp(app) {
    // Window-backed apps are stand-ins for windows with no .desktop file:
    // quitting one is the same as closing its single window.
    return !!app && !app.is_window_backed() &&
        app.state === Shell.AppState.RUNNING;
}

/**
 * @param {Shell.App} app - an app
 * @returns {number} - the smallest stable sequence of the app's windows
 */
function _getAppStableSequence(app) {
    let windows = app.get_windows().filter(w => !w.skip_taskbar);
    return windows.reduce((prev, cur) => {
        return Math.min(prev, cur.get_stable_sequence());
    }, Infinity);
}

class WindowContextMenu extends PopupMenu.PopupMenu {
    constructor(source, metaWindow) {
        super(source, 0.5, St.Side.BOTTOM);

        this._metaWindow = metaWindow;

        this._minimizeItem = new PopupMenu.PopupMenuItem('');
        this._minimizeItem.connect('activate', () => {
            if (this._metaWindow.minimized)
                this._metaWindow.unminimize();
            else
                this._metaWindow.minimize();
        });
        this.addMenuItem(this._minimizeItem);

        this._maximizeItem = new PopupMenu.PopupMenuItem('');
        this._maximizeItem.connect('activate', () => {
            if (this._metaWindow.get_maximized() === Meta.MaximizeFlags.BOTH)
                this._metaWindow.unmaximize(Meta.MaximizeFlags.BOTH);
            else
                this._metaWindow.maximize(Meta.MaximizeFlags.BOTH);
        });
        this.addMenuItem(this._maximizeItem);

        // Like Windows: the pointer jumps to the window and the window follows
        // it until a click; arrow keys work too, Escape cancels.
        this._moveItem = new PopupMenu.PopupMenuItem(_('Move'));
        this._moveItem.connect('activate', (item, event) => {
            this._beginKeyboardGrab(Meta.GrabOp.KEYBOARD_MOVING, event);
        });
        this.addMenuItem(this._moveItem);

        this._resizeItem = new PopupMenu.PopupMenuItem(_('Resize'));
        this._resizeItem.connect('activate', (item, event) => {
            this._beginKeyboardGrab(Meta.GrabOp.KEYBOARD_RESIZING_UNKNOWN, event);
        });
        this.addMenuItem(this._resizeItem);

        this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._closeItem = new PopupMenu.PopupMenuItem(_('Close Window'));
        this._closeItem.connect('activate', () => {
            this._metaWindow.delete(global.get_current_time());
        });
        this.addMenuItem(this._closeItem);

        // Every window of the app, like Quit in the top bar's app menu: the
        // app's own quit action if it has one, else all its windows closed.
        this._quitItem = new PopupMenu.PopupMenuItem('');
        this._quitItem.connect('activate', () => {
            this._app()?.request_quit();
        });
        this.addMenuItem(this._quitItem);

        this._metaWindow.connectObject(
            'notify::minimized', this._updateMinimizeItem.bind(this),
            'notify::maximized-horizontally', this._updateMaximizeItem.bind(this),
            'notify::maximized-vertically', this._updateMaximizeItem.bind(this),
            this);

        this._updateMinimizeItem();
        this._updateMaximizeItem();

        this.connect('open-state-changed', () => {
            if (!this.isOpen)
                return;

            this._minimizeItem.setSensitive(this._metaWindow.can_minimize());
            this._maximizeItem.setSensitive(this._metaWindow.can_maximize());
            this._moveItem.setSensitive(this._metaWindow.allows_move());
            this._resizeItem.setSensitive(this._metaWindow.allows_resize());
            this._closeItem.setSensitive(this._metaWindow.can_close());

            const app = this._app();
            this._quitItem.visible = canQuitApp(app);
            if (this._quitItem.visible)
                this._quitItem.label.text = _('Quit %s').format(app.get_name());
        });
    }

    _app() {
        return Shell.WindowTracker.get_default().get_window_app(this._metaWindow);
    }

    _beginKeyboardGrab(grabOp, event) {
        const window = this._metaWindow;
        const time = event?.get_time() ?? global.get_current_time();

        window.activate(time);
        this._bringOnScreen(window);

        // Same device choice as GNOME's own window menu
        const seat = Clutter.get_default_backend().get_default_seat();
        const device = event?.get_device();
        const pointerTypes = [
            Clutter.InputDeviceType.POINTER_DEVICE,
            Clutter.InputDeviceType.TABLET_DEVICE,
            Clutter.InputDeviceType.PEN_DEVICE,
            Clutter.InputDeviceType.ERASER_DEVICE,
        ];
        const pointer = device && pointerTypes.includes(device.get_device_type())
            ? device : seat.get_pointer();

        window.begin_grab_op(grabOp, pointer, null, time, null);
    }

    _bringOnScreen(window) {
        // A window mostly off the screens can't be reached by the pointer:
        // center it on the screen holding the pointer first.
        const frame = window.get_frame_rect();
        if (visibleFraction(frame, Main.layoutManager.monitors) >= 0.5)
            return;

        const monitor = Main.layoutManager.currentMonitor;
        const area = global.workspace_manager.get_active_workspace()
            .get_work_area_for_monitor(monitor.index);
        const [x, y] = centerIn(frame.width, frame.height, area);
        window.move_frame(true, x, y);
    }

    _updateMinimizeItem() {
        this._minimizeItem.label.text = this._metaWindow.minimized
            ? _('Unminimize') : _('Minimize');
    }

    _updateMaximizeItem() {
        let maximized = this._metaWindow.maximized_vertically &&
                        this._metaWindow.maximized_horizontally;
        this._maximizeItem.label.text = maximized
            ? _('Unmaximize') : _('Maximize');
    }
}

class WindowTitle extends St.BoxLayout {
    static {
        GObject.registerClass(this);
    }

    constructor(metaWindow) {
        super({
            style_class: 'window-button-box',
            x_expand: true,
            y_expand: true,
        });

        this._metaWindow = metaWindow;

        this._icon = new St.Bin({style_class: 'window-button-icon'});
        this.add_child(this._icon);
        this.label_actor = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this.label_actor.clutter_text.single_line_mode = true;
        this.add_child(this.label_actor);

        this._textureCache = St.TextureCache.get_default();
        this._textureCache.connectObject('icon-theme-changed',
            () => this._updateIcon(), this);

        this._metaWindow.connectObject(
            'notify::wm-class',
            () => this._updateIcon(), GObject.ConnectFlags.AFTER,
            'notify::gtk-application-id',
            () => this._updateIcon(), GObject.ConnectFlags.AFTER,
            'notify::title', () => this._updateTitle(),
            'notify::minimized', () => this._minimizedChanged(),
            this);

        this._updateIcon();
        this._minimizedChanged();
    }

    _minimizedChanged() {
        this._icon.opacity = this._metaWindow.minimized ? 128 : 255;
        this._updateTitle();
    }

    _updateTitle() {
        if (!this._metaWindow.title)
            return;

        if (this._metaWindow.minimized)
            this.label_actor.text = '[%s]'.format(this._metaWindow.title);
        else
            this.label_actor.text = this._metaWindow.title;
    }

    _updateIcon() {
        let app = Shell.WindowTracker.get_default().get_window_app(this._metaWindow);
        if (app) {
            this._icon.child = app.create_icon_texture(iconSize);
        } else {
            this._icon.child = new St.Icon({
                icon_name: 'icon-missing',
                icon_size: iconSize,
            });
        }
    }
}

class BaseButton extends St.Button {
    static {
        GObject.registerClass({
            GTypeFlags: GObject.TypeFlags.ABSTRACT,
            Properties: {
                'ignore-workspace': GObject.ParamSpec.boolean(
                    'ignore-workspace', 'ignore-workspace', 'ignore-workspace',
                    GObject.ParamFlags.READWRITE,
                    false),
            },
        }, this);
    }

    constructor(perMonitor, monitorIndex) {
        super({
            style_class: 'window-button',
            can_focus: true,
            x_expand: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE,
        });

        this._perMonitor = perMonitor;
        this._monitorIndex = monitorIndex;
        this._ignoreWorkspace = false;

        this.connect('notify::allocation',
            this._updateIconGeometry.bind(this));
        this.connect('clicked', this._onClicked.bind(this));
        this.connect('destroy', this._onDestroy.bind(this));
        this.connect('popup-menu', this._onPopupMenu.bind(this));

        this._contextMenuManager = new PopupMenu.PopupMenuManager(this);

        global.window_manager.connectObject('switch-workspace',
            () => this._updateVisibility(), this);

        if (this._perMonitor) {
            global.display.connectObject(
                'window-entered-monitor',
                this._windowEnteredOrLeftMonitor.bind(this),
                'window-left-monitor',
                this._windowEnteredOrLeftMonitor.bind(this),
                this);
        }

        this._tooltip = new Tooltip(this, {
            style_class: 'dash-label',
            visible: false,
        });
        Main.uiGroup.add_child(this._tooltip);

        // Drag a button to reorder the list (see WindowList._onReorderMotion).
        // A plain object rather than the button itself: popup menus write
        // sourceActor._delegate.active, which is read-only on buttons.
        this._delegate = {
            button: this,
            getDragActor: () => {
                const [width, height] = this.allocation.get_size();
                return new Clutter.Clone({source: this, width, height});
            },
            getDragActorSource: () => this,
        };
        this._draggable = DND.makeDraggable(this, {timeoutThreshold: 200});
        this._draggable.connect('drag-begin', () => {
            this._removeLongPressTimeout();
            // The clone follows the pointer; this button stays as an empty slot.
            this.opacity = 0;
        });
        this._draggable.connect('drag-end', () => {
            this.opacity = 255;
        });
    }

    get active() {
        return this.has_style_class_name('focused');
    }

    // eslint-disable-next-line camelcase
    get ignore_workspace() {
        return this._ignoreWorkspace;
    }

    // eslint-disable-next-line camelcase
    set ignore_workspace(ignore) {
        if (this._ignoreWorkspace === ignore)
            return;

        this._ignoreWorkspace = ignore;
        this.notify('ignore-workspace');

        this._updateVisibility();
    }

    _setLongPressTimeout() {
        if (this._longPressTimeoutId)
            return;

        const {longPressDuration} = Clutter.Settings.get_default();
        this._longPressTimeoutId =
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, longPressDuration, () => {
                delete this._longPressTimeoutId;

                if (this._canOpenPopupMenu() && !this._contextMenu.isOpen)
                    this._openMenu(this._contextMenu);
                return GLib.SOURCE_REMOVE;
            });
    }

    _removeLongPressTimeout() {
        if (!this._longPressTimeoutId)
            return;
        GLib.source_remove(this._longPressTimeoutId);
        delete this._longPressTimeoutId;
    }

    vfunc_button_press_event(buttonEvent) {
        if (buttonEvent.button === 1)
            this._setLongPressTimeout();
        return super.vfunc_button_press_event(buttonEvent);
    }

    vfunc_button_release_event(buttonEvent) {
        this._removeLongPressTimeout();

        return super.vfunc_button_release_event(buttonEvent);
    }

    vfunc_touch_event(touchEvent) {
        if (touchEvent.type === Clutter.EventType.TOUCH_BEGIN)
            this._setLongPressTimeout();
        else if (touchEvent.type === Clutter.EventType.TOUCH_END)
            this._removeLongPressTimeout();
        return super.vfunc_touch_event(touchEvent);
    }

    activate() {
        if (this.active)
            return;

        this._onClicked(this, 1);
    }

    _onClicked(_actor, _button) {
        throw new GObject.NotImplementedError(
            `_onClicked in ${this.constructor.name}`);
    }

    _canOpenPopupMenu() {
        return true;
    }

    _openMenu(menu) {
        menu.open();

        let event = Clutter.get_current_event();
        if (event && event.type() === Clutter.EventType.KEY_RELEASE)
            menu.actor.navigate_focus(null, Gtk.DirectionType.TAB_FORWARD, false);
    }

    _minimizeOrActivateWindow(window) {
        let focusWindow = global.display.focus_window;
        if (focusWindow === window ||
            focusWindow && focusWindow.get_transient_for() === window)
            window.minimize();
        else
            window.activate(global.get_current_time());
    }

    _onMenuStateChanged(menu, isOpen) {
        if (isOpen)
            return;

        const extension = Extension.lookupByURL(import.meta.url);

        let [x, y] = global.get_pointer();
        let actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        if (extension.someWindowListContains(actor))
            actor.sync_hover();
    }

    _onPopupMenu(_actor) {
        if (!this._canOpenPopupMenu() || this._contextMenu.isOpen)
            return;
        this._openMenu(this._contextMenu);
    }

    _isFocused() {
        throw new GObject.NotImplementedError(
            `_isFocused in ${this.constructor.name}`);
    }

    _updateStyle() {
        if (this._isFocused())
            this.add_style_class_name('focused');
        else
            this.remove_style_class_name('focused');
    }

    _windowEnteredOrLeftMonitor(_metaDisplay, _monitorIndex, _metaWindow) {
        throw new GObject.NotImplementedError(
            `_windowEnteredOrLeftMonitor in ${this.constructor.name}`);
    }

    _isWindowVisible(window) {
        let workspace = global.workspace_manager.get_active_workspace();

        return !window.skip_taskbar &&
               (this._ignoreWorkspace || window.located_on_workspace(workspace)) &&
               (!this._perMonitor || window.get_monitor() === this._monitorIndex);
    }

    _updateVisibility() {
        throw new GObject.NotImplementedError(
            `_updateVisibility in ${this.constructor.name}`);
    }

    _getIconGeometry() {
        const rect = new Mtk.Rectangle();

        [rect.x, rect.y] = this.get_transformed_position();
        [rect.width, rect.height] = this.get_transformed_size();

        return rect;
    }

    _updateIconGeometry() {
        throw new GObject.NotImplementedError(
            `_updateIconGeometry in ${this.constructor.name}`);
    }

    _onDestroy() {
        this._tooltip.destroy();
    }
}

class WindowButton extends BaseButton {
    static {
        GObject.registerClass(this);
    }

    constructor(metaWindow, perMonitor, monitorIndex) {
        super(perMonitor, monitorIndex);

        this.metaWindow = metaWindow;
        metaWindow.connectObject(
            'notify::skip-taskbar', () => this._updateVisibility(),
            'workspace-changed', () => this._updateVisibility(),
            this);

        this._updateVisibility();

        this._windowTitle = new WindowTitle(this.metaWindow);
        this.set_child(this._windowTitle);
        this.label_actor = this._windowTitle.label_actor;

        this._contextMenu = new WindowContextMenu(this, this.metaWindow);
        this._contextMenu.connect('open-state-changed',
            this._onMenuStateChanged.bind(this));
        this._contextMenu.actor.hide();
        this._contextMenuManager.addMenu(this._contextMenu);
        Main.uiGroup.add_child(this._contextMenu.actor);

        global.display.connectObject('notify::focus-window',
            () => this._updateStyle(), this);
        this._updateStyle();
    }

    _onClicked(actor, button) {
        if (this._contextMenu.isOpen) {
            this._contextMenu.close();
            return;
        }

        if (!button || button === 1)
            this._minimizeOrActivateWindow(this.metaWindow);
        else
            this._openMenu(this._contextMenu);
    }

    _isFocused() {
        return global.display.focus_window === this.metaWindow;
    }

    getPreviewWindows() {
        return [this.metaWindow];
    }

    _updateStyle() {
        super._updateStyle();

        if (this.metaWindow.minimized)
            this.add_style_class_name('minimized');
        else
            this.remove_style_class_name('minimized');
    }

    _windowEnteredOrLeftMonitor(metaDisplay, monitorIndex, metaWindow) {
        if (monitorIndex === this._monitorIndex && metaWindow === this.metaWindow)
            this._updateVisibility();
    }

    _updateVisibility() {
        this.visible = this._isWindowVisible(this.metaWindow);
    }

    _updateIconGeometry() {
        this.metaWindow.set_icon_geometry(this._getIconGeometry());
    }

    _onDestroy() {
        super._onDestroy();
        this._contextMenu.destroy();
    }
}

class AppContextMenu extends PopupMenu.PopupMenu {
    constructor(source) {
        super(source, 0.5, St.Side.BOTTOM);

        this._appButton = source;

        this._minimizeItem = new PopupMenu.PopupMenuItem(_('Minimize all'));
        this._minimizeItem.connect('activate', () => {
            this._appButton.getWindowList().forEach(w => w.minimize());
        });
        this.addMenuItem(this._minimizeItem);

        this._unminimizeItem = new PopupMenu.PopupMenuItem(_('Unminimize all'));
        this._unminimizeItem.connect('activate', () => {
            this._appButton.getWindowList().forEach(w => w.unminimize());
        });
        this.addMenuItem(this._unminimizeItem);

        this._maximizeItem = new PopupMenu.PopupMenuItem(_('Maximize all'));
        this._maximizeItem.connect('activate', () => {
            this._appButton.getWindowList().forEach(w => {
                w.maximize(Meta.MaximizeFlags.BOTH);
            });
        });
        this.addMenuItem(this._maximizeItem);

        this._unmaximizeItem = new PopupMenu.PopupMenuItem(_('Unmaximize all'));
        this._unmaximizeItem.connect('activate', () => {
            this._appButton.getWindowList().forEach(w => {
                w.unmaximize(Meta.MaximizeFlags.BOTH);
            });
        });
        this.addMenuItem(this._unmaximizeItem);

        let item = new PopupMenu.PopupMenuItem(_('Close all'));
        item.connect('activate', () => {
            this._appButton.getWindowList().forEach(w => {
                w.delete(global.get_current_time());
            });
        });
        this.addMenuItem(item);

        this._quitItem = new PopupMenu.PopupMenuItem('');
        this._quitItem.connect('activate', () => {
            this._appButton.app.request_quit();
        });
        this.addMenuItem(this._quitItem);
    }

    open(animate) {
        let windows = this._appButton.getWindowList();
        this._minimizeItem.visible = windows.some(w => !w.minimized);
        this._unminimizeItem.visible = windows.some(w => w.minimized);
        this._maximizeItem.visible = windows.some(w => {
            return w.get_maximized() !== Meta.MaximizeFlags.BOTH;
        });
        this._unmaximizeItem.visible = windows.some(w => {
            return w.get_maximized() === Meta.MaximizeFlags.BOTH;
        });
        const app = this._appButton.app;
        this._quitItem.visible = canQuitApp(app);
        if (this._quitItem.visible)
            this._quitItem.label.text = _('Quit %s').format(app.get_name());

        super.open(animate);
    }
}

class AppButton extends BaseButton {
    static {
        GObject.registerClass(this);
    }

    constructor(app, perMonitor, monitorIndex) {
        super(perMonitor, monitorIndex);

        this.app = app;
        this._updateVisibility();

        let stack = new St.Widget({layout_manager: new Clutter.BinLayout()});
        this.set_child(stack);

        this._singleWindowTitle = new St.Bin({
            x_expand: true,
        });
        stack.add_child(this._singleWindowTitle);

        this._multiWindowTitle = new St.BoxLayout({
            style_class: 'window-button-box',
            x_expand: true,
        });
        stack.add_child(this._multiWindowTitle);

        this._icon = new St.Bin({
            style_class: 'window-button-icon',
            child: app.create_icon_texture(iconSize),
        });
        this._multiWindowTitle.add_child(this._icon);

        let label = new St.Label({
            text: app.get_name(),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._multiWindowTitle.add_child(label);
        this._multiWindowTitle.label_actor = label;

        this._menuManager = new PopupMenu.PopupMenuManager(this);
        this._menu = new PopupMenu.PopupMenu(this, 0.5, St.Side.BOTTOM);
        this._menu.connect('open-state-changed',
            this._onMenuStateChanged.bind(this));
        this._menu.actor.hide();
        this._menu.connect('activate', this._onMenuActivate.bind(this));
        this._menuManager.addMenu(this._menu);
        Main.uiGroup.add_child(this._menu.actor);

        this._appContextMenu = new AppContextMenu(this);
        this._appContextMenu.connect('open-state-changed',
            this._onMenuStateChanged.bind(this));
        this._appContextMenu.actor.hide();
        Main.uiGroup.add_child(this._appContextMenu.actor);

        this._textureCache = St.TextureCache.get_default();
        this._textureCache.connectObject('icon-theme-changed', () => {
            this._icon.child = app.create_icon_texture(iconSize);
        }, this);

        this.app.connectObject('windows-changed',
            () => this._windowsChanged(), this);
        this._windowsChanged();

        this._windowTracker = Shell.WindowTracker.get_default();
        this._windowTracker.connectObject('notify::focus-app',
            () => this._updateStyle(), this);
        this._updateStyle();
    }

    _windowEnteredOrLeftMonitor(metaDisplay, monitorIndex, metaWindow) {
        if (this._windowTracker.get_window_app(metaWindow) === this.app &&
            monitorIndex === this._monitorIndex) {
            this._updateVisibility();
            this._windowsChanged();
        }
    }

    _updateVisibility() {
        if (this._ignoreWorkspace) {
            this.visible = true;
        } else if (!this._perMonitor) {
            // fast path: use ShellApp API to avoid iterating over all windows.
            let workspace = global.workspace_manager.get_active_workspace();
            this.visible = this.app.is_on_workspace(workspace);
        } else {
            this.visible = this.getWindowList().length >= 1;
        }
    }

    _isFocused() {
        return this._windowTracker.focus_app === this.app;
    }

    _updateIconGeometry() {
        let rect = this._getIconGeometry();

        let windows = this.app.get_windows();
        windows.forEach(w => w.set_icon_geometry(rect));
    }

    getWindowList() {
        return this.app.get_windows().filter(win => this._isWindowVisible(win));
    }

    getPreviewWindows() {
        return this.getWindowList();
    }

    _windowsChanged() {
        let windows = this.getWindowList();
        this._singleWindowTitle.visible = windows.length === 1;
        this._multiWindowTitle.visible = !this._singleWindowTitle.visible;

        if (this._singleWindowTitle.visible) {
            if (!this._windowTitle) {
                this.metaWindow = windows[0];
                this._windowTitle = new WindowTitle(this.metaWindow);
                this._singleWindowTitle.child = this._windowTitle;
                this._windowContextMenu = new WindowContextMenu(this, this.metaWindow);
                this._windowContextMenu.connect(
                    'open-state-changed', this._onMenuStateChanged.bind(this));
                Main.uiGroup.add_child(this._windowContextMenu.actor);
                this._windowContextMenu.actor.hide();
                this._contextMenuManager.addMenu(this._windowContextMenu);
            }
            this._contextMenuManager.removeMenu(this._appContextMenu);
            this._contextMenu = this._windowContextMenu;
            this.label_actor = this._windowTitle.label_actor;
        } else {
            if (this._windowTitle) {
                this.metaWindow = null;
                this._singleWindowTitle.child = null;
                this._windowTitle = null;
                this._windowContextMenu.destroy();
                this._windowContextMenu = null;
            }
            this._contextMenu = this._appContextMenu;
            this._contextMenuManager.addMenu(this._appContextMenu);
            this.label_actor = this._multiWindowTitle.label_actor;
        }
    }

    _onClicked(actor, button) {
        let menuWasOpen = this._menu.isOpen;
        if (menuWasOpen)
            this._menu.close();

        let contextMenuWasOpen = this._contextMenu.isOpen;
        if (contextMenuWasOpen)
            this._contextMenu.close();

        if (!button || button === 1) {
            if (menuWasOpen)
                return;

            let windows = this.getWindowList();
            if (windows.length === 1) {
                if (contextMenuWasOpen)
                    return;
                this._minimizeOrActivateWindow(windows[0]);
            } else {
                this._menu.removeAll();

                for (let i = 0; i < windows.length; i++) {
                    let windowTitle = new WindowTitle(windows[i]);
                    let item = new PopupMenu.PopupBaseMenuItem();
                    item.add_child(windowTitle);
                    item._window = windows[i];
                    this._menu.addMenuItem(item);
                }
                this._openMenu(this._menu);
            }
        } else {
            if (contextMenuWasOpen)
                return;
            this._openMenu(this._contextMenu);
        }
    }

    _canOpenPopupMenu() {
        return !this._menu.isOpen;
    }

    _onMenuActivate(menu, child) {
        child._window.activate(global.get_current_time());
    }

    _onDestroy() {
        super._onDestroy();
        this._menu.destroy();
    }
}

class WindowList extends St.Widget {
    static {
        GObject.registerClass(this);
    }

    constructor(perMonitor, monitor, settings) {
        super({
            name: 'panel',
            style_class: 'bottom-panel solid',
            style: `height: ${settings.get_int('panel-height')}px;`,
            reactive: true,
            track_hover: true,
            layout_manager: new Clutter.BinLayout(),
        });
        this.connect('destroy', this._onDestroy.bind(this));

        this._previews = new WindowPreviews(settings);

        this._perMonitor = perMonitor;
        this._monitor = monitor;

        let box = new St.BoxLayout({x_expand: true, y_expand: true});
        this.add_child(box);

        let layout = new Clutter.BoxLayout({homogeneous: true});
        this._windowList = new St.Widget({
            style_class: 'window-list',
            reactive: true,
            layout_manager: layout,
            x_align: Clutter.ActorAlign.START,
            x_expand: true,
            y_expand: true,
        });
        box.add_child(this._windowList);

        this._windowList.connect('style-changed', () => {
            let node = this._windowList.get_theme_node();
            let spacing = node.get_length('spacing');
            this._windowList.layout_manager.spacing = spacing;
        });
        this._windowList.connect('scroll-event', this._onScrollEvent.bind(this));

        // Reordering watches the pointer itself instead of being a DND drop
        // target: DND finds targets by picking the actor under the pointer,
        // and a click-through overlay window above the bar (screen-wide
        // override-redirect windows) wins that pick. On release the clone
        // snaps back to the button, which is already in its new slot.
        this._reorderMonitor = {
            dragMotion: this._onReorderMotion.bind(this),
        };

        let indicatorsBox = new St.BoxLayout({x_align: Clutter.ActorAlign.END});
        box.add_child(indicatorsBox);

        this._workspaceIndicator = new WorkspaceIndicator();
        indicatorsBox.add_child(this._workspaceIndicator.container);

        // The clock ends the bar, right of the workspaces. It takes no
        // clicks, so a right-click on it opens the bar's menu.
        this._clock = new Clock(settings);
        indicatorsBox.add_child(this._clock);

        this._mutterSettings = new Gio.Settings({schema_id: 'org.gnome.mutter'});
        this._mutterSettings.connectObject(
            'changed::workspaces-only-on-primary',
            () => this._updateWorkspaceIndicatorVisibility(),
            'changed::dynamic-workspaces',
            () => this._updateWorkspaceIndicatorVisibility(),
            this);
        this._updateWorkspaceIndicatorVisibility();

        this._menuManager = new PopupMenu.PopupMenuManager(this);
        this._menuManager.addMenu(this._workspaceIndicator.menu);

        // Right-click on empty bar space opens a menu with the settings.
        this._barMenu = new PopupMenu.PopupMenu(
            Main.layoutManager.dummyCursor, 0.5, St.Side.BOTTOM);
        // GNOME System Monitor, opened on its Processes tab (where an app can
        // be force-quit); a running instance just comes forward.
        this._barMenu.addAction(_('Task Manager'), openTaskManager);
        this._barMenu.addAction(_('Window List Plus Settings'), () => {
            Extension.lookupByURL(import.meta.url).openPreferences();
        });
        this._barMenu.actor.hide();
        Main.uiGroup.add_child(this._barMenu.actor);
        this._menuManager.addMenu(this._barMenu);
        this.connect('button-press-event', (actor, event) => {
            if (event.get_button() !== Clutter.BUTTON_SECONDARY)
                return Clutter.EVENT_PROPAGATE;
            // Only the bar's own background: not a button or the workspace indicator
            const target = global.stage.get_event_actor(event);
            if (target !== this && target !== box && target !== this._windowList)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            Main.layoutManager.setDummyCursorGeometry(x, y, 0, 0);
            this._barMenu.open(BoxPointer.PopupAnimation.FULL);
            return Clutter.EVENT_STOP;
        });

        Main.layoutManager.addChrome(this, {
            affectsStruts: true,
            trackFullscreen: true,
        });
        Main.uiGroup.set_child_above_sibling(this, Main.layoutManager.panelBox);
        Main.ctrlAltTabManager.addGroup(this, _('Window List'), 'start-here-symbolic');

        this.width = this._monitor.width;
        this.connect('notify::height', this._updatePosition.bind(this));
        this._updatePosition();

        this._appSystem = Shell.AppSystem.get_default();
        this._appSystem.connectObject('app-state-changed',
            this._onAppStateChanged.bind(this), this);

        // Hack: OSK gesture is tied to visibility, piggy-back on that
        Main.keyboard._bottomDragAction.connectObject('notify::enabled',
            action => {
                const visible = !action.enabled;
                if (visible) {
                    Main.uiGroup.set_child_above_sibling(
                        this, Main.layoutManager.keyboardBox);
                } else {
                    Main.uiGroup.set_child_above_sibling(
                        this, Main.layoutManager.panelBox);
                }
                this._updateKeyboardAnchor();
            }, this);

        let workspaceManager = global.workspace_manager;

        workspaceManager.connectObject('notify::n-workspaces',
            () => this._updateWorkspaceIndicatorVisibility(), this);
        this._updateWorkspaceIndicatorVisibility();

        global.window_manager.connectObject('switch-workspace',
            () => this._checkGrouping(), this);

        Main.overview.connectObject(
            'showing', () => {
                this.hide();
                this._updateKeyboardAnchor();
            },
            'hidden', () => {
                this.visible = !this._monitor.inFullscreen;
                this._updateKeyboardAnchor();
            }, this);

        global.display.connectObject('in-fullscreen-changed', () => {
            // Work-around for initial change from unknown to !fullscreen
            if (Main.overview.visible)
                this.hide();
            this._updateKeyboardAnchor();
        }, this);

        this._windowSignals = new Map();
        global.display.connectObject(
            'window-created', (dsp, win) => this._addWindow(win), this);

        Main.xdndHandler.connectObject(
            'drag-begin', () => this._monitorDrag(),
            'drag-end', () => this._stopMonitoringDrag(),
            this);

        this._dragMonitor = {
            dragMotion: this._onDragMotion.bind(this),
        };

        this._dndTimeoutId = 0;
        this._dndWindow = null;

        // Many apps (Chrome, Electron apps…) never tell GNOME Shell about a
        // file drag, so also watch the pointer: the left button held over a
        // window button, without the shell having seen the press, is a drag
        // coming from an app.
        this._wmGrab = false;
        global.display.connectObject(
            'grab-op-begin', () => (this._wmGrab = true),
            'grab-op-end', () => (this._wmGrab = false),
            this);
        this._pollingDrag = false;
        this._pointerWatch = PointerWatcher.getPointerWatcher().addWatch(
            DRAG_POLL_INTERVAL, (x, y) => this._onPointerMoved(x, y));

        this._settings = settings;
        this._applyOrderId = 0;
        this._settings.connectObject(
            'changed::grouping-mode', () => this._groupingModeChanged(),
            'changed::button-order', () => this._applyOrder(),
            this);
        this._grouped = undefined;
        this._groupingModeChanged();
    }

    _onScrollEvent(actor, event) {
        let direction = event.get_scroll_direction();
        let diff = 0;
        if (direction === Clutter.ScrollDirection.DOWN)
            diff = 1;
        else if (direction === Clutter.ScrollDirection.UP)
            diff = -1;
        else
            return;

        let children = this._windowList.get_children()
            .filter(c => c.visible);
        let active = children.findIndex(c => c.active);
        let newActive = Math.max(0, Math.min(active + diff, children.length - 1));
        children[newActive].activate();
    }

    _setupButton(button) {
        button._previews = this._previews;
        button.connect('notify::hover',
            () => this._previews.buttonHoverChanged(button));
        button.connect('button-press-event', () => {
            this._previews.hide();
            return Clutter.EVENT_PROPAGATE;
        });
        button.connect('destroy', () => this._previews.forgetButton(button));

        button._draggable.connect('drag-begin', () => {
            this._previews.hide();
            DND.addDragMonitor(this._reorderMonitor);
        });
        button._draggable.connect('drag-end', () => {
            DND.removeDragMonitor(this._reorderMonitor);
            this._saveOrder();
        });
    }

    _onReorderMotion(dragEvent) {
        const button = dragEvent.source?.button;
        if (!button || button.get_parent() !== this._windowList)
            return DND.DragMotionResult.CONTINUE;

        const [ok, x, y] = this._windowList.transform_stage_point(
            dragEvent.x, dragEvent.y);
        const [width, height] = this._windowList.allocation.get_size();
        if (!ok || x < 0 || y < 0 || x > width || y > height)
            return DND.DragMotionResult.CONTINUE;

        const children = this._windowList.get_children();
        const slots = children.map(c => ({
            center: c.allocation.x1 + c.allocation.get_width() / 2,
            visible: c.visible,
        }));
        const from = children.indexOf(button);
        const to = reorderIndex(slots, from, x);
        if (to !== from)
            this._windowList.set_child_at_index(button, to);

        return DND.DragMotionResult.MOVE_DROP;
    }

    _updatePosition() {
        this.set_position(
            this._monitor.x,
            this._monitor.y + this._monitor.height - this.height);
    }

    _updateWorkspaceIndicatorVisibility() {
        let workspaceManager = global.workspace_manager;
        let hasWorkspaces = this._mutterSettings.get_boolean('dynamic-workspaces') ||
                            workspaceManager.n_workspaces > 1;
        let workspacesOnMonitor = this._monitor === Main.layoutManager.primaryMonitor ||
                                  !this._mutterSettings.get_boolean('workspaces-only-on-primary');

        this._workspaceIndicator.visible = hasWorkspaces && workspacesOnMonitor;
    }

    _getPreferredUngroupedWindowListWidth() {
        if (this._windowList.get_n_children() === 0)
            return this._windowList.get_preferred_width(-1)[1];

        let children = this._windowList.get_children();
        let [, childWidth] = children[0].get_preferred_width(-1);
        let {spacing} = this._windowList.layout_manager;

        let workspace = global.workspace_manager.get_active_workspace();
        let windows = global.display.get_tab_list(Meta.TabList.NORMAL, workspace);
        if (this._perMonitor)
            windows = windows.filter(w => w.get_monitor() === this._monitor.index);
        let nWindows = windows.length;
        if (nWindows === 0)
            return this._windowList.get_preferred_width(-1)[1];

        return nWindows * childWidth + (nWindows - 1) * spacing;
    }

    _getMaxWindowListWidth() {
        let indicatorsBox = this._workspaceIndicator.get_parent();
        return this.width - indicatorsBox.get_preferred_width(-1)[1];
    }

    _groupingModeChanged() {
        this._groupingMode = this._settings.get_enum('grouping-mode');

        if (this._groupingMode === GroupingMode.AUTO) {
            this._checkGrouping();
        } else {
            this._grouped = this._groupingMode === GroupingMode.ALWAYS;
            this._populateWindowList();
        }
    }

    _checkGrouping() {
        if (this._groupingMode !== GroupingMode.AUTO)
            return;

        let maxWidth = this._getMaxWindowListWidth();
        let natWidth = this._getPreferredUngroupedWindowListWidth();

        let grouped = maxWidth < natWidth;
        if (this._grouped !== grouped) {
            this._grouped = grouped;
            this._populateWindowList();
        }
    }

    _populateWindowList() {
        this._windowList.destroy_all_children();

        if (!this._grouped) {
            let windows = global.get_window_actors().sort((w1, w2) => {
                return w1.metaWindow.get_stable_sequence() -
                       w2.metaWindow.get_stable_sequence();
            });
            for (let i = 0; i < windows.length; i++)
                this._addWindow(windows[i].metaWindow);
        } else {
            let apps = this._appSystem.get_running().sort((a1, a2) => {
                return _getAppStableSequence(a1) -
                       _getAppStableSequence(a2);
            });
            for (let i = 0; i < apps.length; i++)
                this._addApp(apps[i]);
        }

        this._applyOrder();
    }

    // Remembered order: saved after each drag, applied whenever buttons
    // appear, and shared by the bars of all monitors.

    _orderItem(button) {
        if (button instanceof AppButton)
            return {app: button.app.get_id(), id: ''};

        const win = button.metaWindow;
        const app = Shell.WindowTracker.get_default().get_window_app(win);
        return {
            app: app?.get_id() ?? win.get_wm_class() ?? '',
            id: win.get_description() ?? '',
        };
    }

    _saveOrder() {
        const keys = this._windowList.get_children()
            .map(c => this._orderItem(c))
            .map(({app, id}) => orderKey(app, id));
        this._settings.set_strv('button-order', keys);
    }

    _applyOrder() {
        const children = this._windowList.get_children();
        const order = orderByMemory(
            this._settings.get_strv('button-order'),
            children.map(c => this._orderItem(c)));

        if (order.every((i, k) => i === k))
            return;
        order.forEach((i, k) => this._windowList.set_child_at_index(children[i], k));
    }

    _queueApplyOrder() {
        // Wait a moment: a new window's app is not always known when it appears
        if (this._applyOrderId)
            GLib.source_remove(this._applyOrderId);
        this._applyOrderId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._applyOrderId = 0;
            this._applyOrder();
            return GLib.SOURCE_REMOVE;
        });
    }

    _updateKeyboardAnchor() {
        const translationY = Main.overview.visible ? 0 : this.height;
        Main.layoutManager.keyboardBox.translation_y = -translationY;
    }

    _onAppStateChanged(appSys, app) {
        if (!this._grouped)
            return;

        if (app.state === Shell.AppState.RUNNING)
            this._addApp(app);
        else if (app.state === Shell.AppState.STOPPED)
            this._removeApp(app);
    }

    _addApp(app) {
        let button = new AppButton(app, this._perMonitor, this._monitor.index);
        this._settings.bind('display-all-workspaces',
            button, 'ignore-workspace', Gio.SettingsBindFlags.GET);
        this._windowList.add_child(button);
        this._setupButton(button);
        this._queueApplyOrder();
    }

    _removeApp(app) {
        let children = this._windowList.get_children();
        let child = children.find(c => c.app === app);
        if (child)
            child.destroy();
    }

    _addWindow(win) {
        if (!this._grouped)
            this._checkGrouping();

        if (this._grouped)
            return;

        let children = this._windowList.get_children();
        if (children.find(c => c.metaWindow === win))
            return;

        this._windowSignals.set(
            win, win.connect('unmanaged', () => this._removeWindow(win)));

        let button = new WindowButton(win, this._perMonitor, this._monitor.index);
        this._settings.bind('display-all-workspaces',
            button, 'ignore-workspace', Gio.SettingsBindFlags.GET);
        this._windowList.add_child(button);
        this._setupButton(button);
        this._queueApplyOrder();
    }

    _removeWindow(win) {
        if (this._grouped)
            this._checkGrouping();

        if (this._grouped)
            return;

        const id = this._windowSignals.get(win);
        if (id)
            win.disconnect(id);
        this._windowSignals.delete(win);

        let children = this._windowList.get_children();
        let child = children.find(c => c.metaWindow === win);
        if (child)
            child.destroy();
    }

    _monitorDrag() {
        DND.addDragMonitor(this._dragMonitor);
    }

    _stopMonitoringDrag() {
        DND.removeDragMonitor(this._dragMonitor);
        this._removeActivateTimeout();
    }

    // Dragging a file over a button raises its window after a moment, so the
    // file can be dropped into it. Buttons are found by geometry rather than
    // by picking: a click-through overlay window above the bar wins the pick.

    _buttonAt(x, y) {
        return this._windowList.get_children().find(c => {
            if (!c.visible)
                return false;
            const [ok, lx, ly] = c.transform_stage_point(x, y);
            return ok && lx >= 0 && ly >= 0 && lx < c.width && ly < c.height;
        }) ?? null;
    }

    _windowForDrop(button) {
        // A button grouping several windows raises the most recently used one
        return button?.metaWindow ?? button?.getPreviewWindows()[0] ?? null;
    }

    _onPointerMoved(x, y) {
        const button = this._appDragButtonAt(x, y);
        if (button) {
            this._pollingDrag = true;
            this._onDragMotion({x, y});
        } else if (this._pollingDrag) {
            this._pollingDrag = false;
            this._removeActivateTimeout();
        }
    }

    _appDragButtonAt(x, y) {
        if (Main.overview.visible || Main.modalCount > 0 || this._wmGrab)
            return null;

        const [ok, lx, ly] = this._windowList.transform_stage_point(x, y);
        if (!ok || lx < 0 || ly < 0 ||
            lx >= this._windowList.width || ly >= this._windowList.height)
            return null;

        const [, , mods] = global.get_pointer();
        if (!(mods & Clutter.ModifierType.BUTTON1_MASK))
            return null;

        // A press the shell saw is a click on the bar itself, not a drag
        const button = this._buttonAt(x, y);
        if (!button || button.hover || button.pressed)
            return null;
        return button;
    }

    _onDragMotion(dragEvent) {
        const button = Main.overview.visible ? null : this._buttonAt(dragEvent.x, dragEvent.y);
        const hoveredWindow = this._windowForDrop(button);
        if (!hoveredWindow) {
            this._removeActivateTimeout();
            return DND.DragMotionResult.CONTINUE;
        }

        if (this._dndWindow === hoveredWindow)
            return DND.DragMotionResult.CONTINUE;

        this._removeActivateTimeout();

        this._dndWindow = hoveredWindow;
        this._dndTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
            DND_ACTIVATE_TIMEOUT, this._activateWindow.bind(this));

        return DND.DragMotionResult.CONTINUE;
    }

    _removeActivateTimeout() {
        if (this._dndTimeoutId)
            GLib.source_remove(this._dndTimeoutId);
        this._dndTimeoutId = 0;
        this._dndWindow = null;
    }

    _activateWindow() {
        const [x, y] = global.get_pointer();
        const window = this._windowForDrop(this._buttonAt(x, y));

        // No input reaches the shell during an app's drag, so get a fresh
        // timestamp: a stale one makes the window manager refuse the focus.
        if (this._dndWindow && window === this._dndWindow)
            Main.activateWindow(this._dndWindow, global.display.get_current_time_roundtrip());
        this._dndWindow = null;
        this._dndTimeoutId = 0;

        return false;
    }

    _onDestroy() {
        this._workspaceIndicator.destroy();
        this._clock.destroy();

        Main.ctrlAltTabManager.removeGroup(this);

        this._windowSignals.forEach((id, win) => win.disconnect(id));
        this._windowSignals.clear();

        this._stopMonitoringDrag();
        DND.removeDragMonitor(this._reorderMonitor);

        this._previews.destroy();
        this._barMenu.destroy();
        this._pointerWatch.remove();

        if (this._applyOrderId)
            GLib.source_remove(this._applyOrderId);
        this._applyOrderId = 0;

        this._settings.disconnectObject();
        this._settings = null;

        let windows = global.get_window_actors();
        for (let i = 0; i < windows.length; i++)
            windows[i].metaWindow.set_icon_geometry(null);
    }
}

export default class WindowListExtension extends Extension {
    constructor(metadata) {
        super(metadata);

        this._windowLists = null;
        this._taskManagerShortcut = false;
    }

    enable() {
        this._windowLists = [];

        this._settings = this.getSettings();
        this._settings.connectObject(
            'changed::show-on-all-monitors', () => this._buildWindowLists(),
            'changed::panel-height', () => this._buildWindowLists(),
            'changed::task-manager-shortcut-enabled',
            () => this._updateTaskManagerShortcut(),
            this);
        this._updateTaskManagerShortcut();

        Main.layoutManager.connectObject('monitors-changed',
            () => this._buildWindowLists(), this);

        this._buildWindowLists();
    }

    _buildWindowLists() {
        this._windowLists.forEach(list => list.destroy());
        this._windowLists = [];

        let showOnAllMonitors = this._settings.get_boolean('show-on-all-monitors');
        iconSize = iconSizeFor(this._settings.get_int('panel-height'));

        Main.layoutManager.monitors.forEach(monitor => {
            if (showOnAllMonitors || monitor === Main.layoutManager.primaryMonitor)
                this._windowLists.push(new WindowList(showOnAllMonitors, monitor, this.getSettings()));
        });
    }

    _updateTaskManagerShortcut() {
        // Ctrl+Shift+Esc by default, like Windows; reachable even when the
        // bar is hidden behind a full-screen window.
        this._removeTaskManagerShortcut();
        if (!this._settings.get_boolean('task-manager-shortcut-enabled'))
            return;
        Main.wm.addKeybinding('task-manager-shortcut', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW |
            Shell.ActionMode.POPUP,
            openTaskManager);
        this._taskManagerShortcut = true;
    }

    _removeTaskManagerShortcut() {
        // Removing a binding that was never added logs a warning
        if (!this._taskManagerShortcut)
            return;
        Main.wm.removeKeybinding('task-manager-shortcut');
        this._taskManagerShortcut = false;
    }

    disable() {
        if (!this._windowLists)
            return;

        this._removeTaskManagerShortcut();
        Main.layoutManager.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._settings = null;

        this._windowLists.forEach(windowList => {
            windowList.hide();
            windowList.destroy();
        });
        this._windowLists = null;
    }

    someWindowListContains(actor) {
        return this._windowLists.some(list => list.contains(actor));
    }
}

class Tooltip extends St.Label {
    static {
        GObject.registerClass(this);
    }

    constructor(widget, params) {
        super(params);

        this._widget = widget;

        this._widget.connect('notify::hover', () => {
            if (this._widget.hover)
                this.open();
            else
                this.close();
        });
    }

    open() {
        // The preview popup shows the full title already
        if (this._widget._previews?.enabled)
            return;

        const buttonTitleWidget = this._widget.label_actor;
        const [, , preferredTitleWidth] = buttonTitleWidget.get_preferred_size();
        const maxTitleWidth = buttonTitleWidget.allocation.get_width();
        const isTitleFullyShown = preferredTitleWidth <= maxTitleWidth;

        if (isTitleFullyShown)
            return;

        this.set({
            text: this._widget.label_actor.get_text(),
            visible: true,
            opacity: 0,
        });

        const [stageX, stageY] = this._widget.get_transformed_position();
        const thumbWidth = this._widget.allocation.get_width();
        const tipWidth = this.width;
        const tipHeight = this.height;
        const xOffset = Math.floor((thumbWidth - tipWidth) / 2);
        const monitor = Main.layoutManager.findMonitorForActor(this);
        const x = Math.clamp(
            stageX + xOffset,
            monitor.x,
            monitor.x + monitor.width - tipWidth);
        const y = stageY - tipHeight - TOOLTIP_OFFSET;
        this.set_position(x, y);

        this.ease({
            opacity: 255,
            duration: TOOLTIP_ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => (this.visible = this._widget.hover),
        });
    }

    close() {
        this.ease({
            opacity: 0,
            duration: TOOLTIP_ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => (this.visible = this._widget.hover),
        });
    }
}
