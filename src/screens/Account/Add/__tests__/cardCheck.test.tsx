/**
 * Issue 901: Add account → Xaman Tangem card. The app reads the result of the card check in the card data.
 */
import fixtures from '@common/utils/__tests__/fixtures/tangem.cards.json';
import { TangemCard } from '@common/utils/tangemSession';
import { Navigator } from '@common/helpers/navigator';
import BackendService from '@services/BackendService';
import Localize from '@locale';

import AccountAddView from '../AccountAddView';

jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    default: {
        addListener: jest.fn(() => ({ remove: jest.fn() })),
        getNFCStatus: jest.fn(async () => ({ support: true, enabled: true })),
        startSession: jest.fn(async () => undefined),
        stopSession: jest.fn(async () => undefined),
        scanCard: jest.fn(),
        createWallet: jest.fn(),
    },
    EllipticCurve: { Secp256k1: 'secp256k1', Secp256r1: 'secp256r1', Ed25519: 'ed25519' },
}));
jest.mock('@common/utils/tangemSession', () => ({
    isTangemCardNotRead: () => false,
    isTangemWrongCard: () => false,
    startTangemOfflineSession: jest.fn(async () => undefined),
    TangemCard: { scanCard: jest.fn(), createWallet: jest.fn() },
}));
jest.mock('@services/LoggerService', () => ({
    __esModule: true,
    default: { recordError: jest.fn(), createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));
jest.mock('@services/BackendService', () => ({
    __esModule: true,
    default: { isXAppAvailable: jest.fn(() => true), needXApp: jest.fn(), onXApp: jest.fn(() => () => undefined) },
}));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: { push: jest.fn(), pop: jest.fn(), showAlertModal: jest.fn(), showModal: jest.fn() },
}));
jest.mock('@components/General', () => ({
    Button: 'Button',
    Header: 'Header',
    Spacer: 'Spacer',
    LoadingIndicator: 'LoadingIndicator',
    InfoMessage: 'InfoMessage',
}));

const real = fixtures.normalED.android as any;
const card = (result: string | undefined, wallets: any[]) => {
    const { attestation, ...rest } = real;
    return {
        ...rest,
        wallets,
        ...(result === undefined ? {} : { attestation: { ...attestation, cardKeyAttestation: result } }),
    };
};
const scan = async (scanned: any) => {
    jest.mocked(TangemCard.scanCard).mockResolvedValue(scanned);
    const view = new AccountAddView({} as any) as any;
    view.setState = (next: any) => Object.assign(view.state, next);
    view.validateAndImportCard = jest.fn();
    view.createTangemWallet = jest.fn();
    await view.scanTangemCard();
    return view;
};
const alerts = () => jest.mocked(Navigator.showAlertModal).mock.calls.map(([alert]) => alert);
// the alert with its texts and buttons, without the functions of the buttons
const shape = (alert: any) => JSON.stringify(alert, (_key, value) => (typeof value === 'function' ? 'fn' : value));

beforeEach(() => {
    jest.clearAllMocks();
    Localize.setLocale('en');
});

describe('a card with no wallet', () => {
    it('the card check failed: the app stops with the message; no "Brand new card!", no wallet', async () => {
        const view = await scan(card('failed', []));
        expect(alerts()).toHaveLength(1);
        const [alert] = alerts();
        expect(alert).toMatchObject({
            testID: 'tangem-card-check-failed',
            type: 'error',
            title: 'Card check failed',
            text:
                'This card did not pass the card check. Xaman cannot use this card.\n\n' +
                'Contact Xaman Support for help.',
        });
        expect(alert.buttons.map((button) => button.text)).toEqual(['Contact support', 'Close']);
        // no button makes a wallet or goes on with the card
        alert.buttons.forEach((button) => button.onPress?.());
        expect(view.createTangemWallet).not.toHaveBeenCalled();
        expect(TangemCard.createWallet).not.toHaveBeenCalled();
        expect(view.validateAndImportCard).not.toHaveBeenCalled();
        expect(Navigator.push).not.toHaveBeenCalled();
    });

    it.each(['verifiedOffline', 'verified', 'skipped', undefined])(
        'result %p: "Brand new card!" and the wallet on Continue, exactly as before',
        async (result) => {
            const view = await scan(card(result, []));
            const [alert] = alerts();
            expect(alert).toMatchObject({ type: 'success', title: Localize.t('tangemImportMsgs.newTitle') });
            expect(alert.testID).toBeUndefined();
            expect(alert.buttons.map((button) => [button.text, button.type])).toEqual([
                [Localize.t('global.cancel'), 'dismiss'],
                [Localize.t('global.continue'), 'continue'],
            ]);
            alert.buttons[0].onPress!();
            expect(view.createTangemWallet).not.toHaveBeenCalled();
            alert.buttons[1].onPress!();
            expect(view.createTangemWallet).toHaveBeenCalledTimes(1);
            expect(BackendService.needXApp).not.toHaveBeenCalled();
        },
    );

    it('the alert is the same for a passed check and for card data with no result', async () => {
        await scan(card('verifiedOffline', []));
        await scan(card(undefined, []));
        expect(shape(alerts()[0])).toBe(shape(alerts()[1]));
    });
});

describe('a card that has a wallet (import)', () => {
    it('the card check failed: a warning; Cancel is the main button and does nothing', async () => {
        const view = await scan(card('failed', real.wallets));
        expect(alerts()).toHaveLength(1);
        const [alert] = alerts();
        expect(alert).toMatchObject({
            testID: 'tangem-card-check-import-warning',
            type: 'warning',
            title: 'Card check failed',
            text: Localize.t('tangemImportMsgs.checkFailedImportBody'),
        });
        expect(alert.text).toContain('did not pass the card check');
        const buttons = alert.buttons.map((b) => [b.text, b.type, !!b.light, !!b.destructive]);
        expect(buttons).toEqual([
            ['Cancel', 'dismiss', false, false],
            ['Contact support', undefined, true, false],
            ['Continue anyway', undefined, true, true],
        ]);
        expect(alert.buttons[0].onPress).toBeUndefined();
        expect(view.validateAndImportCard).not.toHaveBeenCalled();
        expect(view.createTangemWallet).not.toHaveBeenCalled();
    });

    it('Contact support opens Support and does not import', async () => {
        const view = await scan(card('failed', real.wallets));
        alerts()[0].buttons[1].onPress!();
        await new Promise((resolve) => {
            setImmediate(resolve);
        });
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
        expect(view.validateAndImportCard).not.toHaveBeenCalled();
    });

    it('"Continue anyway" imports the card, as the import question does', async () => {
        const scanned = card('failed', real.wallets);
        const view = await scan(scanned);
        alerts()[0].buttons[2].onPress!();
        expect(view.validateAndImportCard).toHaveBeenCalledTimes(1);
        expect(view.validateAndImportCard).toHaveBeenCalledWith(scanned);
        expect(view.createTangemWallet).not.toHaveBeenCalled();
    });

    it.each(['verifiedOffline', 'verified', 'skipped', undefined])(
        'result %p: the "Import card" question, exactly as before',
        async (result) => {
            const view = await scan(card(result, real.wallets));
            const [alert] = alerts();
            expect(alert).toMatchObject({ type: 'warning', title: Localize.t('tangemImportMsgs.existingTitle') });
            expect(alert.testID).toBeUndefined();
            expect(alert.buttons.map((button) => [button.text, button.type, button.light])).toEqual([
                [Localize.t('global.cancel'), 'dismiss', true],
                [Localize.t('tangemImportMsgs.existingButtonSupport'), undefined, true],
                [Localize.t('tangemImportMsgs.existingButtonContinue'), 'continue', false],
            ]);
            alert.buttons[2].onPress!();
            expect(view.validateAndImportCard).toHaveBeenCalledTimes(1);
            expect(BackendService.needXApp).not.toHaveBeenCalled();
        },
    );

    it('the question is the same for a passed check and for card data with no result', async () => {
        await scan(card('verifiedOffline', real.wallets));
        await scan(card(undefined, real.wallets));
        expect(shape(alerts()[0])).toBe(shape(alerts()[1]));
    });
});
