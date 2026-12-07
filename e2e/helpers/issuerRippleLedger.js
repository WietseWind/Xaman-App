const assert = require('assert');
const AccountLib = require('xrpl-accountlib');
const xahau = require('./signRequests');
const xrpl = require('./batchLedger');
const { activateAccount } = require('./fixtures');
const { withLedger } = require('./testNetwork');

const networks = {
    xahau: { node: 'wss://xahau-test.net', fund: activateAccount, ...xahau, networkId: 21338 },
    xrpl: { node: 'wss://s.altnet.rippletest.net:51233', ...xrpl },
};
const currency = 'RPL';
const limit = (peer, value) => ({ currency, issuer: peer.address, value: String(value) });

async function prepareRippleTest(rail) {
    const network = networks[rail];
    assert(network, 'Use xahau or xrpl Testnet');
    const [issuer, a, b] = [xahau.newAccount(), xahau.newAccount(), xahau.newAccount()];
    for (const account of [issuer, a, b]) await network.fund(account.address);
    const results = [];
    async function send(name, signer, fields, accepted = ['tesSUCCESS']) {
        const tx = {
            Account: signer.address, Fee: '1000', Sequence: await network.accountSequence(signer.address),
            ...(network.networkId && { NetworkID: network.networkId }), ...fields,
        };
        const blob = AccountLib.sign(tx, AccountLib.derive.familySeed(signer.seed)).signedTransaction;
        const { hash, validated } = await network.submitAndWait(blob);
        results.push({ name, hash, result: validated });
        assert(accepted.includes(validated), `${name}: ${hash} ${validated}`);
        return validated;
    }
    const line = peer => withLedger(rail, network.node, async request => {
        const response = await request({
            command: 'account_lines', account: issuer.address, peer: peer.address, ledger_index: 'validated',
        });
        return response.lines.find(item => item.currency === currency);
    });
    for (const peer of [a, b]) {
        await send('Trust issuer', peer, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 1000) });
        await send('Issuer No Ripple', issuer, {
            TransactionType: 'TrustSet', LimitAmount: limit(peer, 0), Flags: 0x00020000,
        });
        assert.strictEqual((await line(peer)).no_ripple, true);
    }
    await send('Issue to A', issuer, { TransactionType: 'Payment', Destination: a.address, Amount: limit(issuer, 10) });
    const payment = { TransactionType: 'Payment', Destination: b.address, Amount: limit(issuer, 1) };
    const pay = (name, accepted) => send(name, a, payment, accepted);
    const fix = (name, peer) => send(name, issuer, {
        TransactionType: 'TrustSet', LimitAmount: limit(peer, 0), Flags: 0x00040000,
    });
    await pay('Payment before repairs', ['tecPATH_DRY', 'tecPATH_PARTIAL']);
    return { issuer, a, b, results, send, line, pay, fix };
}

async function prove(rail) {
    const { issuer, a, b, results, send, line, pay, fix } = await prepareRippleTest(rail);
    await fix('Repair A', a);
    await pay('Payment after repairing A', ['tesSUCCESS', 'tecPATH_DRY', 'tecPATH_PARTIAL']);
    await fix('Repair B', b);
    await pay('Payment after both repairs', ['tesSUCCESS']);
    // Repeat the repair on a frozen line. The issuer must keep the freeze.
    await send('Freeze B', issuer, { TransactionType: 'TrustSet', LimitAmount: limit(b, 0), Flags: 0x00100000 });
    assert.strictEqual((await line(b)).freeze, true);
    await fix('Repeat repair on frozen B', b);
    const final = await line(b);
    assert.strictEqual(final.freeze, true);
    assert.strictEqual(final.limit, '0');
    assert.strictEqual(!!final.no_ripple, false);
    return { rail, issuer: issuer.address, holderA: a.address, holderB: b.address, results };
}

module.exports = { prepareRippleTest, prove };
if (require.main === module) {
    prove(process.argv[2]).then(result => process.stdout.write(`${JSON.stringify(result, null, 2)  }\n`))
        .catch(error => { console.error(error.message); process.exitCode = 1; });
}
