/**
 * issue 905: a TrustSet from a scanned QR code or a link gets rippling off for the account that signs. The
 * flags of the transaction of the review (that is the transaction that is signed) follow the selected account.
 */
import { TrustSet } from '@common/libs/ledger/transactions';
import { Payload } from '@common/libs/payload';

import { applyTemplateRippling } from '../templateRippling';

jest.mock('@services/NetworkService');
jest.mock('@services/ApiService', () => ({ __esModule: true, default: {}, ApiError: class {} }));

const HOLDER = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';
const ISSUER = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const SET = 0x00020000;
const CLEAR = 0x00040000;

const request = (changes: Record<string, unknown> = {}) => ({
    TransactionType: 'TrustSet',
    LimitAmount: { currency: 'TST', issuer: ISSUER, value: '1000' },
    ...changes,
});

const open = (json: Record<string, unknown>, fromTemplate = true) => {
    const payload = Payload.build({ ...json } as any);
    if (fromTemplate) payload.fromTemplate = true;
    const transaction = payload.getTransaction() as unknown as TrustSet;
    return { payload, transaction };
};

const holder = { flags: { defaultRipple: false }, lines: [] as any[] };
const issuerAccount = { flags: { defaultRipple: true }, lines: [] as any[] };
const unknownAccount = { flags: undefined, lines: undefined };
const lineOf = (balance: string) => ({ balance, currency: { issuer: ISSUER, currencyCode: 'TST' } });

describe('applyTemplateRippling', () => {
    it('a request without flags: the transaction that is signed has tfSetNoRipple', () => {
        const { payload, transaction } = open(request());
        transaction.Account = HOLDER;

        expect(applyTemplateRippling(payload, transaction, holder)).toBe(true);
        expect(payload.ripplingTurnedOff).toBe(true);
        expect(transaction.JsonForSigning.Flags).toBe(SET);
        expect(transaction.Flags?.tfSetNoRipple).toBe(true);
        expect(transaction.Flags?.tfClearNoRipple).toBe(false);
        // the request of the payload is not changed: the rule always starts from it
        expect(payload.payload.request_json.Flags).toBeUndefined();
        // nothing else of the transaction changed
        expect(transaction.JsonForSigning).toEqual({ ...request(), Account: HOLDER, Flags: SET });
    });

    it('tfClearNoRipple in the request: taken away, tfSetNoRipple set, other fields and bits stay', () => {
        const flags = 0x80000000 + CLEAR + 0x00200000;
        const { payload, transaction } = open(request({ Flags: flags, QualityIn: 990000000, QualityOut: 1 }));

        expect(applyTemplateRippling(payload, transaction, holder)).toBe(true);
        expect(transaction.JsonForSigning.Flags).toBe(0x80000000 + SET + 0x00200000);
        expect(transaction.JsonForSigning.QualityIn).toBe(990000000);
        expect(transaction.JsonForSigning.QualityOut).toBe(1);
        expect(transaction.JsonForSigning.LimitAmount).toEqual(request().LimitAmount);
    });

    it('a limit of 0 (the line goes away): the same rule', () => {
        const { payload, transaction } = open(request({
            LimitAmount: { currency: 'TST', issuer: ISSUER, value: '0' },
        }));
        expect(applyTemplateRippling(payload, transaction, { ...holder, lines: [lineOf('0')] })).toBe(true);
        expect(transaction.JsonForSigning.Flags).toBe(SET);
    });

    it.each([
        ['the request has the flag', request({ Flags: SET }), holder],
        ['the account has DefaultRipple', request(), issuerAccount],
        ['the account has DefaultRipple and the request clears No Ripple', request({ Flags: CLEAR }), issuerAccount],
        ['the details of the account are not known', request(), unknownAccount],
        ['the account issued a balance on this line', request(), { ...holder, lines: [lineOf('-25')] }],
    ])('not changed: %s', (_name, json, account) => {
        const { payload, transaction } = open(json);
        const before = JSON.stringify(transaction.JsonForSigning);

        expect(applyTemplateRippling(payload, transaction, account as any)).toBe(false);
        expect(payload.ripplingTurnedOff).toBe(false);
        expect(JSON.stringify(transaction.JsonForSigning)).toBe(before);
    });

    it('a line of another token with a balance below zero does not count', () => {
        const other = { balance: '-5', currency: { issuer: HOLDER, currencyCode: 'TST' } };
        const { payload, transaction } = open(request());
        expect(applyTemplateRippling(payload, transaction, { ...holder, lines: [other] })).toBe(true);
    });

    it('not changed: a sign request that does not come from a QR code or a link', () => {
        // a TrustSet that the app made itself
        const own = open(request({ Flags: CLEAR }), false);
        expect(applyTemplateRippling(own.payload, own.transaction, holder)).toBe(false);
        expect(own.transaction.JsonForSigning.Flags).toBe(CLEAR);
        expect(own.payload.ripplingTurnedOff).toBeUndefined();

        // a sign request of an app (not generated), also when it has the mark
        const app = open(request());
        app.payload.generated = false;
        expect(applyTemplateRippling(app.payload, app.transaction, holder)).toBe(false);
        expect(app.transaction.JsonForSigning.Flags).toBeUndefined();
    });

    it('follows the selected account: holder, then an account with DefaultRipple, then the holder again', () => {
        const { payload, transaction } = open(request({ Flags: CLEAR }));

        applyTemplateRippling(payload, transaction, holder);
        expect(transaction.JsonForSigning.Flags).toBe(SET);
        expect(payload.ripplingTurnedOff).toBe(true);

        applyTemplateRippling(payload, transaction, issuerAccount);
        expect(transaction.JsonForSigning.Flags).toBe(CLEAR);
        expect(payload.ripplingTurnedOff).toBe(false);

        applyTemplateRippling(payload, transaction, holder);
        expect(transaction.JsonForSigning.Flags).toBe(SET);
        expect(payload.ripplingTurnedOff).toBe(true);
    });

    it('back to a request without a flags field: the field is gone again', () => {
        const { payload, transaction } = open(request());

        applyTemplateRippling(payload, transaction, holder);
        expect(transaction.JsonForSigning.Flags).toBe(SET);

        applyTemplateRippling(payload, transaction, unknownAccount);
        expect('Flags' in transaction.JsonForSigning).toBe(false);
        expect(payload.ripplingTurnedOff).toBe(false);
    });
});
