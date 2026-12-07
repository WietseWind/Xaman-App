// The ledger side of the "Unfreeze" scenarios (issue 746): one issuer that froze lines to its holders.
//
// On Xahau Testnet, like the rest of the suite (issue 658): the test issues the token itself.
const AccountLib = require('xrpl-accountlib');

const { activateAccount } = require('./fixtures');
const { FEE, newAccount, accountSequence, submitAndWait } = require('./signRequests');
const testNetwork = require('./testNetwork');

const NODE = 'wss://xahau-test.net';
const NETWORK_ID = 21338;
const CURRENCY = 'UFZ';
const ISSUED = '10';
// the limit of the first holder: a value with decimals, to see that the unfreeze does not touch it
const HOLDER_LIMIT = '1234567.891';
const ISSUER_QUALITY_IN = 990000000;
const ISSUER_QUALITY_OUT = 980000000;
const asfDefaultRipple = 8;
const tfSetNoRipple = 0x00020000;
const tfSetFreeze = 0x00100000;

// each command has a time limit (issue 655)
const withLedger = (work) => testNetwork.withLedger('the Xahau Testnet node', NODE, work);

/** Sign with the key of the account, send, and wait for the validated result. */
const send = async (account, fields) => {
    const signed = AccountLib.sign(
        {
            Account: account.address,
            NetworkID: NETWORK_ID,
            Fee: FEE,
            Sequence: await accountSequence(account.address),
            ...fields,
        },
        AccountLib.derive.familySeed(account.seed),
    );
    const result = await submitAndWait(signed.signedTransaction);
    if (result.validated !== 'tesSUCCESS') {
        throw new Error(
            `${fields.TransactionType} of ${account.address} failed: ` +
                `${result.validated || result.preliminary || 'not validated'}`,
        );
    }
};

const limit = (peer, value) => ({ currency: CURRENCY, issuer: peer.address, value: String(value) });

/**
 * issuer   DefaultRipple; the account that froze. Its lines:
 *            to `holder`  frozen, and its own side also has No Ripple and quality values: after the unfreeze
 *                         the line is still a line of the issuer (it stays in its token list), and the test
 *                         can see that these values did not change
 *            to `second`  frozen, and no other setting: with the unfreeze the side of the issuer is in the
 *                         default state again, and the line leaves its token list
 *            to `third`   not frozen; No Ripple on the own side, so it is in the token list of the issuer
 * holder   holds 10 UFZ with a limit of 1234567.891; its line is frozen by the issuer (the other side)
 * second   holds 10 UFZ
 * third    holds 10 UFZ
 */
const prepareUnfreezeAccounts = async () => {
    const accounts = { issuer: newAccount(), holder: newAccount(), second: newAccount(), third: newAccount() };
    const { issuer, holder, second, third } = accounts;

    // one after the other: each activation is a payment from the one funded account of the run
    for (const account of Object.values(accounts)) {
        await activateAccount(account.address);
    }

    await Promise.all([
        send(issuer, { TransactionType: 'AccountSet', SetFlag: asfDefaultRipple }),
        send(holder, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, HOLDER_LIMIT), Flags: tfSetNoRipple }),
        send(second, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 1000), Flags: tfSetNoRipple }),
        send(third, { TransactionType: 'TrustSet', LimitAmount: limit(issuer, 1000), Flags: tfSetNoRipple }),
    ]);

    // the settings of the issuer side, with a zero balance: the ledger refuses tfSetNoRipple from the side
    // that owes
    await send(issuer, {
        TransactionType: 'TrustSet',
        LimitAmount: limit(holder, 0),
        Flags: tfSetNoRipple,
        QualityIn: ISSUER_QUALITY_IN,
        QualityOut: ISSUER_QUALITY_OUT,
    });
    await send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(third, 0), Flags: tfSetNoRipple });

    for (const to of [holder, second, third]) {
        await send(issuer, { TransactionType: 'Payment', Destination: to.address, Amount: limit(issuer, ISSUED) });
    }

    await send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(holder, 0), Flags: tfSetFreeze });
    await send(issuer, { TransactionType: 'TrustSet', LimitAmount: limit(second, 0), Flags: tfSetFreeze });

    return accounts;
};

/** The line as `address` sees it (`account_lines`), or undefined when there is none. */
const lineOf = (address, peer) =>
    withLedger(async (request) => {
        const lines = await request({
            command: 'account_lines',
            account: address,
            peer,
            ledger_index: 'validated',
        });
        return (lines.lines || []).find((entry) => entry.currency === CURRENCY);
    });

module.exports = {
    CURRENCY,
    ISSUED,
    HOLDER_LIMIT,
    ISSUER_QUALITY_IN,
    ISSUER_QUALITY_OUT,
    prepareUnfreezeAccounts,
    lineOf,
};
