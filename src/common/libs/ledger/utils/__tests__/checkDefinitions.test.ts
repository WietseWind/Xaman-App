import { binary } from 'xrpl-accountlib';

import NetworkConfig from '@common/constants/network';
import NetworkService from '@services/NetworkService';
import FlagParser from '@common/libs/ledger/parser/common/flag';
import { TransactionTypes } from '@common/libs/ledger/types/enums';

import {
    builtInDefinitions, compareDefinitions, DefinitionFamily, definitionFamily, DefinitionsCheck,
    DefinitionsMismatchError, differencesWithNearestTable, NOT_COMPARED_FIELDS, RENAMED, withBuiltInFlagNames,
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

jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { getNetworkDefinitions: jest.fn() },
}));

// the definitions as the app holds them: normalised, with its own SignIn type
const held = (source: unknown, asset = 'XRP'): NetworkDefinitionsData =>
    createNetworkDefinitions(source, asset).rawDefinitions;
const xrpl = () => held(xrplMainnet2);
const xahau = () => held(xahauMainnet, 'XAH');
const fieldOf = (data: NetworkDefinitionsData, name: string) =>
    [...data.FIELDS].reverse().find(([field]) => field === name)![1] as Record<string, any>;
// the names with a fault, each one time
const names = (data: NetworkDefinitionsData, family: DefinitionFamily, plain = false) =>
    [...new Set(compareDefinitions(data, family, { plain }).map((item) => `${item.table}.${item.name}`))];
const newField = (name: string, type: string, nth: number, isSerialized = true) =>
    [name, { type, nth, isSerialized, isSigningField: true, isVLEncoded: false }] as any;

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
// what a real network has differently from the codec table of its family: nothing else
const REAL_DIFFERENCES: Record<DefinitionFamily, string[]> = {
    xrpl: ['FIELDS.Generic', 'FIELDS.ImmutableFlags'],
    xahau: [
        'FIELDS.LedgerEntry', 'FIELDS.Metadata', 'FIELDS.Transaction', 'FIELDS.Validation',
        'FIELDS.hash', 'FIELDS.index',
        'TRANSACTION_TYPES.EnableAmendment', 'TRANSACTION_TYPES.SetFee',
        'TYPES.Hash192', 'TYPES.Hash384', 'TYPES.Hash512',
    ],
};

afterEach(() => { DefinitionsCheck.mode = 'enforce'; });

describe('node definitions against the built-in table', () => {
    describe('real networks', () => {
        it.each(REAL)('%s agrees with the table of its family', (_name, reply, key, networkId, family, asset) => {
            expect(reply.meta.validated_ledger.seq).toBeGreaterThan(0);
            expect(reply.meta.validated_ledger.hash).toMatch(/^[0-9A-F]{64}$/);
            expect(definitionFamily({ key, networkId })).toBe(family);
            expect(compareDefinitions(held(reply, asset), family)).toEqual([]);
            // also the plain normalised answer, and with the flag names of the table
            expect(compareDefinitions(normalizeDefinitions(reply, asset), family)).toEqual([]);
            expect(compareDefinitions(withBuiltInFlagNames(held(reply, asset), family), family)).toEqual([]);
            expect(differencesWithNearestTable(held(reply, asset))).toEqual([]);
        });

        it.each(REAL)('%s: the names in the lists are the only differences with the codec table', (
            _name, reply, _key, _networkId, family, asset,
        ) => {
            // Compared with the codec table as it is, no name left out and no rename taken. If this fails, a
            // real network has a new difference: find out why before that network gets nodes that the app
            // refuses.
            expect(names(held(reply, asset), family, true).sort()).toEqual(REAL_DIFFERENCES[family]);
        });

        it('has in its lists what the real networks have, and nothing more for the networks of today', () => {
            for (const family of ['xrpl', 'xahau'] as const) {
                const listed = [
                    ...Object.keys(NOT_COMPARED_FIELDS[family]).map((name) => `FIELDS.${name}`),
                    ...Object.keys(RENAMED[family].FIELDS).map((name) => `FIELDS.${name}`),
                    ...Object.keys(RENAMED[family].TRANSACTION_TYPES).map((name) => `TRANSACTION_TYPES.${name}`),
                    ...Object.keys(RENAMED[family].TYPES).map((name) => `TYPES.${name}`),
                ].sort();
                // the XRPL table also takes the type names of older server versions
                const older = family === 'xrpl' ? ['TYPES.UInt192', 'TYPES.UInt384', 'TYPES.UInt512'] : [];
                expect(listed).toEqual([...REAL_DIFFERENCES[family], ...older].sort());
            }
        });

        it.each([['older XRPL answer', liveXrpl, 'xrpl'], ['older Xahau answer', liveXahau, 'xahau'],
            ['codec XRPL table', packageXrpl, 'xrpl']] as const)(
            '%s agrees with the table of its family', (_name, source, family) => {
                expect(compareDefinitions(held(source), family)).toEqual([]);
            },
        );

        it('an XRPL table with the type names of older server versions agrees', () => {
            // those versions list the two types (no field has them) by their older names
            const data = xrpl();
            for (const [older, now] of [['UInt384', 'Hash384'], ['UInt512', 'Hash512']]) {
                expect(data.FIELDS.some(([, info]) => (info as any).type === now)).toBe(false);
                data.TYPES[older] = data.TYPES[now];
                delete data.TYPES[now];
            }
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
        });

        it('needs a table per family: the same names have other codes on Xahau and on the XRP Ledger', () => {
            const xahauAsXrpl = names(xahau(), 'xrpl');
            expect(xahauAsXrpl).toEqual(expect.arrayContaining([
                'TRANSACTION_TYPES.CredentialCreate', 'TRANSACTION_TYPES.XChainCommit', 'TRANSACTION_TYPES.DIDSet',
                'FIELDS.DomainID', 'FIELDS.CredentialType', 'FIELDS.HookOn', 'FIELDS.AMMID',
            ]));
            const remapped = compareDefinitions(xahau(), 'xrpl')
                .filter((item) => item.table === 'TRANSACTION_TYPES' && /^-?\d+$/.test(item.builtIn));
            expect(remapped).toHaveLength(23);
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

        it('has the table of the codec package, with the names that are not compared in their real form', () => {
            const tables = { xrpl: packageXrpl, xahau: packageXahau } as const;
            for (const family of ['xrpl', 'xahau'] as const) {
                const builtIn = builtInDefinitions(family);
                expect(builtIn.TRANSACTION_TYPES).toEqual(tables[family].TRANSACTION_TYPES);
                expect(builtIn.TYPES).toEqual(tables[family].TYPES);
                const fields = new Map(builtIn.FIELDS.map(([name, info]) => [name, info]));
                // one entry per name
                expect(fields.size).toBe(builtIn.FIELDS.length);
                const codec = new Map((tables[family].FIELDS as [string, any][]).map(([name, info]) => [name, info]));
                expect([...fields.keys()].sort()).toEqual([...codec.keys()].sort());
                for (const [name, info] of fields) {
                    const forms = NOT_COMPARED_FIELDS[family][name];
                    expect([name, info]).toEqual([name, forms ? forms[0] : codec.get(name)]);
                }
                // usable as definitions, and it agrees with itself; no two fields of the bytes in one place
                expect(compareDefinitions(held(builtIn), family)).toEqual([]);
                const places = builtIn.FIELDS.filter(([, info]) => (info as any).isSerialized)
                    .map(([, info]) => `${(info as any).type}/${(info as any).nth}`);
                expect(new Set(places).size).toBe(places.length);
            }
            expect(builtInDefinitions('xrpl').TRANSACTION_TYPES)
                .toEqual((binary.DEFAULT_DEFINITIONS as any).TRANSACTION_TYPES);
            expect(builtInDefinitions('xahau').native_currency_code).toBe('XAH');
        });
    });

    describe('a known name with another code is a difference', () => {
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'one known transaction type remapped (%s)', (_name, real, family) => {
                const data = real();
                const { Payment, TrustSet } = data.TRANSACTION_TYPES;
                data.TRANSACTION_TYPES.Payment = TrustSet;
                expect(compareDefinitions(data, family)).toEqual(expect.arrayContaining([
                    { table: 'TRANSACTION_TYPES', name: 'Payment', builtIn: String(Payment), node: String(TrustSet) },
                ]));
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
                expect(compareDefinitions(data, family)).toEqual(expect.arrayContaining([
                    { table: 'FIELDS', name: 'Destination', builtIn: 'AccountID/3/111', node: 'Blob/3/111' },
                ]));
                expect(names(data, family)).toEqual(['FIELDS.Destination']);
            },
        );

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'one known field remapped: its nth (%s)', (_name, real, family) => {
                const data = real();
                fieldOf(data, 'DestinationTag').nth = 250;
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
            expect(names(data, 'xrpl')).toEqual(expect.arrayContaining(['TYPES.AccountID', 'TYPES.Blob']));
        });

        it('the value of a known transaction flag changed', () => {
            const data = xrpl();
            data.TRANSACTION_FLAGS!.Payment.tfPartialPayment = 4096;
            expect(names(data, 'xrpl')).toEqual(['TRANSACTION_FLAGS.Payment.tfPartialPayment']);

            const account = xrpl();
            account.ACCOUNT_SET_FLAGS!.asfDisableMaster = 99;
            expect(names(account, 'xrpl')).toEqual(['ACCOUNT_SET_FLAGS.asfDisableMaster']);

            const hooks = xahau();
            hooks.TRANSACTION_FLAGS_INDICES!.AccountSet.asfTshCollect = 99;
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

    describe('a code that the table knows belongs to the built-in name', () => {
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'a new transaction type name with the code of a known type (%s)', (_name, real, family) => {
                const data = real();
                data.TRANSACTION_TYPES.FutureGift = data.TRANSACTION_TYPES.Payment;
                expect(names(data, family)).toContain('TRANSACTION_TYPES.FutureGift');
                // also when the known name is not in the table of the node
                delete data.TRANSACTION_TYPES.Payment;
                expect(names(data, family)).toEqual(['TRANSACTION_TYPES.FutureGift']);
            },
        );

        it('a transaction type code that the codec does not keep in full', () => {
            for (const code of [65536, 131072, -2, 1.5]) {
                const data = xrpl();
                data.TRANSACTION_TYPES.FutureGift = code;
                expect([code, names(data, 'xrpl')]).toEqual([code, ['TRANSACTION_TYPES.FutureGift']]);
            }
        });

        it('two new transaction type names with one code', () => {
            const data = xrpl();
            Object.assign(data.TRANSACTION_TYPES, { FutureGift: 4000, FutureLoan: 4000 });
            expect(names(data, 'xrpl')).toEqual(['TRANSACTION_TYPES.FutureLoan']);
        });

        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'a new field name in the place of a known field (%s)', (_name, real, family) => {
                const data = real();
                data.FIELDS.push(newField('Reward', 'Amount', 1));
                expect(names(data, family)).toEqual(expect.arrayContaining(['FIELDS.Reward']));
                // also when the known name is not in the table of the node
                data.FIELDS = data.FIELDS.filter(([name]) => name !== 'Amount');
                expect(names(data, family)).toEqual(['FIELDS.Reward']);
                // a name that is not in the bytes takes no place
                const quiet = real();
                quiet.FIELDS.push(newField('Reward', 'Amount', 1, false));
                expect(names(quiet, family)).toEqual([]);
            },
        );

        it('a new field outside what the codec keeps, and two new fields in one place', () => {
            const outside = xrpl();
            outside.FIELDS.push(newField('FutureField', 'UInt32', 256), newField('FutureZero', 'UInt32', 0));
            expect(names(outside, 'xrpl')).toEqual(['FIELDS.FutureField', 'FIELDS.FutureZero']);
            const twice = xrpl();
            twice.FIELDS.push(newField('FutureField', 'UInt32', 250), newField('FutureOther', 'UInt32', 250));
            expect(names(twice, 'xrpl')).toEqual(['FIELDS.FutureOther']);
        });

        it('a new type name with the code of a known type', () => {
            const data = xrpl();
            data.TYPES.FutureType = data.TYPES.AccountID;
            expect(names(data, 'xrpl')).toEqual(['TYPES.FutureType']);
            const zero = xrpl();
            zero.TYPES.FutureType = 70000;
            expect(names(zero, 'xrpl')).toEqual(['TYPES.FutureType']);
        });

        it('takes a renamed name only for the code of its own built-in name', () => {
            // the real names of the lists agree (see the real networks); with another known code they do not
            const fields = xrpl();
            Object.assign(fieldOf(fields, 'ImmutableFlags'), { nth: fieldOf(fields, 'SourceTag').nth });
            expect(names(fields, 'xrpl')).toEqual(expect.arrayContaining(['FIELDS.ImmutableFlags']));
            const types = xahau();
            types.TRANSACTION_TYPES.SetFee = types.TRANSACTION_TYPES.Payment;
            expect(names(types, 'xahau')).toContain('TRANSACTION_TYPES.SetFee');
            // and not next to the built-in name
            const both = xahau();
            both.TRANSACTION_TYPES.Fee = both.TRANSACTION_TYPES.SetFee;
            expect(names(both, 'xahau')).toEqual(['TRANSACTION_TYPES.Fee']);
        });

        it('a new flag name with the value of a known flag of that group', () => {
            const account = xrpl();
            account.ACCOUNT_SET_FLAGS = { asfSomething: 4, ...account.ACCOUNT_SET_FLAGS };
            account.TRANSACTION_FLAGS_INDICES!.AccountSet = { ...account.ACCOUNT_SET_FLAGS };
            expect(names(account, 'xrpl'))
                .toEqual(['TRANSACTION_FLAGS_INDICES.AccountSet.asfSomething', 'ACCOUNT_SET_FLAGS.asfSomething']);
            const payment = xahau();
            payment.TRANSACTION_FLAGS!.Payment = { tfOther: 131072, ...payment.TRANSACTION_FLAGS!.Payment };
            expect(names(payment, 'xahau')).toEqual(['TRANSACTION_FLAGS.Payment.tfOther']);
        });
    });

    describe('a name that is not compared has one of its known forms', () => {
        it('the form of the real networks, or the form of the codec table where it takes no place of a field', () => {
            expect(NOT_COMPARED_FIELDS.xahau.hash).toEqual([fieldOf(xahau(), 'hash')]);
            expect(NOT_COMPARED_FIELDS.xrpl.Generic[0]).toEqual(fieldOf(xrpl(), 'Generic'));
            const older = xahau();
            Object.assign(fieldOf(older, 'Transaction'), { nth: 1 });
            expect(names(older, 'xahau')).toEqual([]);
        });

        it.each([
            ['xahau', 'hash', { type: 'Amount', nth: 9, isSerialized: true, isSigningField: true }],
            ['xahau', 'hash', { nth: 1, isSerialized: true }],
            ['xahau', 'index', { isSerialized: true, isSigningField: true }],
            ['xahau', 'Metadata', { type: 'Blob', nth: 2, isSerialized: true }],
            ['xrpl', 'Generic', { type: 'AccountID', nth: 3 }],
            ['xrpl', 'Generic', { nth: 1 }],
        ] as const)('%s: %s in another form', (family, name, change) => {
            const data = family === 'xahau' ? xahau() : xrpl();
            Object.assign(fieldOf(data, name), change);
            expect(names(data, family)).toContain(`FIELDS.${name}`);
        });
    });

    describe('names that the built-in table does not know stay allowed', () => {
        it.each([['XRPL', xrpl, 'xrpl'], ['Xahau', xahau, 'xahau']] as const)(
            'a new transaction type, type, field, flag and flag group with codes of their own (%s)', (
                _name, real, family,
            ) => {
                const data = real();
                data.TRANSACTION_TYPES.FutureTransaction = 4094;
                data.TYPES.FutureType = 99;
                data.FIELDS.push(newField('FutureField', 'UInt32', 250), newField('FutureValue', 'FutureType', 1));
                data.TRANSACTION_FLAGS!.Payment.tfFutureFlag = 0x00800000;
                data.TRANSACTION_FLAGS!.FutureTransaction = { tfFutureOnly: 1 };
                expect(compareDefinitions(data, family)).toEqual([]);
            },
        );

        it('names of the object prototype are names like every other name', () => {
            const data = xrpl();
            ['constructor', 'toString', 'hasOwnProperty'].forEach((name, index) => {
                data.TRANSACTION_TYPES[name] = 4000 + index;
                data.TYPES[name] = 90 + index;
                data.FIELDS.push(newField(name, 'UInt32', 240 + index));
            });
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

    describe('the review reads a known flag by its built-in name', () => {
        const parser = (data: NetworkDefinitionsData, type: TransactionTypes, flags: number) => {
            jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(createNetworkDefinitions(data));
            return new FlagParser(type, flags);
        };

        it('adds the built-in names that a node leaves out, and keeps the other names of the node', () => {
            const data = xrpl();
            delete data.TRANSACTION_FLAGS!.Payment.tfPartialPayment;
            delete data.TRANSACTION_FLAGS!.NFTokenCreateOffer;
            delete data.ACCOUNT_SET_FLAGS!.asfDisableMaster;
            delete data.TRANSACTION_FLAGS_INDICES!.AccountSet.asfDisableMaster;
            data.TRANSACTION_FLAGS!.Payment.tfFutureFlag = 0x00800000;
            data.TRANSACTION_FLAGS!.FutureTransaction = { tfFutureOnly: 1 };
            expect(compareDefinitions(data, 'xrpl')).toEqual([]);
            // without the names: the review does not read these bits
            expect(parser(data, TransactionTypes.Payment, 131072).get().tfPartialPayment).toBeUndefined();
            expect(parser(data, TransactionTypes.NFTokenCreateOffer, 1).get()).toEqual({});
            expect(parser(data, TransactionTypes.AccountSet, 4).getIndices()).toBe('');

            const named = withBuiltInFlagNames(data, 'xrpl');
            expect(parser(named, TransactionTypes.Payment, 131072).get()).toMatchObject({ tfPartialPayment: true });
            expect(parser(named, TransactionTypes.Payment, 0x00800000).get())
                .toMatchObject({ tfPartialPayment: false, tfFutureFlag: true });
            expect(parser(named, TransactionTypes.NFTokenCreateOffer, 1).get()).toEqual({ tfSellNFToken: true });
            expect(parser(named, TransactionTypes.AccountSet, 4).getIndices()).toBe('asfDisableMaster');
            expect(named.ACCOUNT_SET_FLAGS).toEqual(named.TRANSACTION_FLAGS_INDICES!.AccountSet);
            expect(named.TRANSACTION_FLAGS!.FutureTransaction).toEqual({ tfFutureOnly: 1 });
            expect(compareDefinitions(named, 'xrpl')).toEqual([]);
            // the definitions of the node are not changed
            expect(data.TRANSACTION_FLAGS!.Payment.tfPartialPayment).toBeUndefined();
        });

        it('adds nothing but names: the values of a real network stay as they are', () => {
            for (const [, reply, , , family, asset] of REAL) {
                const data = held(reply, asset);
                const named = withBuiltInFlagNames(data, family) as Record<string, any>;
                for (const table of ['TRANSACTION_FLAGS', 'TRANSACTION_FLAGS_INDICES']) {
                    for (const [group, flags] of Object.entries((data as any)[table] as Record<string, any>)) {
                        expect(named[table][group]).toMatchObject(flags as object);
                    }
                }
            }
            // Xahau gives every name of its table: nothing is added there
            expect(withBuiltInFlagNames(xahau(), 'xahau')).toEqual(xahau());
        });

        it('a known bit is never read by another name, also when that name is first in the table of the node', () => {
            // such a table does not agree (see above); with the built-in names first the known name is read
            const data = xrpl();
            data.ACCOUNT_SET_FLAGS = { asfSomething: 4, ...data.ACCOUNT_SET_FLAGS };
            data.TRANSACTION_FLAGS_INDICES!.AccountSet = { ...data.ACCOUNT_SET_FLAGS };
            expect(parser(data, TransactionTypes.AccountSet, 4).getIndices()).toBe('asfSomething');
            expect(compareDefinitions(data, 'xrpl')).not.toEqual([]);
            expect(parser(withBuiltInFlagNames(data, 'xrpl'), TransactionTypes.AccountSet, 4).getIndices())
                .toBe('asfDisableMaster');
        });
    });

    describe('a network without a family', () => {
        it('gets the differences with the nearest table, for a log line only', () => {
            expect(differencesWithNearestTable(xrpl())).toEqual([]);
            expect(differencesWithNearestTable(xahau())).toEqual([]);
            const data = xahau();
            data.TRANSACTION_TYPES.Payment = 5;
            expect(differencesWithNearestTable(data).map((item) => item.name)).toContain('Payment');
        });
    });

    it('does not change the definitions that it checks', () => {
        const data = xrpl();
        data.TRANSACTION_TYPES.Payment = 5;
        const before = JSON.stringify(data);
        const builtIn = JSON.stringify(builtInDefinitions('xrpl'));
        compareDefinitions(data, 'xrpl');
        withBuiltInFlagNames(data, 'xrpl');
        differencesWithNearestTable(data);
        expect(JSON.stringify(data)).toBe(before);
        expect(JSON.stringify(builtInDefinitions('xrpl'))).toBe(builtIn);
    });
});
