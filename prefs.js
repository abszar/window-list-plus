// SPDX-FileCopyrightText: 2013 Florian Müllner <fmuellner@gnome.org>
// SPDX-FileCopyrightText: 2014 Sylvain Pasche <sylvain.pasche@gmail.com>
//
// SPDX-License-Identifier: GPL-2.0-or-later

// -*- mode: js2; indent-tabs-mode: nil; js2-basic-offset: 4 -*-
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

class WindowListPrefsWidget extends Adw.PreferencesPage {
    static {
        GObject.registerClass(this);
    }

    constructor(settings) {
        super();

        this._actionGroup = new Gio.SimpleActionGroup();
        this.insert_action_group('window-list', this._actionGroup);

        this._settings = settings;
        this._actionGroup.add_action(
            this._settings.create_action('grouping-mode'));
        this._actionGroup.add_action(
            this._settings.create_action('show-on-all-monitors'));
        this._actionGroup.add_action(
            this._settings.create_action('display-all-workspaces'));

        const groupingGroup = new Adw.PreferencesGroup({
            title: _('Window Grouping'),
        });
        this.add(groupingGroup);

        const modes = [
            {mode: 'never', title: _('Never group windows')},
            {mode: 'auto', title: _('Group windows when space is limited')},
            {mode: 'always', title: _('Always group windows')},
        ];

        for (const {mode, title} of modes) {
            const check = new Gtk.CheckButton({
                action_name: 'window-list.grouping-mode',
                action_target: new GLib.Variant('s', mode),
            });
            const row = new Adw.ActionRow({
                activatable_widget: check,
                title,
            });
            row.add_prefix(check);
            groupingGroup.add(row);
        }

        const miscGroup = new Adw.PreferencesGroup();
        this.add(miscGroup);

        let toggle = new Gtk.Switch({
            action_name: 'window-list.show-on-all-monitors',
            valign: Gtk.Align.CENTER,
        });
        let row = new Adw.ActionRow({
            title: _('Show on all monitors'),
            activatable_widget: toggle,
        });
        row.add_suffix(toggle);
        miscGroup.add(row);

        toggle = new Gtk.Switch({
            action_name: 'window-list.display-all-workspaces',
            valign: Gtk.Align.CENTER,
        });
        this._settings.bind('display-all-workspaces',
            toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
        row = new Adw.ActionRow({
            title: _('Show windows from all workspaces'),
            activatable_widget: toggle,
        });
        row.add_suffix(toggle);
        miscGroup.add(row);

        const heightRow = Adw.SpinRow.new_with_range(32, 96, 2);
        heightRow.title = _('Bar height');
        heightRow.subtitle = _('In pixels; upstream Window List is about 45');
        this._settings.bind('panel-height',
            heightRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        miscGroup.add(heightRow);

        const previewGroup = new Adw.PreferencesGroup({
            title: _('Window Previews'),
        });
        this.add(previewGroup);

        const previewRow = new Adw.SwitchRow({
            title: _('Show window previews'),
            subtitle: _('Live preview of a window when hovering its button'),
        });
        this._settings.bind('show-previews',
            previewRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        previewGroup.add(previewRow);

        const delayRow = Adw.SpinRow.new_with_range(0, 2000, 50);
        delayRow.title = _('Preview delay');
        delayRow.subtitle = _('Milliseconds of hovering before the preview appears');
        this._settings.bind('preview-delay',
            delayRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        previewGroup.add(delayRow);

        const sizeRow = Adw.SpinRow.new_with_range(120, 480, 20);
        sizeRow.title = _('Preview size');
        sizeRow.subtitle = _('Largest preview width, in pixels');
        this._settings.bind('preview-size',
            sizeRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        previewGroup.add(sizeRow);

        for (const row of [delayRow, sizeRow]) {
            this._settings.bind('show-previews',
                row, 'sensitive', Gio.SettingsBindFlags.GET);
        }

        const clockGroup = new Adw.PreferencesGroup({
            title: _('Clock'),
        });
        this.add(clockGroup);

        const clockRow = new Adw.SwitchRow({
            title: _('Show the clock'),
            subtitle: _('At the right end of the bar; a line runs around it once per minute'),
        });
        this._settings.bind('show-clock',
            clockRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        clockGroup.add(clockRow);

        const dateRow = new Adw.SwitchRow({
            title: _('Show the date'),
            subtitle: _('Under the time, on a bar of 48 pixels or more'),
        });
        this._settings.bind('clock-show-date',
            dateRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        clockGroup.add(dateRow);

        const secondsRow = new Adw.SwitchRow({
            title: _('Show the seconds as digits'),
            subtitle: _('Small, next to the time'),
        });
        this._settings.bind('clock-show-seconds',
            secondsRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        clockGroup.add(secondsRow);

        for (const row of [dateRow, secondsRow]) {
            this._settings.bind('show-clock',
                row, 'sensitive', Gio.SettingsBindFlags.GET);
        }

        const taskGroup = new Adw.PreferencesGroup({
            title: _('Task Manager'),
        });
        this.add(taskGroup);

        const shortcutRow = new Adw.SwitchRow({
            title: _('Open it with Ctrl+Shift+Esc'),
            subtitle: _('Opens System Monitor on its Processes tab, to end a frozen app'),
        });
        this._settings.bind('task-manager-shortcut-enabled',
            shortcutRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        taskGroup.add(shortcutRow);
    }
}

export default class WindowListPrefs extends ExtensionPreferences {
    getPreferencesWidget() {
        return new WindowListPrefsWidget(this.getSettings());
    }
}
