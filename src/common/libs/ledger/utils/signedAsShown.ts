import BigNumber from 'bignumber.js';
import { binary, libraries, XrplDefinitions } from 'xrpl-accountlib';

import Localize from '@locale';

import { builtInDefinitions } from './checkDefinitions';

/*
 * The transaction that is shown is the transaction that is signed (issue 627).
 *
 * The codec makes the bytes from the JSON with the definitions of the network. A name that those definitions
 * do not have as a field of the bytes is left out by the codec without an error. So before a signature: the
 * JSON is made into bytes, the bytes are read back with the same definitions, and the result must be the
 * JSON again: the same names at every depth, with the same values. If not, the app does not sign.
 *
 * What is refused is what the review shows: a name of the request that the transaction class has, a name that
 * the definitions have, and inside an object or a list every name of a field that the app knows. A name
 * inside an object that no table knows is not shown anywhere and was never in the bytes: see
 * `UnknownRequestNames`.
 *
 * The codec gives some values back in another form. These are the same value, and not a difference:
 *   - an X-address: the bytes hold the classic address, and the tag of the X-address as SourceTag (Account)
 *     or DestinationTag (Destination)
 *   - hex text in lower case: the codec gives upper case
 *   - a number as text, or with another decimal form ("7" and 7, "1.50" and "1.5")
 *   - a number of a 64-bit field: the codec gives 16 hex characters
 *   - `type` and `type_hex` in a step of Paths: they repeat what the other keys of the step say, and the
 *     bytes do not hold them
 *   - a code that is given as a number (a permission value): the codec gives the name of that code
 *   - `hash` at the top: the identifying hash of a transaction of the ledger, not a field
 */

const { isValidXAddress, xAddressToClassicAddress } = libraries.rippleAddressCodec;

/**
 * A name in a request that no table knows (not the definitions of the network, not a built-in table) and
 * that the review does not show: a name with a typing fault, a private name of an integration.
 *   - 'asBefore': the name is left out of the bytes, as it always was, and the request is signed; a log line
 *     has the names (never the values)
 *   - 'refuse': the request is not signed
 */
export const UnknownRequestNames: { mode: 'asBefore' | 'refuse' } = { mode: 'asBefore' };

// Not more than a short list of names goes into a text or a log line, and never a value
const LIST_MAX = 5;
const NAME_MAX = 60;
export const shortList = (names: string[]) =>
    names.slice(0, LIST_MAX).map((name) => (name.length > NAME_MAX ? `${name.slice(0, NAME_MAX)}…` : name)).join(', ') +
    (names.length > LIST_MAX ? ` (+${names.length - LIST_MAX})` : '');

const HEX = /^[0-9a-fA-F]+$/;
const HEX_64_BIT = /^[0-9A-F]{16}$/;
// what a step of Paths can have next to its account / currency / issuer
const PATH_STEP_ONLY = ['type', 'type_hex'];
// A name of a ledger answer that the transaction classes keep, and that is not a field of a transaction: the
// identifying hash of a transaction that is on the ledger already. It is not shown as a field and it is not
// in the bytes. (When the definitions say that it is in the bytes, it is compared as every other name.)
const NOT_A_FIELD = ['hash'];

let bundled: XrplDefinitions | undefined;
// The names of fields that the app knows: the review can show such a name inside an object (a memo, a signer,
// an inner transaction of a Batch, …), also when the definitions of the network do not have it.
let knownNames: Set<string> | undefined;
const isKnownName = (name: string) => {
    knownNames = knownNames ?? new Set(
        [...builtInDefinitions('xrpl').FIELDS, ...builtInDefinitions('xahau').FIELDS].map(([field]) => String(field)),
    );
    return knownNames.has(name);
};

const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value: unknown): value is Record<string, any> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
const fieldOf = (definitions: XrplDefinitions, name: string) => {
    const fields = definitions?.field as unknown as Record<string, ReturnType<XrplDefinitions['field']['fromString']>>;
    return fields && own(fields, name) ? fields[name] : undefined;
};

const sameScalar = (shown: unknown, signed: unknown): boolean => {
    if (shown === signed) return true;
    const valid = (value: unknown) =>
        typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
    if (!valid(shown) || !valid(signed)) return false;
    const a = String(shown);
    const b = String(signed);
    if (a === b) return true;
    if (HEX.test(a) && HEX.test(b) && a.toUpperCase() === b.toUpperCase()) return true;
    const x = new BigNumber(a);
    const y = new BigNumber(b);
    if (!x.isNaN() && !y.isNaN() && x.isEqualTo(y)) return true;
    return typeof shown === 'number' && HEX_64_BIT.test(b) && new BigNumber(b, 16).isEqualTo(shown);
};

// a value that is not an object of fields: an amount, a currency, a path set, a list of hashes, …
const sameValue = (shown: unknown, signed: unknown): boolean => {
    if (Array.isArray(shown) || Array.isArray(signed)) {
        return Array.isArray(shown) && Array.isArray(signed) && shown.length === signed.length &&
            shown.every((entry, index) => sameValue(entry, signed[index]));
    }
    if (isObject(shown) || isObject(signed)) {
        if (!isObject(shown) || !isObject(signed)) return false;
        const names = Object.keys(shown).filter((name) => shown[name] !== undefined && !PATH_STEP_ONLY.includes(name));
        return names.length === Object.keys(signed).length &&
            names.every((name) => own(signed, name) && sameValue(shown[name], signed[name]));
    }
    return sameScalar(shown, signed);
};

/**
 * Compare a JSON with the bytes that the codec makes of it.
 * @param json the JSON for signing: each name at its top is a name that the review shows
 * @returns `notAsShown`: the names (with their place) that the review shows and that the bytes would not carry
 * as they are shown; `notKnown`: the names inside objects that no table knows (they are not in the bytes and
 * not in the review)
 * @throws when the codec can not make the bytes
 */
export function compareWithBytes(
    json: Record<string, any>, given?: XrplDefinitions,
): { notAsShown: string[]; notKnown: string[] } {
    // without definitions of a network the codec uses its own table
    bundled = given ? bundled : bundled ?? new XrplDefinitions(binary.DEFAULT_DEFINITIONS);
    const definitions = given ?? bundled!;
    const signed = binary.decode(binary.encode(json, definitions), definitions);
    const differences: string[] = [];
    const notKnown: string[] = [];
    // a code that is given as a number: the codec gives its name back (a permission, a type). The same value
    // when the name gives the bytes of that number. A name that is shown is never taken for another name.
    const sameCode = (name: string, shown: unknown, bytes: unknown) => {
        if (typeof shown !== 'number' || typeof bytes !== 'string') return false;
        try {
            return binary.encode({ [name]: shown }, definitions) === binary.encode({ [name]: bytes }, definitions);
        } catch {
            return false;
        }
    };

    const compare = (shown: Record<string, any>, bytes: Record<string, any> | undefined, prefix: string) => {
        // a tag that an X-address brings into the bytes
        const tags = new Map<string, number>();
        for (const [name, value] of Object.entries(shown)) {
            const path = `${prefix}${name}`;
            const field = fieldOf(definitions, name);
            if (value === undefined || (!prefix && field?.isSerialized !== true && NOT_A_FIELD.includes(name))) {
                // not in the JSON, or not a field
            } else if (!field && prefix && !isKnownName(name)) {
                // inside an object, a name that no table knows: not shown, and never in the bytes
                notKnown.push(path);
            } else if (field?.isSerialized !== true || !bytes || !own(bytes, name)) {
                differences.push(path);
            } else if (field.type.name === 'STObject' && isObject(value)) {
                compare(value, isObject(bytes[name]) ? bytes[name] : undefined, `${path}.`);
            } else if (field.type.name === 'STArray' && Array.isArray(value)) {
                const entries = bytes[name];
                if (!Array.isArray(entries) || entries.length !== value.length) differences.push(path);
                else {
                    value.forEach((entry, index) => {
                        if (isObject(entry) && isObject(entries[index])) compare(entry, entries[index], `${path}[${index}].`);
                        else differences.push(`${path}[${index}]`);
                    });
                }
            } else if (field.type.name === 'AccountID' && typeof value === 'string' && isValidXAddress(value)) {
                const { classicAddress, tag } = xAddressToClassicAddress(value);
                if (bytes[name] !== classicAddress) differences.push(path);
                if (tag !== false) tags.set(name === 'Destination' ? 'DestinationTag' : 'SourceTag', tag);
            } else if (!sameValue(value, bytes[name]) && !sameCode(name, value, bytes[name])) {
                differences.push(path);
            }
        }
        // a name in the bytes that the JSON does not have
        for (const name of Object.keys(bytes ?? {})) {
            if ((!own(shown, name) || shown[name] === undefined) && tags.get(name) !== bytes![name]) {
                differences.push(`${prefix}${name}`);
            }
        }
    };

    compare(json, signed, '');
    return { notAsShown: [...new Set(differences)], notKnown: [...new Set(notKnown)] };
}

/**
 * @returns the names (with their place) that the bytes would not carry as they are shown; empty when the
 * bytes say what the JSON says. In the mode 'refuse' also the names that no table knows.
 * @throws when the codec can not make the bytes
 */
export function notSignedAsShown(json: Record<string, any>, definitions?: XrplDefinitions): string[] {
    const { notAsShown, notKnown } = compareWithBytes(json, definitions);
    return UnknownRequestNames.mode === 'refuse' ? [...notAsShown, ...notKnown] : notAsShown;
}

/** The text of the refusal: the names only, and a short list of them */
export const notSignedAsShownText = (names: string[]) =>
    Localize.t('payload.notSignedAsShown', { fields: shortList(names) });

/**
 * Refuse, before a signature is made, a JSON that the bytes would not carry as it is shown.
 * @throws with a text for the user
 */
export function assertSignedAsShown(json: Record<string, any>, definitions?: XrplDefinitions): void {
    const fields = notSignedAsShown(json, definitions);
    if (fields.length) throw new Error(notSignedAsShownText(fields));
}
