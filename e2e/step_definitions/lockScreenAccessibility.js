// While the app is locked, the lock screen is the only content for assistive technology (screen readers,
// switch control): the keypad is there, the screen under the lock screen is not.
const assert = require('assert');
const { Given } = require('@cucumber/cucumber');
const { element, by, waitFor, device } = require('detox');

const { androidAccessibilityDumpXml } = require('../helpers/tapById');

// of the lock screen
const KEYPAD = ['1-key', '5-key', '0-key'];
// of the screens under it: the Home tab screen and the tab bar
const UNDER = ['home-tab-view', 'network-switch-button', 'account-switch-button', 'tab, 1 out of 5', 'tab, 5 out of 5'];
const UNDER_IPHONE = ['home-tab-view', 'network-switch-button', 'tab-Home', 'tab-Settings'];

const exists = async (testId) => {
    try {
        await waitFor(element(by.id(testId))).toExist().withTimeout(1500);
        return true;
    } catch (e) {
        return false;
    }
};

Given('the lock screen is the only content for assistive technology', async () => {
    if (device.getPlatform() === 'android') {
        const xml = await androidAccessibilityDumpXml();
        const keys = KEYPAD.filter((id) => xml.indexOf(id) !== -1);
        assert.deepStrictEqual(keys, KEYPAD, 'the keypad of the lock screen is not in the accessibility tree');
        const under = UNDER.filter((id) => xml.indexOf(id) !== -1);
        assert.deepStrictEqual(under, [], 'the accessibility tree holds content from under the lock screen');
        return;
    }
    if (!process.env.E2E_IOS_DEVICE) {
        // Detox on a simulator reads the views of the app, not its accessibility tree: nothing to read here.
        // The driver of a physical iPhone (WebDriverAgent) reads that tree: the check is done there.
        return;
    }
    for (const id of KEYPAD) {
        assert(await exists(id), `${id} of the lock screen is not in the accessibility tree`);
    }
    const under = [];
    for (const id of UNDER_IPHONE) {
        if (await exists(id)) under.push(id);
    }
    assert.deepStrictEqual(under, [], 'the accessibility tree holds content from under the lock screen');
});
