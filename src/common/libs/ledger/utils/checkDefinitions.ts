import { binary } from 'xrpl-accountlib';
// The Xahau table of the codec package. The package itself does not load it, the check does.
import xahauBuiltIn from 'xrpl-binary-codec-prerelease/dist/enums/definitions-xahau.json';

import { NetworkDefinitionsData, normalizeDefinitions } from './normalizeDefinitions';

/*
 * The definitions of a node are held against the table that is built into the app (issue 627).
 *
 * A name that the built-in table knows must have the built-in code:
 *   - a type name (TYPES): its code
 *   - a transaction type name (TRANSACTION_TYPES): its code
 *   - a field name (FIELDS): its type, its nth and its three serialisation flags
 *   - a transaction flag name: its bit(s)
 * A name that the built-in table does not know is not checked: new amendments and other networks stay
 * possible, and the review shows such a name with its warning.
 *
 * There are two built-in tables, one per network family: on Xahau 23 transaction types and 11 fields
 * have another code than the same name on the XRP Ledger.
 *
 * The family of a network comes from what the app knows about that network (its own network record), never
 * from the answer of a node: a node can not select the table that it is held against. Only the networks of
 * the app configuration have a family. Each other network (a custom network, a network of a new amendment,
 * a sidechain) has no table that is known to be right for it, and its definitions are used as before.
 */

export type DefinitionFamily = 'xrpl' | 'xahau';

export interface DefinitionMismatch {
    table: string;
    name: string;
    builtIn: string;
    node: string;
}

type FieldInfo = { type: string; nth: number; isSerialized: boolean; isSigningField: boolean; isVLEncoded: boolean };
type FlagGroups = Map<string, Map<string, number>>;
type Reference = {
    data: NetworkDefinitionsData;
    types: Map<string, number>;
    transactionTypes: Map<string, number>;
    fields: Map<string, FieldInfo>;
    flags: FlagGroups;
};

// The networks of the app configuration (`NetworkConfig.networks`), by the key and the network id of the
// network record of the app. The real definitions of each of these were held against the table of its
// family (see the test fixtures).
const FAMILY_BY_NETWORK = new Map<string, { networkId: number; family: DefinitionFamily }>([
    ['MAINNET', { networkId: 0, family: 'xrpl' }],
    ['TESTNET', { networkId: 1, family: 'xrpl' }],
    ['DEVNET', { networkId: 2, family: 'xrpl' }],
    ['XAHAU', { networkId: 21337, family: 'xahau' }],
    ['XAHAUTESTNET', { networkId: 21338, family: 'xahau' }],
]);

// Field names that are not compared, per family. None of them is a field of a transaction: they name the
// parts of a ledger answer (a transaction with its hash, a ledger entry with its index, the metadata), so
// they are never in the bytes that the app signs. The real networks give other values for them than the
// built-in table of the family, so a compare would refuse every real node:
//   - XRP Ledger: `Generic` (type Unknown, nth 0) is "serialised" on the nodes and not in the table.
//   - Xahau: the table has an old form of these six names (nth 1 and 2, where the nodes have 257 and 258).
// A test holds the real definitions against the tables without this list: these names are the only
// differences. A new difference on a real network shows there, as a test that fails.
export const NOT_COMPARED_FIELDS: Record<DefinitionFamily, readonly string[]> = {
    xrpl: ['Generic'],
    xahau: ['hash', 'index', 'Transaction', 'LedgerEntry', 'Validation', 'Metadata'],
};

const FLAG_TABLES = ['TRANSACTION_FLAGS', 'TRANSACTION_FLAGS_INDICES', 'TRANSACTION_MUTABLE_FLAGS'];

const BUILT_IN: Record<DefinitionFamily, { source: unknown; nativeAsset: string }> = {
    xrpl: { source: binary.DEFAULT_DEFINITIONS, nativeAsset: 'XRP' },
    xahau: { source: xahauBuiltIn, nativeAsset: 'XAH' },
};

const references = new Map<DefinitionFamily, Reference>();

const flagGroups = (data: NetworkDefinitionsData): FlagGroups => {
    const groups: FlagGroups = new Map();
    const add = (name: string, flags: unknown) => {
        if (flags && typeof flags === 'object') groups.set(name, new Map(Object.entries(flags as object)));
    };
    for (const table of FLAG_TABLES) {
        for (const [group, flags] of Object.entries((data as any)[table] ?? {})) add(`${table}.${group}`, flags);
    }
    add('ACCOUNT_SET_FLAGS', (data as any).ACCOUNT_SET_FLAGS);
    return groups;
};

const reference = (family: DefinitionFamily): Reference => {
    let table = references.get(family);
    if (!table) {
        // the same form as the definitions of a node, so the same names are compared
        const data = normalizeDefinitions(BUILT_IN[family].source, BUILT_IN[family].nativeAsset);
        table = {
            data,
            types: new Map(Object.entries(data.TYPES)),
            transactionTypes: new Map(Object.entries(data.TRANSACTION_TYPES)),
            fields: new Map(data.FIELDS.map(([name, info]) => [String(name), info as FieldInfo])),
            flags: flagGroups(data),
        };
        references.set(family, table);
    }
    return table;
};

const fieldText = (field: FieldInfo) =>
    `${field.type}/${field.nth}/${[field.isSerialized, field.isSigningField, field.isVLEncoded].map(Number).join('')}`;

/**
 * The family of a network, from the network record of the app.
 * @returns undefined for a network that is not one of the networks of the app configuration: there is no
 * table that is known to be right for it, and its definitions are not held against one
 */
export const definitionFamily = (network?: { key?: string; networkId?: number }): DefinitionFamily | undefined => {
    const known = typeof network?.key === 'string' ? FAMILY_BY_NETWORK.get(network.key) : undefined;
    return known && known.networkId === network?.networkId ? known.family : undefined;
};

/** The built-in definitions of a family, in the form that `createNetworkDefinitions` takes. */
export const builtInDefinitions = (family: DefinitionFamily): NetworkDefinitionsData => reference(family).data;

/**
 * Compare the (normalised) definitions of a node with the built-in table of one family.
 * @param notCompared the field names that are left out (the list of the family)
 * @returns each known name that has another code on the node; empty when the node agrees
 */
export function compareDefinitions(
    node: NetworkDefinitionsData,
    family: DefinitionFamily,
    notCompared: readonly string[] = NOT_COMPARED_FIELDS[family],
): DefinitionMismatch[] {
    const builtIn = reference(family);
    const mismatches: DefinitionMismatch[] = [];
    const codes = (table: 'TYPES' | 'TRANSACTION_TYPES', known: Map<string, number>) => {
        for (const [name, code] of Object.entries(node[table] ?? {})) {
            const expected = known.get(name);
            if (expected !== undefined && expected !== code) {
                mismatches.push({ table, name, builtIn: String(expected), node: String(code) });
            }
        }
    };
    codes('TYPES', builtIn.types);
    codes('TRANSACTION_TYPES', builtIn.transactionTypes);

    // every entry of the list: a later entry of the same name replaces the earlier one in the codec
    for (const [fieldName, info] of node.FIELDS ?? []) {
        const name = String(fieldName);
        const expected = builtIn.fields.get(name);
        const field = info as FieldInfo;
        if (expected && !notCompared.includes(name) && (
            expected.type !== field.type || expected.nth !== field.nth ||
            expected.isSerialized !== field.isSerialized || expected.isSigningField !== field.isSigningField ||
            expected.isVLEncoded !== field.isVLEncoded
        )) {
            mismatches.push({ table: 'FIELDS', name, builtIn: fieldText(expected), node: fieldText(field) });
        }
    }

    for (const [group, flags] of flagGroups(node)) {
        const known = builtIn.flags.get(group);
        if (known) {
            for (const [name, value] of flags) {
                const expected = known.get(name);
                if (expected !== undefined && expected !== value) {
                    mismatches.push({ table: group, name, builtIn: String(expected), node: String(value) });
                }
            }
        }
    }
    return mismatches;
}

/**
 * For a network without a family: the differences with the table that is nearest to the definitions.
 * Only for a log line: such a network is not refused.
 * @returns empty when the definitions agree with one of the built-in tables
 */
export function differencesWithNearestTable(node: NetworkDefinitionsData): DefinitionMismatch[] {
    let nearest: DefinitionMismatch[] | undefined;
    for (const family of Object.keys(BUILT_IN) as DefinitionFamily[]) {
        const mismatches = compareDefinitions(node, family);
        if (!mismatches.length) return [];
        if (!nearest || mismatches.length < nearest.length) nearest = mismatches;
    }
    return nearest ?? [];
}

/** The definitions of a node have another code for a name that the app knows. */
export class DefinitionsMismatchError extends Error {
    public mismatches: DefinitionMismatch[];

    constructor(mismatches: DefinitionMismatch[]) {
        const shown = mismatches.slice(0, 5)
            .map((item) => `${item.table}.${item.name}: ${item.node} (built in: ${item.builtIn})`.slice(0, 120));
        const more = mismatches.length > shown.length ? `, and ${mismatches.length - shown.length} more` : '';
        super(`Node definitions do not agree with the built-in table: ${shown.join(', ')}${more}`);
        this.name = 'DefinitionsMismatchError';
        this.mismatches = mismatches;
    }
}
