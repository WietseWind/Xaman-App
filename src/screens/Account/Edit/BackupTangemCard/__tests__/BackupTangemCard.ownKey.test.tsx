/**
 * Issue 884: the back-up card screen for an account that is not a card (it signs with its own key in the app).
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { BackHandler, Image, Text } from 'react-native';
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

const backup = { ...fixtures.normalED.android, cardId: 'BACKUP' } as unknown as Card;
const destination = utils.deriveAddress(GetWalletDerivedPublicKey(backup));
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
const text = () =>
    tree.root
        .findAllByType(Text)
        .flatMap((node) => node.props.children)
        .join(' ')
        .replace(/\s+/g, ' ');
const alerts = () => jest.mocked(Navigator.showAlertModal).mock.calls.map(([alert]) => alert);
/** Start → the warning → "I understand". */
const start = async () => {
    await press();
    await act(async () => {
        await alerts().find((alert) => alert.testID === 'backup-own-key-warning')!.buttons[1].onPress!();
    });
};
const toReview = async () => {
    await start();
    await press();
    await press();
};

beforeEach(() => {
    BackupTangemCard.QUIET_AFTER_CARD_MS = 0;
    jest.mocked(Navigator.showAlertModal).mockClear();
    StyleService.setTheme('light');
    Localize.setLocale('en');
    root = { Account: account.address, Sequence: 10, Balance: '100000000', Flags: 0, LedgerIndex: 1000 };
    deps = {
        network: () => ({ id: 'xahau-test', key: 'XAHAUTESTNET', networkId: 21338, definitionsHash: 'test' }),
        valid: () => true,
        root: async () => root,
        ledger: () => ({ Fee: 12, LastLedger: 1000 }),
        fee: async () => '120',
        accounts: () => [],
        start: async () => undefined,
        stop: async () => undefined,
        scan: jest.fn(async () => backup),
        confirmImport: jest.fn(async () => true),
        create: jest.fn(async () => backup),
        save: jest.fn(async (_card, address) => ({
            address,
            label: Localize.t('tangemBackup.title'),
            type: AccountTypes.Tangem,
        })),
        sign: jest.fn(async () => ({ id: 'HASH', signedTransaction: 'BLOB' })),
        abort: jest.fn(),
        submit: jest.fn(async () => ({})),
        lookup: jest.fn(async () => ({})),
        refresh: jest.fn(async () => undefined),
    };
    jest.mocked(nativeBackupDependencies).mockReturnValue(deps);
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as any);
    act(() => {
        tree = renderer.create(<BackupTangemCard account={account} />);
    });
});
afterEach(() => {
    act(() => tree.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('back-up card screen for an account with its own key', () => {
    it('asks for the own key variant of the card operations', () => {
        expect(nativeBackupDependencies).toHaveBeenCalledWith(account, expect.any(Function), true);
        expect(tree.root.instance.flow.ownKey).toBe(true);
        expect(tree.root.instance.flow.source.card).toEqual({});
    });

    it('explains what the card is for, names the network, and shows one card', () => {
        const screen = text();
        expect(screen).toContain(Localize.t('tangemBackup.keyIntroTitle'));
        expect(screen).toContain(Localize.t('tangemBackup.keyIntroBody', { network: 'Xahau Testnet' }));
        expect(screen).toContain('on Xahau Testnet');
        expect(screen).toContain('3. Sign with this account');
        expect(screen).not.toContain(Localize.t('tangemBackup.introBody'));
        expect(screen).not.toContain('original card');
        expect(screen).toContain(Localize.t('account.tangemSelectedAccount'));
        expect(screen).toContain('Savings');
        expect(tree.root.findAllByType(Image)).toHaveLength(1);
    });

    it('starts only after the user confirmed the warning about the secret of the account', async () => {
        await press();
        const warning = alerts()[0];
        expect(warning).toMatchObject({
            testID: 'backup-own-key-warning',
            type: 'warning',
            text: Localize.t('tangemBackup.keyWarning'),
        });
        expect(warning.text).toContain('still fully at risk');
        expect(warning.buttons.map((button) => button.text)).toEqual([
            Localize.t('global.cancel'),
            Localize.t('global.IUnderstand'),
        ]);
        // not confirmed: nothing started
        expect(text()).toContain(Localize.t('tangemBackup.keyIntroTitle'));
        expect(tree.root.instance.state.step).toBe('intro');
        // a second press while the warning is open shows no second warning
        await press();
        expect(alerts()).toHaveLength(1);
        // closed without the confirmation: the warning comes again at the next press
        act(() => warning.onDismissed?.());
        expect(tree.root.instance.state.step).toBe('intro');
        await press();
        expect(alerts()).toHaveLength(2);
        await act(async () => {
            await alerts()[1].buttons[1].onPress!();
        });
        expect(tree.root.instance.state.step).toBe('backup');
        expect(deps.scan).not.toHaveBeenCalled();
    });

    it('goes through one scan, the review of the key change, the signature and the result', async () => {
        jest.useFakeTimers();
        await start();
        expect(text()).toContain('Step 1 of 3');
        expect(text()).toContain(Localize.t('tangemBackup.keyBackupBody'));
        expect(next()).toMatchObject({ label: Localize.t('tangemBackup.scanBackup'), icon: 'IconScanCard' });
        await press();
        expect(deps.scan).toHaveBeenCalledTimes(1);
        expect(text()).toContain('Step 2 of 3');
        expect(text()).toContain(Localize.t('tangemBackup.keyReadyBody'));
        expect(text()).toContain(destination);
        expect(text()).toContain(Localize.t('tangemBackup.keyConnector'));
        expect(text()).not.toContain(Localize.t('tangemBackup.verified'));
        await press();
        // the review: a key change with full signing rights, on this network, with its fee
        const review = text();
        expect(review).toContain('Step 3 of 3');
        expect(review).toContain(Localize.t('tangemBackup.keyReviewTitle'));
        expect(review).toContain(Localize.t('tangemBackup.keyReviewBody', { network: 'Xahau Testnet' }));
        expect(review).toContain('it can sign all transactions and send all funds');
        expect(review).toContain(Localize.t('payload.dangerTypeTitle'));
        expect(review).toContain(Localize.t('payload.dangerTypeBody'));
        expect(tree.root.findByProps({ testID: 'backup-review-network' }).props.children).toBe('Xahau Testnet');
        expect(tree.root.findByProps({ testID: 'backup-review-fee' }).props.children).toBe('0.00012 XAH');
        expect(next()).toMatchObject({ label: Localize.t('global.confirm'), icon: undefined });
        deps.submit = jest.fn(async () => {
            root = { ...root, RegularKey: destination, LedgerIndex: 1002 };
            return {};
        });
        await press();
        expect(deps.sign).toHaveBeenCalledWith(
            {},
            expect.objectContaining({
                TransactionType: 'SetRegularKey',
                Account: account.address,
                RegularKey: destination,
                Fee: '120',
                NetworkID: 21338,
            }),
        );
        expect(deps.submit).toHaveBeenCalledWith('BLOB', 'HASH');
        const done = text();
        expect(done).toContain(Localize.t('tangemBackup.doneTitle'));
        expect(done).toContain(Localize.t('tangemBackup.keyDoneBody', { network: 'Xahau Testnet' }));
        expect(next().label).toBe(Localize.t('global.done'));
        expect(alerts().filter((alert) => alert.testID === 'backup-error-alert')).toHaveLength(0);
    });

    it('shows no alert when the user closes the signing, and stays at the review', async () => {
        deps.sign = jest.fn(async () => {
            throw new TangemBackupError('dismissed');
        });
        await toReview();
        await press();
        expect(tree.root.instance.state).toMatchObject({ step: 'review', error: 'dismissed', busy: false });
        expect(alerts().filter((alert) => alert.testID === 'backup-error-alert')).toHaveLength(0);
        expect(deps.submit).not.toHaveBeenCalled();
        expect(next()).toMatchObject({ label: Localize.t('global.confirm'), isDisabled: false });
    });

    // issue 901
    it('a card that did not pass the card check: the message with Support, no wallet, no change', async () => {
        deps.scan = jest.fn(async () => ({
            ...backup,
            attestation: { ...(backup as any).attestation, cardKeyAttestation: 'failed' },
        })) as any;
        await start();
        await press();
        expect(tree.root.instance.state).toMatchObject({ step: 'backup', error: 'cardCheckFailed', busy: false });
        const alert = alerts().pop()!;
        expect(alert).toMatchObject({
            testID: 'tangem-card-check-failed',
            type: 'error',
            title: Localize.t('tangemImportMsgs.checkFailedTitle'),
            text: Localize.t('tangemImportMsgs.checkFailedBackupBody'),
        });
        expect(alert.buttons.map((button) => button.text)).toEqual([
            Localize.t('tangemImportMsgs.existingButtonSupport'),
            Localize.t('global.close'),
        ]);
        expect(alerts().filter((item) => item.testID === 'backup-error-alert')).toHaveLength(0);
        expect(deps.confirmImport).not.toHaveBeenCalled();
        expect(deps.create).not.toHaveBeenCalled();
        expect(deps.save).not.toHaveBeenCalled();
        // the scan can start again, with another card
        expect(next().label).toBe(Localize.t('tangemBackup.scanBackup'));
    });

    it('tells that the card scan was cancelled, and the scan can start again', async () => {
        deps.scan = jest.fn(async () => {
            throw Object.assign(new Error('The user cancelled the operation'), { code: '50002' });
        });
        await start();
        await press();
        expect(alerts().pop()).toMatchObject({
            testID: 'backup-error-alert',
            type: 'warning',
            text: Localize.t('tangemBackup.cancelled'),
        });
        expect(next().label).toBe(Localize.t('tangemBackup.scanBackup'));
    });

    it.each([
        ['notActivated', 'keyNotActivated'],
        ['insufficientFee', 'keyInsufficientFee'],
    ] as const)('uses the text of this variant for "%s"', async (code, key) => {
        deps.root = async () => {
            throw new TangemBackupError(code);
        };
        await start();
        const alert = alerts().pop()!;
        expect(alert.text).toBe(Localize.t(`tangemBackup.${key}`));
        expect(alert.text).not.toContain('original');
    });

    it('a disabled master key ends the flow with the text of this variant and a Close button', async () => {
        root = { ...root, Flags: 0x00100000 };
        await start();
        expect(alerts().pop()!.text).toBe(Localize.t('tangemBackup.keyMasterDisabled'));
        expect(next().label).toBe(Localize.t('global.close'));
        expect(deps.scan).not.toHaveBeenCalled();
    });

    it('a regular key on the ledger ends the flow: nothing is replaced', async () => {
        root = { ...root, RegularKey: destination };
        await start();
        expect(alerts().pop()!.text).toBe(Localize.t('tangemBackup.contextChanged'));
        expect(next().label).toBe(Localize.t('global.close'));
    });

    it('a failed transaction is told, and the user is back at the card summary', async () => {
        deps.lookup = jest.fn(async () => ({ validated: true, meta: { TransactionResult: 'tecNO_PERMISSION' } }));
        await toReview();
        await press();
        expect(tree.root.instance.state).toMatchObject({ step: 'ready', error: 'failed' });
        expect(alerts().pop()).toMatchObject({ type: 'error', text: Localize.t('tangemBackup.retry') });
    });

    it('closing the screen (app lock, network change) ends a signature that waits', async () => {
        await toReview();
        act(() => tree.unmount());
        expect(deps.abort).toHaveBeenCalled();
        act(() => {
            tree = renderer.create(<BackupTangemCard account={account} />);
        });
    });

    it('has every text of this variant in every language, with the network name', () => {
        const keys = [
            'keyIntroTitle', 'keyIntroBody', 'keySteps', 'keyWarning', 'keyBackupBody', 'keyReadyBody',
            'keyReviewTitle', 'keyReviewBody', 'keyConnector', 'keyDoneBody', 'keyNotActivated',
            'keyMasterDisabled', 'keyInsufficientFee',
        ];
        const english = require('@locale/en.json').tangemBackup;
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
                if (!file.startsWith('en')) {
                    expect([file, key, translated[key] !== english[key]]).toEqual([file, key, true]);
                }
            }
        }
    });
});
