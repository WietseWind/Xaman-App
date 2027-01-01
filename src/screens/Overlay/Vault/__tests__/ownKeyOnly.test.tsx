


import VaultOverlay from '../VaultOverlay';
import { Steps } from '../types';

jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    default: { sign: jest.fn(), startSession: jest.fn(), stopSession: jest.fn() },
    EllipticCurve: { Secp256k1: 'secp256k1', Secp256r1: 'secp256r1', Ed25519: 'ed25519' },
}));
jest.mock('@services/NetworkService');
jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    LogEvents: {},
    default: {
        logEvent: jest.fn(),
        recordError: jest.fn(),
        createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
    },
}));
jest.mock('@store/repositories', () => ({
    AccountRepository: { findOne: jest.fn() },
    CoreRepository: { getSettings: jest.fn(() => ({ hapticFeedback: false })) },
}));
jest.mock('@common/libs/vault', () => ({ __esModule: true, default: { open: jest.fn() } }));
jest.mock('@common/libs/crash', () => ({ __esModule: true, default: { breadcrumb: jest.fn() } }));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn(), VibrateHapticFeedback: jest.fn() }));
jest.mock('@common/helpers/keyboard', () => ({ __esModule: true, default: { dismiss: jest.fn() } }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { dismissOverlay: jest.fn() } }));
jest.mock('@common/helpers/tangemWrongCard', () => ({ showTangemWrongCard: jest.fn() }));
jest.mock('../Methods', () => ({
    PasscodeMethod: 'PasscodeMethod',
    PassphraseMethod: 'PassphraseMethod',
    TangemMethod: 'TangemMethod',
}));

/*
 * Which key signs. An account with its own key whose regular key is an account in the app too (its back-up
 * card): the overlay offers both. With `ownKeyOnly` (the change of that back-up card) only the own key signs.
 */
describe('Vault overlay: the signer', () => {
    const { AccountRepository } = require('@store/repositories');
    const card = { address: 'rCard', accessLevel: 'Full', type: 'Tangem' };
    const account = { address: 'rAccount', accessLevel: 'Full', regularKey: 'rCard', flags: {} };
    const signers = (props: object) => {
        const overlay = new VaultOverlay({
            transaction: {}, onSign: jest.fn(), onDismissed: jest.fn(), ...props,
        } as any);
        const setState = jest.spyOn(overlay, 'setState').mockImplementation(() => undefined);
        overlay.setSigners();
        return setState.mock.calls[0][0] as any;
    };
    beforeEach(() => {
        jest.clearAllMocks();
        AccountRepository.findOne.mockReturnValue(card);
    });

    it('offers the account and its regular key in the app, as before', () => {
        expect(signers({ account })).toMatchObject({
            step: Steps.SelectSigner, signer: account, signerDelegate: card, preferredSigner: account,
        });
    });

    it('with ownKeyOnly: no choice, the own key of the account signs', () => {
        const state = signers({ account, ownKeyOnly: true });
        expect(state).toMatchObject({ step: Steps.Authentication, signer: account, preferredSigner: account });
        expect(state.signerDelegate).toBeUndefined();
        expect(AccountRepository.findOne).not.toHaveBeenCalled();
    });

    it('with ownKeyOnly and an account with no key of its own: nothing is signed', () => {
        const overlay = new VaultOverlay({
            account: { ...account, accessLevel: 'Readonly' }, ownKeyOnly: true, transaction: {},
            onSign: jest.fn(), onDismissed: jest.fn(),
        } as any);
        const setState = jest.spyOn(overlay, 'setState').mockImplementation(() => undefined);
        overlay.dismiss = jest.fn() as any;
        jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => undefined);
        overlay.setSigners();
        expect(setState).not.toHaveBeenCalled();
        expect(overlay.dismiss).toHaveBeenCalledTimes(1);
    });
});
