import { binary } from 'xrpl-accountlib';

import {
    builtInDefinitions, checkDefinitions, compareDefinitions, definitionFamilies, DefinitionsMismatchError,
} from '../checkDefinitions';
import { createNetworkDefinitions, NetworkDefinitionsData, normalizeDefinitions } from '../normalizeDefinitions';

import xrplMainnet from './fixtures/definitions/real-2026-12-04/xrpl-mainnet.json';
import xrplTestnet from './fixtures/definitions/real-2026-12-04/xrpl-testnet.json';
import xrplDevnet from './fixtures/definitions/real-2026-12-04/xrpl-devnet.json';
import xahauMainnet from './fixtures/definitions/real-2026-12-04/xahau-mainnet.json';
import xahauTestnet from './fixtures/definitions/real-2026-12-04/xahau-testnet.json';
import liveXrpl from './fixtures/definitions/live-xrpl.json';
import liveXahau from './fixtures/definitions/live-xahau.json';
import packageXrpl from './fixtures/definitions/package-xrpl.json';
import packageXahau from './fixtures/definitions/package-xahau.json';

// the definitions as the app holds them: normalised, with its own SignIn type
const held = (source: unknown, asset = 'XRP'): NetworkDefinitionsData =>
    createNetworkDefinitions(source, asset).rawDefinitions;
const xrpl = () => held(xrplMainnet);
const xahau = () => held(xahauMainnet, 'XAH');
// the last entry of a name: the built-in tables list some of these names two times, and the codec uses the last one
const fieldOf = (data: NetworkDefinitionsData, name: string) =>
    [...data.FIELDS].reverse().find(([field]) => field === name)![1] as Record<string, any>;
const names = (data: NetworkDefinitionsData, networkId?: number) =>
    checkDefinitions(data, networkId).map((item) => `${item.table}.${item.name}`);

describe('node definitions against the built-in table', () => {
    describe('real networks', () => {
        it.each([
            ['XRPL Mainnet', xrplMainnet, 0, 'XRP'],
            ['XRPL Testnet', xrplTestnet, 1, 'XRP'],
            ['XRPL Devnet', xrplDevnet, 2, 'XRP'],
            ['Xahau Mainnet', xahauMainnet, 21337, 'XAH'],
            ['Xahau Testnet', xahauTestnet, 21338, 'XAH'],
        ])('%s agrees with the table of its family', (_name, reply, networkId, asset) => {
            expect((reply as any).meta.validated_ledger.seq).toBeGreaterThan(0);
            expect(checkDefinitions(held(reply, asset), networkId)).toEqual([]);
            // also the plain normalised answer, and as a network without a known family
            expect(checkDefinitions(normalizeDefinitions(reply, asset), networkId)).toEqual([]);
            expect(checkDefinitions(held(reply, asset), 1337)).toEqual([]);
            expect(checkDefinitions(held(reply, asset))).toEqual([]);
        });

        it.each([
            ['older XRPL answer', liveXrpl, 0], ['older Xahau answer', liveXahau, 21337],
            ['codec XRPL table', packageXrpl, 0], ['codec Xahau table', packageXahau, 21337],
        ])('%s agrees with the table of its family', (_name, source, networkId) => {
            expect(checkDefinitions(held(source), networkId)).toEqual([]);
            expect(checkDefinitions(held(source), 1337)).toEqual([]);
        });

        it('needs a table per family: the same names have other codes on Xahau and on the XRP Ledger', () => {
            const xahauAsXrpl = names(xahau(), 0);
            expect(xahauAsXrpl).toEqual(expect.arrayContaining([
                'TRANSACTION_TYPES.CredentialCreate', 'TRANSACTION_TYPES.XChainCommit', 'TRANSACTION_TYPES.DIDSet',
                'FIELDS.DomainID', 'FIELDS.CredentialType', 'FIELDS.HookOn', 'FIELDS.AMMID',
            ]));
            expect(xahauAsXrpl.filter((name) => name.startsWith('TRANSACTION_TYPES.'))).toHaveLength(23);
            expect(names(held(xrplTestnet), 21337)).toEqual(expect.arrayContaining(['FIELDS.ObjectID']));
        });

        it('selects the family by the network id', () => {
            expect([0, 1, 2].map((id) => definitionFamilies(id))).toEqual([['xrpl'], ['xrpl'], ['xrpl']]);
            expect([21337, 21338].map((id) => definitionFamilies(id))).toEqual([['xahau'], ['xahau']]);
            expect(definitionFamilies(1337)).toEqual(['xrpl', 'xahau']);
            expect(definitionFamilies(undefined)).toEqual(['xrpl', 'xahau']);
            expect(builtInDefinitions('xrpl').TRANSACTION_TYPES)
                .toEqual((binary.DEFAULT_DEFINITIONS as any).TRANSACTION_TYPES);
            expect(builtInDefinitions('xahau').TRANSACTION_TYPES).toEqual(packageXahau.TRANSACTION_TYPES);
            expect(builtInDefinitions('xahau').native_currency_code).toBe('XAH');
        });
    });

    describe('a known name with another code is refused', () => {
        it.each([['XRPL', xrpl, 0], ['Xahau', xahau, 21337], ['XRPL, family not known', xrpl, 1337],
            ['Xahau, family not known', xahau, 1337]] as const,
        )('one known transaction type remapped (%s)', (_name, real, networkId) => {
            const data = real();
            const { Payment, TrustSet } = data.TRANSACTION_TYPES;
            data.TRANSACTION_TYPES.Payment = TrustSet;
            expect(checkDefinitions(data, networkId)).toEqual([
                { table: 'TRANSACTION_TYPES', name: 'Payment', builtIn: String(Payment), node: String(TrustSet) },
            ]);
        });

        it('two known transaction types exchanged', () => {
            const data = xrpl();
            const { OfferCreate, OfferCancel } = data.TRANSACTION_TYPES;
            Object.assign(data.TRANSACTION_TYPES, { OfferCreate: OfferCancel, OfferCancel: OfferCreate });
            expect(names(data, 0).sort()).toEqual(['TRANSACTION_TYPES.OfferCancel', 'TRANSACTION_TYPES.OfferCreate']);
        });

        it.each([['XRPL', xrpl, 0], ['Xahau', xahau, 21337]] as const)(
            'one known field remapped: its type (%s)', (_name, real, networkId) => {
                const data = real();
                fieldOf(data, 'Destination').type = 'Blob';
                expect(checkDefinitions(data, networkId)).toEqual([
                    { table: 'FIELDS', name: 'Destination', builtIn: 'AccountID/3/111', node: 'Blob/3/111' },
                ]);
            },
        );

        it.each([['XRPL', xrpl, 0], ['Xahau', xahau, 21337]] as const)(
            'one known field remapped: its nth (%s)', (_name, real, networkId) => {
                const data = real();
                fieldOf(data, 'DestinationTag').nth = fieldOf(data, 'SourceTag').nth;
                expect(names(data, networkId)).toEqual(['FIELDS.DestinationTag']);
            },
        );

        it.each(['isSerialized', 'isSigningField', 'isVLEncoded'])(
            'one serialisation flag of a known field changed: %s', (flag) => {
                for (const [real, networkId] of [[xrpl, 0], [xahau, 21337], [xrpl, 1337]] as const) {
                    const data = real();
                    const field = fieldOf(data, 'SendMax');
                    field[flag] = !field[flag];
                    expect(names(data, networkId)).toEqual(['FIELDS.SendMax']);
                }
            },
        );

        it('a second entry of a known field name (the codec uses the last one)', () => {
            const data = xrpl();
            data.FIELDS.push(['Destination', { ...fieldOf(data, 'Destination'), nth: 250 }] as any);
            expect(names(data, 0)).toEqual(['FIELDS.Destination']);
        });

        it('the code of a known type name changed', () => {
            const data = xrpl();
            const { AccountID, Blob } = data.TYPES;
            Object.assign(data.TYPES, { AccountID: Blob, Blob: AccountID });
            expect(names(data, 0)).toEqual(['TYPES.AccountID', 'TYPES.Blob']);
        });

        it('the bit of a known transaction flag changed', () => {
            const data = xrpl();
            data.TRANSACTION_FLAGS!.Payment.tfPartialPayment = data.TRANSACTION_FLAGS!.Payment.tfLimitQuality;
            expect(names(data, 0)).toEqual(['TRANSACTION_FLAGS.Payment.tfPartialPayment']);

            const account = xrpl();
            account.ACCOUNT_SET_FLAGS!.asfDisableMaster = 9;
            expect(names(account, 0)).toEqual(['ACCOUNT_SET_FLAGS.asfDisableMaster']);

            const hooks = xahau();
            hooks.TRANSACTION_FLAGS_INDICES!.AccountSet.asfTshCollect += 1;
            expect(names(hooks, 21337)).toEqual(['TRANSACTION_FLAGS_INDICES.AccountSet.asfTshCollect']);
        });

        it('reports the differences with the nearest table when the family is not known', () => {
            const data = xahau();
            data.TRANSACTION_TYPES.Payment = 5;
            expect(names(data, 1337)).toEqual(['TRANSACTION_TYPES.Payment']);
        });

        it('gives an error text with the names and the codes, and not more than five of them', () => {
            const data = xrpl();
            for (const name of ['Payment', 'TrustSet', 'OfferCreate', 'OfferCancel', 'AccountSet', 'AccountDelete']) {
                data.TRANSACTION_TYPES[name] += 2000;
            }
            const error = new DefinitionsMismatchError(checkDefinitions(data, 0));
            expect(error.mismatches).toHaveLength(6);
            expect(error.message).toContain('TRANSACTION_TYPES.Payment: 2000 (built in: 0)');
            expect(error.message).toContain('and 1 more');
        });
    });

    describe('names that the built-in table does not know stay allowed', () => {
        it.each([['XRPL', xrpl, 0], ['Xahau', xahau, 21337], ['family not known', xrpl, 1337]] as const)(
            'a new transaction type, type, field, flag and flag group (%s)', (_name, real, networkId) => {
                const data = real();
                data.TRANSACTION_TYPES.FutureTransaction = 4094;
                data.TYPES.FutureType = 99;
                data.FIELDS.push(
                    ['FutureField', { type: 'UInt32', nth: 250, isSerialized: true, isSigningField: true,
                        isVLEncoded: false }] as any,
                    ['FutureValue', { type: 'FutureType', nth: 1, isSerialized: true, isSigningField: true,
                        isVLEncoded: false }] as any,
                );
                data.TRANSACTION_FLAGS!.Payment.tfFutureFlag = 0x00800000;
                data.TRANSACTION_FLAGS!.FutureTransaction = { tfFutureOnly: 1 };
                expect(checkDefinitions(data, networkId)).toEqual([]);
            },
        );

        it('names of the object prototype are names like every other name', () => {
            const data = xrpl();
            for (const name of ['constructor', 'toString', 'hasOwnProperty']) {
                data.TRANSACTION_TYPES[name] = 4000;
                data.TYPES[name] = 98;
                data.FIELDS.push([name, { type: 'UInt32', nth: 251, isSerialized: true, isSigningField: true,
                    isVLEncoded: false }] as any);
            }
            expect(checkDefinitions(data, 0)).toEqual([]);
        });

        it('a network that does not have a known name is not refused', () => {
            const data = xrpl();
            delete data.TRANSACTION_TYPES.AMMCreate;
            data.FIELDS = data.FIELDS.filter(([name]) => name !== 'DestinationTag');
            delete data.TRANSACTION_FLAGS!.Payment;
            expect(checkDefinitions(data, 0)).toEqual([]);
        });

        it('does not compare the names that are not transaction fields', () => {
            // the real networks and the built-in tables have other values for these names
            const builtInXrpl = builtInDefinitions('xrpl');
            const builtInXahau = builtInDefinitions('xahau');
            expect(fieldOf(xrpl(), 'Generic')).not.toEqual(fieldOf(builtInXrpl, 'Generic'));
            for (const name of ['hash', 'index', 'Transaction', 'LedgerEntry', 'Validation', 'Metadata']) {
                expect(fieldOf(xahau(), name)).not.toEqual(fieldOf(builtInXahau, name));
            }
            expect(compareDefinitions(xrpl(), 'xrpl')).toEqual([]);
            expect(compareDefinitions(xahau(), 'xahau')).toEqual([]);
        });
    });

    it('does not change the definitions that it checks', () => {
        const data = xrpl();
        data.TRANSACTION_TYPES.Payment = 5;
        const before = JSON.stringify(data);
        const builtIn = JSON.stringify(builtInDefinitions('xrpl'));
        checkDefinitions(data, 0);
        checkDefinitions(data);
        expect(JSON.stringify(data)).toBe(before);
        expect(JSON.stringify(builtInDefinitions('xrpl'))).toBe(builtIn);
    });
});
