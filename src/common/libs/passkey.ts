/**
 * Passkey
 * Platform passkeys through the native PasskeyModule (docs/passkeys.md):
 * iOS AuthenticationServices, Android Credential Manager.
 *
 * WebAuthn JSON in and out: the options and the results have the form of the WebAuthn level 3 JSON types
 * (PublicKeyCredentialCreationOptionsJSON, RegistrationResponseJSON, ...), with binary values as base64url.
 *
 * Nothing here runs at start-up. The native module is looked up at the first call, not at import.
 */
import { NativeModules } from 'react-native';

/* Const ==================================================================== */
// The only relying party the app is associated with (webcredentials entitlement, Digital Asset Links)
export const PASSKEY_RP_ID = 'xaman.app';

const ES256 = -7;
const USER_ID_MAX_BYTES = 64;

/* Types ==================================================================== */
export enum PasskeyErrors {
    // the user closed the sheet
    CANCELLED = 'CANCELLED',
    // get: there is no passkey for this request
    NO_CREDENTIAL = 'NO_CREDENTIAL',
    // this OS version, this device or this app binary has no passkeys, or the request asks what a platform
    // passkey cannot do
    NOT_SUPPORTED = 'NOT_SUPPORTED',
    // the device can have passkeys but is not set up for them (no screen lock, no passkey provider)
    NOT_CONFIGURED = 'NOT_CONFIGURED',
    // the OS found no association between this app and the domain
    DOMAIN_NOT_ASSOCIATED = 'DOMAIN_NOT_ASSOCIATED',
    // the options are not valid; no sheet was shown
    INVALID_OPTIONS = 'INVALID_OPTIONS',
    // create: a passkey of excludeCredentials is on this device
    CREDENTIAL_EXCLUDED = 'CREDENTIAL_EXCLUDED',
    // the options ask for the PRF extension and this OS version does not have it; no sheet was shown
    PRF_NOT_SUPPORTED = 'PRF_NOT_SUPPORTED',
    // another create or get is open
    IN_PROGRESS = 'IN_PROGRESS',
    // anything else; the message has the native detail
    FAILED = 'FAILED',
}

export class PasskeyError extends Error {
    code: PasskeyErrors;

    constructor(code: PasskeyErrors, message?: string) {
        super(message || code);
        this.name = 'PasskeyError';
        this.code = code;
    }
}

export type Base64UrlString = string;
export type PasskeyUserVerification = 'required' | 'preferred' | 'discouraged';

export interface PasskeyCredentialDescriptor {
    type: 'public-key';
    id: Base64UrlString;
    transports?: string[];
}

export interface PasskeyPrfValues {
    first: Base64UrlString;
    second?: Base64UrlString;
}

export interface PasskeyPrfInput {
    // without eval, create only asks whether the new passkey can do PRF
    eval?: PasskeyPrfValues;
    // get only: values per credential id (base64url), for credentials of allowCredentials
    evalByCredential?: Record<Base64UrlString, PasskeyPrfValues>;
}

export interface PasskeyExtensionsInput {
    prf?: PasskeyPrfInput;
    [extension: string]: unknown;
}

// PublicKeyCredentialCreationOptionsJSON
export interface PasskeyCreationOptions {
    rp: { id: string; name: string };
    user: { id: Base64UrlString; name: string; displayName: string };
    challenge: Base64UrlString;
    pubKeyCredParams: { type: 'public-key'; alg: number }[];
    timeout?: number;
    excludeCredentials?: PasskeyCredentialDescriptor[];
    authenticatorSelection?: {
        authenticatorAttachment?: 'platform' | 'cross-platform';
        residentKey?: 'required' | 'preferred' | 'discouraged';
        requireResidentKey?: boolean;
        userVerification?: PasskeyUserVerification;
    };
    attestation?: string;
    extensions?: PasskeyExtensionsInput;
}

// PublicKeyCredentialRequestOptionsJSON
export interface PasskeyRequestOptions {
    rpId: string;
    challenge: Base64UrlString;
    timeout?: number;
    allowCredentials?: PasskeyCredentialDescriptor[];
    userVerification?: PasskeyUserVerification;
    extensions?: PasskeyExtensionsInput;
}

export interface PasskeyGetSettings {
    // Do not offer a passkey on another device (QR code): when this device has no passkey for the request, end
    // with NO_CREDENTIAL and show no sheet.
    preferImmediatelyAvailableCredentials?: boolean;
}

export interface PasskeyExtensionsOutput {
    prf?: {
        // create: the new passkey can do PRF
        enabled?: boolean;
        // the PRF outputs for eval / evalByCredential (32 bytes each)
        results?: PasskeyPrfValues;
    };
    [extension: string]: unknown;
}

// RegistrationResponseJSON
export interface PasskeyRegistrationResponse {
    id: Base64UrlString;
    rawId: Base64UrlString;
    type: 'public-key';
    authenticatorAttachment?: string;
    response: {
        clientDataJSON: Base64UrlString;
        attestationObject: Base64UrlString;
        transports?: string[];
        // Android gives these too; on iOS they are inside attestationObject only
        authenticatorData?: Base64UrlString;
        publicKey?: Base64UrlString;
        publicKeyAlgorithm?: number;
    };
    clientExtensionResults: PasskeyExtensionsOutput;
}

// AuthenticationResponseJSON
export interface PasskeyAuthenticationResponse {
    id: Base64UrlString;
    rawId: Base64UrlString;
    type: 'public-key';
    authenticatorAttachment?: string;
    response: {
        clientDataJSON: Base64UrlString;
        authenticatorData: Base64UrlString;
        signature: Base64UrlString;
        userHandle?: Base64UrlString;
    };
    clientExtensionResults: PasskeyExtensionsOutput;
}

/* base64url ==================================================================== */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BASE64URL = /^[A-Za-z0-9_-]*$/;

/**
 * base64url without padding (the WebAuthn JSON form)
 */
export const bytesToBase64Url = (bytes: ArrayLike<number>): Base64UrlString => {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const a = bytes[i];
        const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
        const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
        out += ALPHABET[a >> 2];
        out += ALPHABET[((a & 0x03) << 4) | (b >> 4)];
        if (i + 1 < bytes.length) {
            out += ALPHABET[((b & 0x0f) << 2) | (c >> 6)];
        }
        if (i + 2 < bytes.length) {
            out += ALPHABET[c & 0x3f];
        }
    }
    return out;
};

/**
 * The bytes of a base64url value. Throws on any other text: plain base64 characters, padding, white space.
 */
export const base64UrlToBytes = (value: Base64UrlString): Uint8Array => {
    if (typeof value !== 'string' || !BASE64URL.test(value) || value.length % 4 === 1) {
        throw new PasskeyError(PasskeyErrors.INVALID_OPTIONS, 'The value is not base64url');
    }
    const out = new Uint8Array(Math.floor((value.length * 3) / 4));
    let buffer = 0;
    let bits = 0;
    let index = 0;
    for (let i = 0; i < value.length; i++) {
        buffer = (buffer << 6) | ALPHABET.indexOf(value[i]);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[index++] = (buffer >> bits) & 0xff;
        }
    }
    return out;
};

/* Validation ==================================================================== */
const isObject = (value: unknown): value is Record<string, unknown> => {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const invalid = (message: string): PasskeyError => {
    return new PasskeyError(PasskeyErrors.INVALID_OPTIONS, message);
};

const requireText = (value: unknown, name: string) => {
    if (typeof value !== 'string' || value.length === 0) {
        throw invalid(`${name} is missing`);
    }
};

const requireBytes = (value: unknown, name: string): Uint8Array => {
    requireText(value, name);
    let bytes;
    try {
        bytes = base64UrlToBytes(value as string);
    } catch {
        throw invalid(`${name} is not base64url`);
    }
    if (bytes.length === 0) {
        throw invalid(`${name} is not base64url`);
    }
    return bytes;
};

const requireRpId = (value: unknown, name: string) => {
    requireText(value, name);
    if (value !== PASSKEY_RP_ID) {
        throw invalid(`${name} is not ${PASSKEY_RP_ID}`);
    }
};

// The ids of the "public-key" entries (entries of another type are ignored, as WebAuthn does)
const validateDescriptors = (value: unknown, name: string): string[] => {
    if (value === undefined || value === null) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw invalid(`${name} is not a list`);
    }
    const ids: string[] = [];
    value.forEach((entry) => {
        if (!isObject(entry)) {
            throw invalid(`${name} has an entry that is not an object`);
        }
        if (entry.type !== 'public-key') {
            return;
        }
        requireBytes(entry.id, `${name}.id`);
        ids.push(entry.id as string);
    });
    return ids;
};

const validatePrfValues = (value: unknown, name: string) => {
    if (!isObject(value)) {
        throw invalid(`${name} is not an object`);
    }
    requireBytes(value.first, `${name}.first`);
    if (value.second !== undefined && value.second !== null) {
        requireBytes(value.second, `${name}.second`);
    }
};

const validateExtensions = (value: unknown, allowedCredentials: string[] | undefined) => {
    if (value === undefined || value === null) {
        return;
    }
    if (!isObject(value)) {
        throw invalid('extensions is not an object');
    }
    const { prf } = value;
    if (prf === undefined || prf === null) {
        return;
    }
    if (!isObject(prf)) {
        throw invalid('extensions.prf is not an object');
    }
    if (prf.eval !== undefined && prf.eval !== null) {
        validatePrfValues(prf.eval, 'extensions.prf.eval');
    }
    if (prf.evalByCredential !== undefined && prf.evalByCredential !== null) {
        if (allowedCredentials === undefined) {
            throw invalid('extensions.prf.evalByCredential is not allowed in create');
        }
        if (!isObject(prf.evalByCredential)) {
            throw invalid('extensions.prf.evalByCredential is not an object');
        }
        const entries = Object.entries(prf.evalByCredential);
        if (entries.length > 0 && allowedCredentials.length === 0) {
            throw invalid('extensions.prf.evalByCredential needs allowCredentials');
        }
        entries.forEach(([credentialId, values]) => {
            if (!allowedCredentials.includes(credentialId)) {
                throw invalid('extensions.prf.evalByCredential has a credential that is not in allowCredentials');
            }
            validatePrfValues(values, 'extensions.prf.evalByCredential');
        });
    }
};

/**
 * Throws a PasskeyError when the options cannot give a passkey on both platforms:
 * INVALID_OPTIONS for options that are not well formed, NOT_SUPPORTED for what a platform passkey cannot do.
 */
export const validateCreationOptions = (options: PasskeyCreationOptions) => {
    if (!isObject(options)) {
        throw invalid('The options are not an object');
    }
    if (!isObject(options.rp)) {
        throw invalid('rp is missing');
    }
    requireRpId(options.rp.id, 'rp.id');
    requireText(options.rp.name, 'rp.name');

    if (!isObject(options.user)) {
        throw invalid('user is missing');
    }
    if (requireBytes(options.user.id, 'user.id').length > USER_ID_MAX_BYTES) {
        throw invalid(`user.id is longer than ${USER_ID_MAX_BYTES} bytes`);
    }
    requireText(options.user.name, 'user.name');
    // Android needs the field; it can be an empty text
    if (typeof options.user.displayName !== 'string') {
        throw invalid('user.displayName is missing');
    }

    requireBytes(options.challenge, 'challenge');

    if (!Array.isArray(options.pubKeyCredParams) || options.pubKeyCredParams.length === 0) {
        throw invalid('pubKeyCredParams is missing');
    }
    // Apple platform passkeys are ES256 only
    const hasEs256 = options.pubKeyCredParams.some((param) => {
        return isObject(param) && param.type === 'public-key' && param.alg === ES256;
    });
    if (!hasEs256) {
        throw new PasskeyError(PasskeyErrors.NOT_SUPPORTED, 'pubKeyCredParams has no ES256 (-7)');
    }

    if (options.authenticatorSelection !== undefined && options.authenticatorSelection !== null) {
        if (!isObject(options.authenticatorSelection)) {
            throw invalid('authenticatorSelection is not an object');
        }
        if (options.authenticatorSelection.authenticatorAttachment === 'cross-platform') {
            throw new PasskeyError(
                PasskeyErrors.NOT_SUPPORTED,
                'authenticatorAttachment cross-platform: only platform passkeys',
            );
        }
    }

    validateDescriptors(options.excludeCredentials, 'excludeCredentials');
    validateExtensions(options.extensions, undefined);
};

/**
 * Throws a PasskeyError (INVALID_OPTIONS) when the options are not well formed.
 */
export const validateRequestOptions = (options: PasskeyRequestOptions) => {
    if (!isObject(options)) {
        throw invalid('The options are not an object');
    }
    requireRpId(options.rpId, 'rpId');
    requireBytes(options.challenge, 'challenge');
    const allowed = validateDescriptors(options.allowCredentials, 'allowCredentials');
    validateExtensions(options.extensions, allowed);
};

/* Native ==================================================================== */
// Looked up at each call: React Native makes a native module at the first look-up, so a look-up at import would
// make it at start-up. An older app binary (a newer JS bundle over the air) has no PasskeyModule.
const getNativeModule = (): any => {
    return NativeModules.PasskeyModule;
};

const normalizeError = (error: any): PasskeyError => {
    if (error instanceof PasskeyError) {
        return error;
    }
    const code = Object.values(PasskeyErrors).includes(error?.code) ? error.code : PasskeyErrors.FAILED;
    return new PasskeyError(code, typeof error?.message === 'string' ? error.message : undefined);
};

const isText = (value: unknown): boolean => {
    return typeof value === 'string' && value.length > 0;
};

// The native result is a JSON text. A result without the parts a server needs is FAILED, never passed on.
const parseResponse = (json: unknown, parts: string[]): any => {
    let response;
    try {
        response = JSON.parse(json as string);
    } catch {
        throw new PasskeyError(PasskeyErrors.FAILED, 'The passkey response is not JSON');
    }
    if (!isObject(response) || !isText(response.id) || !isObject(response.response)) {
        throw new PasskeyError(PasskeyErrors.FAILED, 'The passkey response is not complete');
    }
    const inner = response.response as Record<string, unknown>;
    if (parts.some((part) => !isText(inner[part]))) {
        throw new PasskeyError(PasskeyErrors.FAILED, 'The passkey response is not complete');
    }
    if (!isText(response.rawId)) {
        response.rawId = response.id;
    }
    if (!isText(response.type)) {
        response.type = 'public-key';
    }
    if (!isObject(response.clientExtensionResults)) {
        response.clientExtensionResults = {};
    }
    return response;
};

/* Lib ==================================================================== */
export const Passkey = {
    /**
     * Passkeys can be used: iOS 16 and later; Android 9 and later with a passkey provider.
     * Never rejects.
     */
    isSupported: async (): Promise<boolean> => {
        try {
            const nativeModule = getNativeModule();
            if (!nativeModule) {
                return false;
            }
            return (await nativeModule.isSupported()) === true;
        } catch {
            return false;
        }
    },

    /**
     * The PRF extension can be asked for: iOS 18 and later. On Android the passkey provider decides, so true
     * there means "ask": the answer is clientExtensionResults.prf of the result.
     * Never rejects.
     */
    isPrfSupported: async (): Promise<boolean> => {
        try {
            const nativeModule = getNativeModule();
            if (!nativeModule) {
                return false;
            }
            return (await nativeModule.isPrfSupported()) === true;
        } catch {
            return false;
        }
    },

    /**
     * Make a passkey. Shows the system sheet. Rejects with a PasskeyError.
     */
    create: async (options: PasskeyCreationOptions): Promise<PasskeyRegistrationResponse> => {
        validateCreationOptions(options);

        const nativeModule = getNativeModule();
        if (!nativeModule) {
            throw new PasskeyError(PasskeyErrors.NOT_SUPPORTED, 'This app version has no passkey module');
        }

        let result;
        try {
            result = await nativeModule.create(JSON.stringify(options));
        } catch (error) {
            throw normalizeError(error);
        }
        return parseResponse(result, ['clientDataJSON', 'attestationObject']);
    },

    /**
     * Sign a challenge with a passkey. Shows the system sheet. Rejects with a PasskeyError.
     */
    get: async (
        options: PasskeyRequestOptions,
        settings: PasskeyGetSettings = {},
    ): Promise<PasskeyAuthenticationResponse> => {
        validateRequestOptions(options);

        const nativeModule = getNativeModule();
        if (!nativeModule) {
            throw new PasskeyError(PasskeyErrors.NOT_SUPPORTED, 'This app version has no passkey module');
        }

        let result;
        try {
            result = await nativeModule.get(
                JSON.stringify(options),
                settings?.preferImmediatelyAvailableCredentials === true,
            );
        } catch (error) {
            throw normalizeError(error);
        }
        return parseResponse(result, ['clientDataJSON', 'authenticatorData', 'signature']);
    },
};
