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

// The app goes to the test node in place of the node of Xahau Testnet. With `two`, the network has a second
// node (the real one, healthy): what the app does with a stale first node when there is a next node.
const patch = (two) => `(() => { const NS = M('services/NetworkService').default; const want = ${two ? 'true' : 'false'}; if (!NS.__issue571) { NS.__issue571 = { normalize: NS.normalizeEndpoint, getNetwork: NS.getNetwork, mode: undefined }; } const o = NS.__issue571; NS.normalizeEndpoint = (e) => (e === 'wss://xahau-test.net' ? 'ws://127.0.0.1:6006' : e === 'wss://second.test' ? 'wss://xahau-test.net' : o.normalize(e)); NS.getNetwork = want ? (() => { const real = o.getNetwork(); return new Proxy(real, { get: (t, k) => { if (k === 'nodes') return [{ endpoint: 'wss://xahau-test.net' }, { endpoint: 'wss://second.test' }]; if (k === 'defaultNode') return { endpoint: 'wss://xahau-test.net' }; const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } }); }) : o.getNetwork; const changed = o.mode !== want; o.mode = want; const s = NS.connection ? NS.connection.getState() : {}; const uri = String(s.server && s.server.uri); const onTestNode = /127\\.0\\.0\\.1:6006/.test(uri) || (want && /xahau-test\\.net/.test(uri) && NS.__issue571.left); if (changed || !onTestNode) { if (NS.resetLedgerFreshness) NS.resetLedgerFreshness(); NS.renewConnection(); return 'sent to the test node (' + (want ? 'two nodes' : 'one node') + ')'; } return 'on the test node set-up'; })()`;
let twoNodes = false;
const STATE = `(() => { const NS = M('services/NetworkService').default; const s = NS.connection ? NS.connection.getState() : {}; return JSON.stringify({ status: NS.status, uri: s.server && s.server.uri, online: s.online, lastLedger: s.ledger && s.ledger.last, fresh: NS.isLedgerFresh ? NS.isLedgerFresh() : 'n/a' }); })()`;

const useTestNode = async () => {
    note(`patch: ${cdp(patch(twoNodes))}`);
    for (let i = 0; i < 30; i++) {
        await sleep(2000);
        const state = cdp(STATE);
        if (/\\"online\\":true/.test(state)) { note(`connected: ${state}`); return; }
    }
    throw new Error(`the app is not on the test node: ${cdp(STATE)}`);
};

Then('the app connects to Xahau Testnet through the test node', { timeout: 120000 }, async () => {
    twoNodes = false;
    await useTestNode();
});

Then('the app has the test node as its first node, and a healthy node as its second', { timeout: 120000 }, async () => {
    twoNodes = true;
    await useTestNode();
});

// the app can be started again between scenarios: it then has to go to the test node again
Then('the app keeps its test node set-up', { timeout: 120000 }, async () => {
    const state = cdp(`(() => { const NS = M('services/NetworkService').default; return String(!!NS.__issue571); })()`);
    if (!/true/.test(state)) await useTestNode();
});

Then('the test node goes {string} in {int} seconds', async (mode, seconds) => {
    setTimeout(() => { get(`http://127.0.0.1:6007/mode/${mode}`).then((body) => note(`test node ${mode} (planned): ${body.trim().slice(0, 80)}`), () => undefined); }, seconds * 1000);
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
