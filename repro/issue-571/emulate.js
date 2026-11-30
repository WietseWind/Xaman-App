/*
 * Issue 571: what the app's sign data is when its node has a validated ledger that does not move.
 * Uses the libraries of the app (xrpl-client, xrpl-accountlib) with the app's connection options, and fills the
 * transaction in as the app does: Sequence from account_info on the validated ledger (Sign.mixin prepare),
 * LastLedgerSequence = the client's last validated ledger + 20 (Sign.mixin populateFields), Fee 12.
 * Network: XRPL Testnet, through stale-node-proxy.js. Throwaway accounts from the Testnet faucet.
 */
const { XrplClient } = require('xrpl-client');
const lib = require('xrpl-accountlib');

const PROXY = process.env.PROXY || 'ws://127.0.0.1:6006';
const CONTROL = process.env.CONTROL || 'http://127.0.0.1:6007';
const stamp = () => new Date().toISOString().slice(11, 19);
const log = (...args) => console.log(stamp(), ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const control = async (path) => (await fetch(`${CONTROL}${path}`)).json();

const faucet = async () => {
    const response = await fetch('https://faucet.altnet.rippletest.net/accounts', { method: 'POST' });
    const json = await response.json();
    const seed = json.seed || json.account.secret || json.account.seed;
    return lib.derive.familySeed(seed);
};

// the app's way (5.3.0 and 5.4.0)
const appSign = async (client, account, txjson) => {
    const tx = { ...txjson, Account: account.address, Fee: '12' };
    const info = await client.send({ command: 'account_info', account: account.address, ledger_index: 'validated' },
        { timeoutSeconds: 40 });
    if (!info.account_data) throw new Error(`account_info: ${JSON.stringify(info).slice(0, 200)}`);
    tx.Sequence = info.account_data.Sequence;
    const last = client.getState().ledger.last;
    tx.LastLedgerSequence = last + 20;
    const signed = lib.sign(tx, account);
    return { tx, blob: signed.signedTransaction, id: signed.id, last };
};

const submit = async (client, blob) => {
    const result = await client.send({ command: 'submit', tx_blob: blob }, { timeoutSeconds: 40 });
    return result.engine_result || JSON.stringify(result).slice(0, 160);
};

const realLedger = async (direct) => (await direct.send({ command: 'ledger', ledger_index: 'validated' })).ledger_index;

(async () => {
    const account = await faucet();
    log('account', account.address);
    await control('/mode/live');

    // the app's options: NetworkService.connect
    const client = new XrplClient([PROXY], {
        maxConnectionAttempts: 3, assumeOfflineAfterSeconds: 10, connectAttemptTimeoutSeconds: 4,
    });
    const events = [];
    ['online', 'offline', 'close', 'nodeswitch', 'round', 'reconnect'].forEach((name) => {
        client.on(name, () => { events.push(`${stamp()} ${name}`); });
    });
    client.on('error', () => undefined);
    const direct = new XrplClient(['wss://s.altnet.rippletest.net:51233']); // the truth, not through the proxy
    await client.ready();
    await direct.ready();

    // wait until the faucet payment is validated
    for (let i = 0; i < 30; i++) {
        const info = await direct.send({ command: 'account_info', account: account.address, ledger_index: 'validated' });
        if (info.account_data) break;
        await sleep(2000);
    }

    const request = { TransactionType: 'AccountSet' }; // every sign request has this same txjson
    const row = async (label, signed, result) => {
        const truth = await realLedger(direct);
        log(`${label}: Sequence ${signed.tx.Sequence}, LastLedgerSequence ${signed.tx.LastLedgerSequence}`
            + ` (client's last ledger ${signed.last}, real validated ledger ${truth}) -> ${result}`);
        log(`   blob ${signed.blob.slice(0, 24)}…${signed.blob.slice(-16)}  hash ${signed.id.slice(0, 16)}`);
    };

    log('--- 1. healthy node');
    const first = await appSign(client, account, request);
    await row('request 1', first, await submit(client, first.blob));
    await sleep(8000);

    log('--- 2. the node goes stale: it answers, its validated ledger does not move');
    await sleep(4500); // one ledger, so the frozen ledger has the result of request 1
    log('proxy', JSON.stringify(await control('/mode/stale')));

    // straight away: the old data is still "new enough" for a moment
    let a0;
    if (process.env.NO_EARLY_SIGN) {
        // variant: nothing is signed in the first 20 ledgers. Sign (do not submit) to have the bytes to compare
        a0 = await appSign(client, account, request);
        log('variant: no sign request in the first 2 minutes of the stale node');
    } else {
        a0 = await appSign(client, account, request);
        await row('request A0 (2 s after the node went stale)', a0, await submit(client, a0.blob));

        await sleep(12000);
        const a = await appSign(client, account, request).catch((e) => ({ error: e.message }));
        if (a.error) log('request A: no signature:', a.error);
        else {
            await row('request A (14 s later, same txjson)', a, await submit(client, a.blob).catch((e) => `no answer: ${e.message}`));
            log(`   same bytes as A0: ${a.blob === a0.blob}`);
        }
    }

    log('--- 3. waiting 100 s (more than 20 ledgers)');
    await sleep(100000);
    const b = await appSign(client, account, request).catch((e) => ({ error: e.message }));
    if (b.error) log('request B: no signature:', b.error);
    else {
        await row('request B (2 minutes later, same txjson)', b, await submit(client, b.blob).catch((e) => `no answer: ${e.message}`));
        log(`   same bytes as A0: ${b.blob === a0.blob}`);
        if (process.env.NO_EARLY_SIGN) {
            await sleep(30000);
            const b2 = await appSign(client, account, request);
            await row('request B2 (30 s later, same txjson)', b2, await submit(client, b2.blob).catch((e) => `no answer: ${e.message}`));
            log(`   same bytes as B: ${b2.blob === b.blob}`);
        }
    }
    log('client state', JSON.stringify({ online: client.getState().online, last: client.getState().ledger.last,
        secLastContact: Math.round(client.getState().secLastContact) }));
    log('connection events while stale:', events.length, events.slice(-14).join(' | '));

    log('--- 4. the node is healthy again');
    await control('/mode/live');
    await sleep(9000);
    const c = await appSign(client, account, request);
    await row('request C (node healthy again, same txjson)', c, await submit(client, c.blob));
    log(`   same bytes as A0: ${c.blob === a0.blob}`);

    log('--- 5. a stalling websocket: open, and silent');
    events.length = 0;
    await control('/mode/silent');
    const started = Date.now();
    const d = await appSign(client, account, request).catch((e) => ({ error: e.message }));
    log(`request D on a silent socket after ${Math.round((Date.now() - started) / 1000)} s:`,
        d.error ? `no signature (${d.error})` : `SIGNED with last ledger ${d.last}`);
    log('connection events while silent:', events.join(' | '));
    log('proxy', JSON.stringify(await control('/mode/live')));
    process.exit(0);
})().catch((error) => { console.error('FAILED', error); process.exit(1); });
