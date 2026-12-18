// Run with: gjs -m tests/lib.test.js
import System from 'system';
import {
    reorderIndex, iconSizeFor, previewSize, popupX, orderKey, orderByMemory, visibleFraction, centerIn,
    clockMetrics, clockTexts, msToNextSecond, traceRange, traceSegments,
} from '../lib.js';

let failures = 0;
function check(name, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        print(`ok   ${name}`);
    } else {
        failures++;
        print(`FAIL ${name}\n     expected ${e}\n     got      ${a}`);
    }
}

// Four visible buttons, 100px wide: centers at 50, 150, 250, 350.
const four = [50, 150, 250, 350].map(center => ({center, visible: true}));

check('pointer still over its own slot keeps the index',
    reorderIndex(four, 0, 60), 0);
check('crossing the next button center moves right by one',
    reorderIndex(four, 0, 160), 1);
check('dragging past every button moves to the end',
    reorderIndex(four, 0, 390), 3);
check('dragging to the far left moves to the start',
    reorderIndex(four, 3, 10), 0);
check('moving left stops before the button whose center is passed',
    reorderIndex(four, 3, 140), 1);
check('not yet past the previous center keeps the index',
    reorderIndex(four, 2, 160), 2);

// Buttons of other workspaces are hidden but stay in the list.
const withHidden = [
    {center: 50, visible: true},
    {center: 0, visible: false},
    {center: 150, visible: true},
    {center: 250, visible: true},
];
check('hidden buttons are ignored when picking the target',
    reorderIndex(withHidden, 3, 100), 2);
check('moving to the end lands after the last visible button',
    reorderIndex(withHidden, 0, 300), 3);

check('alone in the list nothing moves',
    reorderIndex([{center: 50, visible: true}], 0, 500), 0);

check('icon size at the upstream height', iconSizeFor(45), 26);
check('icon size at the default height', iconSizeFor(56), 32);
check('icon size never below 16', iconSizeFor(20), 16);

// previewSize(frameWidth, frameHeight, maxWidth, maxHeight) -> [width, height, scale]
check('landscape window fills the width',
    previewSize(1920, 1080, 240, 180), [240, 135, 0.125]);
check('portrait window is limited by the height',
    previewSize(1000, 2000, 240, 180), [90, 180, 0.09]);
check('small window is never enlarged',
    previewSize(200, 100, 240, 180), [200, 100, 1]);
check('empty window gives an empty preview',
    previewSize(0, 0, 240, 180), [0, 0, 0]);

// popupX(anchorX, anchorWidth, popupWidth, monitorX, monitorWidth)
check('popup is centered over its button',
    popupX(1000, 200, 300, 0, 3000), 950);
check('popup stays inside the monitor on the left',
    popupX(10, 100, 300, 0, 3000), 0);
check('popup stays inside the monitor on the right',
    popupX(2900, 100, 300, 0, 3000), 2700);
check('popup respects a monitor that does not start at 0',
    popupX(3010, 100, 300, 3000, 2000), 3000);
check('popup wider than the monitor starts at its left edge',
    popupX(3010, 100, 2500, 3000, 2000), 3000);

// orderKey / orderByMemory: remembered button order
check('order key joins app and window id', orderKey('chrome.desktop', '0x6e00004'), 'chrome.desktop|0x6e00004');
check('order key of a grouped app button has no window id', orderKey('chrome.desktop', ''), 'chrome.desktop|');

const chromeA = {app: 'chrome', id: '0xA'};
const chromeB = {app: 'chrome', id: '0xB'};
const term = {app: 'term', id: '0xT'};
const files = {app: 'files', id: '0xF'};

check('nothing remembered keeps the current order',
    orderByMemory([], [chromeA, term]), [0, 1]);
check('same windows go back to their exact slots (shell restart)',
    orderByMemory(['term|0xT', 'chrome|0xB', 'chrome|0xA'], [chromeA, chromeB, term]), [2, 1, 0]);
check('new window ids fall back to the app slots, in current order (new login)',
    orderByMemory(['term|0x1', 'chrome|0x2', 'files|0x3', 'chrome|0x4'],
        [{app: 'chrome', id: '0x8'}, {app: 'chrome', id: '0x9'}, {app: 'term', id: '0x7'}, {app: 'files', id: '0x6'}]),
    [2, 0, 3, 1]);
check('exact matches win over app matches',
    orderByMemory(['chrome|0xZ', 'chrome|0xB'], [chromeA, chromeB]), [0, 1]);
check('windows nobody remembers go last, in current order',
    orderByMemory(['term|0xT'], [files, chromeA, term]), [2, 0, 1]);
check('remembered apps that are not open are skipped',
    orderByMemory(['files|0x1', 'term|0xT', 'chrome|0xA'], [chromeA, term]), [1, 0]);
check('grouped app buttons match by app',
    orderByMemory(['term|', 'chrome|'], [{app: 'chrome', id: ''}, {app: 'term', id: ''}]), [1, 0]);
check('an app id containing the separator still parses',
    orderByMemory(['a|b|0x1', 'term|0xT'], [term, {app: 'a|b', id: '0x1'}]), [1, 0]);

// visibleFraction(rect, monitors): share of a window that is on some screen
const screens = [{x: 0, y: 0, width: 1000, height: 800}, {x: 1000, y: 0, width: 1000, height: 800}];
check('window fully on one screen', visibleFraction({x: 100, y: 100, width: 400, height: 300}, screens), 1);
check('window across two screens is fully visible',
    visibleFraction({x: 800, y: 100, width: 400, height: 300}, screens), 1);
check('window half off the right edge', visibleFraction({x: 1800, y: 0, width: 400, height: 100}, screens), 0.5);
check('window completely off screen', visibleFraction({x: 5000, y: 5000, width: 400, height: 300}, screens), 0);
check('empty window counts as visible', visibleFraction({x: 0, y: 0, width: 0, height: 0}, screens), 1);

// centerIn(width, height, area) -> [x, y]
check('window centered in the work area',
    centerIn(400, 300, {x: 1000, y: 40, width: 1000, height: 760}), [1300, 270]);
check('window larger than the area starts at its corner',
    centerIn(1200, 900, {x: 1000, y: 40, width: 1000, height: 760}), [1000, 40]);

// clockMetrics(barHeight, showDate): sizes of the clock
check('clock at the default height: time over date',
    clockMetrics(56, true),
    {margin: 5, radius: 5, stroke: 2, padding: 11, timeSize: 22, smallSize: 13, gap: 5, twoLines: true});
check('clock without the date gets a bigger time',
    clockMetrics(56, false),
    {margin: 5, radius: 5, stroke: 2, padding: 11, timeSize: 24, smallSize: 14, gap: 5, twoLines: false});
check('a low bar has no room for the date', clockMetrics(40, true).twoLines, false);
check('the date comes back from 48 px', clockMetrics(48, true).twoLines, true);
check('clock on the lowest bar',
    clockMetrics(32, true),
    {margin: 3, radius: 3, stroke: 1, padding: 6, timeSize: 14, smallSize: 8, gap: 3, twoLines: false});
check('clock on the tallest bar',
    clockMetrics(96, true),
    {margin: 9, radius: 9, stroke: 3, padding: 19, timeSize: 37, smallSize: 22, gap: 9, twoLines: true});

// clockTexts(hour, minute, second, twelveHour)
check('24-hour time is zero-padded',
    clockTexts(9, 5, 7, false), {time: '09:05', seconds: '07', period: ''});
check('24-hour evening', clockTexts(21, 47, 32, false), {time: '21:47', seconds: '32', period: ''});
check('24-hour midnight', clockTexts(0, 0, 0, false), {time: '00:00', seconds: '00', period: ''});
check('12-hour evening', clockTexts(21, 47, 32, true), {time: '9:47', seconds: '32', period: 'PM'});
check('12-hour morning has no leading zero', clockTexts(9, 5, 7, true), {time: '9:05', seconds: '07', period: 'AM'});
check('12-hour midnight is 12 AM', clockTexts(0, 30, 0, true), {time: '12:30', seconds: '00', period: 'AM'});
check('12-hour noon is 12 PM', clockTexts(12, 0, 59, true), {time: '12:00', seconds: '59', period: 'PM'});

// msToNextSecond(microsecond)
check('a full second to wait at the start of a second', msToNextSecond(0), 1000);
check('half a second left', msToNextSecond(500000), 500);
check('part of a millisecond is rounded up, never early', msToNextSecond(999600), 1);
check('just after the second', msToNextSecond(250), 1000);

// traceRange(sweep) -> [from, to]
check('nothing lit when the minute starts', traceRange(0), [0, 0]);
check('half the outline after 30 seconds', traceRange(30 / 60), [0, 0.5]);
check('the full outline', traceRange(1), [0, 1]);
check('the wipe empties the outline from its start', traceRange(1.25), [0.25, 1]);
check('the wipe ends with nothing lit', traceRange(2), [1, 1]);
check('sweep is kept between 0 and 2', [traceRange(-1), traceRange(3)], [[0, 0], [1, 1]]);

// traceSegments(width, height, radius, from, to): outline of a 100 x 40 tile
const rounded = segments => segments.map(s =>
    Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v * 1000) / 1000])));
const endOf = segments => {
    const s = segments.at(-1);
    return 'cx' in s
        ? [Math.round(s.cx + s.r * Math.cos(s.a2)), Math.round(s.cy + s.r * Math.sin(s.a2))]
        : [Math.round(s.x2), Math.round(s.y2)];
};
check('nothing to draw for an empty part', traceSegments(100, 40, 0, 0.2, 0.2), []);
check('the first seconds run right along the top edge',
    traceSegments(100, 40, 0, 0, 0.1), [{x1: 50, y1: 0, x2: 78, y2: 0}]);
check('15 seconds end at the middle of the right edge',
    traceSegments(100, 40, 0, 0, 0.25),
    [{x1: 50, y1: 0, x2: 100, y2: 0}, {x1: 100, y1: 0, x2: 100, y2: 20}]);
check('30 seconds end at the middle of the bottom edge', endOf(traceSegments(100, 40, 0, 0, 0.5)), [50, 40]);
check('45 seconds end at the middle of the left edge', endOf(traceSegments(100, 40, 0, 0, 0.75)), [0, 20]);
check('60 seconds are back at the middle of the top edge', endOf(traceSegments(100, 40, 0, 0, 1)), [50, 0]);
check('the quarters hold with rounded corners',
    [0.25, 0.5, 0.75, 1].map(t => endOf(traceSegments(100, 40, 8, 0, t))),
    [[100, 20], [50, 40], [0, 20], [50, 0]]);
check('a full outline has five lines and four corners',
    traceSegments(100, 40, 8, 0, 1).map(s => 'cx' in s ? 'arc' : 'line').join(' '),
    'line arc line arc line arc line arc line');
check('corners turn clockwise, a quarter each',
    rounded(traceSegments(100, 40, 8, 0, 1).filter(s => 'cx' in s)),
    [
        {cx: 92, cy: 8, r: 8, a1: -1.571, a2: 0},
        {cx: 92, cy: 32, r: 8, a1: 0, a2: 1.571},
        {cx: 8, cy: 32, r: 8, a1: 1.571, a2: 3.142},
        {cx: 8, cy: 8, r: 8, a1: 3.142, a2: 4.712},
    ]);
check('a part can start anywhere (the wipe)',
    traceSegments(100, 40, 0, 0.75, 1),
    [{x1: 0, y1: 20, x2: 0, y2: 0}, {x1: 0, y1: 0, x2: 50, y2: 0}]);
check('a radius too big for the tile is reduced',
    traceSegments(100, 40, 50, 0, 1).find(s => 'cx' in s).r, 20);

if (failures > 0) {
    print(`${failures} failure(s)`);
    System.exit(1);
}
print('all passed');
