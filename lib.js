// SPDX-FileCopyrightText: 2026 Abdelali
//
// SPDX-License-Identifier: GPL-2.0-or-later

// Pure helpers, kept free of GNOME Shell imports so they can be tested with plain gjs.

/**
 * Where a dragged button should sit in the window list.
 *
 * @param {{center: number, visible: boolean}[]} children - the list's buttons in
 *   their current order: horizontal center in list coordinates, and whether shown
 *   (buttons of other workspaces stay in the list, hidden)
 * @param {number} sourceIndex - current index of the dragged button
 * @param {number} x - pointer position in list coordinates
 * @returns {number} the index to give the dragged button (may equal sourceIndex)
 */
export function reorderIndex(children, sourceIndex, x) {
    let lastVisible = -1;

    for (let i = 0; i < children.length; i++) {
        if (i === sourceIndex || !children[i].visible)
            continue;

        if (x < children[i].center)
            return i > sourceIndex ? i - 1 : i;

        lastVisible = i;
    }

    if (lastVisible === -1)
        return sourceIndex;

    return lastVisible > sourceIndex ? lastVisible : lastVisible + 1;
}

/**
 * Icon size that fits a bar of the given height, keeping upstream's proportions.
 *
 * @param {number} panelHeight - bar height in logical pixels
 * @returns {number} icon size in logical pixels
 */
export function iconSizeFor(panelHeight) {
    return Math.max(16, Math.round(panelHeight * 0.57));
}

/**
 * Size of a window preview that fits a box without distorting the window.
 * Small windows keep their real size.
 *
 * @param {number} frameWidth - window width
 * @param {number} frameHeight - window height
 * @param {number} maxWidth - box width
 * @param {number} maxHeight - box height
 * @returns {number[]} [width, height, scale]
 */
export function previewSize(frameWidth, frameHeight, maxWidth, maxHeight) {
    if (frameWidth <= 0 || frameHeight <= 0)
        return [0, 0, 0];

    const scale = Math.min(maxWidth / frameWidth, maxHeight / frameHeight, 1);
    return [Math.round(frameWidth * scale), Math.round(frameHeight * scale), scale];
}

/**
 * Horizontal position of a popup centered over its anchor, kept on the monitor.
 *
 * @param {number} anchorX - anchor left edge
 * @param {number} anchorWidth - anchor width
 * @param {number} popupWidth - popup width
 * @param {number} monitorX - monitor left edge
 * @param {number} monitorWidth - monitor width
 * @returns {number} popup left edge
 */
export function popupX(anchorX, anchorWidth, popupWidth, monitorX, monitorWidth) {
    const centered = Math.round(anchorX + (anchorWidth - popupWidth) / 2);
    const max = monitorX + monitorWidth - popupWidth;
    return Math.max(monitorX, Math.min(centered, max));
}

/**
 * Key saved for one button of the remembered order.
 *
 * @param {string} app - app id, e.g. google-chrome.desktop
 * @param {string} id - window id ('' for a button that groups an app)
 * @returns {string} the key
 */
export function orderKey(app, id) {
    return `${app}|${id}`;
}

/**
 * Order of the buttons according to the remembered order.
 *
 * A remembered key first takes the button with the same window (windows keep
 * their id across a shell restart), then any button of the same app (new ids
 * after a new login: windows of an app take that app's slots in turn).
 * Buttons nobody remembers go last, in their current order.
 *
 * @param {string[]} saved - remembered keys, from orderKey()
 * @param {{app: string, id: string}[]} items - the buttons, in current order
 * @returns {number[]} indices into items, in the new order
 */
export function orderByMemory(saved, items) {
    const entries = saved.map(key => {
        const cut = key.lastIndexOf('|');
        return {app: key.slice(0, cut), id: key.slice(cut + 1)};
    });
    const slots = new Array(entries.length).fill(-1);
    const used = new Set();

    const take = (s, match) => {
        const i = items.findIndex((item, k) => !used.has(k) && match(item));
        if (i >= 0) {
            slots[s] = i;
            used.add(i);
        }
    };

    entries.forEach((e, s) => {
        if (e.id)
            take(s, item => item.app === e.app && item.id === e.id);
    });
    entries.forEach((e, s) => {
        if (slots[s] < 0)
            take(s, item => item.app === e.app);
    });

    const order = slots.filter(i => i >= 0);
    items.forEach((_item, i) => {
        if (!used.has(i))
            order.push(i);
    });
    return order;
}

/**
 * Share of a window's area that lies on a screen (screens do not overlap).
 *
 * @param {{x: number, y: number, width: number, height: number}} rect - window frame
 * @param {{x: number, y: number, width: number, height: number}[]} monitors - screens
 * @returns {number} 0 (nothing visible) to 1 (fully visible)
 */
export function visibleFraction(rect, monitors) {
    const area = rect.width * rect.height;
    if (area <= 0)
        return 1;

    let visible = 0;
    for (const m of monitors) {
        const w = Math.min(rect.x + rect.width, m.x + m.width) - Math.max(rect.x, m.x);
        const h = Math.min(rect.y + rect.height, m.y + m.height) - Math.max(rect.y, m.y);
        if (w > 0 && h > 0)
            visible += w * h;
    }
    return Math.min(1, visible / area);
}

/**
 * Position that centers a window in an area; a window too big starts at its corner.
 *
 * @param {number} width - window width
 * @param {number} height - window height
 * @param {{x: number, y: number, width: number, height: number}} area - work area
 * @returns {number[]} [x, y]
 */
export function centerIn(width, height, area) {
    return [
        area.x + Math.max(0, Math.round((area.width - width) / 2)),
        area.y + Math.max(0, Math.round((area.height - height) / 2)),
    ];
}

/**
 * Sizes of the clock for a bar height. The clock is a tile as tall as the
 * workspace thumbnails; the date gets its own line when the bar is tall enough.
 *
 * @param {number} barHeight - bar height in pixels
 * @param {boolean} showDate - whether the date is wanted
 * @returns {{margin: number, radius: number, stroke: number, padding: number,
 *   timeSize: number, smallSize: number, gap: number, twoLines: boolean}}
 *   margin: space above and below the tile; stroke: width of the seconds
 *   trace; padding: space left and right of the text; timeSize and smallSize:
 *   font sizes; gap: space between the two lines
 */
export function clockMetrics(barHeight, showDate) {
    const twoLines = showDate && barHeight >= 48;
    const timeSize = Math.round(barHeight * (twoLines ? 0.39 : 0.43));

    return {
        margin: Math.max(2, Math.round(barHeight * 0.09)),
        radius: Math.max(3, Math.round(barHeight * 0.09)),
        stroke: Math.max(1, Math.round(barHeight / 28)),
        padding: Math.round(barHeight * 0.2),
        timeSize,
        smallSize: Math.round(twoLines ? barHeight * 0.23 : timeSize * 0.6),
        gap: Math.round(barHeight * 0.09),
        twoLines,
    };
}

/**
 * Texts of the clock for a time of day.
 *
 * @param {number} hour - 0 to 23
 * @param {number} minute - 0 to 59
 * @param {number} second - 0 to 59
 * @param {boolean} twelveHour - 12-hour clock with AM/PM instead of 24-hour
 * @returns {{time: string, seconds: string, period: string}} period is ''
 *   on a 24-hour clock
 */
export function clockTexts(hour, minute, second, twelveHour) {
    const two = n => String(n).padStart(2, '0');
    const shown = twelveHour ? hour % 12 || 12 : two(hour);

    let period = '';
    if (twelveHour)
        period = hour < 12 ? 'AM' : 'PM';

    return {time: `${shown}:${two(minute)}`, seconds: two(second), period};
}

/**
 * Time to wait so that the next clock tick falls on a whole second.
 *
 * @param {number} microsecond - microseconds elapsed in the current second
 * @returns {number} milliseconds, at least 1
 */
export function msToNextSecond(microsecond) {
    return Math.max(1, Math.ceil((1000000 - microsecond) / 1000));
}

/**
 * Part of the clock's outline that is lit, as fractions of the outline.
 *
 * The outline is drawn from its start as the minute goes by: a sweep of 0.5
 * lights the first half. Above 1 the lit part empties from its start, which
 * animates the wipe at the end of a minute: 1 is the full outline, 2 nothing.
 *
 * @param {number} sweep - 0 to 2
 * @returns {number[]} [from, to], both 0 to 1
 */
export function traceRange(sweep) {
    const s = Math.max(0, Math.min(sweep, 2));
    return s <= 1 ? [0, s] : [s - 1, 1];
}

/**
 * Pieces of a rounded rectangle's outline between two fractions of its length,
 * going clockwise from the middle of the top edge. A quarter of the way is the
 * middle of the right edge and half way the middle of the bottom edge, where
 * the hand of a watch would point.
 *
 * @param {number} width - rectangle width
 * @param {number} height - rectangle height
 * @param {number} radius - corner radius
 * @param {number} from - start of the part, 0 to 1
 * @param {number} to - end of the part, 0 to 1
 * @returns {object[]} lines {x1, y1, x2, y2} and corner arcs
 *   {cx, cy, r, a1, a2} (angles in radians, clockwise, 0 pointing right)
 */
export function traceSegments(width, height, radius, from, to) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    const quarter = Math.PI / 2;
    const [w, h] = [width, height];
    const parts = [
        {x1: w / 2, y1: 0, x2: w - r, y2: 0},
        {cx: w - r, cy: r, a: -quarter},
        {x1: w, y1: r, x2: w, y2: h - r},
        {cx: w - r, cy: h - r, a: 0},
        {x1: w - r, y1: h, x2: r, y2: h},
        {cx: r, cy: h - r, a: quarter},
        {x1: 0, y1: h - r, x2: 0, y2: r},
        {cx: r, cy: r, a: 2 * quarter},
        {x1: r, y1: 0, x2: w / 2, y2: 0},
    ];
    const lengths = parts.map(p =>
        'cx' in p ? r * quarter : Math.abs(p.x2 - p.x1) + Math.abs(p.y2 - p.y1));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    const clamp = t => Math.max(0, Math.min(t, 1)) * total;
    const [start, end] = [clamp(from), clamp(to)];

    const segments = [];
    let position = 0;
    parts.forEach((p, i) => {
        const length = lengths[i];
        const a = Math.max(start, position);
        const b = Math.min(end, position + length);
        position += length;
        if (length <= 0 || b <= a)
            return;

        const t1 = (a - (position - length)) / length;
        const t2 = (b - (position - length)) / length;
        if ('cx' in p) {
            segments.push({
                cx: p.cx, cy: p.cy, r,
                a1: p.a + t1 * quarter, a2: p.a + t2 * quarter,
            });
        } else {
            segments.push({
                x1: p.x1 + (p.x2 - p.x1) * t1, y1: p.y1 + (p.y2 - p.y1) * t1,
                x2: p.x1 + (p.x2 - p.x1) * t2, y2: p.y1 + (p.y2 - p.y1) * t2,
            });
        }
    });
    return segments;
}
