/**
 * The scheme of the passcode hash (issue 621): the marker, the scheme 2 hash and its errors.
 */
import { NativeModules } from 'react-native';

import {
    PASSCODE_ARGON2ID_COST,
    PASSCODE_SALT_BYTES,
    PasscodeScheme2,
    createPasscodeScheme2,
    hashPasscodeScheme2,
    isPasscodeArgon2idAvailable,
    isPasscodeCheckBusyError,
    isPasscodeCheckFailedError,
    isPasscodeSchemeNotSupportedError,
    parsePasscodeScheme,
    passcodeSchemeProblem,
    serializePasscodeScheme,
    PasscodeCheckBusyError,
} from '../passcodeScheme';

import { fakeArgon2idValue, installFakeArgon2id, removeFakeArgon2id } from './passcodeTestKit';

const nodeCrypto = jest.requireActual('crypto');
const fs = jest.requireActual('fs');
const path = jest.requireActual('path');

const SALT = '000102030405060708090a0b0c0d0e0f';
const stored: PasscodeScheme2 = { scheme: 2, salt: SALT, memoryKiB: 19456, iterations: 2, parallelism: 1, length: 32 };
const marker = (change: Record<string, unknown> = {}) => JSON.stringify({ ...stored, ...change });

const failure = async (run: () => Promise<unknown>): Promise<any> => {
    try {
        await run();
    } catch (error) {
        return error;
    }
    return undefined;
};

afterEach(() => {
    removeFakeArgon2id();
    jest.restoreAllMocks();
});

describe('the cost constant', () => {
    it('is the OWASP minimum for Argon2id with a 32-byte hash, and can not be changed at run time', () => {
        expect(PASSCODE_ARGON2ID_COST).toEqual({ memoryKiB: 19456, iterations: 2, parallelism: 1, length: 32 });
        expect(Object.isFrozen(PASSCODE_ARGON2ID_COST)).toBe(true);
        expect(PASSCODE_SALT_BYTES).toBe(16);
    });
});

describe('the marker', () => {
    it.each([undefined, null, ''])('no marker (%p) is scheme 1', (value) => {
        expect(parsePasscodeScheme(value)).toEqual({ scheme: 1 });
        expect(passcodeSchemeProblem(value)).toBeUndefined();
    });

    it('a scheme 2 marker gives back the stored salt and cost values', () => {
        const text = serializePasscodeScheme(stored);
        expect(text).toBe(`{"scheme":2,"salt":"${SALT}","memoryKiB":19456,"iterations":2,"parallelism":1,"length":32}`);
        expect(parsePasscodeScheme(text)).toEqual(stored);
    });

    it('keeps cost values that are not those of the constant', () => {
        const other = { ...stored, memoryKiB: 47104, iterations: 1, parallelism: 4, length: 64 };
        expect(parsePasscodeScheme(serializePasscodeScheme(other))).toEqual(other);
    });

    it.each([
        ['a later scheme number', marker({ scheme: 3 })],
        ['scheme 1 as a marker', marker({ scheme: 1 })],
        ['a scheme number as text', marker({ scheme: '2' })],
        ['a field that this version does not know', marker({ hardwareKey: true })],
        [
            'a missing cost value',
            JSON.stringify({ scheme: 2, salt: SALT, memoryKiB: 19456, iterations: 2, length: 32 }),
        ],
        ['no salt', JSON.stringify({ scheme: 2, memoryKiB: 19456, iterations: 2, parallelism: 1, length: 32 })],
        ['a short salt', marker({ salt: '00010203040506' })],
        ['a salt that is not hex', marker({ salt: 'zz0102030405060708090a0b0c0d0e0f' })],
        ['a salt in upper case', marker({ salt: SALT.toUpperCase() })],
        ['a cost value of 0', marker({ iterations: 0 })],
        ['a cost value below 0', marker({ memoryKiB: -19456 })],
        ['a cost value that is not a whole number', marker({ parallelism: 1.5 })],
        ['a cost value as text', marker({ length: '32' })],
        ['text that is not JSON', 'scheme=2'],
        ['a JSON list', '[2]'],
        ['a JSON number', '2'],
        ['JSON null', 'null'],
        ['a value that is not text', 2 as unknown as string],
    ])('%s is unknown, never scheme 1', (_name, value) => {
        expect(parsePasscodeScheme(value)).toEqual({ scheme: 'unknown' });
        expect(passcodeSchemeProblem(value)).toBe('unknown scheme');
    });

    it('scheme 2 is a problem only when the native function is not there', () => {
        expect(isPasscodeArgon2idAvailable()).toBe(false);
        expect(passcodeSchemeProblem(marker())).toBe('scheme 2 without the native function');
        installFakeArgon2id();
        expect(isPasscodeArgon2idAvailable()).toBe(true);
        expect(passcodeSchemeProblem(marker())).toBeUndefined();
    });
});

describe('the scheme 2 hash', () => {
    it('calls the native Argon2id with the passcode as UTF-8 bytes and the stored values', async () => {
        const { argon2id } = installFakeArgon2id();
        const hash = await hashPasscodeScheme2('123456', stored);

        expect(argon2id).toHaveBeenCalledTimes(1);
        expect(argon2id).toHaveBeenCalledWith({
            // "123456"
            password: '313233343536',
            salt: SALT,
            iterations: 2,
            memoryKiB: 19456,
            parallelism: 1,
            length: 32,
        });
        expect(hash).toBe(fakeArgon2idValue(argon2id.mock.calls[0][0]));
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('uses the stored cost values, not those of the constant', async () => {
        const { argon2id } = installFakeArgon2id();
        const other: PasscodeScheme2 = { ...stored, memoryKiB: 47104, iterations: 1, parallelism: 4, length: 48 };
        const hash = await hashPasscodeScheme2('123456', other);

        expect(argon2id.mock.calls[0][0]).toMatchObject({
            memoryKiB: 47104,
            iterations: 1,
            parallelism: 4,
            length: 48,
        });
        expect(hash).toHaveLength(96);
        expect(hash).not.toBe(await hashPasscodeScheme2('123456', stored));
    });

    it('gives another value for another passcode and for another salt', async () => {
        installFakeArgon2id();
        const hash = await hashPasscodeScheme2('123456', stored);
        expect(await hashPasscodeScheme2('123456', stored)).toBe(hash);
        expect(await hashPasscodeScheme2('123457', stored)).not.toBe(hash);
        expect(await hashPasscodeScheme2('123456', { ...stored, salt: 'ff'.repeat(16) })).not.toBe(hash);
    });

    it('gives the hash in lower case', async () => {
        const { argon2id } = installFakeArgon2id();
        argon2id.mockResolvedValueOnce('AB'.repeat(32));
        expect(await hashPasscodeScheme2('123456', stored)).toBe('ab'.repeat(32));
    });

    it('the native function is not there: not supported, never an empty hash', async () => {
        const error = await failure(() => hashPasscodeScheme2('123456', stored));
        expect(isPasscodeSchemeNotSupportedError(error)).toBe(true);
        expect(isPasscodeCheckFailedError(error)).toBe(false);
    });

    it.each(['NOT_SUPPORTED', 'INVALID_INPUT'])('the native function refuses with %s: not supported', async (code) => {
        const { argon2id } = installFakeArgon2id();
        argon2id.mockRejectedValueOnce(Object.assign(new Error('refused'), { code }));
        const error = await failure(() => hashPasscodeScheme2('123456', stored));
        expect(isPasscodeSchemeNotSupportedError(error)).toBe(true);
    });

    it.each([
        [
            'an error of the native code',
            () => Promise.reject(Object.assign(new Error('no memory'), { code: 'OPERATION_FAILED' })),
        ],
        ['an error without a code', () => Promise.reject(new Error('bridge'))],
        ['an empty answer', () => Promise.resolve('')],
        ['a short answer', () => Promise.resolve('ab'.repeat(31))],
        ['an answer that is not hex', () => Promise.resolve('zz'.repeat(32))],
        ['no answer value', () => Promise.resolve(undefined)],
    ])('%s: the check failed, never a hash', async (_name, answer) => {
        const { argon2id } = installFakeArgon2id();
        argon2id.mockImplementationOnce(answer as any);
        const error = await failure(() => hashPasscodeScheme2('123456', stored));
        expect(isPasscodeCheckFailedError(error)).toBe(true);
        expect(isPasscodeSchemeNotSupportedError(error)).toBe(false);
    });

    it('an empty passcode never reaches the native function', async () => {
        const { argon2id } = installFakeArgon2id();
        const error = await failure(() => hashPasscodeScheme2('', stored));
        expect(isPasscodeCheckFailedError(error)).toBe(true);
        expect(argon2id).not.toHaveBeenCalled();
    });

    it('the published Argon2id answer: "password" / "somesalt" is the call of the reference test', async () => {
        // Argon2 reference implementation, src/test.c (the case ref-t2-m256-p1 of scripts/crypto-vectors):
        // password "password", salt "somesalt", 2 passes, 256 KiB, 1 lane, 32 bytes.
        const vectors = fs
            .readFileSync(path.join(__dirname, '../../../../scripts/crypto-vectors/vectors.json'), 'utf8')
            .split('\n')
            .filter((line: string) => line.includes('"id":"ref-t2-m256-p1"'));
        expect(vectors).toHaveLength(1);
        const published = JSON.parse(vectors[0].replace(/,\s*$/, ''));
        expect(published.r).toBe('9dfeb910e80bad0311fee20f9c0e2b12c17987b4cac90c2ef54d5b3021c68bfe');

        // The native function of the test: the real Argon2id of Node where Node has it (24.7 and later), else the
        // published answer for exactly the published input (every other input fails the test).
        const { argon2id } = installFakeArgon2id();
        argon2id.mockImplementation(async (params: any) => {
            if (typeof nodeCrypto.argon2Sync === 'function') {
                return nodeCrypto
                    .argon2Sync('argon2id', {
                        message: Buffer.from(params.password, 'hex'),
                        nonce: Buffer.from(params.salt, 'hex'),
                        passes: params.iterations,
                        memory: params.memoryKiB,
                        parallelism: params.parallelism,
                        tagLength: params.length,
                    })
                    .toString('hex');
            }
            expect(params).toEqual(published.p);
            return published.r;
        });

        const hash = await hashPasscodeScheme2('password', {
            scheme: 2,
            salt: Buffer.from('somesalt', 'utf8').toString('hex'),
            memoryKiB: 256,
            iterations: 2,
            parallelism: 1,
            length: 32,
        });

        // what the app sends is the published input, and what it gives back is the published answer
        expect(argon2id.mock.calls[0][0]).toEqual(published.p);
        expect(hash).toBe(published.r);
    });
});

describe('a new scheme 2 passcode', () => {
    it('has a new random salt of 16 bytes and the cost of the constant, and the hash is made two times', async () => {
        const { argon2id, randomBytes } = installFakeArgon2id();
        const made = await createPasscodeScheme2('123456');

        expect(randomBytes).toHaveBeenCalledWith({ length: 16 });
        const parsed = parsePasscodeScheme(made.scheme) as PasscodeScheme2;
        expect(parsed).toEqual({ scheme: 2, salt: expect.stringMatching(/^[0-9a-f]{32}$/), ...PASSCODE_ARGON2ID_COST });
        expect(argon2id).toHaveBeenCalledTimes(2);
        expect(argon2id.mock.calls[0][0]).toEqual(argon2id.mock.calls[1][0]);
        // the stored value is the one that a check makes from the stored marker
        expect(made.hash).toBe(await hashPasscodeScheme2('123456', parsed));
    });

    it('two passcodes with the same digits get different salts and different hashes', async () => {
        installFakeArgon2id();
        const first = await createPasscodeScheme2('123456');
        const second = await createPasscodeScheme2('123456');
        expect(first.scheme).not.toBe(second.scheme);
        expect(first.hash).not.toBe(second.hash);
    });

    it('stores a salt of the native code in lower case', async () => {
        const { randomBytes } = installFakeArgon2id();
        randomBytes.mockResolvedValueOnce('AB'.repeat(16));
        const made = await createPasscodeScheme2('123456');
        expect((parsePasscodeScheme(made.scheme) as PasscodeScheme2).salt).toBe('ab'.repeat(16));
    });

    it.each([
        [
            'the second run gives another value',
            (kit: ReturnType<typeof installFakeArgon2id>) => kit.argon2id.mockResolvedValueOnce('cd'.repeat(32)),
        ],
        [
            'the hash fails',
            (kit: ReturnType<typeof installFakeArgon2id>) => kit.argon2id.mockRejectedValueOnce(new Error('no memory')),
        ],
        [
            'the second run fails',
            (kit: ReturnType<typeof installFakeArgon2id>) =>
                kit.argon2id
                    .mockImplementationOnce(async (p) => fakeArgon2idValue(p))
                    .mockRejectedValueOnce(new Error('no memory')),
        ],
        [
            'the salt is short',
            (kit: ReturnType<typeof installFakeArgon2id>) => kit.randomBytes.mockResolvedValueOnce('ab'.repeat(15)),
        ],
        [
            'the salt is not text',
            (kit: ReturnType<typeof installFakeArgon2id>) => kit.randomBytes.mockResolvedValueOnce(undefined as any),
        ],
        [
            'no random bytes',
            (kit: ReturnType<typeof installFakeArgon2id>) =>
                kit.randomBytes.mockRejectedValueOnce(new Error('no generator')),
        ],
    ])('is refused when %s', async (_name, arrange) => {
        arrange(installFakeArgon2id());
        await expect(createPasscodeScheme2('123456')).rejects.toThrow();
    });

    it('is refused when the native functions are not there', async () => {
        expect((NativeModules.CryptoModule as any).argon2id).toBeUndefined();
        await expect(createPasscodeScheme2('123456')).rejects.toThrow();
    });
});

describe('the busy error', () => {
    it('is known by its code', () => {
        expect(isPasscodeCheckBusyError(new PasscodeCheckBusyError())).toBe(true);
        expect(isPasscodeCheckBusyError(new Error('A passcode check runs already'))).toBe(false);
        expect(isPasscodeCheckBusyError(undefined)).toBe(false);
    });
});
