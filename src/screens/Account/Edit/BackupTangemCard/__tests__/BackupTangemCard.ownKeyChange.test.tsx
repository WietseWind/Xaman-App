/**
 * Issue 884, follow-up: the back-up card screen when an account with its own key replaces or removes its card.
 * Each text is tied to the transaction that the step builds and to the result.
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { BackHandler, Text } from 'react-native';
import { utils } from 'xrpl-accountlib';
import { Card } from 'tangem-sdk-react-native';
import { AccessLevels, AccountTypes } from '@store/types';
import { GetWalletDerivedPublicKey } from '@common/utils/tangem';
import { TangemBackupError } from '@common/utils/tangemBackup';
import fixtures from '@common/utils/__tests__/fixtures/tangem.cards.json';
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
jest.mock('@services/BackendService', () => ({
    __esModule: true,
    default: { isXAppAvailable: jest.fn(), needXApp: jest.fn(), onXApp: jest.fn() },
}));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: { recordError: jest.fn() } }));
jest.mock('@components/General/Button', () => ({ Button: 'Button' }));
jest.mock('@components/General/Footer', () => ({ Footer: 'Footer' }));
jest.mock('@components/General/Header', () => ({ Header: 'Header' }));
jest.mock('@components/General/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@components/General/Spacer', () => ({ Spacer: 'Spacer' }));
jest.mock('@components/General/InfoMessage', () => ({ InfoMessage: 'InfoMessage' }));


const cardOf = (cardId: string, publicKey?: string) =>
    ({
        ...fixtures.normalED.android,
        cardId,
        ...(publicKey ? { wallets: [{ ...fixtures.normalED.android.wallets[0], publicKey }] } : {}),
    }) as unknown as Card;
// the back-up card that the account has now, and the card that replaces it
const present = cardOf('PRESENT', 'B4E6AC653A4D4B489466C478B7B3266C9D1D128B7EDCF7C0A453DAE68C931AB1');
const replacement = cardOf('NEWCARD');
const presentAddress = utils.deriveAddress(GetWalletDerivedPublicKey(present));
const newAddress = utils.deriveAddress(GetWalletDerivedPublicKey(replacement));
const NETWORK = 'Xahau Testnet';
const account: any = {
    address: 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb',
    label: 'Savings',
    type: AccountTypes.Regular,
    accessLevel: AccessLevels.Full,
};
let deps: BackupDependencies;
let root: any;
let tree: renderer.ReactTestRenderer;
const next = () => tree.root.findByProps({ testID: 'backup-next' }).props;
const press = async () => {
    await act(async () => {
        await next().onPress();
    });
};
const byId = (testID: string) => tree.root.findAllByProps({ testID }).filter((node) => typeof node.type === 'string');
const text = () =>
    tree.root
        .findAllByType(Text)
        .flatMap((node) => node.props.children)
        .join(' ')
        .replace(/\s+/g, ' ');
const flat = (value: string) => value.replace(/\s+/g, ' ');
const t = (key: string) => flat(Localize.t(`tangemBackup.${key}`, { network: NETWORK }));
const body = () => flat(String(byId('backup-step-body')[0].props.children));
const alerts = () => jest.mocked(Navigator.showAlertModal).mock.calls.map(([alert]) => alert);
const open = async ({ removeKey, replaceKey }: { removeKey?: string; replaceKey?: string }) => {
    await act(async () => {
        tree = renderer.create(<BackupTangemCard account={account} removeKey={removeKey} replaceKey={replaceKey} />);
    });
};

beforeEach(() => {
    BackupTangemCard.QUIET_AFTER_CARD_MS = 0;
    jest.mocked(Navigator.showAlertModal).mockClear();
    StyleService.setTheme('light');
    Localize.setLocale('en');
    require('@store/repositories').AccountRepository.findOne.mockImplementation(({ address }: any) =>
        address === presentAddress
            ? { address, label: 'Old card', type: AccountTypes.Tangem, additionalInfo: present }
            : undefined,
    );
    root = {
        Account: account.address, Sequence: 10, Balance: '100000000', Flags: 0, LedgerIndex: 1000,
        RegularKey: presentAddress,
    };
    deps = {
        network: () => ({ id: 'xahau-test', key: 'XAHAUTESTNET', networkId: 21338, definitionsHash: 'test' }),
        valid: () => true,
        root: async () => root,
        ledger: () => ({ Fee: 12, LastLedger: 1000 }),
        fee: async () => '120',
        accounts: () => [],
        start: async () => undefined,
        stop: async () => undefined,
        scan: jest.fn(async () => replacement),
        confirmImport: jest.fn(async () => true),
        create: jest.fn(async () => replacement),
        save: jest.fn(async (_card, address) => ({ address, label: 'New card', type: AccountTypes.Tangem })),
        sign: jest.fn(async () => ({ id: 'HASH', signedTransaction: 'BLOB' })),
        abort: jest.fn(),
        submit: jest.fn(async () => ({})),
        lookup: jest.fn(async () => ({})),
        refresh: jest.fn(async () => undefined),
    };
    jest.mocked(nativeBackupDependencies).mockReturnValue(deps);
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as any);
});
afterEach(() => {
    act(() => tree.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
});
const common = {
    TransactionType: 'SetRegularKey', Account: account.address, Fee: '120', Sequence: 10, LastLedgerSequence: 1150,
    NetworkID: 21338,
};

describe('replace the back-up card of an account with its own key: text, transaction, result', () => {
    it('starts at the scan of the new card (the user confirmed before), with no second warning', async () => {
        await open({ replaceKey: presentAddress });
        expect(tree.root.instance.flow.replaceKey).toBe(presentAddress);
        expect(tree.root.instance.state.step).toBe('backup');
        expect(alerts()).toHaveLength(0);
        expect(body()).toBe(t('keyReplaceBackupBody'));
        expect(next().label).toBe(Localize.t('tangemBackup.scanBackup'));
        // the card that the account has now is on the screen from the first step
        expect(text()).toContain(Localize.t('tangemBackup.keyPresentCard'));
        expect(text()).toContain(presentAddress);
        expect(text()).toContain('PRESENT');
        expect(text()).not.toContain('original');
    });

    it('the review text says "the new card signs, the present card stops": the transaction does that', async () => {
        await open({ replaceKey: presentAddress });
        await press();
        expect(tree.root.instance.state.step).toBe('ready');
        await press();
        expect(tree.root.instance.state.step).toBe('review');
        // the text of the review
        expect(body()).toBe(t('keyReplaceReviewBody'));
        expect(body()).toContain(NETWORK);
        expect(byId('backup-connector')[0].props.children).toBe(Localize.t('tangemBackup.keyReplaceConnector'));
        // what the review shows: the present card, the new card, the network, the fee, the security block
        const screen = text();
        expect(screen).toContain(presentAddress);
        expect(screen).toContain(newAddress);
        expect(byId('backup-review-network')[0].props.children).toBe(NETWORK);
        expect(byId('backup-review-fee')[0].props.children).toBe('0.00012 XAH');
        expect(screen).toContain(Localize.t('payload.dangerTypeTitle'));
        // the transaction of that review: the new card is the regular key, nothing else changes
        const transaction = { ...common, RegularKey: newAddress };
        expect(tree.root.instance.state.transaction).toEqual(transaction);
        deps.submit = jest.fn(async () => {
            root = { ...root, RegularKey: newAddress, LedgerIndex: 1002 };
            return {};
        });
        await press();
        expect(deps.sign).toHaveBeenCalledTimes(1);
        expect(deps.sign).toHaveBeenCalledWith({}, transaction);
        // the result, and what the done step says
        expect(tree.root.instance.state.step).toBe('done');
        expect(deps.refresh).toHaveBeenCalledWith(expect.objectContaining({ RegularKey: newAddress }));
        expect(body()).toBe(t('keyReplaceDoneBody'));
        expect(text()).toContain(newAddress);
        expect(text()).not.toContain(presentAddress);
        expect(next().label).toBe(Localize.t('global.done'));
    });

    it('the card that is the back-up card now is refused with its text, and the scan can start again', async () => {
        deps.scan = jest.fn(async () => present);
        await open({ replaceKey: presentAddress });
        await press();
        expect(tree.root.instance.state).toMatchObject({ step: 'backup', error: 'sameCard' });
        expect(alerts().pop()!.text).toBe(Localize.t('tangemBackup.sameCard'));
        expect(deps.save).not.toHaveBeenCalled();
        expect(next().label).toBe(Localize.t('tangemBackup.scanBackup'));
    });

    it('a disabled master key ends the flow before the scan, with the reason and a Close button', async () => {
        root = { ...root, Flags: 0x00100000 };
        await open({ replaceKey: presentAddress });
        expect(alerts().pop()!.text).toBe(Localize.t('tangemBackup.keyMasterDisabled'));
        expect(next().label).toBe(Localize.t('global.close'));
        await press();
        expect(deps.scan).not.toHaveBeenCalled();
    });

    it('another key on the ledger ends the flow before the scan', async () => {
        root = { ...root, RegularKey: 'rrrrrrrrrrrrrrrrrrrrBZbvji' };
        await open({ replaceKey: presentAddress });
        expect(alerts().pop()!.text).toBe(Localize.t('tangemBackup.contextChanged'));
        expect(next().label).toBe(Localize.t('global.close'));
    });

    it('a node that does not answer: the screen says what the replacement does, and "Start" tries again', async () => {
        const answer = deps.root;
        deps.root = async () => {
            throw new TangemBackupError('unavailable');
        };
        await open({ replaceKey: presentAddress });
        expect(tree.root.instance.state).toMatchObject({ step: 'intro', error: 'unavailable' });
        expect(body()).toBe(t('keyReplaceWarning'));
        expect(text()).not.toContain('3. Sign with this account');
        deps.root = answer;
        await press();
        // no warning of the set-up: this is a replacement
        expect(alerts().filter((alert) => alert.testID === 'backup-own-key-warning')).toHaveLength(0);
        expect(tree.root.instance.state.step).toBe('backup');
    });

    it('closing the signing shows no alert and sends nothing', async () => {
        deps.sign = jest.fn(async () => {
            throw new TangemBackupError('dismissed');
        });
        await open({ replaceKey: presentAddress });
        await press();
        await press();
        await press();
        expect(tree.root.instance.state).toMatchObject({ step: 'review', error: 'dismissed' });
        expect(alerts()).toHaveLength(0);
        expect(deps.submit).not.toHaveBeenCalled();
    });
});

describe('remove the back-up card of an account with its own key: text, transaction, result', () => {
    it('the review text says "the card can no longer sign": the transaction has no regular key', async () => {
        await open({ removeKey: presentAddress });
        expect(tree.root.instance.state.step).toBe('review');
        expect(body()).toBe(t('keyRemoveBody'));
        expect(body()).toContain(NETWORK);
        const screen = text();
        expect(screen).toContain(Localize.t('tangemBackup.keyPresentCard'));
        expect(screen).toContain(presentAddress);
        expect(byId('backup-after-remove')[0].props.children).toBe(Localize.t('tangemBackup.keyAfterRemove'));
        expect(byId('backup-review-network')[0].props.children).toBe(NETWORK);
        expect(byId('backup-review-fee')[0].props.children).toBe('0.00012 XAH');
        expect(screen).toContain(Localize.t('payload.dangerTypeTitle'));
        // no original card in this variant: the own key signs, with no scan
        expect(screen).not.toContain('original');
        expect(next().label).toBe(Localize.t('global.confirm'));
        expect(next().icon).toBeUndefined();
        // the transaction of that review: no card, nothing else changes
        expect(tree.root.instance.state.transaction).toEqual(common);
        deps.submit = jest.fn(async () => {
            root = { ...root, RegularKey: undefined, LedgerIndex: 1002 };
            return {};
        });
        await press();
        expect(deps.sign).toHaveBeenCalledWith({}, common);
        expect(deps.scan).not.toHaveBeenCalled();
        expect(tree.root.instance.state.step).toBe('done');
        expect(deps.refresh).toHaveBeenCalledWith(expect.not.objectContaining({ RegularKey: expect.anything() }));
        expect(body()).toBe(t('keyRemoveDoneBody'));
        expect(text()).toContain(Localize.t('tangemBackup.removeDoneTitle'));
        expect(text()).not.toContain(presentAddress);
        expect(next().label).toBe(Localize.t('global.done'));
    });

    it('a disabled master key ends the flow with the reason, and nothing is signed', async () => {
        root = { ...root, Flags: 0x00100000 };
        await open({ removeKey: presentAddress });
        expect(alerts().pop()!.text).toBe(Localize.t('tangemBackup.keyMasterDisabled'));
        expect(next().label).toBe(Localize.t('global.close'));
        await press();
        expect(deps.sign).not.toHaveBeenCalled();
    });

    it('a node that does not answer: "Start" tries again, with no warning of the set-up', async () => {
        const answer = deps.root;
        deps.root = async () => {
            throw new TangemBackupError('unavailable');
        };
        await open({ removeKey: presentAddress });
        expect(tree.root.instance.state).toMatchObject({ step: 'intro', error: 'unavailable' });
        deps.root = answer;
        await press();
        expect(alerts().filter((alert) => alert.testID === 'backup-own-key-warning')).toHaveLength(0);
        expect(tree.root.instance.state.step).toBe('review');
    });

    it('a card account keeps its removal: the original card signs with a scan', async () => {
        const card = { ...account, type: AccountTypes.Tangem, additionalInfo: cardOf('SOURCE') };
        await act(async () => {
            tree = renderer.create(<BackupTangemCard account={card} removeKey={presentAddress} />);
        });
        expect(text()).toContain(flat(Localize.t('tangemBackup.removeBody')));
        expect(next().label).toBe(Localize.t('tangemBackup.scanOriginal'));
        expect(next().icon).toBe('IconScanCard');
        expect(byId('backup-own-key-review')).toHaveLength(0);
        expect(tree.root.instance.flow.replaceKey).toBeUndefined();
    });
});

describe('the texts of the change of the back-up card with the own key', () => {
    const keys = [
        'choicesBodyKey', 'choicesBodyCard', 'choiceReplace', 'choiceIdentify', 'choiceRemoveKey', 'choiceRemoveCard',
        'removeWarning', 'keyCannotChange', 'keyRemoveWarning', 'keyRemoveConfirm', 'keyReplaceWarning',
        'keySignerListNote', 'keyRemoveBody', 'keyRemoveDoneBody', 'keyReplaceBackupBody', 'keyReplaceReviewBody',
        'keyReplaceDoneBody', 'keyPresentCard', 'keyAfterRemove', 'keyReplaceConnector',
    ];
    const english = require('@locale/en.json').tangemBackup;

    it('use plain words: the ledger terms are only in brackets, after the plain words', () => {
        const earlier = ['keyWarning', 'keyReviewBody', 'keyMasterDisabled', 'keyIntroBody', 'keyDoneBody'];
        for (const key of [...keys, ...earlier]) {
            const outside = english[key].replace(/\([^)]*\)/g, '');
            for (const term of ['Regular Key', 'regular key', 'master key', 'SetRegularKey', 'signer list']) {
                expect([key, term, outside.includes(term)]).toEqual([key, term, false]);
            }
        }
    });

    it('are in every language, with the network name', () => {
        const files = require('fs').readdirSync(`${__dirname}/../../../../../locale/translations`);
        const languages = files.filter((file: string) => file.endsWith('.json'));
        expect(languages.length).toBeGreaterThan(50);
        for (const file of languages) {
            const path = `${__dirname}/../../../../../locale/translations/${file}`;
            const translated = JSON.parse(require('fs').readFileSync(path, 'utf-8')).tangemBackup;
            for (const key of keys) {
                expect([file, key, typeof translated[key]]).toEqual([file, key, 'string']);
                expect([file, key, (translated[key].match(/%\{network\}/g) || []).length]).toEqual([
                    file, key, (english[key].match(/%\{network\}/g) || []).length,
                ]);
                // the sheet has the explanation now: the text of the system sheet is gone
                expect([file, translated.keyChangeChoices]).toEqual([file, undefined]);
                if (!file.startsWith('en')) {
                    expect([file, key, translated[key] !== english[key]]).toEqual([file, key, true]);
                }
            }
        }
    });
});
