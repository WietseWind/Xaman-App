/* eslint-disable max-len */
/**
 * Requests that do not come through the platform: the app makes the request object itself (`Payload.build`).
 * For these the app is the only check of what is shown against what is signed (issue 627).
 *
 * | Path | Where |
 * |---|---|
 * | a transaction template link (deep link): TrustSet; AccountSet / Invoke only in a development build | `services/LinkingService.ts` (handleXrplTransactionTemplate) |
 * | a transaction template in a QR code: the same | `screens/Modal/Scan/ScanModal.tsx` |
 * | a payment link or QR code with a destination: the app makes the Payment | `services/LinkingService.ts` |
 * | the app's own actions: add / change / remove a token, exchange, cancel an offer / escrow / check, send | `screens/Overlay/AddToken`, `screens/Overlay/TokenSettings`, `screens/Exchange`, `components/Modules/MutationWidgets/ActionButtons.tsx`, `screens/Modal/ReviewTransaction/Steps/Review/ReviewStep.tsx`, `screens/Send` |
 *
 * Each of them gives a JSON to `Payload.build`, the review takes its transaction from `getTransaction()`, and
 * the review start and the signature call `assertSigningFields`. An xApp and a push notification give the id
 * of a request of the platform, never a JSON.
 */
import NetworkService from '@services/NetworkService';
import LoggerService from '@services/LoggerService';
import { createNetworkDefinitions, normalizeDefinitions } from '@common/libs/ledger/utils/normalizeDefinitions';
import { UnknownRequestNames } from '@common/libs/ledger/utils/signedAsShown';
import realXahau from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xahau-testnet.json';
import realXrpl from '@common/libs/ledger/utils/__tests__/fixtures/definitions/real-2026-12-04/xrpl-mainnet-2.json';

import { Payload } from '../object';

jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: {
        getNetworkDefinitions: jest.fn(), getRawNetworkDefinitions: jest.fn(), getNativeAsset: jest.fn(() => 'XRP'),
        getNetworkId: () => 0, getNetwork: () => ({ id: 'local-requests', key: 'MAINNET' }),
        hasRejectedDefinitions: () => false, getNetworkReserve: () => ({ BaseReserve: 1, OwnerReserve: 0.2 }),
    },
}));

const A = 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY';
const B = 'rXUMMaPpZqPutoRszR29jtC8amWq3APkx';
const ISSUER = 'rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq';
const HASH = 'AB'.repeat(32);
const tables = { xrpl: createNetworkDefinitions(realXrpl, 'XRP'), xahau: createNetworkDefinitions(realXahau, 'XAH') };
const without = (name: string) => {
    const data = normalizeDefinitions(realXrpl);
    data.FIELDS = data.FIELDS.filter(([field]) => field !== name);
    return createNetworkDefinitions(data);
};

// the JSON of each path, as the app code makes it
const PATHS: [string, Record<string, any>][] = [
    ['a TrustSet template (link or QR code)', { TransactionType: 'TrustSet', LimitAmount: { currency: 'GBP', issuer: ISSUER, value: '1000000000' }, Flags: 131072 }],
    ['an AccountSet template (development build)', { TransactionType: 'AccountSet', SetFlag: 4 }],
    ['an Invoke template (development build)', { TransactionType: 'Invoke', Destination: B, Blob: 'CAFE' }],
    ['a payment link: the Payment that the app makes', { TransactionType: 'Payment', Account: A, Destination: B, DestinationTag: 77, Amount: '0' }],
    ['add a token: the TrustSet that the app makes', { TransactionType: 'TrustSet', Account: A, LimitAmount: { currency: 'USD', issuer: ISSUER, value: '1000000' }, Flags: 131072 }],
    ['remove a token: a Payment to the issuer', { TransactionType: 'Payment', Account: A, Destination: ISSUER, Amount: { currency: 'USD', issuer: ISSUER, value: '0.5' }, Flags: 131072 }],
    ['exchange: the OfferCreate that the app makes', { TransactionType: 'OfferCreate', Account: A, TakerGets: '1000000', TakerPays: { currency: 'USD', issuer: ISSUER, value: '2' }, Flags: 131072 }],
    ['cancel an offer', { TransactionType: 'OfferCancel', Account: A, OfferSequence: 7 }],
    ['cancel an escrow', { TransactionType: 'EscrowCancel', Account: A, Owner: A, OfferSequence: 7 }],
    ['cancel a check', { TransactionType: 'CheckCancel', Account: A, CheckID: HASH }],
];
const transactionOf = (json: Record<string, any>) => Payload.build(JSON.parse(JSON.stringify(json))).getTransaction();
const refusal = (json: Record<string, any>, atReview = false) => {
    try { transactionOf(json).assertSigningFields(atReview); return ''; } catch (error: any) { return String(error.message); }
};

beforeEach(() => {
    UnknownRequestNames.mode = 'asBefore';
    jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(tables.xrpl);
});
afterEach(() => jest.restoreAllMocks());

describe('requests that the app makes itself (not through the platform)', () => {
    it.each(PATHS)('%s: is not refused, at the review start and before the signature', (name, json) => {
        if (name.includes('Invoke')) jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(tables.xahau);
        expect([name, refusal(json, true), refusal(json)]).toEqual([name, '', '']);
    });

    it.each(PATHS)('%s: a field that the review shows and the bytes would lose is refused', (name, json) => {
        if (name.includes('Invoke')) return; // a Xahau type: its table is not cut here
        // the definitions of a node without one field of the request
        const lost = Object.keys(json).find((key) => !['TransactionType', 'Account', 'Flags'].includes(key))!;
        jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(lost));
        expect(refusal(json, true)).toContain(`: ${lost}`);
        expect(refusal(json)).toContain(`: ${lost}`);
    });

    it.each([
        ['a TrustSet template with its flags as text', { TransactionType: 'TrustSet', LimitAmount: { currency: 'GBP', issuer: ISSUER, value: '1' }, Flags: '131072' }, 'Flags'],
        ['a TrustSet template with a quality as text', { TransactionType: 'TrustSet', LimitAmount: { currency: 'GBP', issuer: ISSUER, value: '1' }, QualityOut: '1' }, 'QualityOut'],
        ['an AccountSet template with SetFlag as text', { TransactionType: 'AccountSet', SetFlag: '4' }, 'SetFlag'],
        ['an AccountSet template with ClearFlag as text', { TransactionType: 'AccountSet', ClearFlag: '4' }, 'ClearFlag'],
        ['a Payment with its tag as text', { TransactionType: 'Payment', Account: A, Destination: B, DestinationTag: '77', Amount: '1' }, 'DestinationTag'],
        ['an OfferCancel with its sequence as text', { TransactionType: 'OfferCancel', Account: A, OfferSequence: '7' }, 'OfferSequence'],
    ])('%s: text for a number is refused at the review start', (_name, json, field) => {
        expect(refusal(json, true)).toContain(`: ${field}`);
        expect(refusal(json)).toContain(`: ${field}`);
    });

    it('an AccountSet template with SetFlag as text would be read as the flag that it is, if it came to the review', () => {
        // the review reads the value as the codec does: the name of the flag, not an empty line
        expect(transactionOf({ TransactionType: 'AccountSet', SetFlag: '4' }).SetFlag).toBe('asfDisableMaster');
        expect(transactionOf({ TransactionType: 'AccountSet', SetFlag: 4 }).SetFlag).toBe('asfDisableMaster');
        expect(transactionOf({ TransactionType: 'AccountSet', SetFlag: 99 }).SetFlag).toBe('99');
    });

    it.each(PATHS)('%s: a name that no table knows is left out as before, with a log line; in the mode "refuse" it is refused', (name, json) => {
        if (name.includes('Invoke')) jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(tables.xahau);
        const warn = jest.fn();
        jest.spyOn(LoggerService, 'createLogger').mockReturnValue({ warn, error: jest.fn(), debug: jest.fn(), info: jest.fn() } as any);
        const request = { ...json, xNote: 'private note', destinationtag: 5 };
        const transaction = transactionOf(request);
        const shown = JSON.stringify([transaction.JsonForSigning, transaction.ExtraFields]);
        expect(shown).not.toContain('xNote');
        expect(shown).not.toContain('private note');
        expect(shown).not.toContain('destinationtag');
        expect([name, refusal(request, true), refusal(request)]).toEqual([name, '', '']);
        expect(String(warn.mock.calls[0][0])).toContain('xNote, destinationtag');
        expect(String(warn.mock.calls[0][0])).not.toContain('private note');
        UnknownRequestNames.mode = 'refuse';
        expect(refusal(request)).toContain('xNote, destinationtag');
        expect(refusal(json)).toBe('');
    });
});
