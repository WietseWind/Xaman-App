/* eslint-disable no-await-in-loop */
// Settings > Advanced > Developer settings (issue 745): the fast taps on the version, the question of
// "Clear resolver cache", and the rows of "Feature tests".
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Given, Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const {
    androidHasTestId,
    androidLayoutByTestId,
    androidDumpIncludes,
    clickAndroidLabel,
    waitUntilAndroidText,
} = require('../helpers/tapById');

// The app counts a tap for the same series when it comes less than 500 ms after the tap before it
// (MAX_PRESS_GAP_MS of MultiPressDetector). The taps of a step must be well inside that time, or the step
// says nothing about the count.
const MAX_TAP_GAP_MS = 400;
const SCROLL = 'developer-settings-scroll';

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const adbShell = (script, timeout = 20000) =>
    execFileSync('adb', ['-s', androidSerial(), 'shell', script], { encoding: 'utf8', timeout });

// Android: all taps of the series in one shell on the device (a new `adb` process for each tap is too slow),
// with the time of the device after each tap. Gives the longest time between two taps.
const androidFastTaps = async (testId, times) => {
    const layout = await androidLayoutByTestId(testId);
    assert.ok(layout, `the screen has no '${testId}'`);
    const { bounds } = layout;
    const x = Math.round((bounds.x1 + bounds.x2) / 2);
    const y = Math.round((bounds.y1 + bounds.y2) / 2);
    const out = adbShell(`i=0; while [ $i -lt ${times} ]; do input tap ${x} ${y}; date +%s%N; i=$((i+1)); done`);
    const stamps = out
        .split(/\s+/)
        .filter((value) => /^\d{16,}$/.test(value))
        .map((value) => Number(BigInt(value) / 1000000n));
    assert.equal(stamps.length, times, `the device gave ${stamps.length} tap times for ${times} taps: ${out}`);
    let longest = 0;
    for (let i = 1; i < stamps.length; i += 1) {
        longest = Math.max(longest, stamps[i] - stamps[i - 1]);
    }
    return longest;
};

const has = async (testId, timeoutMs = 500) => {
    if (isAndroid()) {
        return androidHasTestId(testId);
    }
    try {
        await waitFor(element(by.id(testId))).toExist().withTimeout(timeoutMs);
        return true;
    } catch (e) {
        return false;
    }
};

// A series of taps with no more than MAX_TAP_GAP_MS between two taps. When the device was too slow for that
// (Android), the series is made again after a pause: a pause starts a new count in the app, so taps of two
// series never add up.
Then('I tap {int} times fast on {string}', { timeout: 90 * 1000 }, async (times, testId) => {
    if (!isAndroid()) {
        // Detox sends the taps of a multi tap one after the other with no wait between them
        await element(by.id(testId)).multiTap(times);
        return;
    }
    const gaps = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const longest = await androidFastTaps(testId, times);
        gaps.push(longest);
        if (longest <= MAX_TAP_GAP_MS) {
            return;
        }
        // the series was too slow to say something: it counts for nothing, also not in the app
        await sleep(1500);
        // (a slow series can not open the screen that the fast series must open: stop when it did)
        if (!(await androidHasTestId(testId))) {
            throw new Error(`'${testId}' went away after a series of taps that was too slow (${longest} ms)`);
        }
    }
    throw new Error(`the device was too slow for ${times} fast taps: longest times between two taps ${gaps} ms`);
});

Given('{string} should not come in {int} sec', { timeout: 120 * 1000 }, async (testId, seconds) => {
    const deadline = Date.now() + seconds * 1000;
    do {
        assert.ok(!(await has(testId, 300)), `'${testId}' came on the screen`);
        await sleep(300);
    } while (Date.now() < deadline);
});

Given('the question of the developer panel should say {string}', { timeout: 60 * 1000 }, async (text) => {
    if (isAndroid()) {
        await waitUntilAndroidText(text, 15000);
        return;
    }
    await waitFor(element(by.label(text)).atIndex(0))
        .toExist()
        .withTimeout(15000);
});

// A button of the dialog, by its text. On Android the dialog is a window of its own: the button is in the
// UI dump with its text (some Android versions show it in capitals).
Then('I answer the question of the developer panel with {string}', { timeout: 60 * 1000 }, async (label) => {
    if (isAndroid()) {
        const deadline = Date.now() + 15000;
        do {
            if ((await clickAndroidLabel(label)) || (await clickAndroidLabel(label.toUpperCase()))) {
                return;
            }
            await sleep(500);
        } while (Date.now() < deadline);
        throw new Error(`the dialog has no button "${label}"`);
    }
    await element(by.label(label).and(by.type('_UIAlertControllerActionView'))).tap();
});

// A row of the panel can be below the screen on a small phone or with a large font.
Then('I bring the row {string} of the developer panel on screen', { timeout: 60 * 1000 }, async (testId) => {
    if (isAndroid()) {
        // the UI dump has only what is on the screen
        for (let i = 0; i < 6 && !(await androidHasTestId(testId)); i += 1) {
            adbShell('input swipe 540 1500 540 900 300');
            await sleep(600);
        }
        assert.ok(await androidHasTestId(testId), `the panel has no row '${testId}'`);
        assert.ok(await androidDumpIncludes(testId));
        return;
    }
    await waitFor(element(by.id(testId)))
        .toBeVisible()
        .whileElement(by.id(SCROLL))
        .scroll(120, 'down');
});
