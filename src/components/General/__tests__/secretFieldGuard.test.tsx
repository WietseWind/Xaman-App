/**
 * No secret field may be offered for saving, suggesting or filling by the system (the Passwords app, the
 * keychain, the autofill framework). The guard is `secretNoAutofillProps`
 * (src/components/General/TextInput/noAutofill.ts); this test fails when a field that holds a secret loses it.
 *
 * What the guard does on a device (iOS: no "Passwords" key above the keyboard) is in docs/passkeys.md.
 */
import React from 'react';
import { TextInput as RNTextInput } from 'react-native';
// Note: test renderer must be required after react-native.
import renderer from 'react-test-renderer';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

import { PasswordInput, PinInput, SecurePinInput, TextInput, noAutofillProps, secretNoAutofillProps } from '..';

const SRC = join(__dirname, '..', '..', '..');

const expectSecretGuard = (props: Record<string, unknown>) => {
    // iOS: not a password field for the system (no "Passwords" key, no strong password, no "save password")
    expect(props.textContentType).toBe('oneTimeCode');
    // Android: out of the autofill framework and of Credential Manager
    expect(props.autoComplete).toBe('off');
    expect(props.importantForAutofill).toBe('noExcludeDescendants');
    expect(props.autoCorrect).toBe(false);
    expect(props.spellCheck).toBe(false);
};

const nativeInput = (element: React.ReactElement) => renderer.create(element).root.findByType(RNTextInput).props;

const sourceFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            return name === '__tests__' || name === '__mocks__' ? [] : sourceFiles(path);
        }
        return /\.tsx?$/.test(name) ? [path] : [];
    });

describe('secret fields: the system never offers to save, suggest or fill them', () => {
    it('has a guard that is the general one plus the content type that iOS obeys', () => {
        expect(secretNoAutofillProps).toEqual({ ...noAutofillProps, textContentType: 'oneTimeCode' });
        expectSecretGuard(secretNoAutofillProps);
        // the general guard, for fields that hold no secret, stays as it was
        expect(noAutofillProps.textContentType).toBe('none');
    });

    it('guards the passphrase field', () => {
        const props = nativeInput(<PasswordInput testID="passphrase-input" placeholder="Enter password" />);
        expect(props.secureTextEntry).toBe(true);
        expectSecretGuard(props);
    });

    it('guards a text field that can hide its text, also while the text shows', () => {
        expectSecretGuard(nativeInput(<TextInput testID="seed-input" secureTextEntry />));
        // "Show secret": not secure for the moment, still a secret
        expectSecretGuard(nativeInput(<TextInput testID="seed-input" secureTextEntry={false} />));
        // a prop of the caller cannot take the guard away
        const props = { secureTextEntry: true, textContentType: 'password', autoComplete: 'password' } as any;
        // eslint-disable-next-line react/jsx-props-no-spreading
        expectSecretGuard(nativeInput(<TextInput {...props} />));
    });

    it('keeps the general guard on a text field without a secret', () => {
        const props = nativeInput(<TextInput testID="label-input" placeholder="Account label" />);
        expect(props.textContentType).toBe('none');
        expect(props.autoComplete).toBe('off');
        expect(props.importantForAutofill).toBe('noExcludeDescendants');
    });

    it('guards the passcode fields, whatever a caller passes', () => {
        const extra = { textContentType: 'password', autoComplete: 'password', importantForAutofill: 'yes' } as any;
        // eslint-disable-next-line react/jsx-props-no-spreading
        const pin = nativeInput(<PinInput {...extra} />);
        expect(pin.secureTextEntry).toBe(true);
        expectSecretGuard(pin);

        const securePin = nativeInput(
            <SecurePinInput
                virtualKeyboard={false}
                supportBiometric={false}
                length={6}
                clearOnFinish
                onInputFinish={() => {}}
                onBiometryPress={() => {}}
                // eslint-disable-next-line react/jsx-props-no-spreading
                {...extra}
            />,
        );
        expect(securePin.secureTextEntry).toBe(true);
        expectSecretGuard(securePin);
    });

    // A new secure field anywhere in the app must take the guard: this scan finds one that does not.
    it('finds no file with a secure text field that lacks the guard', () => {
        const withSecureField = sourceFiles(SRC).filter((file) =>
            /\bsecureTextEntry\b/.test(readFileSync(file, 'utf8')),
        );
        expect(withSecureField.length).toBeGreaterThanOrEqual(5);

        const unguarded = withSecureField.filter((file) => {
            const source = readFileSync(file, 'utf8');
            if (source.includes('secretNoAutofillProps')) {
                return false;
            }
            // without the guard in the file itself, the field must be the guarded TextInput of this folder: a
            // TextInput of React Native has no guard of its own
            return /import\s*(type\s*)?\{[^}]*\bTextInput\b[^}]*\}\s*from\s*'react-native'/.test(source);
        });
        expect(unguarded.map((file) => relative(SRC, file))).toEqual([]);
    });

    it('guards the mnemonic word fields', () => {
        const source = readFileSync(
            join(SRC, 'screens/Account/Add/Import/Steps/EnterMnemonic/EnterMnemonicStep.tsx'),
            'utf8',
        );
        expect(source).toContain('{...secretNoAutofillProps}');
        expect(source).not.toContain('{...noAutofillProps}');
    });
});
