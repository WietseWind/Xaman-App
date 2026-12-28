/**
 * Issue 884: the first step of the set-up for an account with its own key, when the app has no Tangem card
 * account: does the user have a card? If not: what the cards are, and the order page when the backend has it.
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { BackHandler, Text } from 'react-native';
import { AccessLevels, AccountTypes } from '@store/types';
import { nativeBackupDependencies } from '@common/libs/tangemBackup/native';
import { BackupDependencies } from '@common/libs/tangemBackup/flow';
import Localize from '@locale';
import StyleService from '@services/StyleService';
import { Navigator } from '@common/helpers/navigator';
import BackupTangemCard from '../BackupTangemCard';

jest.mock('@services/AppService', () => ({
    __esModule: true,
    AppStateStatus: { Active: 'Active', Background: 'Background' },
    default: { currentAppState: 'Active' },
}));
jest.mock('@common/libs/tangemBackup/native', () => ({ nativeBackupDependencies: jest.fn() }));
jest.mock('@store/repositories', () => ({ AccountRepository: { findOne: jest.fn() } }));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showAlertModal: jest.fn(async () => 'alert') } }));
jest.mock('@services/NetworkService', () => {
    const EventEmitter = require('events');
    return {
        __esModule: true,
        default: Object.assign(new EventEmitter(), {
            getNativeAsset: () => 'XAH',
            getNetwork: () => ({ name: 'Xahau Testnet' }),
        }),
    };
});
jest.mock('@services/NavigationService', () => {
    const EventEmitter = require('events');
    return { __esModule: true, default: new EventEmitter() };
});
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: { recordError: jest.fn() } }));
jest.mock('@components/General/Button', () => ({ Button: 'Button' }));
jest.mock('@components/General/Footer', () => ({ Footer: 'Footer' }));
jest.mock('@components/General/Header', () => ({ Header: 'Header' }));
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/Spacer', () => ({ Spacer: 'Spacer' }));
jest.mock('@components/General/InfoMessage', () => ({ InfoMessage: 'InfoMessage' }));

jest.mock('@services/BackendService', () => ({
    __esModule: true,
    default: { isXAppAvailable: jest.fn(), needXApp: jest.fn(), onXApp: jest.fn() },
}));

const BackendService = require('@services/BackendService').default;
const { AccountRepository } = require('@store/repositories');
const { AppConfig, AppScreens } = require('@common/constants');

const ORDER = 'xumm.tangem-order';
const account: any = {
    address: 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb',
    label: 'Savings',
    type: AccountTypes.Regular,
    accessLevel: AccessLevels.Full,
};
const card = { address: 'rCard', type: AccountTypes.Tangem, accessLevel: AccessLevels.Full };
let deps: BackupDependencies;
let tree: renderer.ReactTestRenderer;
let listener: (() => void) | undefined;
let stopListening: jest.Mock;
const ids = (testID: string) => tree.root.findAllByProps({ testID }).filter((node) => typeof node.type === 'string');
const text = () =>
    tree.root
        .findAllByType(Text)
        .flatMap((node) => node.props.children)
        .join(' ')
        .replace(/\s+/g, ' ');
const flat = (key: string) => Localize.t(`tangemBackup.${key}`).replace(/\s+/g, ' ');
const tap = (testID: string) => act(() => tree.root.findByProps({ testID }).props.onPress());
const open = (accounts: object[], props: { removeKey?: string; replaceKey?: string } = {}, source = account) => {
    AccountRepository.getAccounts = jest.fn(() => accounts);
    act(() => {
        tree = renderer.create(
            <BackupTangemCard account={source} removeKey={props.removeKey} replaceKey={props.replaceKey} />,
        );
    });
};

beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(Navigator.showAlertModal).mockClear();
    (Navigator as any).showModal = jest.fn();
    StyleService.setTheme('light');
    Localize.setLocale('en');
    listener = undefined;
    stopListening = jest.fn();
    BackendService.isXAppAvailable.mockReset().mockReturnValue(false);
    BackendService.needXApp.mockReset();
    BackendService.onXApp.mockReset().mockImplementation((added: () => void) => {
        listener = added;
        return stopListening;
    });
    const root = { Account: account.address, Sequence: 10, Balance: '100000000', Flags: 0, LedgerIndex: 1000 };
    deps = {
        network: () => ({ id: 'xahau-test', key: 'XAHAUTESTNET', networkId: 21338, definitionsHash: 'test' }),
        valid: () => true,
        root: jest.fn(async () => root),
        ledger: () => ({ Fee: 12, LastLedger: 1000 }),
        fee: async () => '120',
        accounts: () => [],
        start: async () => undefined,
        stop: async () => undefined,
        scan: jest.fn(),
        confirmImport: jest.fn(),
        create: jest.fn(),
        save: jest.fn(),
        sign: jest.fn(),
        abort: jest.fn(),
        submit: jest.fn(),
        lookup: jest.fn(),
        refresh: jest.fn(),
    } as any;
    jest.mocked(nativeBackupDependencies).mockReturnValue(deps);
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as any);
});
afterEach(() => {
    act(() => tree.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('the question "do you have a card?" before the set-up with the own key', () => {
    it('the identifier of the order page is one constant', () => {
        open([account, card]);
        expect(AppConfig.xappIdentifiers.tangemOrder).toBe(ORDER);
    });

    it('a Tangem card account in the app: no question, the set-up starts as before', () => {
        open([account, card]);
        expect(tree.root.instance.state.cardQuestion).toBeUndefined();
        expect(text()).toContain(Localize.t('tangemBackup.keyIntroTitle'));
        expect(ids('backup-card-yes')).toHaveLength(0);
        expect(tree.root.findByProps({ testID: 'backup-next' }).props.label).toBe(Localize.t('global.start'));
    });

    it.each([
        ['a replacement', { replaceKey: 'rCard' }],
        ['a removal', { removeKey: 'rCard' }],
    ])('%s has no question, also with no card account in the list', async (_name, props) => {
        await act(async () => open([account], props));
        expect(tree.root.instance.state.cardQuestion).toBeUndefined();
        expect(tree.root.findAllByProps({ testID: 'backup-card-yes' })).toHaveLength(0);
    });

    it('a card account has no question', () => {
        const source = { ...account, type: AccountTypes.Tangem, additionalInfo: { cardId: 'SOURCE' } };
        open([source], {}, source);
        expect(tree.root.instance.state.cardQuestion).toBeUndefined();
    });

    it('no Tangem card account in the app: the question with two choices, and nothing has started', () => {
        open([account]);
        expect(text()).toContain(Localize.t('tangemBackup.cardAskTitle'));
        expect(text()).toContain(Localize.t('tangemBackup.cardAskBody'));
        expect(tree.root.findByProps({ testID: 'backup-card-yes' }).props.label).toBe(
            Localize.t('tangemBackup.cardAskYes'),
        );
        expect(tree.root.findByProps({ testID: 'backup-card-no' }).props.label).toBe(
            Localize.t('tangemBackup.cardAskNo'),
        );
        expect(tree.root.findAllByProps({ testID: 'backup-next' })).toHaveLength(0);
        expect(deps.root).not.toHaveBeenCalled();
        expect(BackendService.needXApp).not.toHaveBeenCalled();
    });

    it('"Yes": the set-up as it is (the explanation, then the warning before the scan)', async () => {
        open([account]);
        tap('backup-card-yes');
        expect(text()).toContain(Localize.t('tangemBackup.keyIntroTitle'));
        const next = tree.root.findByProps({ testID: 'backup-next' }).props;
        expect(next.label).toBe(Localize.t('global.start'));
        await act(async () => next.onPress());
        expect(jest.mocked(Navigator.showAlertModal).mock.calls[0][0].testID).toBe('backup-own-key-warning');
        expect(deps.scan).not.toHaveBeenCalled();
        expect(BackendService.needXApp).not.toHaveBeenCalled();
    });

    it('"No", the order page is there: what the cards are, the order text, and the two choices', () => {
        BackendService.isXAppAvailable.mockReturnValue(true);
        open([account]);
        tap('backup-card-no');
        expect(BackendService.isXAppAvailable).toHaveBeenCalledWith(ORDER);
        expect(tree.root.instance.state.cardQuestion).toBe('order');
        expect(text()).toContain(Localize.t('tangemBackup.cardExplainTitle'));
        expect(text()).toContain(flat('cardExplainBody'));
        expect(text()).toContain(Localize.t('tangemBackup.cardOrderBody'));
        expect(tree.root.findByProps({ testID: 'backup-order-open' }).props.label).toBe(
            Localize.t('tangemBackup.cardOrderOpen'),
        );
        expect(tree.root.findByProps({ testID: 'backup-order-not-now' }).props.label).toBe(
            Localize.t('tangemBackup.cardOrderNotNow'),
        );
        expect(Navigator.showModal).not.toHaveBeenCalled();
    });

    it('"Open the order page": the xApp view of the app with the constant, and the flow closes', async () => {
        BackendService.isXAppAvailable.mockReturnValue(true);
        open([account]);
        tap('backup-card-no');
        const leave = jest.spyOn(tree.root.instance, 'leave').mockImplementation(() => undefined);
        tree.root.instance.forceUpdate();
        await act(async () => tree.root.instance.openOrderPage());
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
        const [screen, props, options] = jest.mocked((Navigator as any).showModal).mock.calls[0] as any[];
        // the same call as the Buy and Teleport buttons on Home: the full screen xApp view, not a browser
        expect(screen).toBe(AppScreens.Modal.XAppBrowser);
        expect(props).toEqual({ identifier: ORDER, origin: 'XUMM' });
        expect(options).toMatchObject({ modalPresentationStyle: 'overFullScreen' });
        expect(leave).toHaveBeenCalledTimes(1);
        expect(deps.root).not.toHaveBeenCalled();
    });

    it('"Not now": the flow closes, the order page does not open, nothing changed', () => {
        BackendService.isXAppAvailable.mockReturnValue(true);
        open([account]);
        tap('backup-card-no');
        const leave = jest.spyOn(tree.root.instance, 'leave').mockImplementation(() => undefined);
        act(() => tree.root.instance.forceUpdate());
        tap('backup-order-not-now');
        expect(leave).toHaveBeenCalledTimes(1);
        expect(Navigator.showModal).not.toHaveBeenCalled();
        expect(deps.root).not.toHaveBeenCalled();
    });

    it('"No", no answer yet: a loading state, no text that can be wrong; then the answer "there"', () => {
        open([account]);
        tap('backup-card-no');
        expect(BackendService.needXApp).toHaveBeenCalledWith(ORDER);
        expect(tree.root.instance.state.cardQuestion).toBe('checking');
        expect(ids('backup-order-checking')).toHaveLength(1);
        expect(text()).not.toContain(Localize.t('tangemBackup.cardOrderBody'));
        expect(text()).not.toContain(flat('cardExplainBody'));
        expect(tree.root.findAllByProps({ testID: 'backup-order-open' })).toHaveLength(0);
        // an answer for another xApp changes nothing
        act(() => listener!());
        expect(tree.root.instance.state.cardQuestion).toBe('checking');
        BackendService.isXAppAvailable.mockReturnValue(true);
        act(() => listener!());
        expect(tree.root.instance.state.cardQuestion).toBe('order');
        expect(stopListening).toHaveBeenCalled();
        // the time limit that is over later changes nothing
        act(() => jest.advanceTimersByTime(BackupTangemCard.ORDER_CHECK_MS + 100));
        expect(tree.root.instance.state.cardQuestion).toBe('order');
    });

    it('"No", the order page is not there, the request fails or takes too long: the cards text only', () => {
        open([account]);
        tap('backup-card-no');
        act(() => jest.advanceTimersByTime(BackupTangemCard.ORDER_CHECK_MS - 100));
        expect(tree.root.instance.state.cardQuestion).toBe('checking');
        act(() => jest.advanceTimersByTime(200));
        expect(tree.root.instance.state.cardQuestion).toBe('explain');
        expect(text()).toContain(flat('cardExplainBody'));
        // no order text and no button to order: one button, back
        expect(text()).not.toContain(Localize.t('tangemBackup.cardOrderBody'));
        expect(tree.root.findAllByProps({ testID: 'backup-order-open' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'backup-order-not-now' })).toHaveLength(0);
        expect(tree.root.findByProps({ testID: 'backup-card-back' }).props.label).toBe(Localize.t('global.back'));
        expect(stopListening).toHaveBeenCalled();
        expect(Navigator.showModal).not.toHaveBeenCalled();
        // an answer that comes after the time limit does not change the screen under the user
        BackendService.isXAppAvailable.mockReturnValue(true);
        act(() => listener!());
        expect(tree.root.instance.state.cardQuestion).toBe('explain');
    });

    it('one step back from the cards text is the question again', () => {
        open([account]);
        tap('backup-card-no');
        expect(tree.root.instance.canAskAgain()).toBe(true);
        act(() => tree.root.instance.askAgain());
        expect(tree.root.instance.state.cardQuestion).toBe('ask');
        expect(tree.root.instance.canAskAgain()).toBe(false);
        // the check that ran is over
        act(() => jest.advanceTimersByTime(BackupTangemCard.ORDER_CHECK_MS + 100));
        expect(tree.root.instance.state.cardQuestion).toBe('ask');
    });

    it('the texts are in every language, with no marketing words in the English text', () => {
        const keys = [
            'cardAskTitle', 'cardAskBody', 'cardAskYes', 'cardAskNo', 'cardExplainTitle', 'cardExplainBody',
            'cardOrderBody', 'cardOrderOpen', 'cardOrderNotNow',
        ];
        const english = require('@locale/en.json').tangemBackup;
        for (const key of keys) expect(english[key]).not.toMatch(/ultimate|unmatched|best|most secure/i);
        const files = require('fs').readdirSync(`${__dirname}/../../../../../locale/translations`);
        const languages = files.filter((file: string) => file.endsWith('.json'));
        expect(languages.length).toBeGreaterThan(50);
        for (const file of languages) {
            const path = `${__dirname}/../../../../../locale/translations/${file}`;
            const translated = JSON.parse(require('fs').readFileSync(path, 'utf-8')).tangemBackup;
            for (const key of keys) {
                expect([file, key, typeof translated[key]]).toEqual([file, key, 'string']);
                expect([file, key, translated[key].trim().length > 0]).toEqual([file, key, true]);
            }
        }
    });
});
