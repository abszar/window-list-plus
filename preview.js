// SPDX-FileCopyrightText: 2026 Abdelali
//
// SPDX-License-Identifier: GPL-2.0-or-later

// Live window previews shown above a window-list button after a short hover.
// The previews are clones of the windows' compositor actors, so they stay live
// (a playing video plays in the preview) and cost no copy.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {popupX, previewSize} from './lib.js';

const HIDE_DELAY = 250; // ms: time to move the pointer from a button into its popup
const FADE_TIME = 120;
const POPUP_GAP = 8;
const HEIGHT_RATIO = 0.75; // preview box height, relative to its width

export class WindowPreviews {
    /**
     * @param {Gio.Settings} settings - extension settings
     */
    constructor(settings) {
        this._settings = settings;
        this._popup = null;
        this._button = null;
        this._showId = 0;
        this._hideId = 0;

        this._settings.connectObject('changed::show-previews', () => {
            if (!this.enabled)
                this.hide();
        }, this);
        Main.overview.connectObject('showing', () => this.hide(), this);
    }

    get enabled() {
        return this._settings.get_boolean('show-previews');
    }

    /**
     * Called whenever a button's hover state changes.
     *
     * @param {St.Button} button - a window-list button with getPreviewWindows()
     */
    buttonHoverChanged(button) {
        if (!this.enabled)
            return;

        if (!button.hover) {
            this._cancelShow();
            this._scheduleHide();
            return;
        }

        this._cancelHide();
        if (this._popup) {
            // Already showing one: switch at once while sliding along the bar
            this._showFor(button);
            return;
        }

        this._cancelShow();
        this._showId = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
            this._settings.get_int('preview-delay'), () => {
                this._showId = 0;
                if (button.hover && button.mapped)
                    this._showFor(button);
                return GLib.SOURCE_REMOVE;
            });
    }

    /**
     * Hides the popup if it belongs to this button (button going away).
     *
     * @param {St.Button} button - a window-list button
     */
    forgetButton(button) {
        if (this._button === button)
            this.hide();
    }

    hide() {
        this._cancelShow();
        this._cancelHide();
        this._button = null;

        const popup = this._popup;
        if (!popup)
            return;
        this._popup = null;

        popup.reactive = false;
        popup.ease({
            opacity: 0,
            duration: FADE_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: () => {
                Main.layoutManager.removeChrome(popup);
                popup.destroy();
            },
        });
    }

    destroy() {
        this.hide();
        this._settings.disconnectObject(this);
        Main.overview.disconnectObject(this);
    }

    _cancelShow() {
        if (this._showId)
            GLib.source_remove(this._showId);
        this._showId = 0;
    }

    _cancelHide() {
        if (this._hideId)
            GLib.source_remove(this._hideId);
        this._hideId = 0;
    }

    _scheduleHide() {
        if (this._hideId || !this._popup)
            return;

        this._hideId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_DELAY, () => {
            this._hideId = 0;
            if (!this._popup?.hover && !this._button?.hover)
                this.hide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _showFor(button) {
        const windows = button.getPreviewWindows()
            .filter(w => w.get_compositor_private());
        if (windows.length === 0) {
            this.hide();
            return;
        }

        if (this._button === button && this._popup)
            return;

        if (!this._popup) {
            this._popup = new St.BoxLayout({
                style_class: 'window-list-preview',
                reactive: true,
                track_hover: true,
                opacity: 0,
            });
            this._popup.connect('notify::hover', () => {
                if (this._popup?.hover)
                    this._cancelHide();
                else
                    this._scheduleHide();
            });
            Main.layoutManager.addTopChrome(this._popup);
            this._popup.ease({
                opacity: 255,
                duration: FADE_TIME,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }

        this._button = button;
        this._popup.destroy_all_children();
        for (const metaWindow of windows)
            this._popup.add_child(this._makeItem(metaWindow));

        this._place(button);
    }

    _makeItem(metaWindow) {
        const maxWidth = this._settings.get_int('preview-size');
        const maxHeight = Math.round(maxWidth * HEIGHT_RATIO);

        const item = new St.Button({
            style_class: 'window-list-preview-item',
            can_focus: false,
        });
        item.connect('clicked', () => {
            metaWindow.activate(global.get_current_time());
            this.hide();
        });

        const box = new St.BoxLayout({vertical: true, style_class: 'window-list-preview-box'});
        item.set_child(box);

        const thumbnail = this._makeThumbnail(metaWindow, maxWidth, maxHeight);

        const title = new St.Label({
            style_class: 'window-list-preview-title',
            text: metaWindow.title ?? '',
        });
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        title.width = maxWidth;
        box.add_child(title);
        box.add_child(thumbnail);

        return item;
    }

    _makeThumbnail(metaWindow, maxWidth, maxHeight) {
        const windowActor = metaWindow.get_compositor_private();
        const frame = metaWindow.get_frame_rect();
        const buffer = metaWindow.get_buffer_rect();
        const [width, height, scale] =
            previewSize(frame.width, frame.height, maxWidth, maxHeight);

        // Every card has the same box; the window keeps its shape, centered in it
        const card = new St.Widget({
            style_class: 'window-list-preview-thumbnail',
            layout_manager: new Clutter.BinLayout(),
            width: maxWidth,
            height: maxHeight,
        });

        // The actor also holds invisible borders and shadows: show the frame only
        const bin = new St.Widget({
            width,
            height,
            clip_to_allocation: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        card.add_child(bin);
        bin.add_child(new Clutter.Clone({
            source: windowActor,
            x: Math.round((buffer.x - frame.x) * scale),
            y: Math.round((buffer.y - frame.y) * scale),
            width: Math.round(buffer.width * scale),
            height: Math.round(buffer.height * scale),
        }));
        return card;
    }

    _place(button) {
        const popup = this._popup;
        const [popupWidth, popupHeight] = popup.get_preferred_size().slice(2);
        const [buttonX, buttonY] = button.get_transformed_position();
        const [buttonWidth] = button.get_transformed_size();
        const monitor = Main.layoutManager.findMonitorForActor(button);

        popup.set_position(
            popupX(buttonX, buttonWidth, popupWidth, monitor.x, monitor.width),
            Math.round(buttonY - popupHeight - POPUP_GAP));
    }
}
