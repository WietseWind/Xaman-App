/**
 * A raw value of a call (a result or an error) as text, for a result box of a test page.
 *
 * Nothing is left out or made nicer, with two exceptions: the stack of an error (long, and not a value
 * of the call), and bytes, which are shown as hex.
 */

const STACK_KEYS = ['stack', 'nativeStackIOS', 'nativeStackAndroid'];

const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const errorFields = (error: Error): Record<string, unknown> => {
    const fields: Record<string, unknown> = { name: error.name, message: error.message };
    Object.keys(error).forEach((key) => {
        if (STACK_KEYS.indexOf(key) === -1) fields[key] = (error as any)[key];
    });
    return fields;
};

const plain = (value: unknown, seen: unknown[]): unknown => {
    if (typeof value === 'bigint') return `${value}n`;
    if (typeof value === 'function') return '[function]';
    if (typeof value === 'symbol') return String(value);
    if (value === undefined) return '[undefined]';
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
    if (value === null || typeof value !== 'object') return value;
    if (seen.indexOf(value) > -1) return '[circular]';

    const next = [...seen, value];
    if (value instanceof ArrayBuffer) return `hex:${toHex(new Uint8Array(value))}`;
    if (ArrayBuffer.isView(value)) {
        return `hex:${toHex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))}`;
    }
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
    if (value instanceof Error) return plain(errorFields(value), next);
    if (Array.isArray(value)) return value.map((item) => plain(item, next));

    const out: Record<string, unknown> = {};
    Object.keys(value).forEach((key) => {
        out[key] = plain((value as Record<string, unknown>)[key], next);
    });
    return out;
};

/**
 * @param value the result or the error of a call, as the call gave it
 * @returns the value as text: a string as it is, everything else as JSON with an indent of 2
 */
export const formatRaw = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (value === undefined) return 'undefined';
    try {
        return JSON.stringify(plain(value, []), null, 2);
    } catch (error: any) {
        return `[this value can not be shown as text: ${error?.message ?? error}]`;
    }
};
