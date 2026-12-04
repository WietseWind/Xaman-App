import { binary } from 'xrpl-accountlib';

import NetworkConfig from '@common/constants/network';

import {
    builtInDefinitions, compareDefinitions, DefinitionFamily, definitionFamily, DefinitionsMismatchError,
    differencesWithNearestTable, NOT_COMPARED_FIELDS,
} from '../checkDefinitions';
import { createNetworkDefinitions, NetworkDefinitionsData, normalizeDefinitions } from '../normalizeDefinitions';

import xrplMainnet1 from './fixtures/definitions/real-2026-12-04/xrpl-mainnet-1.json';
import xrplMainnet2 from './fixtures/definitions/real-2026-12-04/xrpl-mainnet-2.json';
import xrplMainnet3 from './fixtures/definitions/real-2026-12-04/xrpl-mainnet-3.json';
import xrplTestnet1 from './fixtures/definitions/real-2026-12-04/xrpl-testnet-1.json';
import xrplTestnet2 from './fixtures/definitions/real-2026-12-04/xrpl-testnet-2.json';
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
const xrpl = () => held(xrplMainnet2);
const xahau = () => held(xahauMainnet, 'XAH');
// the last entry of a name: the built-in tables list some of these names two times, and the codec uses the last one
const fieldOf = (data: NetworkDefinitionsData, name: string) =>
    [...data.FIELDS].reverse().find(([field]) => field === name)![1] as Record<string, any>;
const names = (data: NetworkDefinitionsData, family: DefinitionFamily) =>
    compareDefinitions(data, family).map((item) => `${item.table}.${item.name}`);

const REAL: [string, any, string, number, DefinitionFamily, string][] = [
    ['XRPL Mainnet, node 1', xrplMainnet1, 'MAINNET', 0, 'xrpl', 'XRP'],
    ['XRPL Mainnet, node 2', xrplMainnet2, 'MAINNET', 0, 'xrpl', 'XRP'],
    ['XRPL Mainnet, node 3', xrplMainnet3, 'MAINNET', 0, 'xrpl', 'XRP'],
    ['XRPL Testnet, node 1', xrplTestnet1, 'TESTNET', 1, 'xrpl', 'XRP'],
    ['XRPL Testnet, node 2', xrplTestnet2, 'TESTNET', 1, 'xrpl', 'XRP'],
    ['XRPL Devnet', xrplDevnet, 'DEVNET', 2, 'xrpl', 'XRP'],
    ['Xahau Mainnet', xahauMainnet, 'XAHAU', 21337, 'xahau', 'XAH'],
    ['Xahau Testnet', xahauTestnet, 'XAHAUTESTNET', 21338, 'xahau', 'XAH'],
];

describe('node definitions against the built-in table', () => {
    describe('real networks', () => {
        it.each(REAL)('%s agrees with the table of its family', (_name, reply, key, networkId, family, asset) => {
            expect(reply.meta.validated_ledger.seq).toBeGreaterThan(0);
            expect(reply.meta.validated_ledger.hash).toMatch(/^[0-9A-F]{64}$/);
            expect(definitionFamily({ key, networkId })).toBe(family);
            expect(compareDefinitions(held(reply, asset), family)).toEqual([]);
            // also the plain normalised answer
            expect(compareDefinitions(normalizeDefinitions(reply, asset), family)).toEqual([]);
            expect(differencesWithNearestTable(held(reply, asset))).toEqual([]);
        });

        it.each(REAL)('%s: the names that are left out are the only differences for known names', (
            _name, reply, _key, _networkId, family, asset,
        ) => {
            // Compared with nothing left out. If this fails, a real network has a new difference with the
            // built-in table: find out why before that network gets a node version that the app refuses.
            const all = compareDefinitions(held(reply, asset), family, []);
            expect(all.map((item) => `${item.table}.${item.name}`).sort())
                .toEqual(NOT_COMPARED_FIELDS[family].map((name) => `FIELDS.${name}`).sort());
        });

        it('leaves out names that are not fields of a transaction, and only for the family that needs it', () => {
            expect(NOT_COMPARED_FIELDS).toEqual({
                xrpl: ['Generic'],
                xahau: ['hash', 'index', 'Transaction', 'LedgerEntry', 'Validation', 'Metadata'],
            });
            // a left-out name of one family is compared in the other family
            const data = xrpl();
            fieldOf(data, 'hash').nth = 1;
            expect(names(data, 'xrpl')).toEqual(['FIELDS.hash']);
            const other = xahau();
            fieldOf(other, 'Generic').isSigningField = !fieldOf(other, 'Generic').isSigningField;
            expect(names(other, 'xahau')).toEqual(['FIELDS.Generic']);
        });

        it.each([
            ['older XRPL answer', liveXrpl, 'xrpl'], ['older Xahau answer', liveXahau, 'xahau'],
            ['codec XRPL table', packageXrpl, 'xrpl'], ['codec Xahau table', packageXahau, 'xahau'],
        ] as const)('%s agrees with the table of its family', (_name, source, family) => {
            expect(compareDefinitions(held(source), family)).toEqual([]);
        });

        it('needs a table per family: the same names have other codes on Xahau and on the XRP Ledger', () => {
            const xahauAsXrpl = names(xahau(), 'xrpl');
            expect(xahauAsXrpl).toEqual(expect.arrayContaining([
                'TRANSACTION_TYPES.CredentialCreate', 'TRANSACTION_TYPES.XChainCommit', 'TRANSACTION_TYPES.DIDSet',
                'FIELDS.DomainID', 'FIELDS.CredentialType', 'FIELDS.HookOn', 'FIELDS.AMMID',
            ]));
            expect(xahauAsXrpl.filter((name) => name.startsWith('TRANSACTION_TYPES.'))).toHaveLength(23);
            expect(names(xrpl(), 'xahau')).toEqual(expect.arrayContaining(['FIELDS.ObjectID']));
        });
    });

    describe('the family of a network', () => {
        it('is known for each network of the app configuration, and is its own family', () => {
            const families = NetworkConfig.networks.map((network) =>
                [network.key, definitionFamily(network), network.nativeAsset.asset]);
            expect(families).toEqual([
                ['MAINNET', 'xrpl', 'XRP'], ['XAHAU', 'xahau', 'XAH'], ['XAHAUTESTNET', 'xahau', 'XAH'],
                ['TESTNET', 'xrpl', 'XRP'], ['DEVNET', 'xrpl', 'XRP'],
            ]);
            // each of them has real definitions in the fixtures
            expect(new Set(REAL.map(([, , key]) => key))).toEqual(new Set(NetworkConfig.networks.map((n) => n.key)));
        });

        it('comes from the network record of the app: the key and the network id together', () => {
            expect(definitionFamily({ key: 'MAINNET', networkId: 0 })).toBe('xrpl');
            expect(definitionFamily({ key: 'XAHAU', networkId: 21337 })).toBe('xahau');
            // another network with the network id of a known one, or a known key with another id: no family
            expect(definitionFamily({ key: 'CUSTOM', networkId: 0 })).toBeUndefined();
            expect(definitionFamily({ key: 'MAINNET', networkId: 21337 })).toBeUndefined();
            expect(definitionFamily({ key: 'MYDEVNET', networkId: 1337 })).toBeUndefined();
            expect(definitionFamily({ networkId: 0 })).toBeUndefined();
            expect(definitionFamily({ key: 'toString', networkId: 0 })).toBeUndefined();
            expect(definitionFamily(undefined)).toBeUndefined();
        });

        it('has the tables of the codec package', () => {
            expect(builtInDefinitions('xrpl').TRANSACTION_TYPES)
                .toEqual((binary.DEFAULT_DEFINITIONS as any).TRANSACTION_TYPES);
            expect(builtInDefinitions('xrpl').FIELDS).toEqual(packageXrpl.FIELDS);
            expect(builtInDefinitions('xahau').TRANSACTION_TYPES).toEqual(packageXahau.TRANSACTION_TYPES);
            expect(builtInDefinitions('xahau').FIELDS).toEqual(packageXahau.FIELDS);
            expect(builtInDefinitions('xahau').native_currency_code).toBe('XAH');
        });
    });

    describe('a known name with another code is a difference', () => {
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'one known transaction type remapped (%s)', (_name, real, family) => {
                const data = real();
                const { Payment, TrustSet } = data.TRANSACTION_TYPES;
                data.TRANSACTION_TYPES.Payment = TrustSet;
                expect(compareDefinitions(data, family)).toEqual([
                    { table: 'TRANSACTION_TYPES', name: 'Payment', builtIn: String(Payment), node: String(TrustSet) },
                ]);
            },
        );

        it('two known transaction types exchanged', () => {
            const data = xrpl();
            const { OfferCreate, OfferCancel } = data.TRANSACTION_TYPES;
            Object.assign(data.TRANSACTION_TYPES, { OfferCreate: OfferCancel, OfferCancel: OfferCreate });
            expect(names(data, 'xrpl').sort())
                .toEqual(['TRANSACTION_TYPES.OfferCancel', 'TRANSACTION_TYPES.OfferCreate']);
        });

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'one known field remapped: its type (%s)', (_name, real, family) => {
                const data = real();
                fieldOf(data, 'Destination').type = 'Blob';
                expect(compareDefinitions(data, family)).toEqual([
                    { table: 'FIELDS', name: 'Destination', builtIn: 'AccountID/3/111', node: 'Blob/3/111' },
                ]);
            },
        );

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'one known field remapped: its nth (%s)', (_name, real, family) => {
                const data = real();
                fieldOf(data, 'DestinationTag').nth = fieldOf(data, 'SourceTag').nth;
                expect(names(data, family)).toEqual(['FIELDS.DestinationTag']);
            },
        );

        it.each(['isSerialized', 'isSigningField', 'isVLEncoded'])(
            'one serialisation flag of a known field changed: %s', (flag) => {
                for (const [real, family] of [[xrpl, 'xrpl'], [xahau, 'xahau']] as const) {
                    const data = real();
                    const field = fieldOf(data, 'SendMax');
                    field[flag] = !field[flag];
                    expect(names(data, family)).toEqual(['FIELDS.SendMax']);
                }
            },
        );

        it('a second entry of a known field name (the codec uses the last one)', () => {
            const data = xrpl();
            data.FIELDS.push(['Destination', { ...fieldOf(data, 'Destination'), nth: 250 }] as any);
            expect(names(data, 'xrpl')).toEqual(['FIELDS.Destination']);
        });

        it('the code of a known type name changed', () => {
            const data = xrpl();
            const { AccountID, Blob } = data.TYPES;
            Object.assign(data.TYPES, { AccountID: Blob, Blob: AccountID });
            expect(names(data, 'xrpl')).toEqual(['TYPES.AccountID', 'TYPES.Blob']);
        });

        it('the bit of a known transaction flag changed', () => {
            const data = xrpl();
            data.TRANSACTION_FLAGS!.Payment.tfPartialPayment = data.TRANSACTION_FLAGS!.Payment.tfLimitQuality;
            expect(names(data, 'xrpl')).toEqual(['TRANSACTION_FLAGS.Payment.tfPartialPayment']);

            const account = xrpl();
            account.ACCOUNT_SET_FLAGS!.asfDisableMaster = 9;
            expect(names(account, 'xrpl')).toEqual(['ACCOUNT_SET_FLAGS.asfDisableMaster']);

            const hooks = xahau();
            hooks.TRANSACTION_FLAGS_INDICES!.AccountSet.asfTshCollect += 1;
            expect(names(hooks, 'xahau')).toEqual(['TRANSACTION_FLAGS_INDICES.AccountSet.asfTshCollect']);
        });

        it('gives an error text with the names and the codes, and not more than five of them', () => {
            const data = xrpl();
            for (const name of ['Payment', 'TrustSet', 'OfferCreate', 'OfferCancel', 'AccountSet', 'AccountDelete']) {
                data.TRANSACTION_TYPES[name] += 2000;
            }
            const error = new DefinitionsMismatchError(compareDefinitions(data, 'xrpl'));
            expect(error.mismatches).toHaveLength(6);
            expect(error.message).toContain('TRANSACTION_TYPES.Payment: 2000 (built in: 0)');
            expect(error.message).toContain('and 1 more');
        });
    });

    describe('names that the built-in table does not know stay allowed', () => {
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'a new transaction type, type, field, flag and flag group (%s)', (_name, real, family) => {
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
                expect(compareDefinitions(data, family)).toEqual([]);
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
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
        });

        it('a network that does not have a known name is not a difference', () => {
            const data = xrpl();
            delete data.TRANSACTION_TYPES.AMMCreate;
            data.FIELDS = data.FIELDS.filter(([name]) => name !== 'DestinationTag');
            delete data.TRANSACTION_FLAGS!.Payment;
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
        });
    });

    describe('a network without a family', () => {
        it('gets the differences with the nearest table, for a log line only', () => {
            expect(differencesWithNearestTable(xrpl())).toEqual([]);
            expect(differencesWithNearestTable(xahau())).toEqual([]);
            const data = xahau();
            data.TRANSACTION_TYPES.Payment = 5;
            expect(differencesWithNearestTable(data).map((item) => item.name)).toEqual(['Payment']);
        });
    });

    it('does not change the definitions that it checks', () => {
        const data = xrpl();
        data.TRANSACTION_TYPES.Payment = 5;
        const before = JSON.stringify(data);
        const builtIn = JSON.stringify(builtInDefinitions('xrpl'));
        compareDefinitions(data, 'xrpl');
        differencesWithNearestTable(data);
        expect(JSON.stringify(data)).toBe(before);
        expect(JSON.stringify(builtInDefinitions('xrpl'))).toBe(builtIn);
    });
});
