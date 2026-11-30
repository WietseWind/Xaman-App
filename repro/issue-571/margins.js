/*
 * Issue 571: numbers for the margins. How far apart do validated ledgers arrive on a healthy node, on a slow
 * connection, and around a short drop? (the app's connection options)
 */
const { XrplClient } = require('xrpl-client');
const CONTROL = 'http://127.0.0.1:6007';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const control = async (path) => (await fetch(`${CONTROL}${path}`)).json();
const options = { maxConnectionAttempts: 3, assumeOfflineAfterSeconds: 10, connectAttemptTimeoutSeconds: 4 };

const watch = (name, endpoint) => {
    const client = new XrplClient([endpoint], options);
    const record = { name, gaps: [], events: [], last: 0, client };
    client.on('error', () => undefined);
    client.on('ledger', () => {
        const now = Date.now();
        if (record.last) record.gaps.push((now - record.last) / 1000);
        record.last = now;
    });
    ['online', 'offline', 'close'].forEach((e) => client.on(e, () => record.events.push(`${new Date().toISOString().slice(14, 19)} ${e}`)));
    return record;
};
const summary = (record, from = 0) => {
    const gaps = record.gaps.slice(from).sort((a, b) => a - b);
    if (!gaps.length) return `${record.name}: no ledgers`;
    const p = (q) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))].toFixed(1);
    return `${record.name}: ${gaps.length} gaps, median ${p(0.5)} s, 95% ${p(0.95)} s, longest ${gaps[gaps.length - 1].toFixed(1)} s`;
};

(async () => {
    await control('/mode/live');
    const mainnet = watch('XRPL Mainnet (xrplcluster.com), direct', 'wss://xrplcluster.com');
    const xahau = watch('Xahau Mainnet (xahau.network), direct', 'wss://xahau.network');
    const proxied = watch('Xahau Testnet through the test node', 'ws://127.0.0.1:6006');
    await sleep(120000);
    console.log(summary(mainnet)); console.log(summary(xahau)); console.log(summary(proxied));

    // a slow connection: 1.5 s each way
    let mark = proxied.gaps.length; proxied.events.length = 0;
    await control('/mode/slow');
    const t0 = Date.now();
    const info = await proxied.client.send({ command: 'server_info' }, { timeoutSeconds: 40 }).catch((e) => ({ error: e.message }));
    console.log(`slow connection: a request takes ${((Date.now() - t0) / 1000).toFixed(1)} s`, info.error || '');
    await sleep(60000);
    console.log(`slow connection (1.5 s each way), 60 s -> ${summary(proxied, mark)}; events: ${proxied.events.join(' | ') || 'none'}`);

    // a short drop: silent for 8 s, then back
    await control('/mode/live'); await sleep(8000);
    mark = proxied.gaps.length; proxied.events.length = 0;
    await control('/mode/silent'); await sleep(8000); await control('/mode/live'); await sleep(30000);
    console.log(`drop of 8 s -> ${summary(proxied, mark)}; events: ${proxied.events.join(' | ') || 'none'}`);

    // a longer drop: silent for 20 s, then back
    mark = proxied.gaps.length; proxied.events.length = 0;
    await control('/mode/silent'); await sleep(20000); await control('/mode/live'); await sleep(40000);
    console.log(`drop of 20 s -> ${summary(proxied, mark)}; events: ${proxied.events.join(' | ') || 'none'}`);
    process.exit(0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
