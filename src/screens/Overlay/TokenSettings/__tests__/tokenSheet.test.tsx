/**
 * The token sheet as a component (issue 718): the configuration warning with its "Fix", "Remove" and "Exchange",
 * for a holder and for the issuing side of a line. Before this test only end-to-end feature 21 covered them.
 *
 *   warning + Fix    a holder line with rippling on: the warning, then the dialog, then "Fix" makes the TrustSet
 *                    (limit 1,000,000,000, tfSetNoRipple) into the review screen. The issuing side: no warning
 *   Remove           a line without a balance: one TrustSet (limit 0) from the line as the ledger has it, with
 *                    QualityIn / QualityOut 0 when the own side has quality values
 *   dust             a dust balance goes back to the issuer first: the amount is what the account can spend,
 *                    without the amount that an escrow locks
 *   Exchange         a holder: the exchange screen; the issuing side: the button is not active
 *   issuer (725)     the issuing side with No Ripple on its side: its own warning, a dialog from the line of the
 *                    ledger, and the Fix TrustSet (only tfClearNoRipple, the own limit as it is); the warning of
 *                    the issued total without DefaultRipple, and the text from 100 holders
 */
import { Navigator } from '@common/helpers/navigator';
import { Prompt } from '@common/helpers/interface';
import { Payload } from '@common/libs/payload';
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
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
    XAppOrigin: {},
}));
// the real TrustSet is in the test of the rules (trustLineSide.test.ts): here its JSON goes through as it is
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
jest.mock('@common/helpers/sideSafeArea', () => ({ SideSafeAreaFill: 'SideSafeAreaFill' }));
jest.mock('@common/constants', () => ({
    AppScreens: {
        Overlay: { TokenSettings: 'TokenSettings', Alert: 'Alert' },
        Modal: { ReviewTransaction: 'ReviewTransaction', XAppBrowser: 'XAppBrowser' },
        Transaction: { Payment: 'Payment', Exchange: 'Exchange' },
        Account: { Edit: { Settings: 'AccountSettings' } },
    },
    AppConfig: { xappIdentifiers: {} },
}));
jest.mock('@services/LedgerService', () => ({
    __esModule: true,
    default: {
        getFilteredAccountLine: jest.fn(),
        getFilteredAccountLineState: jest.fn(),
        getAccountTransferRate: jest.fn(() => Promise.resolve(0)),
        getAccountInfo: jest.fn(),
        getGatewayBalances: jest.fn(),
    },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { hasSwap: () => false, send: jest.fn(), getNetwork: jest.fn(), getNativeAsset: () => 'XAH' },
}));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { action: jest.fn() } }));
jest.mock('@locale', () => ({
    __esModule: true,
    default: { t: (key: string, values?: any) => (values ? `${key} ${JSON.stringify(values)}` : key) },
}));
jest.mock('@theme', () => ({ AppStyles: {} }));
jest.mock('../styles', () => ({ __esModule: true, default: {} }));

/* Helpers ==================================================================== */
const ACCOUNT = 'rTheAccountOfTheSheet';
const ISSUER = 'rTheIssuerOfTheToken';

const tfSetNoRipple = 0x00020000;
const tfClearFreeze = 0x00200000;

// a holder line as LedgerService.getFilteredAccountLine gives it (RippleStateToTrustLine)
const ledgerLine = (values: object = {}) => ({
    account: ISSUER,
    currency: 'USD',
    balance: '10',
    limit: '1000',
    limit_peer: '0',
    no_ripple: false,
    no_ripple_peer: true,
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

// the stored row of the token list
const tokenRow = (values: object = {}) => ({
    id: 'row',
    balance: '10',
    limit: '1000',
    limit_peer: '0',
    freeze: false,
    freeze_peer: false,
    favorite: false,
    obligation: false,
    currency: { issuer: ISSUER, currencyCode: 'USD', xappIdentifier: undefined },
    isMPToken: () => false,
    isLiquidityPoolToken: () => false,
    isIssuerSide: () => false,
    getConfigurationWarning: () => 'rippling',
    getFormattedCurrency: () => 'USD',
    getFormattedIssuer: () => 'Issuer',
    ...values,
});

const findAll = (node: any, match: (element: any) => boolean): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, match));
    return [...(match(node) ? [node] : []), ...findAll(node.props?.children, match)];
};
const byTestId = (tree: any, testID: string) => findAll(tree, (element) => element.props?.testID === testID);
const exchangeButton = (tree: any) =>
    findAll(tree, (element) => element.type === 'RaisedButton' && element.props?.label === 'global.exchange')[0];

const flush = async () => {
    for (let i = 0; i < 30; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

/** The sheet as a mounted component: its state changes at once, as the tests read it. */
const openSheet = async (options: { token?: object; line?: object; flags?: object; props?: object } = {}) => {
    const line = ledgerLine(options.line);
    (LedgerService.getFilteredAccountLine as jest.Mock).mockResolvedValue(line);
    (LedgerService.getFilteredAccountLineState as jest.Mock).mockResolvedValue({ state: 'line', line });
    const sheet: any = new TokenSettingsOverlay({
        account: { address: ACCOUNT, flags: options.flags ?? {} },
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

const builtJson = () => (Payload.build as jest.Mock).mock.calls.at(-1)?.[0];

beforeEach(() => {
    jest.clearAllMocks();
    (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(undefined);
    (LedgerService.getGatewayBalances as jest.Mock).mockResolvedValue({});
});

/* Warning and Fix ==================================================================== */
describe('the configuration warning and its "Fix"', () => {
    it('a holder line with rippling on: the warning, the dialog, and the Fix TrustSet into the review', async () => {
        const sheet = await openSheet();

        const [warning] = byTestId(sheet.render(), 'token-configuration-warning');
        expect(warning.props).toMatchObject({ type: 'warning', label: 'asset.suboptimalConfigurationDetected' });
        expect(warning.props.onActionButtonPress).toBe(sheet.showConfigurationAlert);

        warning.props.onActionButtonPress();
        const dialog = (Navigator.showAlertModal as jest.Mock).mock.calls.at(-1)[0];
        expect(dialog.text).toContain('asset.ripplingMisconfigurationWarning2');
        const fix = dialog.buttons.find((button: any) => button.testID === 'token-configuration-fix-button');

        await fix.onPress();
        await flush();
        expect(builtJson()).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'USD', issuer: ISSUER, value: '1000000000' },
            Flags: tfSetNoRipple,
        });
        expect((Navigator.showModal as jest.Mock).mock.calls.at(-1)[0]).toBe('ReviewTransaction');
    });

    it('a holder line with limit zero: the "restricting" warning', async () => {
        const sheet = await openSheet({ token: { getConfigurationWarning: () => 'limit' } });
        const [warning] = byTestId(sheet.render(), 'token-configuration-warning');
        expect(warning.props.label).toBe('asset.restrictingConfigurationDetected');
    });

    it('the issuing side of a line: no warning and no Fix', async () => {
        const sheet = await openSheet({
            token: { isIssuerSide: () => true, getConfigurationWarning: () => undefined, balance: '-10' },
            line: { balance: '-10', limit: '0', limit_peer: '1000' },
        });
        expect(byTestId(sheet.render(), 'token-configuration-warning')).toHaveLength(0);
        sheet.showConfigurationAlert();
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
    });
});

/* Remove ==================================================================== */
describe('"Remove"', () => {
    it('a line without a balance: one TrustSet with limit 0 into the review, as before', async () => {
        const sheet = await openSheet({
            token: { balance: '0', getConfigurationWarning: () => undefined },
            line: { balance: '0', no_ripple: true },
        });
        const [remove] = byTestId(sheet.render(), 'line-remove-button');
        expect(remove.props.isDisabled).toBe(false);

        await sheet.removeTrustLine();
        await flush();
        expect(builtJson()).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'USD', issuer: ISSUER, value: 0 },
            Flags: tfSetNoRipple | tfClearFreeze,
        });
        expect((Navigator.showModal as jest.Mock).mock.calls.at(-1)[0]).toBe('ReviewTransaction');
    });

    it('a line with quality values on the own side: QualityIn and QualityOut 0 too', async () => {
        const sheet = await openSheet({
            token: { balance: '0', getConfigurationWarning: () => undefined },
            line: { balance: '0', no_ripple: true, quality_in: 990000000, quality_out: 980000000 },
        });
        await sheet.removeTrustLine();
        await flush();
        expect(builtJson()).toMatchObject({ QualityIn: 0, QualityOut: 0, LimitAmount: { value: 0 } });
    });

    it('a line with a balance: not active', async () => {
        const sheet = await openSheet();
        const [remove] = byTestId(sheet.render(), 'line-remove-button');
        expect(remove.props.isDisabled).toBe(true);
    });

    it('a dust balance goes back first: the amount without the part that an escrow locks', async () => {
        const sheet = await openSheet({
            token: { balance: '0.00003', getConfigurationWarning: () => undefined },
            line: { balance: '0.00005', locked_balance: '0.00002', no_ripple: true },
        });
        expect(sheet.state.latestLineBalance).toBe(0.00003);

        await sheet.removeTrustLine();
        await flush();
        const [, text] = (Prompt as jest.Mock).mock.calls.at(-1);
        expect(text).toContain('asset.trustLineDustRemoveWarning');
        expect(text).toContain('"balance":"0.00003"');
        expect(Payload.build).not.toHaveBeenCalled();
    });
});

/* Exchange ==================================================================== */
describe('"Exchange"', () => {
    it('a holder: the button opens the exchange screen for this token', async () => {
        const sheet = await openSheet();
        const button = exchangeButton(sheet.render());
        expect(button.props.isDisabled).toBe(false);

        button.props.onPress();
        await flush();
        expect(Navigator.push).toHaveBeenCalledWith(
            'Exchange',
            expect.objectContaining({ account: sheet.props.account }),
        );
    });

    it('the issuing side of a line: the button is not active (no token of the other account to exchange)', async () => {
        const sheet = await openSheet({
            token: { isIssuerSide: () => true, getConfigurationWarning: () => undefined, balance: '-10' },
            line: { balance: '-10', limit: '0', limit_peer: '1000' },
        });
        expect(exchangeButton(sheet.render()).props.isDisabled).toBe(true);
    });
});

/* Issue 725: the issuer ==================================================================== */
describe('the issuing side of a line with No Ripple on its side (issue 725)', () => {
    const HOLDER = 'rTheHolderOfTheToken';
    const tfClearNoRipple = 0x00040000;

    // the line of the issuer as the ledger has it: the other account is a holder, the balance is below zero
    const issuerLine = (values: object = {}) => ({
        account: HOLDER,
        balance: '-10',
        limit: '0',
        limit_peer: '1000',
        no_ripple: true,
        no_ripple_peer: true,
        ...values,
    });
    const issuerRow = {
        isIssuerSide: () => true,
        getConfigurationWarning: () => 'issuerRipple',
        balance: '-10',
        currency: { issuer: HOLDER, currencyCode: 'USD', xappIdentifier: undefined },
    };
    const accountInfo = (defaultRipple: boolean) => ({ account_flags: { defaultRipple } });

    const openIssuerSheet = async (line: object = {}, defaultRipple = true) => {
        (NetworkService.getNetwork as jest.Mock).mockReturnValue({ id: 'network-1' });
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(accountInfo(defaultRipple));
        return openSheet({ token: issuerRow, line: issuerLine(line) });
    };

    const pressWarning = async (sheet: any) => {
        const [warning] = byTestId(sheet.render(), 'token-configuration-warning');
        warning.props.onActionButtonPress();
        await flush();
        return warning;
    };
    const lastDialog = () => (Navigator.showAlertModal as jest.Mock).mock.calls.at(-1)?.[0];
    const pressFix = async () => {
        const fix = lastDialog().buttons.find((button: any) => button.testID === 'token-configuration-fix-button');
        await fix.onPress();
        await flush();
    };

    it('its own warning, the dialog after a look at the ledger, the Fix: tfClearNoRipple, same limit', async () => {
        const sheet = await openIssuerSheet();
        const warning = await pressWarning(sheet);
        expect(warning.props.label).toBe('asset.issuerLineBlocksTransfers');

        // the line is read also when the own side is in its default state (third argument false)
        expect(LedgerService.getFilteredAccountLineState).toHaveBeenLastCalledWith(
            ACCOUNT,
            { issuer: HOLDER, currency: 'USD' },
            false,
        );
        expect(lastDialog().text).toContain('asset.issuerLineBlocksTransfersExplanation');
        expect(lastDialog().text).not.toContain('asset.issuerLineRepairReserve');

        await pressFix();
        expect(JSON.stringify(builtJson())).toBe(
            JSON.stringify({
                TransactionType: 'TrustSet',
                Account: ACCOUNT,
                LimitAmount: { currency: 'USD', issuer: HOLDER, value: '0' },
                Flags: tfClearNoRipple,
            }),
        );
        const [screen, props] = (Navigator.showModal as jest.Mock).mock.calls.at(-1);
        expect(screen).toBe('ReviewTransaction');
        expect(props.payload.issuerRepair).toBe('line');
        // the holder Fix (gateway balances, limit 1,000,000,000) is not used
        expect(LedgerService.getGatewayBalances).not.toHaveBeenCalled();
    });

    it('DefaultRipple off: the dialog tells that the repaired line holds a reserve', async () => {
        const sheet = await openIssuerSheet({}, false);
        await pressWarning(sheet);
        expect(lastDialog().text).toContain('asset.issuerLineRepairReserve');
        await pressFix();
        expect(builtJson()).toMatchObject({ Flags: tfClearNoRipple });
    });

    it('a limit of the issuer, quality values and a freeze: the limit text stays, no other field or flag', async () => {
        const sheet = await openIssuerSheet({
            limit: '250.5', freeze: true, deep_freeze: true, quality_in: 990000000, quality_out: 980000000,
        });
        await pressWarning(sheet);
        await pressFix();
        expect(builtJson()).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'USD', issuer: HOLDER, value: '250.5' },
            Flags: tfClearNoRipple,
        });
    });

    it('the ledger has no No Ripple on the own side now: no dialog, nothing to sign, no warning', async () => {
        const sheet = await openIssuerSheet({ no_ripple: false });
        await pressWarning(sheet);
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(byTestId(sheet.render(), 'token-configuration-warning')).toHaveLength(0);
    });

    it('DefaultRipple changed after the dialog: the dialog shows again with the facts of now', async () => {
        const sheet = await openIssuerSheet({}, true);
        await pressWarning(sheet);
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue(accountInfo(false));
        await pressFix();
        expect(Payload.build).not.toHaveBeenCalled();
        expect(Navigator.showAlertModal).toHaveBeenCalledTimes(2);
        expect(lastDialog().text).toContain('asset.issuerLineRepairReserve');
    });

    it('no answer of the node: an error and nothing is built', async () => {
        const sheet = await openIssuerSheet();
        (LedgerService.getAccountInfo as jest.Mock).mockResolvedValue({ error: 'noNetwork' });
        await pressWarning(sheet);
        expect(Alert.alert).toHaveBeenCalled();
        expect(Navigator.showAlertModal).not.toHaveBeenCalled();
        expect(Payload.build).not.toHaveBeenCalled();
    });

    it('a holder line: the Fix of a holder as before, without the reads of the issuer Fix', async () => {
        const sheet = await openSheet();
        (LedgerService.getFilteredAccountLineState as jest.Mock).mockClear();
        await pressWarning(sheet);
        await pressFix();
        expect(builtJson()).toEqual({
            TransactionType: 'TrustSet',
            Account: ACCOUNT,
            LimitAmount: { currency: 'USD', issuer: ISSUER, value: '1000000000' },
            Flags: tfSetNoRipple,
        });
        expect(LedgerService.getFilteredAccountLineState).not.toHaveBeenCalled();
        expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
        expect((Navigator.showModal as jest.Mock).mock.calls.at(-1)[1].payload.issuerRepair).toBeUndefined();
    });
});

describe('the issued total of an issuer (issue 725)', () => {
    const total = { obligation: true, balance: '-500', getConfigurationWarning: () => undefined };

    it('DefaultRipple off: the warning with a way to the account settings', async () => {
        const sheet = await openSheet({ token: total, flags: { defaultRipple: false } });
        const [warning] = byTestId(sheet.render(), 'total-default-ripple');
        expect(warning.props.label).toBe('asset.issuerDefaultRippleOff');
        await warning.props.onActionButtonPress();
        expect(Navigator.push).toHaveBeenCalledWith('AccountSettings', { account: sheet.props.account });
    });

    it('no warning with DefaultRipple on, with the flag not known, or for a total of zero', async () => {
        const cases = [[{ defaultRipple: true }, '-500'], [{}, '-500'], [{ defaultRipple: false }, '0']];
        for (const [flags, balance] of cases) {
            // eslint-disable-next-line no-await-in-loop
            const sheet = await openSheet({ token: { ...total, balance }, flags: flags as object });
            expect(byTestId(sheet.render(), 'total-default-ripple')).toHaveLength(0);
        }
    });

    it('from 100 holders: the text about lines that block, only when one does', async () => {
        const blocked = await openSheet({ token: total, props: { holderCount: 150, holderLinesBlock: true } });
        const [text] = byTestId(blocked.render(), 'issuer-total-blocked-lines');
        expect(text.props.children).toBe('asset.issuerLinesBlockTransfersNoList');

        const free = await openSheet({ token: total, props: { holderCount: 150, holderLinesBlock: false } });
        expect(byTestId(free.render(), 'issuer-total-blocked-lines')).toHaveLength(0);
        const few = await openSheet({ token: total, props: { holderCount: 99, holderLinesBlock: true } });
        expect(byTestId(few.render(), 'issuer-total-blocked-lines')).toHaveLength(0);
    });

    it('a holder line never has the warning of the issued total', async () => {
        const sheet = await openSheet({ flags: { defaultRipple: false } });
        expect(byTestId(sheet.render(), 'total-default-ripple')).toHaveLength(0);
    });
});
