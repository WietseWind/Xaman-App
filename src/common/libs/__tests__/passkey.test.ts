import crypto from 'crypto';
import { NativeModules } from 'react-native';

import {
    Passkey,
    PasskeyError,
    PasskeyErrors,
    PasskeyCreationOptions,
    PasskeyRequestOptions,
    PASSKEY_RP_ID,
    base64UrlToBytes,
    bytesToBase64Url,
} from '../passkey';

// the checks a server does, also a command line tool for a check with a real phone (docs/passkeys.md)
const { verifyRegistration, verifyAssertion } = jest.requireActual('../../../../scripts/passkey-verify.js');

/* Fixtures ==================================================================== */
const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');

const creationOptions = (change: Partial<PasskeyCreationOptions> = {}): PasskeyCreationOptions => ({
    rp: { id: 'xaman.app', name: 'Xaman' },
    user: { id: b64('user-1'), name: 'rTestAccount', displayName: 'Test account' },
    challenge: b64(crypto.randomBytes(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    ...change,
});

const requestOptions = (change: Partial<PasskeyRequestOptions> = {}): PasskeyRequestOptions => ({
    rpId: 'xaman.app',
    challenge: b64(crypto.randomBytes(32)),
    userVerification: 'required',
    ...change,
});

const registrationResult = {
    id: 'AQID',
    rawId: 'AQID',
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response: { clientDataJSON: 'e30', attestationObject: 'AQID', transports: ['internal', 'hybrid'] },
    clientExtensionResults: {},
};

const assertionResult = {
    id: 'AQID',
    rawId: 'AQID',
    type: 'public-key',
    response: { clientDataJSON: 'e30', authenticatorData: 'BAUG', signature: 'BwgJ', userHandle: 'AQIDBA' },
    clientExtensionResults: {},
};

const nativeError = (code: string, message = 'native detail') => Object.assign(new Error(message), { code });

const failureOf = async (run: () => Promise<unknown>): Promise<PasskeyError> => {
    try {
        await run();
    } catch (error) {
        return error as PasskeyError;
    }
    throw new Error('the call did not fail');
};

/* A software authenticator: what the native module gives, with real P-256 keys ====================== */
const cborHead = (major: number, length: number) => {
    if (length < 24) return Buffer.from([(major << 5) | length]);
    if (length < 256) return Buffer.from([(major << 5) | 24, length]);
    return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
};
const cborBytes = (data: Buffer) => Buffer.concat([cborHead(2, data.length), data]);
const cborText = (text: string) => Buffer.concat([cborHead(3, Buffer.byteLength(text)), Buffer.from(text)]);
const cborInt = (value: number) => (value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value));
const cborMap = (entries: [Buffer, Buffer][]) => Buffer.concat([cborHead(5, entries.length), ...entries.flat()]);

class SoftwareAuthenticator {
    credentials = new Map<string, { privateKey: crypto.KeyObject; userId: string; prfSecret: Buffer }>();
    signCount = 0;

    private authenticatorData(rpId: string, attested?: Buffer) {
        const flags = 0x01 | 0x04 | (attested ? 0x40 : 0);
        const counter = Buffer.alloc(4);
        counter.writeUInt32BE(this.signCount);
        return Buffer.concat([
            crypto.createHash('sha256').update(rpId).digest(),
            Buffer.from([flags]),
            counter,
            attested ?? Buffer.alloc(0),
        ]);
    }

    private prf(secret: Buffer, salt?: string) {
        if (!salt) return undefined;
        const input = Buffer.concat([Buffer.from('WebAuthn PRF\0'), Buffer.from(salt, 'base64url')]);
        const hashed = crypto.createHash('sha256').update(input).digest();
        return b64(crypto.createHmac('sha256', secret).update(hashed).digest());
    }

    create = async (requestJson: string) => {
        const options = JSON.parse(requestJson);
        const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
        const jwk = publicKey.export({ format: 'jwk' });
        const credentialId = crypto.randomBytes(20);
        const prfSecret = crypto.randomBytes(32);
        this.credentials.set(b64(credentialId), { privateKey, userId: options.user.id, prfSecret });

        const coseKey = cborMap([
            [cborInt(1), cborInt(2)],
            [cborInt(3), cborInt(-7)],
            [cborInt(-1), cborInt(1)],
            [cborInt(-2), cborBytes(Buffer.from(jwk.x!, 'base64url'))],
            [cborInt(-3), cborBytes(Buffer.from(jwk.y!, 'base64url'))],
        ]);
        const idLength = Buffer.alloc(2);
        idLength.writeUInt16BE(credentialId.length);
        const attested = Buffer.concat([Buffer.alloc(16), idLength, credentialId, coseKey]);
        const attestationObject = cborMap([
            [cborText('fmt'), cborText('none')],
            [cborText('attStmt'), cborMap([])],
            [cborText('authData'), cborBytes(this.authenticatorData(options.rp.id, attested))],
        ]);
        const clientDataJSON = JSON.stringify({
            type: 'webauthn.create',
            challenge: options.challenge,
            origin: 'https://xaman.app',
        });

        const prfInput = options.extensions?.prf;
        const prf = prfInput
            ? { enabled: true, results: prfInput.eval && { first: this.prf(prfSecret, prfInput.eval.first) } }
            : undefined;

        return JSON.stringify({
            id: b64(credentialId),
            rawId: b64(credentialId),
            type: 'public-key',
            authenticatorAttachment: 'platform',
            response: {
                clientDataJSON: b64(clientDataJSON),
                attestationObject: b64(attestationObject),
                transports: ['internal', 'hybrid'],
            },
            clientExtensionResults: prf ? { prf } : {},
        });
    };

    get = async (requestJson: string) => {
        const options = JSON.parse(requestJson);
        const allowed: string[] = (options.allowCredentials ?? []).map((entry: { id: string }) => entry.id);
        const credentialId = [...this.credentials.keys()].find((id) => allowed.length === 0 || allowed.includes(id));
        if (!credentialId) {
            throw nativeError('NO_CREDENTIAL');
        }
        const credential = this.credentials.get(credentialId)!;
        this.signCount += 1;

        const authenticatorData = this.authenticatorData(options.rpId);
        const clientDataJSON = Buffer.from(
            JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin: 'https://xaman.app' }),
        );
        const signed = Buffer.concat([authenticatorData, crypto.createHash('sha256').update(clientDataJSON).digest()]);
        const signature = crypto.sign('sha256', signed, credential.privateKey);

        const prfInput = options.extensions?.prf;
        const salt = prfInput?.evalByCredential?.[credentialId]?.first ?? prfInput?.eval?.first;
        const first = this.prf(credential.prfSecret, salt);

        return JSON.stringify({
            id: credentialId,
            rawId: credentialId,
            type: 'public-key',
            authenticatorAttachment: 'platform',
            response: {
                clientDataJSON: b64(clientDataJSON),
                authenticatorData: b64(authenticatorData),
                signature: b64(signature),
                userHandle: credential.userId,
            },
            clientExtensionResults: first ? { prf: { results: { first } } } : {},
        });
    };
}

/* Tests ==================================================================== */
describe('Passkey', () => {
    const native = NativeModules.PasskeyModule;

    beforeEach(() => {
        NativeModules.PasskeyModule = native;
        jest.clearAllMocks();
        native.isSupported.mockResolvedValue(true);
        native.isPrfSupported.mockResolvedValue(true);
        native.create.mockResolvedValue(JSON.stringify(registrationResult));
        native.get.mockResolvedValue(JSON.stringify(assertionResult));
    });

    afterAll(() => {
        NativeModules.PasskeyModule = native;
    });

    it('is for xaman.app only', () => {
        expect(PASSKEY_RP_ID).toBe('xaman.app');
    });

    describe('base64url', () => {
        it('encodes without padding, with the URL-safe characters', () => {
            expect(bytesToBase64Url([])).toBe('');
            expect(bytesToBase64Url([0])).toBe('AA');
            expect(bytesToBase64Url([0, 1])).toBe('AAE');
            expect(bytesToBase64Url([0, 1, 2])).toBe('AAEC');
            expect(bytesToBase64Url([0xfb, 0xff, 0xbf])).toBe('-_-_');
            expect(bytesToBase64Url(new Uint8Array([0xff]))).toBe('_w');
        });

        it('decodes', () => {
            expect(Array.from(base64UrlToBytes(''))).toEqual([]);
            expect(Array.from(base64UrlToBytes('AA'))).toEqual([0]);
            expect(Array.from(base64UrlToBytes('AAE'))).toEqual([0, 1]);
            expect(Array.from(base64UrlToBytes('-_-_'))).toEqual([0xfb, 0xff, 0xbf]);
        });

        it('gives the same as Node for every length', () => {
            for (let length = 0; length < 70; length++) {
                const data = crypto.randomBytes(length);
                const text = bytesToBase64Url(data);
                expect(text).toBe(data.toString('base64url'));
                expect(Buffer.from(base64UrlToBytes(text)).equals(data)).toBe(true);
            }
        });

        it('refuses any other text', () => {
            ['+/+/', 'AA==', 'AA E', 'AAECA', 'é', 12 as any, undefined as any].forEach((value) => {
                expect(() => base64UrlToBytes(value)).toThrow(PasskeyError);
            });
        });
    });

    describe('dormant', () => {
        it('does not look up the native module at import', () => {
            const lookUps = jest.fn(() => native);
            Object.defineProperty(NativeModules, 'PasskeyModule', { configurable: true, get: lookUps, set: () => {} });
            try {
                jest.isolateModules(() => {
                    // eslint-disable-next-line global-require
                    const isolated = require('../passkey');
                    expect(isolated.Passkey).toBeDefined();
                });
                expect(lookUps).not.toHaveBeenCalled();
            } finally {
                Object.defineProperty(NativeModules, 'PasskeyModule', {
                    configurable: true,
                    writable: true,
                    enumerable: true,
                    value: native,
                });
            }
        });

        it('calls nothing native for options that are not valid', async () => {
            await failureOf(() => Passkey.create({} as any));
            await failureOf(() => Passkey.get({} as any));
            expect(native.isSupported).not.toHaveBeenCalled();
            expect(native.create).not.toHaveBeenCalled();
            expect(native.get).not.toHaveBeenCalled();
        });
    });

    describe('isSupported / isPrfSupported', () => {
        it('gives the native answer', async () => {
            expect(await Passkey.isSupported()).toBe(true);
            expect(await Passkey.isPrfSupported()).toBe(true);
            native.isSupported.mockResolvedValue(false);
            native.isPrfSupported.mockResolvedValue(false);
            expect(await Passkey.isSupported()).toBe(false);
            expect(await Passkey.isPrfSupported()).toBe(false);
        });

        it('is false, and does not reject, in an app binary without the module', async () => {
            NativeModules.PasskeyModule = undefined;
            expect(await Passkey.isSupported()).toBe(false);
            expect(await Passkey.isPrfSupported()).toBe(false);
        });

        it('is false, and does not reject, when the native call fails or gives something else', async () => {
            native.isSupported.mockRejectedValue(new Error('boom'));
            native.isPrfSupported.mockRejectedValue(new Error('boom'));
            expect(await Passkey.isSupported()).toBe(false);
            expect(await Passkey.isPrfSupported()).toBe(false);
            native.isSupported.mockResolvedValue('yes');
            native.isPrfSupported.mockResolvedValue(1);
            expect(await Passkey.isSupported()).toBe(false);
            expect(await Passkey.isPrfSupported()).toBe(false);
        });
    });

    describe('create', () => {
        it('sends the options as WebAuthn JSON and gives the parsed result', async () => {
            const options = creationOptions({
                excludeCredentials: [{ type: 'public-key', id: 'AQID' }],
                extensions: { prf: { eval: { first: 'AQ' } } },
            });
            const result = await Passkey.create(options);

            expect(native.create).toHaveBeenCalledTimes(1);
            expect(native.create.mock.calls[0]).toHaveLength(1);
            expect(JSON.parse(native.create.mock.calls[0][0])).toEqual(options);
            expect(result).toEqual(registrationResult);
        });

        it('rejects with NOT_SUPPORTED in an app binary without the module', async () => {
            NativeModules.PasskeyModule = undefined;
            const error = await failureOf(() => Passkey.create(creationOptions()));
            expect(error).toBeInstanceOf(PasskeyError);
            expect(error.code).toBe(PasskeyErrors.NOT_SUPPORTED);
        });

        it('gives every native error value as a PasskeyError', async () => {
            for (const code of Object.values(PasskeyErrors)) {
                native.create.mockRejectedValueOnce(nativeError(code, `detail of ${code}`));
                // eslint-disable-next-line no-await-in-loop
                const error = await failureOf(() => Passkey.create(creationOptions()));
                expect(error).toBeInstanceOf(PasskeyError);
                expect(error.code).toBe(code);
                expect(error.message).toBe(`detail of ${code}`);
            }
        });

        it('gives FAILED for an error value it does not know', async () => {
            native.create.mockRejectedValueOnce(nativeError('E_SOMETHING_NEW'));
            expect((await failureOf(() => Passkey.create(creationOptions()))).code).toBe(PasskeyErrors.FAILED);
            native.create.mockRejectedValueOnce(undefined);
            expect((await failureOf(() => Passkey.create(creationOptions()))).code).toBe(PasskeyErrors.FAILED);
        });

        it('gives FAILED for a result that is not a complete registration', async () => {
            const results = [
                undefined,
                'not json',
                '[]',
                JSON.stringify({ ...registrationResult, id: '' }),
                JSON.stringify({ ...registrationResult, response: undefined }),
                JSON.stringify({ ...registrationResult, response: { clientDataJSON: 'e30' } }),
                JSON.stringify({ ...registrationResult, response: { attestationObject: 'AQID' } }),
                // an assertion is not a registration
                JSON.stringify(assertionResult),
            ];
            for (const result of results) {
                native.create.mockResolvedValueOnce(result);
                // eslint-disable-next-line no-await-in-loop
                expect((await failureOf(() => Passkey.create(creationOptions()))).code).toBe(PasskeyErrors.FAILED);
            }
        });

        it('fills in the parts of the result a provider may leave out', async () => {
            native.create.mockResolvedValueOnce(
                JSON.stringify({ id: 'AQID', response: registrationResult.response }),
            );
            const result = await Passkey.create(creationOptions());
            expect(result.rawId).toBe('AQID');
            expect(result.type).toBe('public-key');
            expect(result.clientExtensionResults).toEqual({});
        });

        const invalid: [string, any][] = [
            ['no options', undefined],
            ['a list', []],
            ['no rp', creationOptions({ rp: undefined as any })],
            ['no rp.id', creationOptions({ rp: { name: 'Xaman' } as any })],
            ['another domain', creationOptions({ rp: { id: 'xumm.app', name: 'Xaman' } })],
            ['a subdomain', creationOptions({ rp: { id: 'www.xaman.app', name: 'Xaman' } })],
            ['no rp.name', creationOptions({ rp: { id: 'xaman.app' } as any })],
            ['no user', creationOptions({ user: undefined as any })],
            ['no user.id', creationOptions({ user: { name: 'r', displayName: '' } as any })],
            ['user.id not base64url', creationOptions({ user: { id: 'AQ==', name: 'r', displayName: '' } })],
            [
                'user.id longer than 64 bytes',
                creationOptions({ user: { id: b64(Buffer.alloc(65, 1)), name: 'r', displayName: '' } }),
            ],
            ['no user.name', creationOptions({ user: { id: 'AQ', displayName: '' } as any })],
            ['no user.displayName', creationOptions({ user: { id: 'AQ', name: 'r' } as any })],
            ['no challenge', creationOptions({ challenge: undefined as any })],
            ['challenge in plain base64', creationOptions({ challenge: 'a+b/' })],
            ['challenge with padding', creationOptions({ challenge: 'AAECAw==' })],
            ['challenge a number', creationOptions({ challenge: 12 as any })],
            ['no pubKeyCredParams', creationOptions({ pubKeyCredParams: undefined as any })],
            ['empty pubKeyCredParams', creationOptions({ pubKeyCredParams: [] })],
            ['authenticatorSelection a text', creationOptions({ authenticatorSelection: 'platform' as any })],
            ['excludeCredentials an object', creationOptions({ excludeCredentials: { id: 'AQID' } as any })],
            ['excludeCredentials entry a text', creationOptions({ excludeCredentials: ['AQID'] as any })],
            [
                'excludeCredentials id not base64url',
                creationOptions({ excludeCredentials: [{ type: 'public-key', id: 'A Q' }] }),
            ],
            ['extensions a list', creationOptions({ extensions: ['prf'] as any })],
            ['prf a text', creationOptions({ extensions: { prf: 'yes' as any } })],
            ['prf eval without first', creationOptions({ extensions: { prf: { eval: { second: 'AQ' } as any } } })],
            ['prf eval first not base64url', creationOptions({ extensions: { prf: { eval: { first: '=' } } } })],
            [
                'prf eval second not base64url',
                creationOptions({ extensions: { prf: { eval: { first: 'AQ', second: '=' } } } }),
            ],
            [
                'prf evalByCredential in create',
                creationOptions({ extensions: { prf: { evalByCredential: { AQID: { first: 'AQ' } } } } }),
            ],
        ];

        it.each(invalid)('rejects with INVALID_OPTIONS and shows no sheet: %s', async (_name, options) => {
            const error = await failureOf(() => Passkey.create(options));
            expect(error).toBeInstanceOf(PasskeyError);
            expect(error.code).toBe(PasskeyErrors.INVALID_OPTIONS);
            expect(native.create).not.toHaveBeenCalled();
        });

        it('rejects with NOT_SUPPORTED what a platform passkey cannot do', async () => {
            const noEs256 = creationOptions({ pubKeyCredParams: [{ type: 'public-key', alg: -257 }] });
            expect((await failureOf(() => Passkey.create(noEs256))).code).toBe(PasskeyErrors.NOT_SUPPORTED);

            const crossPlatform = creationOptions({
                authenticatorSelection: { authenticatorAttachment: 'cross-platform' },
            });
            expect((await failureOf(() => Passkey.create(crossPlatform))).code).toBe(PasskeyErrors.NOT_SUPPORTED);

            expect(native.create).not.toHaveBeenCalled();
        });

        it('accepts a PRF support check without values, and entries of another credential type', async () => {
            await Passkey.create(
                creationOptions({
                    extensions: { prf: {} },
                    excludeCredentials: [{ type: 'other', id: 'not base64url, and ignored' } as any],
                }),
            );
            expect(native.create).toHaveBeenCalledTimes(1);
        });
    });

    describe('get', () => {
        it('sends the options as WebAuthn JSON and gives the parsed result', async () => {
            const options = requestOptions({
                allowCredentials: [{ type: 'public-key', id: 'AQID' }],
                extensions: { prf: { eval: { first: 'AQ' }, evalByCredential: { AQID: { first: 'Ag' } } } },
            });
            const result = await Passkey.get(options);

            expect(native.get).toHaveBeenCalledTimes(1);
            expect(JSON.parse(native.get.mock.calls[0][0])).toEqual(options);
            expect(native.get.mock.calls[0][1]).toBe(false);
            expect(result).toEqual(assertionResult);
        });

        it('passes preferImmediatelyAvailableCredentials', async () => {
            await Passkey.get(requestOptions(), { preferImmediatelyAvailableCredentials: true });
            expect(native.get.mock.calls[0][1]).toBe(true);
            await Passkey.get(requestOptions(), { preferImmediatelyAvailableCredentials: 'yes' as any });
            expect(native.get.mock.calls[1][1]).toBe(false);
            await Passkey.get(requestOptions(), null as any);
            expect(native.get.mock.calls[2][1]).toBe(false);
        });

        it('rejects with NOT_SUPPORTED in an app binary without the module', async () => {
            NativeModules.PasskeyModule = undefined;
            expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.NOT_SUPPORTED);
        });

        it('gives every native error value as a PasskeyError', async () => {
            for (const code of Object.values(PasskeyErrors)) {
                native.get.mockRejectedValueOnce(nativeError(code));
                // eslint-disable-next-line no-await-in-loop
                expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(code);
            }
            native.get.mockRejectedValueOnce(nativeError('E_SOMETHING_NEW'));
            expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.FAILED);
        });

        it('gives FAILED for a result that is not a complete assertion', async () => {
            const results = [
                'not json',
                JSON.stringify({ ...assertionResult, response: { ...assertionResult.response, signature: '' } }),
                JSON.stringify({ ...assertionResult, response: { clientDataJSON: 'e30', signature: 'BwgJ' } }),
                // a registration is not an assertion
                JSON.stringify(registrationResult),
            ];
            for (const result of results) {
                native.get.mockResolvedValueOnce(result);
                // eslint-disable-next-line no-await-in-loop
                expect((await failureOf(() => Passkey.get(requestOptions()))).code).toBe(PasskeyErrors.FAILED);
            }
        });

        const invalid: [string, any][] = [
            ['no options', null],
            ['no rpId', requestOptions({ rpId: undefined as any })],
            ['another domain', requestOptions({ rpId: 'xumm.app' })],
            ['no challenge', requestOptions({ challenge: '' })],
            ['challenge with padding', requestOptions({ challenge: 'AAECAw==' })],
            ['allowCredentials a text', requestOptions({ allowCredentials: 'AQID' as any })],
            ['allowCredentials id missing', requestOptions({ allowCredentials: [{ type: 'public-key' } as any] })],
            [
                'evalByCredential without allowCredentials',
                requestOptions({ extensions: { prf: { evalByCredential: { AQID: { first: 'AQ' } } } } }),
            ],
            [
                'evalByCredential for a credential that is not allowed',
                requestOptions({
                    allowCredentials: [{ type: 'public-key', id: 'AQID' }],
                    extensions: { prf: { evalByCredential: { BAUG: { first: 'AQ' } } } },
                }),
            ],
            [
                'evalByCredential values not base64url',
                requestOptions({
                    allowCredentials: [{ type: 'public-key', id: 'AQID' }],
                    extensions: { prf: { evalByCredential: { AQID: { first: '+' } } } },
                }),
            ],
        ];

        it.each(invalid)('rejects with INVALID_OPTIONS and shows no sheet: %s', async (_name, options) => {
            const error = await failureOf(() => Passkey.get(options));
            expect(error).toBeInstanceOf(PasskeyError);
            expect(error.code).toBe(PasskeyErrors.INVALID_OPTIONS);
            expect(native.get).not.toHaveBeenCalled();
        });
    });

    // The results in the form the native modules give them, made by a software authenticator with real P-256 keys,
    // and checked the way a server does (scripts/passkey-verify.js). A real phone is not part of this test.
    describe('results a server can verify', () => {
        let authenticator: SoftwareAuthenticator;

        beforeEach(() => {
            authenticator = new SoftwareAuthenticator();
            native.create.mockImplementation(authenticator.create);
            native.get.mockImplementation(authenticator.get);
        });

        it('gives a registration with a P-256 public key for xaman.app', async () => {
            const options = creationOptions();
            const registration = await Passkey.create(options);
            const checked = verifyRegistration(registration, { challenge: options.challenge });

            expect(checked.credentialId).toBe(registration.id);
            expect(checked.publicKeyJwk).toEqual(expect.objectContaining({ kty: 'EC', crv: 'P-256' }));
            expect(checked.origin).toBe('https://xaman.app');
            expect(() => verifyRegistration(registration, { challenge: b64('another challenge') })).toThrow();
            expect(() => verifyRegistration(registration, { rpId: 'xumm.app' })).toThrow();
        });

        it('gives an assertion with a valid P-256 signature', async () => {
            const registration = await Passkey.create(creationOptions());
            const { publicKeyJwk, credentialId } = verifyRegistration(registration);

            const options = requestOptions({ allowCredentials: [{ type: 'public-key', id: registration.id }] });
            const assertion = await Passkey.get(options);
            const checked = verifyAssertion(assertion, { challenge: options.challenge, publicKeyJwk, credentialId });

            expect(checked.userVerified).toBe(true);
            expect(checked.userHandle).toBe(b64('user-1'));
        });

        it('fails the check for a changed signature, challenge, data or key', async () => {
            const registration = await Passkey.create(creationOptions());
            const { publicKeyJwk } = verifyRegistration(registration);
            const options = requestOptions();
            const assertion = await Passkey.get(options);

            const signature = Buffer.from(assertion.response.signature, 'base64url');
            signature[signature.length - 1] ^= 0x01;
            const changedSignature = { ...assertion, response: { ...assertion.response, signature: b64(signature) } };
            expect(() => verifyAssertion(changedSignature, { publicKeyJwk })).toThrow('signature');

            const data = Buffer.from(assertion.response.authenticatorData, 'base64url');
            data[36] ^= 0x01;
            const changedData = { ...assertion, response: { ...assertion.response, authenticatorData: b64(data) } };
            expect(() => verifyAssertion(changedData, { publicKeyJwk })).toThrow('signature');

            expect(() => verifyAssertion(assertion, { publicKeyJwk, challenge: b64('another') })).toThrow('challenge');

            const other = verifyRegistration(await Passkey.create(creationOptions()));
            expect(() => verifyAssertion(assertion, { publicKeyJwk: other.publicKeyJwk })).toThrow('signature');
            expect(() => verifyAssertion(assertion, { publicKeyJwk, credentialId: other.credentialId })).toThrow();

            // unchanged, it passes
            expect(() => verifyAssertion(assertion, { publicKeyJwk, challenge: options.challenge })).not.toThrow();
        });

        it('passes the PRF values through: the same passkey and salt give the same output', async () => {
            const registration = await Passkey.create(creationOptions({ extensions: { prf: {} } }));
            expect(registration.clientExtensionResults.prf?.enabled).toBe(true);

            const salt = b64('recovery key v1');
            const allowCredentials = [{ type: 'public-key' as const, id: registration.id }];
            const get = (first: string) =>
                Passkey.get(requestOptions({ allowCredentials, extensions: { prf: { eval: { first } } } }));

            const one = (await get(salt)).clientExtensionResults.prf?.results?.first;
            const two = (await get(salt)).clientExtensionResults.prf?.results?.first;
            const otherSalt = (await get(b64('another salt'))).clientExtensionResults.prf?.results?.first;

            expect(base64UrlToBytes(one!)).toHaveLength(32);
            expect(two).toBe(one);
            expect(otherSalt).not.toBe(one);
        });

        it('gives NO_CREDENTIAL when there is no passkey for the request', async () => {
            const options = requestOptions({ allowCredentials: [{ type: 'public-key', id: 'AQID' }] });
            const error = await failureOf(() => Passkey.get(options, { preferImmediatelyAvailableCredentials: true }));
            expect(error.code).toBe(PasskeyErrors.NO_CREDENTIAL);
        });
    });
});
