// SPDX-FileCopyrightText: 2026 Abdelali
//
// SPDX-License-Identifier: GPL-2.0-or-later

// Clock at the right end of the bar: the time in bold, the date under it, and
// the seconds as a line that runs around the tile like the hand of a watch.
// The line starts at the middle of the top edge when a minute starts, so its
// end is at the middle of the right edge after 15 seconds, of the bottom edge
// after 30 and of the left edge after 45. The outline is complete when the
// minute is over; it then empties in one go and a new lap starts.
//
// The clock is drawn with cairo so that the line and the text share one tile,
// and it only works when it is on screen: one step per second, none at all
// while the bar is hidden.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

import {clockMetrics, clockTexts, msToNextSecond, traceRange, traceSegments} from './lib.js';

const TICK_TIME = 200; // ms: the line grows by one second
const WIPE_TIME = 600; // ms: the line empties when the minute is over
const HEAD = 5 / 60; // the newest five seconds of the line are brighter
const DATE_FORMAT = '%a %-d %b'; // Fri 18 Dec

// Used when the stylesheet does not give a color
const COLORS = {
    fill: {red: 0x1d, green: 0x1d, blue: 0x1d, alpha: 0xff},
    dim: {red: 0xa6, green: 0xa6, blue: 0xa6, alpha: 0xff},
    trace: {red: 0x6e, green: 0x6e, blue: 0x6e, alpha: 0xff},
};

/**
 * Lays out the texts of the clock in its tile.
 *
 * @param {Pango.Context} context - where the fonts are measured
 * @param {Pango.FontDescription} font - font family to use
 * @param {object} metrics - sizes, from clockMetrics()
 * @param {number} tileHeight - height of the tile
 * @param {{time: string, side: string, date: string}} texts - the time, what
 *   follows it in small (seconds, AM/PM) and the date; side and date may be ''
 * @returns {{width: number, height: number, items: object[]}} size of the
 *   tile and its texts: {layout, x, y, dim}
 */
export function layoutClock(context, font, metrics, tileHeight, texts) {
    const makeLayout = (text, size, weight) => {
        const description = font.copy();
        description.set_weight(weight);
        description.set_absolute_size(size * Pango.SCALE);

        // Digits of one width, so nothing moves when the time changes
        const attributes = new Pango.AttrList();
        attributes.insert(Pango.attr_font_features_new('tnum=1'));

        const layout = Pango.Layout.new(context);
        layout.set_font_description(description);
        layout.set_attributes(attributes);
        layout.set_text(text, -1);
        return layout;
    };

    // Sizes come from the same text with every digit as 0: the tile keeps
    // its width from one second to the next, and its lines their place
    const measure = (text, size, weight) => {
        const layout = makeLayout(text.replace(/\d/g, '0'), size, weight);
        const [zero] = makeLayout('0', size, weight).get_pixel_extents();
        return {
            width: layout.get_pixel_size()[0],
            baseline: layout.get_baseline() / Pango.SCALE,
            digitTop: zero.y,
            digitHeight: zero.height,
        };
    };

    const timeWeight = Pango.Weight.BOLD;
    const smallWeight = Pango.Weight.MEDIUM;
    const time = measure(texts.time, metrics.timeSize, timeWeight);
    const side = texts.side
        ? measure(texts.side, metrics.smallSize, smallWeight) : null;
    const date = texts.date
        ? measure(texts.date, metrics.smallSize, smallWeight) : null;

    const sideGap = Math.round(metrics.timeSize * 0.2);
    const lineWidth = time.width + (side ? sideGap + side.width : 0);
    const contentWidth = Math.max(lineWidth, date?.width ?? 0);
    const width = contentWidth + 2 * metrics.padding;

    // The digits of the time and of the date make the block that is centered;
    // with a date it sits a little higher, to leave room for the letters
    // that go under the line (g, p, y)
    const blockHeight = time.digitHeight +
        (date ? metrics.gap + date.digitHeight : 0);
    const top = Math.round((tileHeight - blockHeight) / 2) -
        (date ? Math.round(metrics.stroke / 2) : 0);
    const lineX = Math.round((width - lineWidth) / 2);
    const timeY = top - time.digitTop;

    const items = [{
        layout: makeLayout(texts.time, metrics.timeSize, timeWeight),
        x: lineX,
        y: timeY,
        dim: false,
    }];
    if (side) {
        items.push({
            layout: makeLayout(texts.side, metrics.smallSize, smallWeight),
            x: lineX + time.width + sideGap,
            y: Math.round(timeY + time.baseline - side.baseline),
            dim: true,
        });
    }
    if (date) {
        items.push({
            layout: makeLayout(texts.date, metrics.smallSize, smallWeight),
            x: Math.round((width - date.width) / 2),
            y: top + time.digitHeight + metrics.gap - date.digitTop,
            dim: true,
        });
    }

    return {width, height: tileHeight, items};
}

/**
 * Draws the clock: its tile, the seconds line on the tile's edge, the texts.
 *
 * @param {cairo.Context} cr - where to draw; the tile starts at 0, 0
 * @param {{width: number, height: number, items: object[]}} tile - from
 *   layoutClock()
 * @param {object} metrics - sizes, from clockMetrics()
 * @param {number[]} range - lit part of the outline, from traceRange()
 * @param {{text: object, dim: object, fill: object, trace: object}} colors -
 *   each with red, green, blue and alpha from 0 to 255
 */
export function paintClock(cr, tile, metrics, range, colors) {
    const setColor = c =>
        cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, c.alpha / 255);
    const inset = metrics.stroke / 2;
    const [width, height] = [tile.width - metrics.stroke, tile.height - metrics.stroke];
    const radius = Math.max(0, metrics.radius - inset);

    const addOutline = (from, to) => {
        for (const s of traceSegments(width, height, radius, from, to)) {
            if ('cx' in s) {
                cr.arc(inset + s.cx, inset + s.cy, s.r, s.a1, s.a2);
            } else {
                cr.lineTo(inset + s.x1, inset + s.y1);
                cr.lineTo(inset + s.x2, inset + s.y2);
            }
        }
    };

    // The tile, in the shape of the line that runs on its edge
    cr.newPath();
    addOutline(0, 1);
    cr.closePath();
    setColor(colors.fill);
    cr.fillPreserve();
    cr.setLineWidth(metrics.stroke);
    cr.stroke();

    // The seconds: the minute so far, then its newest part brighter
    const [from, to] = range;
    const head = Math.max(from, to - HEAD);
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    for (const [start, end, color] of [[from, head, colors.trace], [head, to, colors.text]]) {
        if (end <= start)
            continue;
        cr.newPath();
        addOutline(start, end);
        setColor(color);
        cr.stroke();
    }

    for (const item of tile.items) {
        setColor(item.dim ? colors.dim : colors.text);
        cr.moveTo(item.x, item.y);
        PangoCairo.show_layout(cr, item.layout);
    }
}

export class Clock extends St.DrawingArea {
    static {
        GObject.registerClass({
            Properties: {
                // How far the seconds line goes, see traceRange()
                'sweep': GObject.ParamSpec.double(
                    'sweep', 'sweep', 'sweep',
                    GObject.ParamFlags.READWRITE,
                    0, 2, 0),
            },
        }, this);
    }

    /**
     * @param {Gio.Settings} settings - extension settings
     */
    constructor(settings) {
        super({style_class: 'window-list-clock'});

        this._settings = settings;
        this._sweep = 0;
        this._second = -1;
        this._tickId = 0;
        this._tile = null;
        this._font = null;
        this._colors = null;
        this._pangoContext = PangoCairo.FontMap.get_default().create_context();

        this._settings.connectObject(
            'changed::show-clock', () => this._syncVisible(),
            'changed::clock-show-date', () => this._update(false),
            'changed::clock-show-seconds', () => this._update(false),
            this);

        this._interfaceSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
        this._interfaceSettings.connectObject(
            'changed::clock-format', () => this._update(false), this);

        this._themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._themeContext.connectObject(
            'notify::scale-factor', () => this._update(false), this);

        this.connect('style-changed', () => this._onStyleChanged());
        this.connect('notify::mapped', () => this._onMappedChanged());
        this.connect('destroy', () => this._onDestroy());

        this._syncVisible();
    }

    get sweep() {
        return this._sweep ?? 0;
    }

    set sweep(value) {
        if (this._sweep === value)
            return;
        this._sweep = value;
        this.notify('sweep');
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        if (this._tile) {
            const [, height] = this.get_surface_size();
            cr.translate(this._leftMargin,
                Math.round((height - this._tile.height) / 2));
            paintClock(cr, this._tile, this._metrics,
                traceRange(this.sweep), this._colors);
        }
        cr.$dispose();
    }

    _syncVisible() {
        this.visible = this._settings.get_boolean('show-clock');
    }

    _onStyleChanged() {
        const node = this.get_theme_node();
        const lookup = (name, fallback) => {
            const [found, color] = node.lookup_color(name, false);
            return found ? color : fallback;
        };

        this._font = node.get_font();
        this._colors = {
            text: node.get_foreground_color(),
            dim: lookup('-clock-dim-color', COLORS.dim),
            fill: lookup('-clock-fill-color', COLORS.fill),
            trace: lookup('-clock-trace-color', COLORS.trace),
        };
        this._update(false);
    }

    _onMappedChanged() {
        this._stopTicking();
        if (!this.mapped)
            return;

        this._update(false);
        this._scheduleTick();
    }

    // One timeout per tick, each aimed at the next whole second: a late tick
    // is not carried over to the following ones
    _scheduleTick() {
        const now = GLib.DateTime.new_now_local();
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
            msToNextSecond(now.get_microsecond()), () => {
                this._tickId = 0;
                this._update(true);
                this._scheduleTick();
                return GLib.SOURCE_REMOVE;
            });
    }

    _stopTicking() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
        this.remove_transition('sweep');
    }

    /**
     * Shows the current time.
     *
     * @param {boolean} animate - whether the seconds line may move there
     *   smoothly (it only does for the step from one second to the next)
     */
    _update(animate) {
        // The font and the colors come with the style, once on the stage
        if (!this._font)
            return;

        const scale = this._themeContext.scale_factor;
        const barHeight = this._settings.get_int('panel-height') * scale;
        const metrics = clockMetrics(barHeight,
            this._settings.get_boolean('clock-show-date'));

        const now = GLib.DateTime.new_now_local();
        const second = now.get_second();
        const twelveHour =
            this._interfaceSettings.get_string('clock-format') === '12h';
        const {time, seconds, period} =
            clockTexts(now.get_hour(), now.get_minute(), second, twelveHour);
        const showSeconds = this._settings.get_boolean('clock-show-seconds');

        this._metrics = metrics;
        this._tile = layoutClock(this._pangoContext, this._font, metrics,
            barHeight - 2 * metrics.margin, {
                time,
                side: [showSeconds ? seconds : '', period].filter(t => t).join(' '),
                date: metrics.twoLines ? now.format(DATE_FORMAT) : '',
            });

        // Closer to the workspace thumbnails than to the end of the bar
        this._leftMargin = Math.round(metrics.margin / 2);
        const width = this._leftMargin + this._tile.width + metrics.margin;
        if (this.width !== width)
            this.width = width;

        this._setSecond(second, animate);
        this.queue_repaint();
    }

    _setSecond(second, animate) {
        const previous = this._second;
        this._second = second;

        // A wipe that was still going on is over
        this.remove_transition('sweep');
        if (this.sweep > 1)
            this.sweep = 0;

        const animated = animate && this.mapped &&
            St.Settings.get().enable_animations;
        if (animated && second === 0 && previous === 59) {
            // The minute is over: complete the outline, then empty it
            this._easeSweep(2, WIPE_TIME, Clutter.AnimationMode.EASE_IN_OUT_QUAD,
                () => (this.sweep = 0));
        } else if (animated && second === previous + 1) {
            this._easeSweep(second / 60, TICK_TIME, Clutter.AnimationMode.EASE_OUT_QUAD);
        } else {
            this.sweep = second / 60;
        }
    }

    // Not actor.ease_property(): that one keeps full-screen windows from
    // being unredirected while it runs, which is too much for a clock tick
    _easeSweep(target, duration, mode, onComplete = null) {
        const transition = new Clutter.PropertyTransition({
            property_name: 'sweep',
            interval: new Clutter.Interval({value_type: GObject.TYPE_DOUBLE}),
            duration,
            progress_mode: mode,
            remove_on_complete: true,
        });
        this.add_transition('sweep', transition);
        transition.set_to(target);
        if (onComplete) {
            transition.connect('stopped', (_transition, finished) => {
                if (finished)
                    onComplete();
            });
        }
    }

    _onDestroy() {
        this._stopTicking();
        this._settings.disconnectObject(this);
        this._interfaceSettings.disconnectObject(this);
        this._interfaceSettings = null;
        this._themeContext.disconnectObject(this);
        this._tile = null;
    }
}
