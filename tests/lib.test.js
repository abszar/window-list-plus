// Run with: gjs -m tests/lib.test.js
import System from 'system';
import {reorderIndex, iconSizeFor} from '../lib.js';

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

if (failures > 0) {
    print(`${failures} failure(s)`);
    System.exit(1);
}
print('all passed');
