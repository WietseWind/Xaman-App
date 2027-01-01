/**
 * "Remove" for a token with a balance of a flagged issuer (issue 894): the rule, the route, the amount, and the
 * shape checks that the review uses.
 */
import { canRemoveFlaggedTrustLine, canRemoveTrustLine, isFlaggedIssuer } from '../trustLineSide';
import {
    flaggedRemovalRoute,
    flaggedReturnAmount,
    flaggedReturnPayment,
    isTokenRemoveShape,
    isTokenReturnShape,
    returnRefusedByLedger,
    tokenRemovalStepOf,
} from '../flaggedTokenRemoval';

const holderLine = (values: object = {}) => ({
    balance: '10',
    limit: '1000',
    limit_peer: '0',
    no_ripple: true,
    freeze: false,
    deep_freeze: false,
    ...values,
});
const FLAGGED = { flagged: true };

describe('isFlaggedIssuer', () => {
    it.each([
        ['CONFIRMED', true],
        ['HIGH_PROBABILITY', false],
        ['PROBABLE', false],
        ['UNKNOWN', false],
        ['ERROR', false],
        ['confirmed', false],
        ['', false],
        [undefined, false],
        [null, false],
        [true, false],
    ])('danger %p -> %p', (danger, expected) => {
        expect(isFlaggedIssuer(danger)).toBe(expected);
    });
});

describe('canRemoveFlaggedTrustLine', () => {
    it.each([
        // name, line, row, expected
        ['a balance, flagged', holderLine(), FLAGGED, true],
        ['a large balance, flagged', holderLine({ balance: '9999999999999999e80' }), FLAGGED, true],
        ['a 16 digit balance, flagged', holderLine({ balance: '1234567.890123456' }), FLAGGED, true],
        ['exactly 0.0001, flagged', holderLine({ balance: '0.0001' }), FLAGGED, true],
        ['a small rest, flagged', holderLine({ balance: '0.00001' }), FLAGGED, true],
        ['no balance, flagged', holderLine({ balance: '0' }), FLAGGED, false],
        ['a balance, not flagged', holderLine(), { flagged: false }, false],
        ['a balance, flag not known', holderLine(), { flagged: undefined as any }, false],
        ['a balance, a truthy value that is not true', holderLine(), { flagged: 'CONFIRMED' as any }, false],
        ['own freeze', holderLine({ freeze: true }), FLAGGED, false],
        ['own deep freeze', holderLine({ deep_freeze: true }), FLAGGED, false],
        ['freeze of the issuer only', holderLine({ freeze_peer: true, deep_freeze_peer: true }), FLAGGED, true],
        ['the issuing side (owes)', holderLine({ balance: '-10', limit: '0', limit_peer: '1000' }), FLAGGED, false],
        ['an MPToken', holderLine(), { flagged: true, mpToken: true }, false],
        ['a liquidity pool token', holderLine(), { flagged: true, liquidityPoolToken: true }, false],
        ['an issued total', holderLine(), { flagged: true, issuedTotal: true }, false],
        ['a balance that is not a number', holderLine({ balance: 'x' }), FLAGGED, false],
        ['no line', undefined, FLAGGED, false],
    ])('%s', (_name, line, row, expected) => {
        expect(canRemoveFlaggedTrustLine(line as any, row)).toBe(expected);
    });

    it('the rule of before does not change: a balance is no Remove without the flag', () => {
        expect(canRemoveTrustLine(holderLine())).toBe(false);
        expect(canRemoveTrustLine(holderLine({ balance: '0.00001' }))).toBe(true);
        expect(canRemoveTrustLine(holderLine({ balance: '0' }))).toBe(true);
    });
});

describe('flaggedRemovalRoute', () => {
    it.each([
        ['the tokens can go back', holderLine(), FLAGGED, true, 'return'],
        ['frozen by the issuer: still back', holderLine({ freeze_peer: true }), FLAGGED, true, 'return'],
        ['deep frozen by the issuer: still back', holderLine({ deep_freeze_peer: true }), FLAGGED, true, 'return'],
        ['deposit authorisation', holderLine(), FLAGGED, false, 'blocked'],
        ['no answer about the deposit', holderLine(), FLAGGED, undefined, 'unknown'],
        ['an escrow locks a part', holderLine({ locked_balance: '4' }), FLAGGED, true, 'locked'],
        ['an escrow locks all, also with deposit authorisation', holderLine({ locked_balance: '10' }), FLAGGED, false,
            'locked'],
        ['a locked amount of zero', holderLine({ locked_balance: '0' }), FLAGGED, true, 'return'],
        ['the balance is empty now', holderLine({ balance: '0' }), FLAGGED, true, 'remove'],
        ['a small rest', holderLine({ balance: '0.00009' }), FLAGGED, false, 'remove'],
        ['not flagged', holderLine(), { flagged: false }, true, 'none'],
        ['own freeze', holderLine({ freeze: true }), FLAGGED, true, 'none'],
        ['the issuing side', holderLine({ balance: '-10', limit: '0', limit_peer: '5' }), FLAGGED, true, 'none'],
    ])('%s', (_name, line, row, deposit, expected) => {
        expect(flaggedRemovalRoute(line as any, row, deposit)).toBe(expected);
    });
});

describe('flaggedReturnAmount', () => {
    it.each([
        ['10', undefined, '10'],
        ['1234567.890123456', undefined, '1234567.890123456'],
        ['0.000000000001234567890123456', undefined, '0.000000000001234567890123456'],
        ['9999999999999999', undefined, '9999999999999999'],
        ['1234567890123456e-20', undefined, '0.00001234567890123456'],
        ['1e-15', undefined, '0.000000000000001'],
        ['9999999999999999e10', undefined, '99999999999999990000000000'],
        ['10', '0', '10'],
        ['10.5', '0.25', '10.25'],
    ])('balance %p locked %p -> %p (each digit kept, no exponent)', (balance, locked, expected) => {
        expect(flaggedReturnAmount({ balance, locked_balance: locked })).toBe(expected);
    });

    it.each([['0'], ['-5'], ['x'], ['']])('nothing above zero: %p', (balance) => {
        expect(flaggedReturnAmount({ balance })).toBeUndefined();
    });

    it('a JavaScript number would lose digits or give an exponent', () => {
        expect(String(Number('0.0000001234567890123456'))).not.toBe('0.0000001234567890123456');
        expect(flaggedReturnAmount({ balance: '0.0000001234567890123456' })).toBe('0.0000001234567890123456');
        expect(String(Number('1e-15'))).toBe('1e-15');
    });
});

describe('flaggedReturnPayment', () => {
    it('the full amount to the issuer, with a destination tag of 0, no flag, no Send Max', () => {
        expect(
            flaggedReturnPayment({
                account: 'rHolder', currency: 'SCM', issuer: 'rIssuer', value: '1234567.890123456',
            }),
        ).toEqual({
            TransactionType: 'Payment',
            Account: 'rHolder',
            Destination: 'rIssuer',
            DestinationTag: 0,
            Amount: { currency: 'SCM', issuer: 'rIssuer', value: '1234567.890123456' },
        });
    });
});

describe('returnRefusedByLedger', () => {
    it.each([
        ['tecNO_PERMISSION', true],
        ['tecHOOK_REJECTED', true],
        ['tecPATH_DRY', true],
        ['tecPATH_PARTIAL', true],
        ['tecNO_AUTH', true],
        ['tecFROZEN', true],
        ['tesSUCCESS', false],
        ['tefPAST_SEQ', false],
        ['tecUNFUNDED_PAYMENT', false],
        ['telINSUF_FEE_P', false],
        [undefined, false],
    ])('%p -> %p', (code, expected) => {
        expect(returnRefusedByLedger(code)).toBe(expected);
    });
});

describe('the shapes that the review trusts', () => {
    const payment = flaggedReturnPayment({ account: 'rHolder', currency: 'SCM', issuer: 'rIssuer', value: '5' });
    const remove = {
        TransactionType: 'TrustSet',
        Account: 'rHolder',
        LimitAmount: { currency: 'SCM', issuer: 'rIssuer', value: 0 },
        Flags: 0x00020000 | 0x00200000,
    };

    it('the return payment of the app', () => {
        expect(isTokenReturnShape(payment)).toBe(true);
        expect(isTokenReturnShape({ ...payment, Flags: 0x80000000 })).toBe(true);
    });

    it.each([
        ['another destination', { Destination: 'rOther' }],
        ['a Send Max', { SendMax: '1000000' }],
        ['a path', { Paths: [] }],
        ['a Deliver Min', { DeliverMin: '1' }],
        ['a partial payment', { Flags: 0x00020000 }],
        ['the native asset', { Amount: '1000000' }],
        ['an MPT', { Amount: { mpt_issuance_id: 'AA', issuer: 'rIssuer', value: '1' } }],
        ['the issuer pays', { Account: 'rIssuer' }],
        ['another type', { TransactionType: 'OfferCreate' }],
    ])('not the return payment: %s', (_name, change) => {
        expect(isTokenReturnShape({ ...payment, ...change })).toBe(false);
    });

    it('the Remove of the app', () => {
        expect(isTokenRemoveShape(remove)).toBe(true);
        expect(isTokenRemoveShape({ ...remove, Flags: 0x00040000 })).toBe(true);
        expect(isTokenRemoveShape({ ...remove, QualityIn: 0, QualityOut: 0 })).toBe(true);
        expect(isTokenRemoveShape({ ...remove, LimitAmount: { ...remove.LimitAmount, value: '0' } })).toBe(true);
    });

    it.each([
        ['a limit', { LimitAmount: { currency: 'SCM', issuer: 'rIssuer', value: '1000' } }],
        ['no limit value', { LimitAmount: { currency: 'SCM', issuer: 'rIssuer' } }],
        ['a freeze', { Flags: 0x00020000 | 0x00100000 }],
        ['an authorisation', { Flags: 0x00020000 | 0x00010000 }],
        ['no No Ripple choice', { Flags: 0 }],
        ['both No Ripple flags', { Flags: 0x00020000 | 0x00040000 }],
        ['a quality value', { QualityIn: 5 }],
        ['another type', { TransactionType: 'Payment' }],
    ])('not the Remove: %s', (_name, change) => {
        expect(isTokenRemoveShape({ ...remove, ...change })).toBe(false);
    });

    it('a step only for a sign request of the app, with the mark, and with the shape of the step', () => {
        expect(tokenRemovalStepOf({ generated: true, step: 'return' }, payment)).toBe('return');
        expect(tokenRemovalStepOf({ generated: true, step: 'removeAfterReturn' }, remove)).toBe('removeAfterReturn');
        expect(tokenRemovalStepOf({ generated: true, step: 'remove' }, remove)).toBe('remove');

        expect(tokenRemovalStepOf({ generated: false, step: 'return' }, payment)).toBeUndefined();
        expect(tokenRemovalStepOf({ generated: true }, payment)).toBeUndefined();
        expect(tokenRemovalStepOf({ generated: true, step: 'return' }, remove)).toBeUndefined();
        expect(tokenRemovalStepOf({ generated: true, step: 'remove' }, payment)).toBeUndefined();
        expect(tokenRemovalStepOf({ generated: true, step: 'return' }, { ...payment, Destination: 'rThief' }))
            .toBeUndefined();
        expect(tokenRemovalStepOf(undefined, payment)).toBeUndefined();
        expect(tokenRemovalStepOf({ generated: true, step: 'return' }, undefined)).toBeUndefined();
    });
});
