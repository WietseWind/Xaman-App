/* eslint-disable no-await-in-loop */
// Settings > Open Source Licenses (issue 645): the long list.
const assert = require('assert');
const { execFileSync } = require('child_process');
const { Then } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidSerial } = require('../helpers/androidSerial');
const { androidHasTestId } = require('../helpers/tapById');

const LIST = 'oss-licenses-list';
const LAST = 'oss-license-row-last';
const LAST_TEXT = 'oss-license-text-last';

const isAndroid = () => device.getPlatform() === 'android';
const sleep = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const adb = (...args) => execFileSync('adb', ['-s', androidSerial(), ...args], { encoding: 'utf8', timeout: 15000 });

// A fast swipe in the middle of the screen: the list goes on by itself for many rows.
const androidFling = (direction = 'up') => {
    const size = adb('shell', 'wm', 'size').match(/(\d+)x(\d+)\s*$/m);
    assert.ok(size, 'adb gave no screen size');
    const x = Math.round(Number(size[1]) / 2);
    const low = Math.round(Number(size[2]) * 0.72);
    const high = Math.round(Number(size[2]) * 0.28);
    const [from, to] = direction === 'up' ? [low, high] : [high, low];
    adb('shell', 'input', 'swipe', String(x), String(from), String(x), String(to), '70');
};

// The row of the licences is the last row of Settings: on a small phone it is below the screen.
Then('I scroll the settings to their end', async () => {
    if (isAndroid()) {
        androidFling('up');
        await sleep(800);
        return;
    }
    await element(by.id('settings-scroll')).scrollTo('bottom');
});

// The next feature must find Settings at its start again.
Then('I scroll the settings back to the start', async () => {
    if (isAndroid()) {
        androidFling('down');
        await sleep(800);
        return;
    }
    await element(by.id('settings-scroll')).scrollTo('top');
});

// The list is virtual: its rows are made while it scrolls, so the end of the list moves away some times before
// the last entry is there.
Then('I scroll the Open Source Licenses list to its last entry', { timeout: 15 * 60 * 1000 }, async () => {
    if (isAndroid()) {
        for (let i = 0; i < 400; i += 1) {
            if (i % 4 === 0 && (await androidHasTestId(LAST))) {
                return;
            }
            androidFling();
            await sleep(350);
        }
        assert.equal(await androidHasTestId(LAST), true, 'the last entry of the list did not come on screen');
        return;
    }
    for (let i = 0; i < 80; i += 1) {
        await element(by.id(LIST)).scrollTo('bottom');
        try {
            await waitFor(element(by.id(LAST)))
                .toBeVisible()
                .withTimeout(700);
            return;
        } catch (e) {
            // more rows were made below: scroll again
        }
    }
    throw new Error('the last entry of the list did not come on screen');
});

// The licence text opens under the entry: when the entry is at the lower edge, the text is below the screen.
Then(
    'the last entry of the Open Source Licenses list should show its licence text',
    { timeout: 2 * 60 * 1000 },
    async () => {
        if (isAndroid()) {
            for (let i = 0; i < 6; i += 1) {
                if (await androidHasTestId(LAST_TEXT)) {
                    return;
                }
                androidFling();
                await sleep(500);
            }
            throw new Error('the licence text of the last entry did not show');
        }
        await element(by.id(LIST)).scrollTo('bottom');
        await waitFor(element(by.id(LAST_TEXT)))
            .toExist()
            .withTimeout(10000);
    },
);
