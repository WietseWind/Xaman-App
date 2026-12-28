/**
 * Issue 884: the row "Back-up card" in the settings of an account that is not a card. The row to add a card is
 * there by what the network in use says about the account (the regular key is set per network).
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { Text } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';
import NetworkService from '@services/NetworkService';
import AccountService from '@services/AccountService';
import PushNotificationsService from '@services/PushNotificationsService';
import BackendService from '@services/BackendService';
import { AccountRepository } from '@store/repositories';
import { AccountTypes, AccessLevels, EncryptionLevels } from '@store/types';
import Localize from '@locale';

import { generate } from 'xrpl-accountlib';
import LedgerService from '@services/LedgerService';
import NavigationService from '@services/NavigationService';

import AccountSettings from '../AccountSettingsView';

jest.mock('@store/repositories', () => ({
    AccountRepository: { findOne: jest.fn(), getAccounts: jest.fn(() => []), on: jest.fn(), off: jest.fn() },
    CoreRepository: {},
}));
jest.mock('@store/repositories/core', () => ({ __esModule: true, default: {} }));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: {
        push: jest.fn(), pop: jest.fn(), showModal: jest.fn(), showAlertModal: jest.fn(), showOverlay: jest.fn(),
    },
}));
jest.mock('@components/Modules', () => ({ ProBadge: () => null }));
jest.mock('@components/Modules/NightPrint/NightPrint', () => ({ __esModule: true, default: () => null }));
jest.mock('@components/Modules/NightPrint/preference', () => ({ accountIconsEnabled: () => false }));
jest.mock('@services/LedgerService', () => ({
    __esModule: true,
    default: { getAccountInfo: jest.fn(), getAccountSignerList: jest.fn() },
}));
jest.mock('@common/helpers/interface', () => ({ ActionSheet: jest.fn(), Prompt: jest.fn() }));
jest.mock('@services/StyleService', () => {
    const actual = jest.requireActual('@services/StyleService');
    actual.default.getImage = (name: string) => name;
    return actual;
});

const CARD = 'rCardAddress';
const base = {
    address: 'rFixture',
    label: 'Savings',
    type: AccountTypes.Regular,
    accessLevel: AccessLevels.Full,
    encryptionLevel: EncryptionLevels.Passcode,
    balance: 50,
    sequence: 12,
    regularKey: undefined,
    flags: { disableMasterKey: false },
    lines: [],
    hidden: false,
    isValid: () => true,
} as any;

let tree: ReactTestRenderer;
const open = (changes: object = {}) => {
    const account = { ...base, ...changes };
    act(() => {
        tree = renderer.create(<AccountSettings account={account} />);
    });
    return account;
};
const row = () => tree.root.findAllByProps({ testID: 'tangem-backup-details' });
const button = () => tree.root.findAllByProps({ testID: 'tangem-backup-button' }).filter((node) => node.props.onPress);
const text = () => tree.root.findAllByType(Text).flatMap((node) => node.props.children).join(' ');

beforeEach(() => {
    jest.clearAllMocks();
    Localize.setLocale('en');
    jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ id: 1, name: 'Xahau Testnet' } as any);
    jest.spyOn(NetworkService, 'on').mockImplementation(() => NetworkService as any);
    jest.spyOn(NetworkService, 'off').mockImplementation(() => NetworkService as any);
    jest.spyOn(AccountService, 'updateAccountInfo').mockResolvedValue(undefined as any);
    jest.spyOn(PushNotificationsService, 'checkPermission').mockResolvedValue(false as any);
    jest.spyOn(BackendService, 'privateAccountInfo').mockResolvedValue({} as any);
    jest.mocked(AccountRepository.findOne).mockReturnValue(undefined);
});
afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
});

describe('back-up card row of an account with its own key (issue 884)', () => {
    it('an activated account with its own key and no regular key: the row with "Set up" opens the flow', () => {
        const account = open();
        expect(row().length).toBeGreaterThan(0);
        expect(text()).toContain(Localize.t('tangemBackup.title'));
        expect(text()).toContain(Localize.t('tangemBackup.notSet'));
        expect(button()[0].props.label).toBe(Localize.t('tangemBackup.setUp'));
        act(() => button()[0].props.onPress());
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard, { account });
    });

    it('reads the account details of the network in use again when the screen opens', () => {
        open();
        expect(AccountService.updateAccountInfo).toHaveBeenCalledWith('rFixture');
    });

    it.each([
        ['a read-only account', { accessLevel: AccessLevels.Readonly }],
        ['an account that is not activated on this network', { balance: 0, sequence: 0 }],
        ['an account with a disabled master key', { flags: { disableMasterKey: true } }],
        ['an account with a regular key that is not a card in the app', { regularKey: 'rSomeKey' }],
    ])('%s: no row', (_name, changes) => {
        open(changes);
        expect(row()).toHaveLength(0);
        expect(button()).toHaveLength(0);
    });

    it('a regular key that is an account in the app but not a card: no row, as before', () => {
        const known = { address: 'rSomeKey', type: AccountTypes.Regular };
        jest.mocked(AccountRepository.findOne).mockReturnValue(known as any);
        open({ regularKey: 'rSomeKey' });
        expect(row()).toHaveLength(0);
    });

    it('a key in the app that is not the master key of the account: the row shows the card, with no button', () => {
        jest.mocked(AccountRepository.findOne).mockReturnValue({
            address: CARD, label: 'Back-up card', type: AccountTypes.Tangem,
        } as any);
        open({ regularKey: CARD });
        expect(row().length).toBeGreaterThan(0);
        expect(tree.root.findAllByProps({ testID: `account-reference-${CARD}` }).length).toBeGreaterThan(0);
        expect(text()).toContain(CARD);
        expect(text()).not.toContain(Localize.t('tangemBackup.notSet'));
        expect(button()).toHaveLength(0);
    });

    it('a Tangem card account keeps its own row and flow', () => {
        const account = open({
            type: AccountTypes.Tangem,
            encryptionLevel: EncryptionLevels.Physical,
            additionalInfo: { cardId: 'CB79000000018201', settings: { securityDelay: 0 }, wallets: [] },
        });
        expect(row().length).toBeGreaterThan(0);
        act(() => button()[0].props.onPress());
        // the two card flow: the screen decides by the type of the account
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard, { account });
        expect(account.type).toBe(AccountTypes.Tangem);
    });

    it('the press does nothing when the account got a regular key in the meantime', () => {
        const account = open();
        const press = button()[0].props.onPress;
        account.regularKey = 'rSomeKey';
        act(() => press());
        expect(Navigator.push).not.toHaveBeenCalled();
    });
});

/*
 * Follow-up: replace or remove the back-up card of an account with its own key. The same choices as a card has.
 * Before the change: a check on the ledger, then a warning that the user confirms.
 */
describe('change of the back-up card of an account with its own key (issue 884)', () => {
    const owner = generate.familySeed();
    const own = { address: owner.address, publicKey: owner.keypair.publicKey, regularKey: CARD };
    const info = (data: object = {}) => ({
        validated: true,
        account_data: { Account: owner.address, Flags: 0, RegularKey: CARD, ...data },
    });
    const alerts = () => jest.mocked(Navigator.showAlertModal).mock.calls.map(([alert]) => alert);
    /** The sheet that the last press of "Update" asked for. */
    const sheet = () => {
        const [name, props] = jest.mocked(Navigator.showOverlay).mock.calls.at(-1)! as [string, any];
        expect(name).toBe(AppScreens.Overlay.OptionsSheet);
        return props;
    };
    /** Press "Update", then the choice of the sheet. The sheet runs the action after it is closed. */
    const choose = async (choice: 'remove' | 'replace' | 'identify' | 'close') => {
        act(() => button()[0].props.onPress());
        const props = sheet();
        const chosen = props.buttons.find((item: any) => item.testID === `backup-choice-${choice}`);
        await act(async () => {
            (chosen.onPress ?? props.onClose)();
            await new Promise((resolve) => {
                setImmediate(resolve);
            });
        });
        return props;
    };
    beforeEach(() => {
        jest.mocked(AccountRepository.findOne).mockReturnValue({
            address: CARD, label: 'Back-up card', type: AccountTypes.Tangem,
        } as any);
        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(info() as any);
        jest.mocked(LedgerService.getAccountSignerList).mockResolvedValue([]);
        jest.mocked(Navigator.showAlertModal).mockResolvedValue('alert' as any);
        jest.mocked(Navigator.showOverlay).mockResolvedValue('sheet' as any);
        jest.spyOn(NavigationService, 'getCurrentOverlay').mockReturnValue(undefined as any);
    });

    it('the row has the button "Update": the sheet of the app with a line of explanation per choice', () => {
        open(own);
        expect(button()[0].props.label).toBe(Localize.t('global.update'));
        expect(tree.root.findAllByProps({ testID: 'tangem-backup-locked-note' })).toHaveLength(0);
        act(() => button()[0].props.onPress());
        const props = sheet();
        expect(props).toMatchObject({
            testID: 'backup-choices-sheet',
            image: 'ImageBackupTangem',
            title: Localize.t('tangemBackup.title'),
            body: Localize.t('tangemBackup.choicesBodyKey', { network: 'Xahau Testnet' }),
        });
        expect(props.body).toContain('Xahau Testnet');
        expect(props.body).toContain('secret numbers');
        const { explanation, kind, label, testID } = props.buttons[3];
        expect(props.buttons.map((item: any) => ({ ...item, onPress: undefined }))).toEqual([
            {
                testID: 'backup-choice-replace', kind: 'primary',
                label: Localize.t('tangemBackup.replaceAction'), explanation: Localize.t('tangemBackup.choiceReplace'),
                onPress: undefined,
            },
            {
                testID: 'backup-choice-identify', kind: 'light',
                label: Localize.t('tangemBackup.identify'), explanation: Localize.t('tangemBackup.choiceIdentify'),
                onPress: undefined,
            },
            {
                testID: 'backup-choice-remove', kind: 'destructive',
                label: Localize.t('tangemBackup.remove'), explanation: Localize.t('tangemBackup.choiceRemoveKey'),
                onPress: undefined,
            },
            { testID: 'backup-choice-close', kind: 'text', label: Localize.t('global.notNow'), onPress: undefined },
        ]);
        expect([explanation, kind, label, testID]).toEqual([
            undefined, 'text', Localize.t('global.notNow'), 'backup-choice-close',
        ]);
        props.buttons.slice(0, 3).forEach((item: any) => expect(typeof item.onPress).toBe('function'));
        // the way out has no action of its own
        expect(props.buttons[3].onPress).toBeUndefined();
        // the system sheet is not in use
        expect(jest.requireMock('@common/helpers/interface').ActionSheet).not.toHaveBeenCalled();
        // nothing is read from the ledger and nothing opens before a choice
        expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
        expect(Navigator.push).not.toHaveBeenCalled();
    });

    it('a second press of "Update" while the sheet is open: one sheet', () => {
        open(own);
        act(() => button()[0].props.onPress());
        act(() => button()[0].props.onPress());
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('the sheet closes with no choice: nothing happens, and the row can open it again', async () => {
        open(own);
        const props = await choose('close');
        expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
        expect(alerts()).toHaveLength(0);
        expect(Navigator.push).not.toHaveBeenCalled();
        // a late answer of the closed sheet does nothing
        act(() => props.buttons[0].onPress());
        expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
        act(() => button()[0].props.onPress());
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(2);
    });

    it('the sheet did not come: the row can ask again', async () => {
        jest.mocked(Navigator.showOverlay).mockResolvedValueOnce(false);
        open(own);
        await act(async () => {
            button()[0].props.onPress();
            await Promise.resolve();
        });
        act(() => button()[0].props.onPress());
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(2);
    });

    it('the sheet and the warning of the removal say the same: only the secret signs, lock-out for ever', async () => {
        open(own);
        const props = await choose('remove');
        const line = props.buttons[2].explanation;
        const warning = alerts().pop()!.text;
        for (const said of ['Only your secret numbers (or other account secret) can sign', 'for ever']) {
            expect(line).toContain(said);
            expect(warning).toContain(said);
        }
        expect(warning).toContain('Nobody can restore it, also not Xaman.');
        expect(Localize.t('tangemBackup.keyRemoveConfirm')).toBe('I have my secret and I understand');
    });

    it('remove: the warning names the network and the secret; only the confirm button starts it', async () => {
        const account = open(own);
        await choose('remove');
        expect(LedgerService.getAccountInfo).toHaveBeenCalledWith(owner.address);
        const alert = alerts().pop()!;
        expect(alert).toMatchObject({ testID: 'backup-own-key-remove-warning', type: 'warning' });
        expect(alert.text).toBe(Localize.t('tangemBackup.keyRemoveWarning', { network: 'Xahau Testnet' }));
        expect(alert.text).toContain('Xahau Testnet');
        expect(alert.buttons.map((item: any) => item.text)).toEqual([
            Localize.t('global.cancel'), Localize.t('tangemBackup.keyRemoveConfirm'),
        ]);
        // the confirm button is the red one, not the main one
        expect(alert.buttons[1]).toMatchObject({ light: true, destructive: true });
        // Cancel has no action: the alert closes, nothing opens
        expect(alert.buttons[0].onPress).toBeUndefined();
        expect(Navigator.push).not.toHaveBeenCalled();
        act(() => alert.buttons[1].onPress!());
        expect(Navigator.push).toHaveBeenCalledTimes(1);
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard, {
            account, removeKey: CARD,
        });
        // a second press does not open a second screen
        act(() => alert.buttons[1].onPress!());
        expect(Navigator.push).toHaveBeenCalledTimes(1);
    });

    it('replace: the warning says what to have ready; "Continue" opens the flow for the card of the row', async () => {
        const account = open(own);
        await choose('replace');
        const alert = alerts().pop()!;
        expect(alert).toMatchObject({ testID: 'backup-own-key-replace-warning', type: 'warning' });
        expect(alert.text).toBe(Localize.t('tangemBackup.keyReplaceWarning', { network: 'Xahau Testnet' }));
        expect(alert.buttons.map((item: any) => item.text)).toEqual([
            Localize.t('global.cancel'), Localize.t('global.continue'),
        ]);
        expect(Navigator.push).not.toHaveBeenCalled();
        act(() => alert.buttons[1].onPress!());
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard, {
            account, replaceKey: CARD,
        });
    });

    it.each([['remove', 'keyRemoveWarning'], ['replace', 'keyReplaceWarning']] as const)(
        'a signer list with an enabled master key: the warning of the choice %s says that the list stays',
        async (index, key) => {
            jest.mocked(LedgerService.getAccountSignerList).mockResolvedValue(['rSigner']);
            open(own);
            await choose(index);
            const alert = alerts().pop()!;
            expect(alert.text).toBe(
                `${Localize.t(`tangemBackup.${key}`, { network: 'Xahau Testnet' })}\n\n${Localize.t('tangemBackup.keySignerListNote')}`,
            );
            expect(alert.buttons).toHaveLength(2);
        },
    );

    it.each([
        ['without a signer list', []],
        ['with a signer list', ['rSigner']],
    ])('the ledger says that the master key is disabled, %s: a stop with the reason, no way on', async (_n, list) => {
        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(info({ Flags: 0x00100000 }) as any);
        jest.mocked(LedgerService.getAccountSignerList).mockResolvedValue(list);
        open(own);
        for (const index of ['remove', 'replace'] as const) {
            await choose(index);
            const alert = alerts().pop()!;
            expect(alert).toMatchObject({ testID: 'backup-own-key-stop', type: 'error' });
            expect(alert.text).toBe(Localize.t('tangemBackup.keyCannotChange', { network: 'Xahau Testnet' }));
            expect(alert.buttons).toHaveLength(1);
        }
        expect(Navigator.push).not.toHaveBeenCalled();
        // the row is read again: it then shows the reason in place of the button
        expect(AccountService.updateAccountInfo).toHaveBeenCalledTimes(3);
    });

    it('the ledger has another key than the card of the row: a stop', async () => {
        jest.mocked(LedgerService.getAccountInfo).mockResolvedValue(info({ RegularKey: 'rOtherKey' }) as any);
        open(own);
        await choose('remove');
        expect(alerts().pop()).toMatchObject({
            testID: 'backup-own-key-stop', text: Localize.t('tangemBackup.contextChanged'),
        });
        expect(Navigator.push).not.toHaveBeenCalled();
    });

    it('the ledger gives no answer: a stop, the app cannot tell that the own key signs', async () => {
        jest.mocked(LedgerService.getAccountInfo).mockRejectedValue(new Error('socket closed'));
        open(own);
        await choose('remove');
        expect(alerts().pop()).toMatchObject({ testID: 'backup-own-key-stop', text: Localize.t('tangemBackup.retry') });
        expect(Navigator.push).not.toHaveBeenCalled();
    });

    it('the app locked, or the network changed, while the check ran: no warning and no flow', async () => {
        open(own);
        jest.mocked(LedgerService.getAccountInfo).mockImplementation(async () => {
            jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ id: 2, name: 'XRPL Testnet' } as any);
            return info() as any;
        });
        await choose('replace');
        expect(alerts()).toHaveLength(0);
        expect(Navigator.push).not.toHaveBeenCalled();
    });

    it('confirm after the account changed: nothing opens', async () => {
        const account = open(own);
        await choose('remove');
        account.regularKey = 'rOtherKey';
        act(() => alerts().pop()!.buttons[1].onPress!());
        expect(Navigator.push).not.toHaveBeenCalled();
    });

    it('identify opens the check of the back-up card, as for a card account', async () => {
        const account = open(own);
        await choose('identify');
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.IdentifyTangemCard, {
            account, backupAddress: CARD,
        });
        expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
    });

    it('the details say that the master key is disabled: the card and the reason, no button', () => {
        open({ ...own, flags: { disableMasterKey: true } });
        expect(row().length).toBeGreaterThan(0);
        expect(button()).toHaveLength(0);
        expect(text()).toContain(CARD);
        expect(text()).toContain(Localize.t('tangemBackup.keyCannotChange', { network: 'Xahau Testnet' }));
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('after a removal the details have no regular key: the row to set up a card is there again', () => {
        open({ ...own, regularKey: undefined });
        expect(button()[0].props.label).toBe(Localize.t('tangemBackup.setUp'));
        expect(text()).toContain(Localize.t('tangemBackup.notSet'));
    });
});

/*
 * The same sheet for a card account. Its original card signs, not a secret: the texts say that.
 */
describe('the choices for the back-up card of a card account', () => {
    const cardAccount = {
        type: AccountTypes.Tangem,
        encryptionLevel: EncryptionLevels.Physical,
        additionalInfo: { cardId: 'CB79000000018201', settings: { securityDelay: 0 }, wallets: [] },
        regularKey: CARD,
    };
    const alerts = () => jest.mocked(Navigator.showAlertModal).mock.calls.map(([alert]) => alert);
    const choose = (choice: string) => {
        act(() => button()[0].props.onPress());
        const [name, props] = jest.mocked(Navigator.showOverlay).mock.calls.at(-1)! as [string, any];
        expect(name).toBe(AppScreens.Overlay.OptionsSheet);
        const chosen = props.buttons.find((item: any) => item.testID === `backup-choice-${choice}`);
        act(() => (chosen.onPress ?? props.onClose)());
        return props;
    };
    beforeEach(() => {
        jest.mocked(Navigator.showAlertModal).mockResolvedValue('alert' as any);
        jest.mocked(Navigator.showOverlay).mockResolvedValue('sheet' as any);
        jest.spyOn(NavigationService, 'getCurrentOverlay').mockReturnValue(undefined as any);
    });

    it('the same sheet, with the texts of a card account: the original card signs', () => {
        open(cardAccount);
        const props = choose('close');
        expect(props).toMatchObject({
            testID: 'backup-choices-sheet',
            title: Localize.t('tangemBackup.title'),
            body: Localize.t('tangemBackup.choicesBodyCard', { network: 'Xahau Testnet' }),
        });
        expect(props.buttons.map((item: any) => [item.testID, item.kind, item.label, item.explanation])).toEqual([
            ['backup-choice-replace', 'primary', Localize.t('tangemBackup.replaceAction'),
                Localize.t('tangemBackup.choiceReplace')],
            ['backup-choice-identify', 'light', Localize.t('tangemBackup.identify'),
                Localize.t('tangemBackup.choiceIdentify')],
            ['backup-choice-remove', 'destructive', Localize.t('tangemBackup.remove'),
                Localize.t('tangemBackup.choiceRemoveCard')],
            ['backup-choice-close', 'text', Localize.t('global.notNow'), undefined],
        ]);
        // no word on a secret: a card account has none in the app
        for (const said of [props.body, props.buttons[2].explanation]) {
            expect(said).toContain('original card');
            expect(said).not.toContain('secret');
        }
        expect(alerts()).toHaveLength(0);
        expect(Navigator.push).not.toHaveBeenCalled();
    });

    it('replace opens the set-up flow, as before', () => {
        const account = open(cardAccount);
        choose('replace');
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard, { account });
        expect(LedgerService.getAccountInfo).not.toHaveBeenCalled();
    });

    it('identify opens the check of the back-up card, as before', () => {
        const account = open(cardAccount);
        choose('identify');
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.IdentifyTangemCard, {
            account, backupAddress: CARD,
        });
    });

    it('remove: the warning says the lock-out in the terms of a card; only "Remove" starts it', () => {
        const account = open(cardAccount);
        const props = choose('remove');
        const alert = alerts().pop()!;
        expect(alert).toMatchObject({ testID: 'backup-remove-warning', type: 'warning' });
        expect(alert.text).toBe(Localize.t('tangemBackup.removeWarning'));
        for (const said of ['Only your original card can sign', 'for ever']) {
            expect(alert.text).toContain(said);
            expect(props.buttons[2].explanation).toContain(said);
        }
        expect(alert.text).toContain('Nobody can restore it, also not Xaman.');
        expect(alert.buttons.map((item: any) => item.text)).toEqual([
            Localize.t('global.cancel'), Localize.t('global.remove'),
        ]);
        expect(alert.buttons[1]).toMatchObject({ light: true, destructive: true });
        expect(Navigator.push).not.toHaveBeenCalled();
        act(() => alert.buttons[1].onPress!());
        expect(Navigator.push).toHaveBeenCalledWith(AppScreens.Account.Edit.BackupTangemCard, {
            account, removeKey: CARD,
        });
    });

    it('the network changed while the sheet was open: the choice does nothing', () => {
        open(cardAccount);
        act(() => button()[0].props.onPress());
        const [, props] = jest.mocked(Navigator.showOverlay).mock.calls.at(-1)! as [string, any];
        jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({ id: 2, name: 'XRPL Testnet' } as any);
        act(() => props.buttons[0].onPress());
        expect(Navigator.push).not.toHaveBeenCalled();
    });
});
