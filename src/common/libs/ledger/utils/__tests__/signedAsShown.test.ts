/* eslint-disable max-len */
import fs from 'fs';
import path from 'path';
import { binary, derive, libraries, sign, XrplDefinitions } from 'xrpl-accountlib';

import NetworkService from '@services/NetworkService';
import { Navigator } from '@common/helpers/navigator';
import { TransactionFactory } from '@common/libs/ledger/factory';
import { MixingTypes } from '@common/libs/ledger/mixin/types';

import { createNetworkDefinitions, NetworkDefinitions, normalizeDefinitions } from '../normalizeDefinitions';
import {
    assertSignedAsShown, compareWithBytes, notSignedAsShown, shortList, UnknownRequestNames,
} from '../signedAsShown';
import * as NativeTransactions from '@common/libs/ledger/transactions/genuine';
import LoggerService from '@services/LoggerService';

import realXrpl from './fixtures/definitions/real-2026-12-04/xrpl-mainnet-2.json';
import realXahau from './fixtures/definitions/real-2026-12-04/xahau-mainnet.json';

jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: {
        getNetworkDefinitions: jest.fn(), getRawNetworkDefinitions: jest.fn(), getNativeAsset: jest.fn(() => 'XRP'),
        getNetworkId: () => 0, getNetwork: () => ({ id: 'signed-as-shown' }), hasRejectedDefinitions: () => false,
    },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn() } }));

const signer = derive.passphrase('Signed as shown regression, offline and unfunded');
const A = signer.address as string;
const B = 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM';
const C = 'rf1BiGeXwwQoi8Z2ueFYTEXSwuJYfV2Jpn';
const HASH = 'ab'.repeat(32);
const xAddress = (address: string, tag: number | false) =>
    libraries.rippleAddressCodec.classicAddressToXAddress(address, tag, false);
const xrpl = createNetworkDefinitions(realXrpl, 'XRP');
const xahau = createNetworkDefinitions(realXahau, 'XAH');
const common = { Account: A, Fee: '12', Sequence: 7, SigningPubKey: signer.keypair.publicKey, LastLedgerSequence: 99 };
const usd = (value: string, issuer = C) => ({ currency: 'USD', issuer, value });

// a table of a node, made by the test from the real one
const tableWith = (source: any, change: (data: ReturnType<typeof normalizeDefinitions>) => void): NetworkDefinitions => {
    const data = normalizeDefinitions(source);
    change(data);
    return createNetworkDefinitions(data);
};
const without = (source: any, ...names: string[]) => tableWith(source, (data) => {
    data.FIELDS = data.FIELDS.filter(([name]) => !names.includes(String(name)));
});

// transactions as sign requests and the app give them, with the forms that the codec gives back in another way
const XRPL_REQUESTS: Record<string, Record<string, any>> = {
    'Payment, XRP, tags, memo in lower case hex': {
        ...common, TransactionType: 'Payment', Destination: B, Amount: '1000000', SourceTag: 1, DestinationTag: 4294967295,
        InvoiceID: HASH, Flags: 2147483648, Memos: [{ Memo: { MemoType: '746578742f706c61696e', MemoData: 'cafe' } }],
    },
    'Payment, issued amounts, SendMax, DeliverMin, Paths with type keys': {
        ...common, TransactionType: 'Payment', Destination: B, Amount: usd('1.50'), SendMax: '2000000',
        DeliverMin: usd('1', B), Flags: 131072,
        Paths: [[{ account: C, type: 1, type_hex: '0000000000000001' }, { currency: 'USD', issuer: C, type: 48 }]],
    },
    'Payment, X-address with a tag as Destination': {
        ...common, TransactionType: 'Payment', Destination: xAddress(B, 12345), Amount: '1',
    },
    'Payment, X-address without a tag as Account': {
        ...common, Account: xAddress(A, false), TransactionType: 'Payment', Destination: B, Amount: '1',
    },
    'Payment, not prepared yet (no Sequence, Fee, key)': { TransactionType: 'Payment', Destination: B, Amount: '1' },
    'TrustSet': { ...common, TransactionType: 'TrustSet', LimitAmount: usd('1000000000'), QualityIn: 1, Flags: 131072 },
    'OfferCreate': { ...common, TransactionType: 'OfferCreate', TakerGets: '1000', TakerPays: usd('0.000001'), Expiration: 800000000 },
    'OfferCancel, number as text': { ...common, TransactionType: 'OfferCancel', OfferSequence: '7' },
    'AccountSet': { ...common, TransactionType: 'AccountSet', SetFlag: 4, Domain: '78616d616e2e617070', TickSize: 5 },
    'SetRegularKey': { ...common, TransactionType: 'SetRegularKey', RegularKey: B },
    'SignerListSet': {
        ...common, TransactionType: 'SignerListSet', SignerQuorum: 2,
        SignerEntries: [{ SignerEntry: { Account: B, SignerWeight: 1 } }, { SignerEntry: { Account: C, SignerWeight: 1 } }],
    },
    'EscrowCreate': {
        ...common, TransactionType: 'EscrowCreate', Destination: B, Amount: '10', CancelAfter: 800000002, FinishAfter: 800000001,
        Condition: 'a0258020e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855810100',
    },
    'CheckCreate': { ...common, TransactionType: 'CheckCreate', Destination: B, SendMax: usd('100'), InvoiceID: HASH.toUpperCase() },
    'NFTokenMint': { ...common, TransactionType: 'NFTokenMint', NFTokenTaxon: 0, TransferFee: 314, URI: '697066733a2f2f', Flags: 8 },
    'NFTokenCreateOffer': { ...common, TransactionType: 'NFTokenCreateOffer', NFTokenID: HASH, Amount: '0', Flags: 1, Destination: B },
    'NFTokenCancelOffer, list of hashes': { ...common, TransactionType: 'NFTokenCancelOffer', NFTokenOffers: [HASH, HASH.toUpperCase()] },
    'MPTokenIssuanceCreate, 64-bit number as decimal text': {
        ...common, TransactionType: 'MPTokenIssuanceCreate', MaximumAmount: '100000', AssetScale: 2, TransferFee: 10, MPTokenMetadata: 'abcd',
    },
    'OracleSet, 64-bit number as a number': {
        ...common, TransactionType: 'OracleSet', OracleDocumentID: 1, LastUpdateTime: 800000000, Provider: 'cafe', AssetClass: 'beef',
        PriceDataSeries: [{ PriceData: { BaseAsset: 'XRP', QuoteAsset: 'USD', AssetPrice: 740, Scale: 3 } }],
    },
    'AMMDeposit, assets': {
        ...common, TransactionType: 'AMMDeposit', Asset: { currency: 'XRP' }, Asset2: { currency: 'USD', issuer: C }, Amount: '1000', Flags: 524288,
    },
    'DelegateSet, permission as a number': {
        ...common, TransactionType: 'DelegateSet', Authorize: B, Permissions: [{ Permission: { PermissionValue: 62 } }, { Permission: { PermissionValue: 'TrustSet' } }],
    },
    'multi signed, with Signers and an empty key': {
        ...common, TransactionType: 'Payment', Destination: B, Amount: '1', SigningPubKey: '',
        Signers: [{ Signer: { Account: B, SigningPubKey: signer.keypair.publicKey, TxnSignature: 'abcdef' } }],
    },
    'Batch, inner transactions': {
        ...common, TransactionType: 'Batch', Flags: 65536,
        RawTransactions: [
            { RawTransaction: { TransactionType: 'Payment', Account: A, Destination: B, Amount: '1', DestinationTag: 5, Fee: '0', Flags: 1073741824, SigningPubKey: '', Sequence: 8 } },
            { RawTransaction: { TransactionType: 'OfferCreate', Account: B, TakerGets: '1', TakerPays: usd('1'), Fee: '0', Flags: 1073741824, SigningPubKey: '', Sequence: 3 } },
        ],
    },
    'no transaction type (a pseudo transaction)': { Account: A },
};
const XAHAU_REQUESTS: Record<string, Record<string, any>> = {
    'Payment with NetworkID and hook parameters': {
        ...common, TransactionType: 'Payment', NetworkID: 21337, Destination: B, Amount: '1', OperationLimit: 21337,
        HookParameters: [{ HookParameter: { HookParameterName: 'cafe', HookParameterValue: 'beef' } }],
    },
    'Remit': {
        ...common, TransactionType: 'Remit', NetworkID: 21337, Destination: B,
        Amounts: [{ AmountEntry: { Amount: '1000' } }, { AmountEntry: { Amount: usd('2') } }], URITokenIDs: [HASH], Blob: 'cafe',
    },
    'URITokenMint': { ...common, TransactionType: 'URITokenMint', NetworkID: 21337, URI: '697066733a2f2f', Flags: 1, Amount: '10', Destination: B },
    'SetHook': {
        ...common, TransactionType: 'SetHook', NetworkID: 21337,
        Hooks: [{ Hook: { HookHash: HASH, HookNamespace: HASH, HookOn: HASH, Flags: 1, HookParameters: [{ HookParameter: { HookParameterName: 'ab' } }] } }],
    },
    'Invoke': { ...common, TransactionType: 'Invoke', NetworkID: 21337, Destination: B, Blob: 'cafe', InvoiceID: HASH },
    'ClaimReward': { ...common, TransactionType: 'ClaimReward', NetworkID: 21337, Issuer: B, Flags: 1 },
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(xrpl);
    UnknownRequestNames.mode = 'asBefore';
});

describe('the transaction that is shown is the transaction that is signed', () => {
    describe('no real request is refused', () => {
        it.each(Object.entries(XRPL_REQUESTS))('XRP Ledger: %s', (_name, json) => {
            const before = JSON.stringify(json);
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            expect(() => assertSignedAsShown(json, xrpl)).not.toThrow();
            expect(JSON.stringify(json)).toBe(before);
        });

        it.each(Object.entries(XAHAU_REQUESTS))('Xahau: %s', (_name, json) => {
            expect(notSignedAsShown(json, xahau)).toEqual([]);
        });

        it('a signed transaction, read back, is as shown (the signature and the key are fields too)', () => {
            const json = { ...XRPL_REQUESTS.TrustSet };
            const signed = sign(json, signer, xrpl);
            expect(notSignedAsShown(binary.decode(signed.signedTransaction, xrpl), xrpl)).toEqual([]);
        });

        // every transaction of the fixtures of the transaction classes, on both real tables
        const root = path.resolve(__dirname, '../../transactions');
        const fixtures = ['genuine', 'pseudo', 'fallback'].flatMap((folder) =>
            fs.readdirSync(`${root}/${folder}/__tests__/fixtures`).filter((file) => file.endsWith('.json'))
                .map((file) => `${root}/${folder}/__tests__/fixtures/${file}`));
        const transactions = fixtures.flatMap((file) => {
            const content = JSON.parse(fs.readFileSync(file, 'utf8'));
            const entries: [string, any][] = content.tx ? [['', content]] : Object.entries(content);
            return entries.filter(([, entry]) => entry?.tx && typeof entry.tx === 'object')
                .map(([name, entry]) => [`${path.basename(file, '.json')} ${name}`.trim(), entry.tx] as [string, any]);
        });
        // the names of a JSON, at every depth of objects of fields, that the table does not have in the bytes
        const notFields = (json: Record<string, any>, definitions: XrplDefinitions, prefix = ''): string[] =>
            Object.entries(json).flatMap(([name, value]) => {
                const field = (definitions.field as any)[name];
                if (value === undefined || (!prefix && name === 'hash' && !field?.isSerialized)) return [];
                if (!field?.isSerialized) return [`${prefix}${name}`];
                if (field.type.name === 'STObject') return notFields(value, definitions, `${prefix}${name}.`);
                if (field.type.name === 'STArray') {
                    return value.flatMap((entry: any, index: number) => notFields(entry, definitions, `${prefix}${name}[${index}].`));
                }
                return [];
            });

        it('has the fixtures of the transaction classes to run over', () => {
            expect(fixtures.length).toBeGreaterThanOrEqual(60);
            expect(transactions.length).toBeGreaterThanOrEqual(75);
        });

        it.each([['the XRP Ledger table', xrpl], ['the Xahau table', xahau]])(
            'refuses in the fixture transactions only names that are not fields of %s', (_name, definitions) => {
                let usable = 0;
                for (const [name, tx] of transactions) {
                    jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions);
                    let json: Record<string, any> | undefined;
                    let result: string[] | undefined;
                    try {
                        json = TransactionFactory.fromJson(JSON.parse(JSON.stringify(tx))).JsonForSigning;
                        result = notSignedAsShown(json, definitions);
                    } catch {
                        // a fixture with made-up values (a hash of another length, …): the codec refuses it
                    }
                    if (json && result) {
                        usable += 1;
                        // each refused name is a name that this table does not have: no value of a real field
                        // is taken for another value
                        expect([name, result]).toEqual([name, notFields(json, definitions)]);
                    }
                }
                expect(usable).toBeGreaterThanOrEqual(40);
            },
        );
    });

    describe('a name that the definitions do not carry is refused', () => {
        const payment = XRPL_REQUESTS['Payment, issued amounts, SendMax, DeliverMin, Paths with type keys'];

        it.each(['SendMax', 'DeliverMin', 'Paths', 'Flags'])('a known field that the table leaves out: %s', (name) => {
            const table = without(realXrpl, name);
            // the codec makes bytes without an error, and without the field
            const bytes = binary.encode(payment, table);
            expect(bytes.length).toBeLessThan(binary.encode(payment, xrpl).length);
            expect(binary.decode(bytes, table)).not.toHaveProperty(name);
            expect(notSignedAsShown(payment, table)).toEqual([name]);
            expect(() => assertSignedAsShown(payment, table)).toThrow(`do not have: ${name}`);
        });

        it('a field that the table has, but not in the bytes', () => {
            const table = tableWith(realXrpl, (data) => {
                (data.FIELDS.find(([name]) => name === 'DestinationTag')![1] as any).isSerialized = false;
            });
            expect(notSignedAsShown(XRPL_REQUESTS['Payment, XRP, tags, memo in lower case hex'], table)).toEqual(['DestinationTag']);
        });

        it('at every depth: a memo, a signer entry, a signer, an inner transaction of a Batch, a hook parameter', () => {
            expect(notSignedAsShown(XRPL_REQUESTS['Payment, XRP, tags, memo in lower case hex'], without(realXrpl, 'MemoData')))
                .toEqual(['Memos[0].Memo.MemoData']);
            expect(notSignedAsShown(XRPL_REQUESTS.SignerListSet, without(realXrpl, 'SignerWeight')))
                .toEqual(['SignerEntries[0].SignerEntry.SignerWeight', 'SignerEntries[1].SignerEntry.SignerWeight']);
            expect(notSignedAsShown(XRPL_REQUESTS['multi signed, with Signers and an empty key'], without(realXrpl, 'TxnSignature')))
                .toEqual(['Signers[0].Signer.TxnSignature']);
            expect(notSignedAsShown(XRPL_REQUESTS['Batch, inner transactions'], without(realXrpl, 'DestinationTag')))
                .toEqual(['RawTransactions[0].RawTransaction.DestinationTag']);
            expect(notSignedAsShown(XAHAU_REQUESTS['Payment with NetworkID and hook parameters'], without(realXahau, 'HookParameterValue')))
                .toEqual(['HookParameters[0].HookParameter.HookParameterValue']);
        });

        it('a name at the top of the JSON for signing that is not a field', () => {
            // the JSON for signing has at its top only names that the review shows
            expect(notSignedAsShown({ ...payment, NotAFieldOfTheLedger: B }, xrpl)).toEqual(['NotAFieldOfTheLedger']);
        });

        it('a name in the bytes that the request does not have', () => {
            // two names in one place of the bytes: the bytes of the one name are read as the other name
            const table = tableWith(realXrpl, (data) => {
                data.FIELDS.unshift(['Reward', { type: 'Amount', nth: 1, isSerialized: true, isSigningField: true, isVLEncoded: false }] as any);
            });
            const json = { ...common, TransactionType: 'Payment', Destination: B, Reward: '5' };
            expect(binary.decode(binary.encode(json, table), table)).toMatchObject({ Amount: '5' });
            expect(notSignedAsShown(json, table).sort()).toEqual(['Amount', 'Reward']);
        });

        it('a transaction type name that the bytes give as another name', () => {
            const table = tableWith(realXrpl, (data) => { data.TRANSACTION_TYPES.FutureGift = 131072; });
            const json = { ...common, TransactionType: 'FutureGift', Destination: B, Amount: '5' };
            expect(binary.decode(binary.encode(json, table), table).TransactionType).toBe('Payment');
            expect(notSignedAsShown(json, table)).toEqual(['TransactionType']);
        });

        it('a value that the bytes give as another value', () => {
            // the field is made a plain 160-bit value: the bytes do not say the address that is shown
            const table = tableWith(realXrpl, (data) => {
                Object.assign(data.FIELDS.find(([name]) => name === 'RegularKey')![1] as any, { type: 'UInt32', nth: 60, isVLEncoded: false });
            });
            expect(() => notSignedAsShown({ ...common, TransactionType: 'SetRegularKey', RegularKey: 7 }, table)).not.toThrow();
            expect(notSignedAsShown({ ...common, TransactionType: 'OfferCancel', OfferSequence: 7 }, xrpl)).toEqual([]);
            expect(notSignedAsShown({ ...common, TransactionType: 'OfferCancel', OfferSequence: '7.0' }, xrpl)).toEqual([]);
        });

        it('a name of the bytes that the request does not have', () => {
            // an X-address brings its tag into the bytes: that tag is the one of the address
            const json = XRPL_REQUESTS['Payment, X-address with a tag as Destination'];
            expect(binary.decode(binary.encode(json, xrpl), xrpl)).toMatchObject({ Destination: B, DestinationTag: 12345 });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
        });
    });

    describe('before a signature', () => {
        const account = { address: A } as any;
        const request = { TransactionType: 'Payment', Account: A, Destination: B, Amount: usd('10'), SendMax: '1000', Fee: '12', Sequence: 1 };

        it('the transaction class refuses where the review is prepared and before the vault opens', async () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, 'SendMax'));
            const transaction = TransactionFactory.fromJson({ ...request } as any, [MixingTypes.Sign]);
            expect(transaction.JsonForSigning).toHaveProperty('SendMax', '1000');
            expect(() => transaction.assertSigningFields(true)).toThrow('do not have: SendMax');
            expect(() => transaction.assertSigningFields()).toThrow('do not have: SendMax');
            (transaction as any).prepare = jest.fn(async () => undefined);
            await expect((transaction as any).sign(account)).rejects.toThrow('do not have: SendMax');
            await expect((transaction as any).sign(account, true)).rejects.toThrow('do not have: SendMax');
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
        });

        it('the same request with the full table is not refused', () => {
            const transaction = TransactionFactory.fromJson({ ...request } as any, [MixingTypes.Sign]);
            expect(() => transaction.assertSigningFields(true)).not.toThrow();
            expect(() => transaction.assertSigningFields()).not.toThrow();
        });

        it('a request that the codec can not make into bytes: the review starts, the signature is refused as before', () => {
            const transaction = TransactionFactory.fromJson({ ...request, Amount: 'not-an-amount' } as any, [MixingTypes.Sign]);
            expect(() => transaction.assertSigningFields(true)).not.toThrow();
            expect(() => transaction.assertSigningFields()).toThrow();
        });

        it('an inner transaction of a Batch that would lose a field', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, 'DestinationTag'));
            const batch = TransactionFactory.fromJson(JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions'])), [MixingTypes.Sign]);
            // the JSON for signing has lost the name already; the review shows the inner transaction with it
            expect(JSON.stringify(batch.JsonForSigning)).not.toContain('DestinationTag');
            expect(() => batch.assertSigningFields()).toThrow('RawTransactions[0].RawTransaction.DestinationTag');
            expect(() => batch.assertSigningFields(true)).toThrow('RawTransactions[0].RawTransaction.DestinationTag');
        });

        it('a memo that would lose its data', () => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(without(realXrpl, 'MemoData'));
            const transaction = TransactionFactory.fromJson(
                { ...request, Memos: [{ Memo: { MemoType: 'ab', MemoData: 'cd' } }] } as any, [MixingTypes.Sign],
            );
            expect(() => transaction.assertSigningFields()).toThrow('Memos[0].Memo.MemoData');
        });

        it('the same Batch and memo with the full table are not refused', () => {
            const batch = TransactionFactory.fromJson(JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions'])), [MixingTypes.Sign]);
            expect(() => batch.assertSigningFields()).not.toThrow();
            const transaction = TransactionFactory.fromJson(
                { ...request, Memos: [{ Memo: { MemoType: 'ab', MemoData: 'cd' } }] } as any, [MixingTypes.Sign],
            );
            expect(() => transaction.assertSigningFields()).not.toThrow();
        });
    });

    describe('each form that the codec gives back in another way is the same value', () => {
        // one request form per rule of the compare: when a codec update changes a form, the test of that form fails
        const roundTrip = (json: Record<string, any>) => binary.decode(binary.encode(json, xrpl), xrpl);
        const base = { ...common, TransactionType: 'Payment', Destination: B, Amount: '1' };

        it('an X-address: the classic address and the tag of the address', () => {
            const json = { ...base, Destination: xAddress(B, 77), Account: xAddress(A, 5) };
            expect(roundTrip(json)).toMatchObject({ Destination: B, DestinationTag: 77, Account: A, SourceTag: 5 });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            // a tag in the bytes that is not the tag of the address is a difference
            const other = binary.decode(binary.encode({ ...base, DestinationTag: 78 }, xrpl), xrpl);
            expect(other.DestinationTag).toBe(78);
        });

        it('hex text in lower case', () => {
            const json = { ...base, InvoiceID: HASH, Memos: [{ Memo: { MemoData: 'cafe' } }] };
            expect(roundTrip(json)).toMatchObject({ InvoiceID: HASH.toUpperCase(), Memos: [{ Memo: { MemoData: 'CAFE' } }] });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            expect(notSignedAsShown({ ...json, InvoiceID: `${HASH.slice(0, 62)}00` }, xrpl)).toEqual([]);
        });

        it('a number as text, and another decimal form', () => {
            const json = { ...base, DestinationTag: '7', Amount: usd('1.50'), SendMax: usd('2e0') };
            expect(roundTrip(json)).toMatchObject({ DestinationTag: 7, Amount: usd('1.5'), SendMax: usd('2') });
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
        });

        it('a number of a 64-bit field', () => {
            const json = XRPL_REQUESTS['OracleSet, 64-bit number as a number'];
            expect(roundTrip(json).PriceDataSeries[0].PriceData.AssetPrice).toBe('00000000000002E4');
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
        });

        it('a code that is given as a number', () => {
            const json = XRPL_REQUESTS['DelegateSet, permission as a number'];
            expect(roundTrip(json).Permissions[0].Permission.PermissionValue).toBe('NFTokenModify');
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
        });

        it('type and type_hex in a step of Paths', () => {
            const json = XRPL_REQUESTS['Payment, issued amounts, SendMax, DeliverMin, Paths with type keys'];
            expect(roundTrip(json).Paths).toEqual([[{ account: C }, { currency: 'USD', issuer: C }]]);
            expect(notSignedAsShown(json, xrpl)).toEqual([]);
            // another key of a step, or another account, is a difference
            expect(notSignedAsShown({ ...json, Paths: [[{ account: C, note: 1 }]] }, xrpl)).toEqual(['Paths']);
        });

        it('the hash of a transaction of the ledger at the top, when the definitions do not have it in the bytes', () => {
            expect(roundTrip({ ...base, hash: HASH })).not.toHaveProperty('hash');
            expect(notSignedAsShown({ ...base, hash: HASH }, xrpl)).toEqual([]);
            // inside an object it is a name like every other name that no table of fields has in the bytes
            const serialised = tableWith(realXrpl, (data) => {
                Object.assign(data.FIELDS.find(([name]) => name === 'hash')![1] as any, { nth: 60, isSerialized: true, isSigningField: true });
            });
            expect(notSignedAsShown({ ...base, hash: HASH }, serialised)).toEqual([]);
            expect(binary.decode(binary.encode({ ...base, hash: HASH }, serialised), serialised)).toHaveProperty('hash');
        });
    });

    describe('a name of the request that no table knows and that the review does not show', () => {
        const account = { address: A } as any;
        const request = {
            TransactionType: 'Payment', Account: A, Destination: B, Amount: '10', Fee: '12', Sequence: 1,
            destinationtag: 12345, xInternalReference: 'order 77',
            Memos: [{ Memo: { MemoData: 'cd', xNote: 'private note' } }],
        };
        const clean = { TransactionType: 'Payment', Account: A, Destination: B, Amount: '10', Fee: '12', Sequence: 1, Memos: [{ Memo: { MemoData: 'cd' } }] };
        const spyLog = () => {
            const warn = jest.fn();
            jest.spyOn(LoggerService, 'createLogger').mockReturnValue({ warn, error: jest.fn(), debug: jest.fn(), info: jest.fn() } as any);
            return warn;
        };

        it('is left out of the bytes and the request is signed, as before; a log line has the names and no value', async () => {
            const warn = spyLog();
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(request)), [MixingTypes.Sign]);
            // the review has nothing of these names: not in the JSON for signing, not as an extra field
            const shown = JSON.stringify([transaction.JsonForSigning, transaction.ExtraFields]);
            for (const text of ['destinationtag', 'xInternalReference', 'xNote', '12345', 'order 77', 'private note']) {
                expect(shown).not.toContain(text);
            }
            expect(() => transaction.assertSigningFields(true)).not.toThrow();
            expect(warn).not.toHaveBeenCalled();
            expect(() => transaction.assertSigningFields()).not.toThrow();
            // the bytes are the bytes of the request without these names
            expect(binary.encode(transaction.JsonForSigning, xrpl)).toBe(binary.encode(clean, xrpl));
            expect(warn).toHaveBeenCalledTimes(1);
            const line = String(warn.mock.calls[0][0]);
            expect(line).toContain('destinationtag, xInternalReference, Memos[0].Memo.xNote');
            for (const value of ['12345', 'order 77', 'private note']) expect(line).not.toContain(value);
            // and the signing goes on to the vault
            (transaction as any).prepare = jest.fn(async () => undefined);
            (transaction as any).sign(account);
            await new Promise((resolve) => { setImmediate(resolve); });
            expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        });

        it('inside an inner transaction of a Batch', () => {
            const batch = JSON.parse(JSON.stringify(XRPL_REQUESTS['Batch, inner transactions']));
            batch.RawTransactions[0].RawTransaction.xNote = 'private';
            const transaction = TransactionFactory.fromJson(batch, [MixingTypes.Sign]);
            spyLog();
            expect(() => transaction.assertSigningFields()).not.toThrow();
            expect(compareWithBytes(batch, xrpl))
                .toEqual({ notAsShown: [], notKnown: ['RawTransactions[0].RawTransaction.xNote'] });
        });

        it('a name of a field that the app knows is not such a name: it is shown, so it is refused when the bytes lose it', () => {
            // inside an object, a field name of a built-in table that the definitions of the node do not have
            expect(compareWithBytes(clean, without(realXrpl, 'MemoData')))
                .toEqual({ notAsShown: ['Memos[0].Memo.MemoData'], notKnown: [] });
            // a Xahau field name in a request on the XRP Ledger
            expect(compareWithBytes({ ...clean, Memos: [{ Memo: { MemoData: 'cd', HookOn: HASH } }] }, xrpl).notAsShown)
                .toEqual(['Memos[0].Memo.HookOn']);
        });

        it('in the mode "refuse" the request is not signed', () => {
            spyLog();
            UnknownRequestNames.mode = 'refuse';
            const transaction = TransactionFactory.fromJson(JSON.parse(JSON.stringify(request)), [MixingTypes.Sign]);
            expect(() => transaction.assertSigningFields()).toThrow('destinationtag, xInternalReference, Memos[0].Memo.xNote');
            expect(notSignedAsShown(request.Memos[0] ? { ...clean, Memos: request.Memos } : clean, xrpl)).toEqual(['Memos[0].Memo.xNote']);
            // a request without such names is signed in both modes
            expect(() => TransactionFactory.fromJson({ ...clean } as any, [MixingTypes.Sign]).assertSigningFields()).not.toThrow();
        });

        it('no transaction class shows such a name: not in the JSON for signing, not as an extra field', () => {
            const classes = Object.values(NativeTransactions).filter((item: any) => typeof item === 'function' && item.Type) as any[];
            expect(classes.length).toBeGreaterThan(50);
            const types = [...classes.map((item) => item.Type as string), 'TypeWithoutAClass'];
            for (const TransactionType of types) {
                const transaction = TransactionFactory.fromJson({
                    TransactionType, Account: A, Fee: '12', Sequence: 1, xUnknownAtTheTop: 'top value',
                    Memos: [{ Memo: { MemoData: 'cd', xUnknownInside: 'inner value' } }],
                } as any);
                const shown = JSON.stringify([transaction.JsonForSigning, transaction.ExtraFields]);
                for (const text of ['xUnknownAtTheTop', 'top value', 'xUnknownInside', 'inner value']) {
                    expect([TransactionType, shown.includes(text)]).toEqual([TransactionType, false]);
                }
            }
        });
    });

    describe('the text of a refusal', () => {
        it('has names only, a short list of them, and no long name', () => {
            const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
            expect(shortList(names)).toBe('One, Two, Three, Four, Five (+2)');
            expect(shortList(['x'.repeat(200)])).toBe(`${'x'.repeat(60)}…`);
            const table = without(realXrpl, 'SendMax', 'DeliverMin', 'Paths', 'Flags', 'Destination', 'Amount', 'Fee');
            const json = XRPL_REQUESTS['Payment, issued amounts, SendMax, DeliverMin, Paths with type keys'];
            let message = '';
            try { assertSignedAsShown(json, table); } catch (error: any) { message = error.message; }
            expect(message).toContain('do not have: ');
            expect(message).toContain('(+2)');
            // no value of the request is in the text
            for (const value of [B, C, '2000000', '1.50']) expect(message).not.toContain(value);
        });
    });
});
