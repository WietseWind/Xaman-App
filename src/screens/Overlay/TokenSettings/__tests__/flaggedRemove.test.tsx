/**
 * The token sheet, "Remove" for a token with a balance of a flagged issuer (issue 894).
 *
 *   the button        active for a balance only with the confirmed flag; not flagged, not known, an error, a
 *                     lower level, an own freeze, the issuing side, an MPToken, a liquidity pool token: as before
 *   path back         the facts of the ledger, one warning, Continue -> the Payment of the full balance (the text
 *                     of the ledger) to the issuer -> then the TrustSet of Remove with no new tap
 *   cancel            nothing is made
 *   step 1 fails      no step 2; the explanation when the ledger refused it for the issuer
 *   no path back      the explanation, with and without the Token Trasher xApp
 *   a locked amount   the explanation; nothing starts
 */
import { Navigator } from '@common/helpers/navigator';
import { Prompt, Toast } from '@common/helpers/interface';
import { Payload } from '@common/libs/payload';
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
import BackendService from '@services/BackendService';
import { Alert } from 'react-native';

import TokenSettingsOverlay from '../TokenSettingsOverlay';

jest.mock('react-native', () => {
    const start = (callback?: () => void) => callback && callback();
    return {
        View: 'View',
        Text: 'Text',
        Platform: { OS: 'android', select: (options: any) => options.android ?? options.default },
        Alert: { alert: jest.fn() },
        InteractionManager: { runAfterInteractions: (task: () => void) => task() },
        Animated: {
            View: 'AnimatedView',
            Value: class {
                interpolate() {
                    return 'value';
                }
            },
            timing: () => ({ start }),
            parallel: () => ({ start }),
        },
    };
});
jest.mock('react-native-navigation', () => ({
    OptionsModalPresentationStyle: { fullScreen: 'fullScreen', overCurrentContext: 'overCurrentContext' },
    OptionsModalTransitionStyle: { coverVertical: 'coverVertical' },
}));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({ AnimatedAndroidPaneCard: 'PaneCard' }));
jest.mock('@components/General', () => ({
    AmountText: 'AmountText',
    Button: 'Button',
    Icon: 'Icon',
    InfoMessage: 'InfoMessage',
    RaisedButton: 'RaisedButton',
    Spacer: 'Spacer',
    TouchableDebounce: 'TouchableDebounce',
}));
jest.mock('@components/Modules/TokenElement', () => ({ TokenAvatar: 'TokenAvatar' }));
jest.mock('@store/repositories', () => ({ TrustLineRepository: { update: jest.fn() } }));
jest.mock('@common/libs/payload', () => ({
    Payload: { build: jest.fn((json) => ({ payloadOf: json })) },
    XAppOrigin: { TOKEN_REMOVE: 'TOKEN_REMOVE' },
}));
jest.mock('@common/libs/ledger/transactions', () => ({
    TrustSet: jest.fn((json) => ({ JsonForSigning: json })),
    MPTokenAuthorize: jest.fn(),
    Payment: jest.fn(),
}));
jest.mock('@common/helpers/interface', () => ({ Prompt: jest.fn(), Toast: jest.fn() }));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: {
        showAlertModal: jest.fn(),
        showModal: jest.fn(),
        dismissOverlay: jest.fn(() => Promise.resolve()),
        push: jest.fn(),
    },
}));
jest.mock('@common/helpers/clipboard', () => ({ Clipboard: { setString: jest.fn() } }));
jest.mock('@common/helpers/sideSafeArea', () => ({
    SideSafeAreaFill: 'SideSafeAreaFill', OverlayEndFill: 'OverlayEndFill',
}));
jest.mock('@common/constants', () => ({
    AppScreens: {
        Overlay: { TokenSettings: 'TokenSettings', Alert: 'Alert' },
        Modal: { ReviewTransaction: 'ReviewTransaction', XAppBrowser: 'XAppBrowser' },
        Transaction: { Payment: 'Payment', Exchange: 'Exchange' },
        Account: { Edit: { Settings: 'AccountSettings' } },
    },
    AppConfig: { xappIdentifiers: { tokentrasher: 'the.trasher' } },
}));
jest.mock('@services/LedgerService', () => ({
    __esModule: true,
    default: {
        getFilteredAccountLine: jest.fn(),
        getFilteredAccountLineState: jest.fn(),
        getAccountTransferRate: jest.fn(() => Promise.resolve(0)),
        getAccountInfo: jest.fn(),
        getGatewayBalances: jest.fn(),
        getFilteredAccountLines: jest.fn(),
    },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: {
        hasSwap: () => false,
        send: jest.fn(),
        getNetwork: jest.fn(),
        getNativeAsset: () => 'XAH',
        getNetworkReserve: () => ({ BaseReserve: 1, OwnerReserve: 0.2 }),
    },
}));
jest.mock('@services/BackendService', () => ({
    __esModule: true,
    default: {
        action: jest.fn(),
        getAccountAdvisory: jest.fn(),
        isXAppAvailable: jest.fn(),
        needXApp: jest.fn(),
        onXApp: jest.fn(),
    },
}));
jest.mock('@locale', () => ({
    __esModule: true,
    default: {
        t: (key: string, values?: any) => (values ? `${key} ${JSON.stringify(values)}` : key),
        formatNumber: (value: string) => `fmt(${value})`,
    },
}));
jest.mock('@theme', () => ({ AppStyles: {} }));
jest.mock('../styles', () => ({ __esModule: true, default: {} }));

/* Helpers ==================================================================== */
const ACCOUNT = 'rTheAccountOfTheSheet';
const ISSUER = 'rTheIssuerOfTheToken';

const tfSetNoRipple = 0x00020000;
const tfClearFreeze = 0x00200000;

const ledgerLine = (values: object = {}) => ({
    account: ISSUER,
    currency: 'SCM',
    balance: '250',
    limit: '1000',
    limit_peer: '0',
    no_ripple: true,
    no_ripple_peer: false,
    quality_in: 0,
    quality_out: 0,
    authorized: false,
    peer_authorized: false,
    freeze: false,
    freeze_peer: false,
    deep_freeze: false,
    deep_freeze_peer: false,
    ...values,
});

const tokenRow = (values: object = {}) => ({
    id: 'row',
    balance: '250',
    limit: '1000',
    limit_peer: '0',
    freeze: false,
    freeze_peer: false,
    favorite: false,
    obligation: false,
    currency: { issuer: ISSUER, currencyCode: 'SCM', xappIdentifier: undefined },
    isMPToken: () => false,
    isLiquidityPoolToken: () => false,
    isIssuerSide: () => false,
    getConfigurationWarning: (): undefined => undefined,
    getFormattedCurrency: () => 'SCM',
    getFormattedIssuer: () => 'Issuer',
    ...values,
});

const findAll = (node: any, match: (element: any) => boolean): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, match));
    return [...(match(node) ? [node] : []), ...findAll(node.props?.children, match)];
};
const removeButton = (sheet: any) =>
    findAll(sheet.render(), (element) => element.props?.testID === 'line-remove-button')[0];

const flush = async () => {
    for (let i = 0; i < 40; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

const setLine = (line: object | 'none' | 'unknown') => {
    const state = typeof line === 'string' ? { state: line } : { state: 'line', line };
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(typeof line === 'string' ? undefined : line);
    (LedgerService.getFilteredAccountLineState as jest.Mock).mockResolvedValue(state);
};

type Options = {
    token?: object;
    line?: object;
    props?: object;
    advisory?: any;
    deposit?: any;
    trasher?: boolean;
};

const openSheet = async (options: Options = {}) => {
    setLine(ledgerLine(options.line));
    const advisory = 'advisory' in options ? options.advisory : { danger: 'CONFIRMED' };
    if (advisory instanceof Error) {
        (BackendService.getAccountAdvisory as jest.Mock).mockRejectedValue(advisory);
    } else {
        (BackendService.getAccountAdvisory as jest.Mock).mockResolvedValue(advisory);
    }
    (BackendService.isXAppAvailable as jest.Mock).mockReturnValue(!!options.trasher);
    (BackendService.onXApp as jest.Mock).mockReturnValue(jest.fn());
    (NetworkService.send as jest.Mock).mockResolvedValue(
        'deposit' in options ? options.deposit : { deposit_authorized: true },
    );

    const sheet: any = new TokenSettingsOverlay({
        account: { address: ACCOUNT, flags: {} },
        token: tokenRow(options.token),
        ...options.props,
    } as any);
    sheet.setState = (change: any, done?: () => void) => {
        sheet.state = { ...sheet.state, ...(typeof change === 'function' ? change(sheet.state) : change) };
        if (done) done();
    };
    sheet.componentDidMount();
    await flush();
    return sheet;
};

const lastAlert = () => (Navigator.showAlertModal as jest.Mock).mock.calls.at(-1)?.[0];
const button = (dialog: any, testID: string) => dialog.buttons.find((b: any) => b.testID === testID);
const builds = () => (Payload.build as jest.Mock).mock.calls.map((call) => call[0]);
const lastModal = () => (Navigator.showModal as jest.Mock).mock.calls.at(-1);
const press = async (sheet: any) => {
    removeButton(sheet).props.onPress();
    await flush();
};

/** Remove -> the warning -> Continue: the review of step 1 is open. */
const toStepOne = async (options: Options = {}) => {
    const sheet = await openSheet(options);
    await press(sheet);
    await button(lastAlert(), 'token-remove-flagged-continue-button').onPress();
    await flush();
    return sheet;
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(undefined);
});

/* The button ==================================================================== */
describe('"Remove" for a line with a balance', () => {
    it('a flagged issuer: active', async () => {
        const sheet = await openSheet();
        expect(BackendService.getAccountAdvisory).toHaveBeenCalledWith(ISSUER);
        expect(removeButton(sheet).props.isDisabled).toBe(false);
    });

    it.each([
        ['not flagged', { danger: 'UNKNOWN' }],
        ['a lower level', { danger: 'HIGH_PROBABILITY' }],
        ['a probable level', { danger: 'PROBABLE' }],
        ['an error answer', { danger: 'ERROR' }],
        ['an empty answer', {}],
        ['no answer', undefined],
        ['a failed request', new Error('no connection')],
    ])('%s: not active, as before', async (_name, advisory) => {
        const sheet = await openSheet({ advisory });
        expect(removeButton(sheet).props.isDisabled).toBe(true);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
    });

    it('the sheet does not wait for the flag: the line is there first, Remove comes with the answer', async () => {
        let answer: (value: any) => void = () => {};
        setLine(ledgerLine());
        (BackendService.getAccountAdvisory as jest.Mock).mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            }),
        );
        const sheet: any = new TokenSettingsOverlay({
            account: { address: ACCOUNT, flags: {} }, token: tokenRow(),
        } as any);
        sheet.setState = (change: any, done?: () => void) => {
            sheet.state = { ...sheet.state, ...change };
            if (done) done();
        };
        sheet.componentDidMount();
        await flush();
        expect(sheet.state.latestLine).toBeDefined();
        expect(removeButton(sheet).props.isDisabled).toBe(true);

        answer({ danger: 'CONFIRMED' });
        await flush();
        expect(removeButton(sheet).props.isDisabled).toBe(false);
    });

    it.each([
        ['an own freeze', { line: { freeze: true } }],
        ['the issuing side', { line: { balance: '-250', limit: '0', limit_peer: '1000' } }],
    ])('flagged, %s: not active', async (_name, options) => {
        const sheet = await openSheet(options);
        expect(removeButton(sheet).props.isDisabled).toBe(true);
    });

    it.each([
        ['an MPToken', { isMPToken: () => true }],
        ['a liquidity pool token', { isLiquidityPoolToken: () => true }],
        ['an issued total', { obligation: true }],
        ['the issuing side of a line', { isIssuerSide: () => true }],
    ])('%s: the flag is not asked, Remove as before', async (_name, token) => {
        const sheet = await openSheet({ token });
        expect(BackendService.getAccountAdvisory).not.toHaveBeenCalled();
        expect(sheet.canRemoveFlagged()).toBe(false);
    });

    it('a row that is only shown: the flag is not asked', async () => {
        const sheet = await openSheet({ props: { displayOnly: true } });
        expect(BackendService.getAccountAdvisory).not.toHaveBeenCalled();
        expect(sheet.canRemoveFlagged()).toBe(false);
    });

    it('flagged without a balance: the Remove of before (one TrustSet), no warning', async () => {
        const sheet = await openSheet({ token: { balance: '0' }, line: { balance: '0' } });
        await press(sheet);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(builds()).toEqual([
            {
                TransactionType: 'TrustSet',
                Account: ACCOUNT,
                LimitAmount: { currency: 'SCM', issuer: ISSUER, value: 0 },
                Flags: tfSetNoRipple | tfClearFreeze,
            },
        ]);
        expect(lastModal()[1].payload.tokenRemoval).toBe('remove');
    });

    it('flagged with a small rest: the alert of a small rest of before, not the new warning', async () => {
        const sheet = await openSheet({ token: { balance: '0.00003' }, line: { balance: '0.00003' } });
        await press(sheet);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect((Prompt as jest.Mock).mock.calls.at(-1)[1]).toContain('asset.trustLineDustRemoveWarning');
        expect(Payload.build).not.toHaveBeenCalled();
    });
});

/* Path back ==================================================================== */
describe('the tokens can go back', () => {
    it('the facts come from the validated ledger; one warning with the amount; nothing is made yet', async () => {
        const sheet = await openSheet();
        await press(sheet);

        expect(NetworkService.send).toHaveBeenCalledWith({
            command: 'deposit_authorized',
            source_account: ACCOUNT,
            destination_account: ISSUER,
            ledger_index: 'validated',
        });
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        const dialog = lastAlert();
        expect(dialog.testID).toBe('token-remove-flagged-alert');
        expect(dialog.type).toBe('warning');
        expect(dialog.text).toBe('asset.removeFlaggedWarning {"amount":"fmt(250)","currency":"SCM"}');
        // the button that destroys is the marked one; Cancel is the solid, safe one
        expect(dialog.buttons.map((b: any) => [b.text, !!b.light, !!b.destructive, b.type])).toEqual([
            ['global.continue', true, true, 'continue'],
            ['global.cancel', false, false, 'dismiss'],
        ]);
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(sheet.state.isRemoving).toBe(false);
    });

    it('Cancel: nothing is made, the sheet is as it was', async () => {
        const sheet = await openSheet();
        await press(sheet);
        const cancel = button(lastAlert(), 'token-remove-flagged-cancel-button');
        expect(cancel.onPress).toBeUndefined();
        await flush();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(removeButton(sheet).props.isDisabled).toBe(false);
        expect(sheet.state.isRemoving).toBe(false);
    });

    it('Continue: step 1 is the Payment of the full balance to the issuer, marked for the review', async () => {
        const sheet = await toStepOne();
        expect(builds()).toEqual([
            {
                TransactionType: 'Payment',
                Account: ACCOUNT,
                Destination: ISSUER,
                DestinationTag: 0,
                Amount: { currency: 'SCM', issuer: ISSUER, value: '250' },
            },
        ]);
        const [screen, props] = lastModal();
        expect(screen).toBe('ReviewTransaction');
        expect(props.payload.tokenRemoval).toBe('return');
        expect(props.onResolve).toBe(sheet.onFlaggedReturnResolve);
        expect(props.onClose).toBe(sheet.onReviewScreenClose);
        expect(sheet.state.isRemoving).toBe(true);
    });

    it.each([
        ['1234567.890123456'],
        ['0.0001234567890123456'],
        ['9999999999999999'],
        ['1234567890123456e-18'],
    ])('a balance of 16 digits (%s) goes back exactly, as a decimal text', async (balance) => {
        await toStepOne({ token: { balance }, line: { balance } });
        const { value } = builds()[0].Amount;
        expect(typeof value).toBe('string');
        expect(value).not.toMatch(/e/i);
        // each digit of the ledger value, no rounding
        const digits = (text: string) => text.replace(/e.*$/i, '').replace(/[^1-9]/g, '');
        expect(digits(value)).toBe(digits(balance));
        expect(Number(value)).toBe(Number(balance));
    });

    it('after step 1 the line is empty: step 2 starts with no new tap, the TrustSet of Remove', async () => {
        const sheet = await toStepOne();
        const empty = ledgerLine({ balance: '0' });
        setLine(empty);

        await sheet.onFlaggedReturnResolve({ TransactionResult: { success: true, code: 'tesSUCCESS' } });
        await flush();

        expect(builds()).toHaveLength(2);
        expect(builds()[1]).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'SCM', issuer: ISSUER, value: 0 },
            Flags: tfSetNoRipple | tfClearFreeze,
        });
        const [screen, props] = lastModal();
        expect(screen).toBe('ReviewTransaction');
        expect(props.payload.tokenRemoval).toBe('removeAfterReturn');
        expect(props.onResolve).toBe(sheet.onRemoveLineResolve);
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);
        expect(Alert.alert).not.toHaveBeenCalled();

        // step 2 done: the message of before, and the sheet closes
        sheet.onRemoveLineResolve({ TransactionResult: { success: true } });
        await flush();
        expect(Toast).toHaveBeenCalledWith('asset.successRemoved');
        expect(Navigator.dismissOverlay).toHaveBeenCalledWith('TokenSettings');
    });

    it('the user closes the review of step 2: the balance is empty and the normal Remove works', async () => {
        const sheet = await toStepOne();
        setLine(ledgerLine({ balance: '0' }));
        await sheet.onFlaggedReturnResolve({ TransactionResult: { success: true } });
        await flush();

        sheet.onReviewScreenClose();
        await flush();
        expect(sheet.state).toMatchObject({ isRemoving: false, isReviewScreenVisible: false, canRemove: true });
        expect(removeButton(sheet).props.isDisabled).toBe(false);

        await press(sheet);
        expect(builds()).toHaveLength(3);
        expect(builds()[2].TransactionType).toBe('TrustSet');
        // a Remove of its own now, not "step 2 of 2"
        expect(lastModal()[1].payload.tokenRemoval).toBe('remove');
    });

    it('the user closes the review of step 1: nothing sent, the sheet is back', async () => {
        const sheet = await toStepOne();
        sheet.onReviewScreenClose();
        await flush();
        expect(sheet.state).toMatchObject({ isRemoving: false, isReviewScreenVisible: false });
        expect(builds()).toHaveLength(1);
        expect(removeButton(sheet).props.isDisabled).toBe(false);
    });

    it('the ledger removed the line with the payment: done, no step 2', async () => {
        const sheet = await toStepOne();
        setLine('none');
        await sheet.onFlaggedReturnResolve({ TransactionResult: { success: true } });
        await flush();
        expect(builds()).toHaveLength(1);
        expect(Toast).toHaveBeenCalledWith('asset.successRemoved');
        expect(Navigator.dismissOverlay).toHaveBeenCalledWith('TokenSettings');
    });

    it('a small rest stays after step 1: the path of a small rest of before', async () => {
        const sheet = await toStepOne();
        setLine(ledgerLine({ balance: '0.00002' }));
        await sheet.onFlaggedReturnResolve({ TransactionResult: { success: true } });
        await flush();
        expect(builds()).toHaveLength(1);
        expect((Prompt as jest.Mock).mock.calls.at(-1)[1]).toContain('asset.trustLineDustRemoveWarning');
        expect(sheet.state.isReviewScreenVisible).toBe(false);
    });

    it('a new balance came after step 1: the warning once more with the new amount, then no more', async () => {
        const sheet = await toStepOne();
        setLine(ledgerLine({ balance: '7' }));
        await sheet.onFlaggedReturnResolve({ TransactionResult: { success: true } });
        await flush();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect(lastAlert().text).toContain('"amount":"fmt(7)"');
        expect(builds()).toHaveLength(1);

        await button(lastAlert(), 'token-remove-flagged-continue-button').onPress();
        await flush();
        expect(builds()[1].Amount.value).toBe('7');

        // again a balance: no third round, the plain message
        setLine(ledgerLine({ balance: '3' }));
        await sheet.onFlaggedReturnResolve({ TransactionResult: { success: true } });
        await flush();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect((Alert.alert as jest.Mock).mock.calls.at(-1)[1]).toContain('asset.removeFlaggedReturnFailed');
        expect(builds()).toHaveLength(2);
        expect(sheet.state.isRemoving).toBe(false);
    });

    it('the balance changed between the warning and Continue: the warning again, with the amount of now', async () => {
        const sheet = await openSheet();
        await press(sheet);
        setLine(ledgerLine({ balance: '300' }));
        await button(lastAlert(), 'token-remove-flagged-continue-button').onPress();
        await flush();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect(lastAlert().text).toContain('"amount":"fmt(300)"');
    });

    it('a second tap while the facts are read does nothing more', async () => {
        const sheet = await openSheet();
        removeButton(sheet).props.onPress();
        removeButton(sheet).props.onPress();
        await flush();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(1);

        const proceed = button(lastAlert(), 'token-remove-flagged-continue-button').onPress;
        proceed();
        proceed();
        await flush();
        expect(builds()).toHaveLength(1);
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
    });
});

/* Step 1 fails ==================================================================== */
describe('step 1 fails', () => {
    it('not validated / another failure: plain words, no step 2, the sheet is back', async () => {
        const sheet = await toStepOne();
        await sheet.onFlaggedReturnResolve({ TransactionResult: { success: false, code: undefined } });
        await flush();
        expect(builds()).toHaveLength(1);
        expect((Alert.alert as jest.Mock).mock.calls.at(-1)).toEqual([
            'global.error',
            'asset.removeFlaggedReturnFailed {"currency":"SCM"}',
        ]);
        expect(sheet.state).toMatchObject({ isRemoving: false, isReviewScreenVisible: false });
        expect(removeButton(sheet).props.isDisabled).toBe(false);
    });

    it.each([['tecNO_PERMISSION'], ['tecHOOK_REJECTED'], ['tecPATH_DRY']])(
        'the ledger refused it for the issuer (%s): the explanation, no step 2',
        async (code) => {
            const sheet = await toStepOne();
            await sheet.onFlaggedReturnResolve({ TransactionResult: { success: false, code } });
            await flush();
            expect(builds()).toHaveLength(1);
            const dialog = lastAlert();
            expect(dialog.testID).toBe('token-remove-flagged-blocked-alert');
            expect(dialog.text).toBe('asset.removeFlaggedReturnRefused {"currency":"SCM"}');
            expect(dialog.buttons.map((b: any) => b.text)).toEqual(['global.close']);
        },
    );

    it('no answer of the node after step 1: the connection message, no step 2', async () => {
        const sheet = await toStepOne();
        setLine('unknown');
        await sheet.onFlaggedReturnResolve({ TransactionResult: { success: true } });
        await flush();
        expect(builds()).toHaveLength(1);
        expect((Alert.alert as jest.Mock).mock.calls.at(-1)[1]).toBe(
            'global.unableToConnectToXRPLNodePleaseCheckYourConnection',
        );
        expect(sheet.state.isRemoving).toBe(false);
    });
});

/* No path back ==================================================================== */
describe('the tokens cannot go back', () => {
    it('deposit authorisation, no xApp on this network: the explanation and Close; no word about an xApp', async () => {
        jest.useFakeTimers();
        const sheet = await openSheet({ deposit: { deposit_authorized: false } });
        removeButton(sheet).props.onPress();
        await flush();
        // the app waits a short time for the answer about the xApp, then goes on without it
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        jest.advanceTimersByTime(TokenSettingsOverlay.XAPP_CHECK_MS + 1);
        await flush();

        const dialog = lastAlert();
        expect(dialog.testID).toBe('token-remove-flagged-blocked-alert');
        expect(dialog.text).toBe('asset.removeFlaggedIssuerRestriction {"currency":"SCM"}');
        expect(dialog.buttons.map((b: any) => [b.text, b.type])).toEqual([['global.close', 'dismiss']]);
        expect(BackendService.needXApp).toHaveBeenCalledWith('the.trasher');
        expect(Payload.build).not.toHaveBeenCalled();
        expect(sheet.state.isRemoving).toBe(false);
    });

    it('deposit authorisation, the xApp is there: one line about it and a button that opens it', async () => {
        const sheet = await openSheet({ deposit: { deposit_authorized: false }, trasher: true });
        await press(sheet);

        const dialog = lastAlert();
        expect(dialog.text).toBe(
            'asset.removeFlaggedIssuerRestriction {"currency":"SCM"}\n\nasset.trustlineDustNoDepositAuthTrasherXapp',
        );
        expect(dialog.buttons.map((b: any) => b.text)).toEqual(['global.cancel', 'global.openXApp']);
        expect(Payload.build).not.toHaveBeenCalled();

        button(dialog, 'token-remove-flagged-xapp-button').onPress();
        await flush();
        expect(Navigator.showModal).toHaveBeenCalledWith(
            'XAppBrowser',
            expect.objectContaining({
                identifier: 'the.trasher',
                origin: 'TOKEN_REMOVE',
                originData: { token: 'SCM', issuer: ISSUER },
            }),
            expect.anything(),
        );
    });

    it('the answer about the xApp comes while the app waits: the button is there', async () => {
        jest.useFakeTimers();
        const sheet = await openSheet({ deposit: { deposit_authorized: false } });
        let listener: () => void = () => {};
        (BackendService.onXApp as jest.Mock).mockImplementation((given: () => void) => {
            listener = given;
            return jest.fn();
        });
        removeButton(sheet).props.onPress();
        await flush();
        (BackendService.isXAppAvailable as jest.Mock).mockReturnValue(true);
        listener();
        await flush();
        expect(lastAlert().buttons.map((b: any) => b.text)).toEqual(['global.cancel', 'global.openXApp']);
    });

    it('an escrow locks a part of the balance: the explanation, nothing starts', async () => {
        const sheet = await openSheet({ line: { balance: '250', locked_balance: '100' }, trasher: true });
        await press(sheet);
        const dialog = lastAlert();
        expect(dialog.text).toBe('asset.removeFlaggedLocked {"currency":"SCM"}');
        expect(dialog.buttons.map((b: any) => b.text)).toEqual(['global.close']);
        expect(Payload.build).not.toHaveBeenCalled();
    });

    it.each([
        ['no answer about the deposit', { deposit: undefined }],
        ['an error answer about the deposit', { deposit: { error: 'noNetwork' } }],
    ])('%s: the connection message, nothing starts', async (_name, options) => {
        const sheet = await openSheet(options);
        await press(sheet);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect((Alert.alert as jest.Mock).mock.calls.at(-1)[1]).toBe(
            'global.unableToConnectToXRPLNodePleaseCheckYourConnection',
        );
        expect(Payload.build).not.toHaveBeenCalled();
        expect(sheet.state.isRemoving).toBe(false);
    });

    it('no answer about the line at the tap: the connection message, nothing starts', async () => {
        const sheet = await openSheet();
        setLine('unknown');
        await press(sheet);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Alert.alert).toHaveBeenCalledTimes(1);
        expect(Payload.build).not.toHaveBeenCalled();
    });

    it('the account froze the line after the sheet opened: nothing starts, Remove is not active', async () => {
        const sheet = await openSheet();
        setLine(ledgerLine({ freeze: true }));
        await press(sheet);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(removeButton(sheet).props.isDisabled).toBe(true);
        expect(sheet.state.canUnfreeze).toBe(true);
    });
});
