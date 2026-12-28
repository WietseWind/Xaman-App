/**
 * Issue 884: the signature of the own key variant. The transaction goes to the signing overlay of the app (the
 * overlay is a stand-in here: it signs with a test key, as the real one does after the passcode), and what comes
 * back is read again before it is given to the flow.
 */
import { binary, derive, sign as signWithKey, XrplDefinitions } from 'xrpl-accountlib';
import RNTangemSdk from 'tangem-sdk-react-native';
import NetworkService from '@services/NetworkService';
import { AccessLevels, AccountTypes } from '@store/types';
import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import { nativeBackupDependencies } from '../native';

jest.mock('@common/helpers/navigator', () => ({
    Navigator: {
        showAlertModal: jest.fn(async () => 'alert'),
        showOverlay: jest.fn(),
        dismissOverlay: jest.fn(async () => true),
    },
}));
jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    EllipticCurve: { Secp256k1: 'secp256k1', Ed25519: 'ed25519' },
    default: {
        startSession: jest.fn(async () => undefined),
        stopSession: jest.fn(async () => undefined),
        scanCard: jest.fn(),
        createWallet: jest.fn(),
        sign: jest.fn(),
    },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: {
        getNetwork: () => ({ id: 'network', key: 'XAHAUTESTNET', networkId: 21338 }),
        getNetworkId: () => 21338,
        getNativeAsset: () => 'XAH',
        getRawNetworkDefinitions: jest.fn(() => ({})),
        getNetworkDefinitions: jest.fn(),
        hasRejectedDefinitions: jest.fn(() => false),
        whenLedgerFresh: jest.fn(async () => undefined),
        send: jest.fn(),
    },
}));
jest.mock('@services/LedgerService', () => ({
    __esModule: true,
    default: {
        getAccountInfo: jest.fn(),
        getLedgerStatus: jest.fn(() => ({ Fee: 12, LastLedger: 1000 })),
        getAccountSequence: jest.fn(),
        submitTransaction: jest.fn(),
        getTransaction: jest.fn(),
    },
}));
jest.mock('@store/repositories', () => ({
    AccountRepository: {
        updateDetails: jest.fn(),
        getAccounts: jest.fn(() => []),
        safeWrite: jest.fn(),
        emit: jest.fn(),
    },
    CoreRepository: { getSettings: jest.fn(() => ({})) },
}));
jest.mock('@store/models', () => ({ AccountModel: class Account {} }));

const owner = derive.passphrase('Xaman own key back-up public unit test fixture, never fund');
const other = derive.passphrase('Xaman own key back-up public unit test fixture, another key');
const definitions = new XrplDefinitions(binary.DEFAULT_DEFINITIONS);
const source: any = {
    isValid: () => true,
    address: owner.address,
    publicKey: owner.keypair.publicKey,
    type: AccountTypes.Regular,
    accessLevel: AccessLevels.Full,
};
const tx = {
    TransactionType: 'SetRegularKey' as const,
    Account: owner.address as string,
    RegularKey: 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb',
    Fee: '12',
    Sequence: 10,
    LastLedgerSequence: 1150,
    NetworkID: 21338,
};
// the signing overlay of the app: what it does with the transaction it gets
let overlay: (props: any) => void;
const signedBy = (key: typeof owner, json: Record<string, any>) => {
    const signed = signWithKey(json, key, definitions) as any;
    return { ...signed, signerPubKey: key.keypair.publicKey, signMethod: 'PIN' };
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NetworkService.getNetworkDefinitions).mockReturnValue(definitions);
    jest.mocked(NetworkService.hasRejectedDefinitions).mockReturnValue(false);
    overlay = (props) => props.onSign(signedBy(owner, props.transaction.JsonForSigning));
    jest.mocked(Navigator.showOverlay).mockImplementation((async (_name: string, props: any) => overlay(props)) as any);
});

describe('own key back-up adapter', () => {
    it('is valid only for a full access account that is not a card', () => {
        expect(nativeBackupDependencies(source, () => true, true).valid()).toBe(true);
        const cardAccount = { ...source, type: AccountTypes.Tangem };
        expect(nativeBackupDependencies(cardAccount, () => true, true).valid()).toBe(false);
        expect(
            nativeBackupDependencies({ ...source, accessLevel: AccessLevels.Readonly }, () => true, true).valid(),
        ).toBe(false);
        expect(nativeBackupDependencies(source, () => false, true).valid()).toBe(false);
        // and the two card flow still refuses an account that is not a card
        expect(nativeBackupDependencies(source, () => true).valid()).toBe(false);
    });

    it('signs in the signing overlay of the app, for the account, and gives the review transaction', async () => {
        // what the overlay got to sign, at the moment it got it
        let shown: any;
        overlay = (props) => {
            shown = { ...props.transaction.JsonForSigning };
            props.onSign(signedBy(owner, shown));
        };
        const given = { ...tx };
        const signed = await nativeBackupDependencies(source, () => true, true).sign({} as any, given);
        // the transaction of the flow is not changed by the signing
        expect(given).toEqual(tx);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        const [name, props] = jest.mocked(Navigator.showOverlay).mock.calls[0] as any[];
        expect(name).toBe(AppScreens.Overlay.Vault);
        expect(props.account).toBe(source);
        expect(props.multiSign).toBe(false);
        // only the own key: the signing overlay does not offer the back-up card of the account
        expect(props.ownKeyOnly).toBe(true);
        expect(shown).toEqual(tx);
        const { SigningPubKey, TxnSignature, ...fields } = binary.decode(signed.signedTransaction, definitions);
        expect(fields).toEqual(tx);
        expect(SigningPubKey).toBe(owner.keypair.publicKey);
        expect(TxnSignature).toEqual(expect.any(String));
        expect(signed.id).toMatch(/^[A-F0-9]{64}$/);
        // no card operation
        expect(RNTangemSdk.startSession).not.toHaveBeenCalled();
        expect(RNTangemSdk.sign).not.toHaveBeenCalled();
    });

    it('the user closed the signing overlay: "dismissed", not an error text', async () => {
        overlay = (props) => props.onDismissed();
        await expect(nativeBackupDependencies(source, () => true, true).sign({} as any, tx)).rejects.toMatchObject({
            code: 'dismissed',
        });
    });

    it('refuses a result that is not the transaction of the review', async () => {
        overlay = (props) =>
            props.onSign(signedBy(owner, { ...props.transaction.JsonForSigning, RegularKey: other.address }));
        await expect(nativeBackupDependencies(source, () => true, true).sign({} as any, tx)).rejects.toMatchObject({
            code: 'failed',
        });
        overlay = (props) => props.onSign(signedBy(owner, { ...props.transaction.JsonForSigning, Flags: 1 }));
        await expect(nativeBackupDependencies(source, () => true, true).sign({} as any, tx)).rejects.toMatchObject({
            code: 'failed',
        });
    });

    it('refuses a result that another key signed', async () => {
        overlay = (props) => props.onSign(signedBy(other, props.transaction.JsonForSigning));
        await expect(nativeBackupDependencies(source, () => true, true).sign({} as any, tx)).rejects.toMatchObject({
            code: 'failed',
        });
    });

    it('signs nothing on a node whose definitions were refused', async () => {
        jest.mocked(NetworkService.hasRejectedDefinitions).mockReturnValue(true);
        const deps = nativeBackupDependencies(source, () => true, true);
        expect(deps.blocked?.()).toBe('nodeDefinitions');
        await expect(deps.sign({} as any, tx)).rejects.toMatchObject({ code: 'nodeDefinitions' });
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('signs nothing when the account or the screen is not valid any more', async () => {
        await expect(nativeBackupDependencies(source, () => false, true).sign({} as any, tx)).rejects.toMatchObject({
            code: 'contextChanged',
        });
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('abort closes the signing overlay and ends the wait; a late signature is not used', async () => {
        let late: () => void = () => undefined;
        overlay = (props) => {
            late = () => props.onSign(signedBy(owner, props.transaction.JsonForSigning));
        };
        const deps = nativeBackupDependencies(source, () => true, true);
        const signing = deps.sign({} as any, tx);
        const outcome = expect(signing).rejects.toMatchObject({ code: 'contextChanged' });
        await new Promise((resolve) => {
            setTimeout(resolve, 20);
        });
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        deps.abort?.();
        await outcome;
        expect(Navigator.dismissOverlay).toHaveBeenCalledWith(AppScreens.Overlay.Vault);
        late();
        // nothing waits: a second abort does nothing
        deps.abort?.();
        expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
    });

    it('the scan of the card is the same card operation as in the two card flow', async () => {
        const deps = nativeBackupDependencies(source, () => true, true);
        await deps.start();
        expect(RNTangemSdk.startSession).toHaveBeenCalledWith(expect.objectContaining({ attestationMode: 'offline' }));
        jest.mocked(RNTangemSdk.scanCard).mockResolvedValue({ cardId: 'CARD' } as any);
        expect(await deps.scan()).toEqual({ cardId: 'CARD' });
    });
});
