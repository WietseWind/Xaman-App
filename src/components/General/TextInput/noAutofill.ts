/**
 * Stop iOS/Android from treating r-address / secret fields as postal addresses.
 * iOS infers street-address autofill from placeholders like "address" unless
 * textContentType is set explicitly. Never use this on a real street-address form.
 */
export const noAutofillProps = {
    autoComplete: 'off' as const,
    textContentType: 'none' as const,
    importantForAutofill: 'noExcludeDescendants' as const,
    autoCorrect: false,
    spellCheck: false,
};

/**
 * For every field that holds a secret (passphrase, passcode, family seed, private key, mnemonic word, secret
 * numbers): the system must never offer to save it, to suggest one, or to fill it from the Passwords app or the
 * keychain.
 *
 * iOS puts a "Passwords" key above the keyboard of every secure text field, whatever `textContentType: 'none'`
 * says (seen on iOS 26.5 with AutoFill Passwords on). The content type `oneTimeCode` is the one that keeps that
 * key away; the field then never counts as a password field, so there is also no strong-password proposal and no
 * "save password" question. (The only thing iOS can show for this type is a code from a text message that just
 * came in.)
 *
 * The "AutoFill" item of the edit menu is taken away natively: ios/Xaman/Libs/UI/TextInputAutoFillGuard.
 * Android: `importantForAutofill: 'noExcludeDescendants'` and `autoComplete: 'off'` keep the field out of the
 * autofill framework and of Credential Manager.
 *
 * src/components/General/__tests__/secretFieldGuard.test.tsx fails when a secure field loses this guard.
 */
export const secretNoAutofillProps = {
    ...noAutofillProps,
    textContentType: 'oneTimeCode' as const,
};
