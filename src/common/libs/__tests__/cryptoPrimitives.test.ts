/* eslint-disable max-len */

import fs from 'fs';
import path from 'path';

import { NativeModules } from 'react-native';

import CryptoPrimitives, { CryptoPrimitiveError, CRYPTO_ERROR_CODES, toCryptoErrorCode } from '../cryptoPrimitives';

const OPERATIONS = [
    'digest',
    'hmac',
    'aesEncrypt',
    'aesDecrypt',
    'pbkdf2',
    'hkdf',
    'scrypt',
    'argon2id',
    'generateKeyPair',
    'getPublicKey',
    'sign',
    'verify',
    'keyAgreement',
    'kemEncapsulate',
    'kemDecapsulate',
    'randomBytes',
];

describe('CryptoPrimitives', () => {
    const original = NativeModules.CryptoModule;

    afterEach(() => {
        NativeModules.CryptoModule = original;
    });

    const install = (methods: Record<string, any>) => {
        NativeModules.CryptoModule = { ...original, ...methods };
    };

    const rejection = async (promise: Promise<any>): Promise<CryptoPrimitiveError> => {
        try {
            await promise;
        } catch (error: any) {
            return error;
        }
        throw new Error('the call did not reject');
    };

    it('has one function for each native operation, and gives the params and the result unchanged', async () => {
        // randomBytesSync is the one function that does not give a Promise: it has its own test
        expect(Object.keys(CryptoPrimitives).sort()).toEqual(
            [...OPERATIONS, 'getCapabilities', 'randomBytesSync'].sort(),
        );
        for (const operation of OPERATIONS) {
            const native = jest.fn(() => Promise.resolve(`result of ${operation}`));
            install({ [operation]: native });
            const params = { algorithm: 'p256', data: '00', encoding: 'hex' };
            // eslint-disable-next-line no-await-in-loop
            expect(await (CryptoPrimitives as any)[operation](params)).toBe(`result of ${operation}`);
            expect(native).toHaveBeenCalledTimes(1);
            expect(native).toHaveBeenCalledWith(params);
        }
    });

    it('getCapabilities calls the native module without arguments', async () => {
        const capabilities = { version: 1, platform: 'ios', kem: [] };
        const native = jest.fn(() => Promise.resolve(capabilities));
        install({ getCapabilities: native });
        expect(await CryptoPrimitives.getCapabilities()).toBe(capabilities);
        expect(native).toHaveBeenCalledWith();
    });

    it('looks the native module up at the time of the call', async () => {
        // an app version without the native methods (an OTA update on an older native build)
        NativeModules.CryptoModule = { sha256: jest.fn() };
        const missing = await rejection(CryptoPrimitives.digest({ hash: 'sha256', data: '00' }));
        expect(missing).toBeInstanceOf(CryptoPrimitiveError);
        expect(missing.code).toBe('NOT_SUPPORTED');
        expect(missing.operation).toBe('digest');
        expect(missing.native).toEqual({ operation: 'digest' });

        NativeModules.CryptoModule = undefined;
        expect((await rejection(CryptoPrimitives.getCapabilities())).code).toBe('NOT_SUPPORTED');

        install({ digest: jest.fn(() => Promise.resolve('aa')) });
        expect(await CryptoPrimitives.digest({ hash: 'sha256', data: '00' })).toBe('aa');
    });

    it('refuses params that are not an object, without a native call', async () => {
        const native = jest.fn(() => Promise.resolve('aa'));
        install({ digest: native });
        for (const params of [null, undefined, 'text', 5, ['a']]) {
            // eslint-disable-next-line no-await-in-loop
            const error = await rejection(CryptoPrimitives.digest(params as any));
            expect(error.code).toBe('INVALID_INPUT');
        }
        expect(native).not.toHaveBeenCalled();
    });

    it('refuses a call without the params object for every function that has params', async () => {
        const names = Object.keys(CryptoPrimitives).filter(
            (name) => name !== 'getCapabilities' && name !== 'randomBytesSync',
        );
        expect(names.length).toBeGreaterThan(10);
        const mocks: Record<string, jest.Mock> = {};
        names.forEach((name) => {
            mocks[name] = jest.fn(() => Promise.resolve('aa'));
        });
        install(mocks);
        for (const name of names) {
            // eslint-disable-next-line no-await-in-loop
            const error = await rejection((CryptoPrimitives as any)[name]());
            expect(error.code).toBe('INVALID_INPUT');
            expect(error.operation).toBe(name);
            expect(mocks[name]).not.toHaveBeenCalled();
        }
    });

    it('calls a function without params with no argument', async () => {
        const native = jest.fn(() => Promise.resolve({ version: 1 }));
        install({ getCapabilities: native });
        await CryptoPrimitives.getCapabilities();
        expect(native).toHaveBeenCalledWith();
    });

    it('gives the stable value and the native facts of an iOS error', async () => {
        // the form that React Native gives for reject(code, message, NSError) on iOS
        const nativeError: any = new Error('aesDecrypt: the data, tag, key, iv and aad do not match');
        nativeError.code = 'DECRYPT_FAILED';
        nativeError.domain = 'XamanCrypto';
        nativeError.userInfo = {
            code: 'DECRYPT_FAILED',
            operation: 'aesDecrypt',
            platform: 'ios',
            nativeDomain: 'CryptoKit.CryptoKitError',
            nativeCode: 3,
            nativeMessage: 'authenticationFailure',
        };
        install({ aesDecrypt: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(
            CryptoPrimitives.aesDecrypt({ mode: 'gcm', key: '00', iv: '00', data: '00', tag: '00' }),
        );
        expect(error).toBeInstanceOf(CryptoPrimitiveError);
        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe('CryptoPrimitiveError');
        expect(error.code).toBe('DECRYPT_FAILED');
        expect(error.operation).toBe('aesDecrypt');
        expect(error.message).toBe('aesDecrypt: the data, tag, key, iv and aad do not match');
        expect(error.native).toEqual({
            operation: 'aesDecrypt',
            platform: 'ios',
            code: 'DECRYPT_FAILED',
            domain: 'CryptoKit.CryptoKitError',
            nativeCode: 3,
            message: 'authenticationFailure',
        });
    });

    it('gives the OSStatus of an iOS error', async () => {
        const nativeError: any = new Error('pbkdf2: failed');
        nativeError.code = 'OPERATION_FAILED';
        nativeError.userInfo = { code: 'OPERATION_FAILED', operation: 'pbkdf2', platform: 'ios', osStatus: -4300 };
        install({ pbkdf2: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(
            CryptoPrimitives.pbkdf2({ hash: 'sha256', password: '70', salt: '', iterations: 1, length: 32 }),
        );
        expect(error.code).toBe('OPERATION_FAILED');
        expect(error.native).toEqual({ operation: 'pbkdf2', platform: 'ios', code: 'OPERATION_FAILED', osStatus: -4300 });
    });

    it('gives the stable value and the native facts of an Android error', async () => {
        // the form that React Native gives for promise.reject(code, message, userInfo) on Android
        const nativeError: any = new Error('aesDecrypt: the data, tag, key, iv and aad do not match');
        nativeError.code = 'DECRYPT_FAILED';
        nativeError.userInfo = {
            operation: 'aesDecrypt',
            platform: 'android',
            exceptionClass: 'javax.crypto.AEADBadTagException',
            exceptionMessage: 'error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT',
        };
        install({ aesDecrypt: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(
            CryptoPrimitives.aesDecrypt({ mode: 'gcm', key: '00', iv: '00', data: '00', tag: '00' }),
        );
        expect(error.code).toBe('DECRYPT_FAILED');
        expect(error.native).toEqual({
            operation: 'aesDecrypt',
            platform: 'android',
            code: 'DECRYPT_FAILED',
            exceptionClass: 'javax.crypto.AEADBadTagException',
            message: 'error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT',
        });
    });

    it('maps an unknown native value to OPERATION_FAILED and keeps the value', async () => {
        const nativeError: any = new Error('something new');
        nativeError.code = 'A_VALUE_OF_A_LATER_VERSION';
        install({ sign: jest.fn(() => Promise.reject(nativeError)) });
        const error = await rejection(CryptoPrimitives.sign({ algorithm: 'ed25519', privateKey: '00', data: '00' }));
        expect(error.code).toBe('OPERATION_FAILED');
        expect(error.native).toEqual({ operation: 'sign', code: 'A_VALUE_OF_A_LATER_VERSION' });

        // an error without any field (a bridge failure)
        // eslint-disable-next-line prefer-promise-reject-errors
        install({ sign: jest.fn(() => Promise.reject(undefined)) });
        const bare = await rejection(CryptoPrimitives.sign({ algorithm: 'ed25519', privateKey: '00', data: '00' }));
        expect(bare.code).toBe('OPERATION_FAILED');
        expect(bare.message).toBe('sign: failed');
        expect(bare.native).toEqual({ operation: 'sign' });

        for (const code of CRYPTO_ERROR_CODES) {
            expect(toCryptoErrorCode({ code })).toBe(code);
        }
        expect(toCryptoErrorCode({})).toBe('OPERATION_FAILED');
        expect(toCryptoErrorCode({ code: '-1' })).toBe('OPERATION_FAILED');
    });

    it('randomBytes: the params go to the native method', async () => {
        const native = jest.fn(() => Promise.resolve('00ff'));
        install({ randomBytes: native });
        expect(await CryptoPrimitives.randomBytes({ length: 2 })).toBe('00ff');
        expect(native).toHaveBeenCalledWith({ length: 2 });
    });

    it('randomBytesSync: checks the parameters and the answer of the native method', () => {
        const failure = (call: () => any): CryptoPrimitiveError => {
            try {
                call();
            } catch (error: any) {
                return error;
            }
            throw new Error('the call did not throw');
        };
        const native = jest.fn((length: number, encoding: string) =>
            encoding === 'hex' ? 'ab'.repeat(length) : Buffer.alloc(length, 0xab).toString('base64'),
        );
        install({ randomBytesSync: native });
        expect(CryptoPrimitives.randomBytesSync(0)).toBe('');
        expect(CryptoPrimitives.randomBytesSync(3)).toBe('ababab');
        expect(native).toHaveBeenLastCalledWith(3, 'hex');
        expect(CryptoPrimitives.randomBytesSync(4, 'base64')).toBe('q6urqw==');
        expect(CryptoPrimitives.randomBytesSync(65536).length).toBe(131072);

        // parameters that are not valid: no native call
        native.mockClear();
        for (const length of [-1, 1.5, 65537, NaN, Infinity, '16', null, undefined, true]) {
            const error = failure(() => CryptoPrimitives.randomBytesSync(length as any));
            expect(error.code).toBe('INVALID_INPUT');
            expect(error.operation).toBe('randomBytesSync');
        }
        expect(failure(() => CryptoPrimitives.randomBytesSync(16, 'utf8' as any)).code).toBe('INVALID_INPUT');
        expect(native).not.toHaveBeenCalled();

        // the native method gives null (the generator failed), or an answer that is too short, or it throws:
        // an error, never fewer bytes
        for (const answer of [null, undefined, '', 'abab', 5, {}]) {
            install({ randomBytesSync: jest.fn(() => answer) });
            expect(failure(() => CryptoPrimitives.randomBytesSync(16)).code).toBe('OPERATION_FAILED');
        }
        install({
            randomBytesSync: jest.fn(() => {
                throw new Error('bridge');
            }),
        });
        expect(failure(() => CryptoPrimitives.randomBytesSync(16)).code).toBe('OPERATION_FAILED');

        // a native build of before the method
        NativeModules.CryptoModule = { ...original };
        expect(failure(() => CryptoPrimitives.randomBytesSync(16)).code).toBe('NOT_SUPPORTED');
    });

    it('does not change the functions that the app uses today', () => {
        // the mock of the native module in the tests has the present functions only: the wrapper adds nothing to it
        expect(Object.keys(original).sort()).toEqual(['hmac256', 'randomKey', 'randomKeySync', 'sha1', 'sha256', 'sha512']);
        const source = fs.readFileSync(path.join(__dirname, '..', 'crypto.ts'), 'utf8');
        expect(source).not.toContain('cryptoPrimitives');
    });

    it('is not imported by the app (the native primitives are not in use yet)', () => {
        // Delete this test with the first feature that uses the primitives.
        const root = path.join(__dirname, '..', '..', '..');
        const users: string[] = [];
        const walk = (directory: string) => {
            for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
                const full = path.join(directory, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name !== '__tests__' && entry.name !== 'node_modules') walk(full);
                } else if (/\.(ts|tsx|js)$/.test(entry.name) && !full.endsWith(path.join('libs', 'cryptoPrimitives.ts'))) {
                    if (fs.readFileSync(full, 'utf8').includes('cryptoPrimitives')) users.push(path.relative(root, full));
                }
            }
        };
        walk(root);
        expect(users).toEqual([]);
        expect(fs.readFileSync(path.join(root, '..', 'index.js'), 'utf8')).not.toContain('cryptoPrimitives');
    });
});
