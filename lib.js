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
