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

// The networks with a known family, by their network id. Each other network (a network that the app got
// later, a custom network) can be of either family: its definitions must agree with one of the two tables.
const FAMILY_BY_NETWORK_ID: Record<number, DefinitionFamily> = {
    0: 'xrpl', // XRP Ledger
    1: 'xrpl', // XRPL Testnet
    2: 'xrpl', // XRPL Devnet
    21337: 'xahau', // Xahau
    21338: 'xahau', // Xahau Testnet
};

// These names are not fields of a transaction: they name the parts of a ledger answer. The real networks
// give other values for them than the built-in tables (`Generic` on the XRP Ledger, the other six on
// Xahau), so a compare would refuse every real node. They are not compared.
const NOT_TRANSACTION_FIELDS = new Set([
    'Generic', 'hash', 'index', 'Transaction', 'LedgerEntry', 'Validation', 'Metadata',
]);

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

/** The families that the definitions of this network can be of. */
export const definitionFamilies = (networkId?: number): DefinitionFamily[] => {
    const family = typeof networkId === 'number' ? FAMILY_BY_NETWORK_ID[networkId] : undefined;
    return family ? [family] : ['xrpl', 'xahau'];
};

/** The built-in definitions of a family, in the form that `createNetworkDefinitions` takes. */
export const builtInDefinitions = (family: DefinitionFamily): NetworkDefinitionsData => reference(family).data;

/**
 * Compare the (normalised) definitions of a node with the built-in table of one family.
 * @returns each known name that has another code on the node; empty when the node agrees
 */
export function compareDefinitions(node: NetworkDefinitionsData, family: DefinitionFamily): DefinitionMismatch[] {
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
        if (expected && !NOT_TRANSACTION_FIELDS.has(name) && (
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
 * Check the (normalised) definitions of a node of the network with this network id.
 * @returns empty when the definitions agree with the built-in table of the network family (for a network
 * without a known family: with one of the tables); else the differences with the nearest table
 */
export function checkDefinitions(node: NetworkDefinitionsData, networkId?: number): DefinitionMismatch[] {
    let nearest: DefinitionMismatch[] | undefined;
    for (const family of definitionFamilies(networkId)) {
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
