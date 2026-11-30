// Steps for the issue 571 emulation (a Debug build with Metro: the app is sent to the test node through the
// inspector, nothing in the app is changed for it).
const { Then } = require('@cucumber/cucumber');
const { execFileSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const DIR = process.env.ISSUE571_DIR || path.join(process.env.HOME, 'Code/e2e-runs/issue571');
const OUT = path.join(DIR, 'pictures');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const get = (url) => new Promise((resolve, reject) => {
    http.get(url, (res) => { let body = ''; res.on('data', (d) => (body += d)); res.on('end', () => resolve(body)); })
        .on('error', reject);
});
const cdp = (expression) => execFileSync('node', [path.join(DIR, 'cdp571.js'), expression], {
    env: { ...process.env, CDP_PORT: process.env.CDP_PORT || '8091' }, timeout: 30000,
}).toString().trim();
const note = (line) => fs.appendFileSync(path.join(DIR, 'app-notes.log'), `${new Date().toISOString().slice(11, 19)} ${line}\n`);

const PATCH = `(() => { const NS = M('services/NetworkService').default; let fresh = false; if (!NS.__issue571) { const orig = NS.normalizeEndpoint; NS.normalizeEndpoint = (e) => (/xahau-test\\.net/.test(e) ? 'ws://127.0.0.1:6006' : orig(e)); NS.__issue571 = true; fresh = true; } const s = NS.connection ? NS.connection.getState() : {}; const onTestNode = /127\\.0\\.0\\.1:6006/.test(String(s.server && s.server.uri)); if (!onTestNode) NS.renewConnection(); return fresh ? 'sent to the test node' : (onTestNode ? 'on the test node' : 'connecting to the test node again'); })()`;
const STATE = `(() => { const NS = M('services/NetworkService').default; const s = NS.connection ? NS.connection.getState() : {}; return JSON.stringify({ status: NS.status, uri: s.server && s.server.uri, online: s.online, lastLedger: s.ledger && s.ledger.last, secLastContact: s.secLastContact && Math.round(s.secLastContact) }); })()`;

Then('the app connects to Xahau Testnet through the test node', { timeout: 120000 }, async () => {
    note(`patch: ${cdp(PATCH)}`);
    for (let i = 0; i < 30; i++) {
        await sleep(2000);
        const state = cdp(STATE);
        if (/127\.0\.0\.1:6006/.test(state) && /\\"online\\":true/.test(state)) { note(`connected: ${state}`); return; }
    }
    throw new Error(`the app is not on the test node: ${cdp(STATE)}`);
});

Then('the test node goes {string}', async (mode) => {
    note(`test node ${mode}: ${(await get(`http://127.0.0.1:6007/mode/${mode}`)).trim()}`);
});

Then('I wait {int} seconds', { timeout: 10 * 60 * 1000 }, async (seconds) => {
    await sleep(seconds * 1000);
});

Then('I note what the app knows about its node as {string}', async (label) => {
    note(`${label}: app ${cdp(STATE)} | test node ${(await get('http://127.0.0.1:6007/state')).trim()}`);
});

Then('I keep a picture named {string}', async (name) => {
    fs.mkdirSync(OUT, { recursive: true });
    execFileSync('xcrun', ['simctl', 'io', device.id, 'screenshot', path.join(OUT, `${name}.png`)], { timeout: 20000 });
});

Then('I unlock the app for issue 571 if it is locked', { timeout: 60000 }, async () => {
    try {
        await waitFor(element(by.id('lock-overlay'))).toExist().withTimeout(8000);
    } catch (e) {
        return;
    }
    const { getCurrentTestPasscode } = require('../helpers/testCredentials');
    const passcode = getCurrentTestPasscode();
    for (const digit of passcode) {
        await element(by.id(`${digit}-key`)).tap();
    }
});

Then('I close a system alert if one shows', { timeout: 30000 }, async () => {
    for (const label of ['OK', 'Close', 'Cancel']) {
        try {
            await element(by.label(label).and(by.type('_UIAlertControllerActionView'))).tap();
            return;
        } catch (e) { /* not this one */ }
    }
});
