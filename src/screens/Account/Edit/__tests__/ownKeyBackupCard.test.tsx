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

import AccountSettings from '../AccountSettingsView';

jest.mock('@store/repositories', () => ({
    AccountRepository: { findOne: jest.fn(), getAccounts: jest.fn(() => []), on: jest.fn(), off: jest.fn() },
    CoreRepository: {},
}));
jest.mock('@store/repositories/core', () => ({ __esModule: true, default: {} }));
jest.mock('@common/helpers/navigator', () => ({
    Navigator: { push: jest.fn(), pop: jest.fn(), showModal: jest.fn(), showAlertModal: jest.fn() },
}));
jest.mock('@components/Modules', () => ({ ProBadge: () => null }));
jest.mock('@components/Modules/NightPrint/NightPrint', () => ({ __esModule: true, default: () => null }));
jest.mock('@components/Modules/NightPrint/preference', () => ({ accountIconsEnabled: () => false }));
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { getAccountInfo: jest.fn() } }));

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

    it('the regular key is a Tangem card in the app: the row shows that card, with no button', () => {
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
