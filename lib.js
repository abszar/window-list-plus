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
