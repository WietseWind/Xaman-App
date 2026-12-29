/**
 * Issue 884: a Tangem card as the back-up of an account that is not a card. The account has its own key in the
 * app and signs the change of its regular key with it: one card scan, no original card.
 */
import { utils } from 'xrpl-accountlib';
import { Card } from 'tangem-sdk-react-native';
import { AccessLevels, AccountTypes } from '@store/types';
import { GetWalletDerivedPublicKey } from '@common/utils/tangem';
import { canAddBackupCardWithOwnKey, TangemBackupError } from '@common/utils/tangemBackup';
import fixtures from '@common/utils/__tests__/fixtures/tangem.cards.json';
import { BackupDependencies, BackupRoot, TangemBackupFlow } from '../flow';

// Public, synthetic card data only.
const base = fixtures.multiCurrency.android as unknown as Card;
const backupCard = {
    ...base,
    cardId: 'BACKUP',
    settings: { ...base.settings, isHDWalletAllowed: false },
    wallets: [
        {
            ...base.wallets[0],
            publicKey: 'EDB4E6AC653A4D4B489466C478B7B3266C9D1D128B7EDCF7C0A453DAE68C931AB1',
        },
    ],
} as Card;
const cardAddress = utils.deriveAddress(GetWalletDerivedPublicKey(backupCard));
// the account of the user: not a card
const source = { address: 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb', label: 'Savings', card: {} as Card };
const cardAccount = {
    address: cardAddress,
    label: 'Back-up card',
    type: AccountTypes.Tangem,
    accessLevel: AccessLevels.Full,
    additionalInfo: backupCard,
};

const setup = (rootChanges: Partial<BackupRoot> = {}, accounts: any[] = []) => {
    let root: BackupRoot = {
        Account: source.address,
        Balance: '100000000',
        Flags: 0,
        Sequence: 10,
        LedgerIndex: 1000,
        ...rootChanges,
    };
    let network = { id: 'xahau-test', key: 'XAHAUTESTNET', networkId: 21338, definitionsHash: 'definitions' };
    const events: string[] = [];
    const deps: BackupDependencies = {
        network: () => network,
        valid: () => true,
        root: jest.fn(async () => ({ ...root })),
        ledger: () => ({ Fee: 12, LastLedger: 1000 }),
        fee: jest.fn(async () => '12'),
        accounts: () => accounts,
        save: jest.fn(async () => cardAccount),
        start: jest.fn(async () => {
            events.push('start');
        }),
        stop: jest.fn(async () => {
            events.push('stop');
        }),
        scan: jest.fn(async () => {
            events.push('scan');
            return backupCard;
        }),
        confirmImport: jest.fn(async () => true),
        create: jest.fn(async () => backupCard),
        sign: jest.fn(async () => {
            events.push('sign');
            return { id: 'HASH', signedTransaction: 'BLOB' };
        }),
        abort: jest.fn(),
        submit: jest.fn(async () => ({})),
        lookup: jest.fn(async () => ({})),
        refresh: jest.fn(async () => undefined),
    };
    const flow = new TangemBackupFlow(source, deps, jest.fn(), undefined, true);
    return {
        flow,
        deps,
        events,
        root: (changes: Partial<BackupRoot>) => {
            root = { ...root, ...changes };
        },
        network: (changes: Partial<typeof network>) => {
            network = { ...network, ...changes };
        },
    };
};

describe('back-up card for an account with its own key: the entry', () => {
    const account = {
        type: AccountTypes.Regular,
        accessLevel: AccessLevels.Full,
        balance: 50,
        sequence: 10,
        regularKey: undefined,
        flags: { disableMasterKey: false },
    };
    it('is there for an activated account with its own key and no regular key', () => {
        expect(canAddBackupCardWithOwnKey(account)).toBe(true);
        expect(canAddBackupCardWithOwnKey({ ...account, balance: 0 })).toBe(true);
    });
    it.each([
        ['a Tangem card account', { type: AccountTypes.Tangem }],
        ['a read-only account', { accessLevel: AccessLevels.Readonly }],
        ['an account with a regular key', { regularKey: cardAddress }],
        ['an account that is not activated on this network', { balance: 0, sequence: 0 }],
        ['an account with a disabled master key', { flags: { disableMasterKey: true } }],
    ])('is not there for %s', (_name, changes) => {
        expect(canAddBackupCardWithOwnKey({ ...account, ...changes } as any)).toBe(false);
    });
});

describe('back-up card for an account with its own key: the flow', () => {
    it('goes from the start to the scan of the one card: there is no original card to scan', async () => {
        const { flow, deps } = setup();
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'backup', sourceVerified: true, error: undefined });
        expect(deps.scan).not.toHaveBeenCalled();
        await flow.scanSource();
        expect(flow.state).toMatchObject({ step: 'backup', error: 'sourceUnavailable' });
        expect(deps.scan).not.toHaveBeenCalled();
    });

    // issue 901
    it.each([
        ['an empty card', []],
        ['a card with a wallet', backupCard.wallets],
    ])('stops %s that did not pass the card check, before anything is written or made', async (_name, wallets) => {
        const { flow, deps } = setup();
        await flow.start();
        deps.scan = jest.fn(async () => ({
            ...backupCard,
            wallets,
            attestation: { ...backupCard.attestation, cardKeyAttestation: 'failed' },
        })) as any;
        await flow.scanBackup();
        expect(flow.state).toMatchObject({ step: 'backup', error: 'cardCheckFailed', busy: false });
        expect(flow.state.backup).toBeUndefined();
        expect(deps.confirmImport).not.toHaveBeenCalled();
        expect(deps.create).not.toHaveBeenCalled();
        expect(deps.save).not.toHaveBeenCalled();
        await flow.review();
        expect(flow.state.transaction).toBeUndefined();
        expect(deps.sign).not.toHaveBeenCalled();
        expect(deps.submit).not.toHaveBeenCalled();
    });

    it('scans one card, builds the SetRegularKey for the address of the card, and the own key signs it', async () => {
        const { flow, deps, events, root } = setup();
        await flow.start();
        await flow.scanBackup();
        expect(flow.state.step).toBe('ready');
        expect(flow.state.backup).toMatchObject({ account: cardAccount, newlyAdded: true });
        expect(deps.save).toHaveBeenCalledWith(backupCard, cardAddress, GetWalletDerivedPublicKey(backupCard));
        await flow.review();
        const transaction = {
            TransactionType: 'SetRegularKey',
            Account: source.address,
            RegularKey: cardAddress,
            Fee: '12',
            Sequence: 10,
            LastLedgerSequence: 1150,
            NetworkID: 21338,
        };
        expect(flow.state).toMatchObject({ step: 'review', transaction });
        deps.submit = jest.fn(async () => {
            root({ RegularKey: cardAddress, LedgerIndex: 1002 });
            return {};
        });
        await flow.sign();
        expect(deps.sign).toHaveBeenCalledWith(source.card, transaction);
        expect(deps.submit).toHaveBeenCalledWith('BLOB', 'HASH');
        expect(deps.refresh).toHaveBeenCalledWith(expect.objectContaining({ RegularKey: cardAddress }));
        expect(flow.state).toMatchObject({ step: 'done', error: undefined });
        // one card session (the scan); the signature is not a card operation
        expect(events).toEqual(['start', 'scan', 'stop', 'sign']);
    });

    it('does not replace a regular key that the account has on the ledger', async () => {
        const { flow, deps } = setup({ RegularKey: 'rrrrrrrrrrrrrrrrrrrrBZbvji' });
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'intro', error: 'accountChanged' });
        expect(deps.scan).not.toHaveBeenCalled();
    });

    it.each([
        ['is not activated on this network', 'notActivated'],
        ['cannot be read (the node is gone)', 'unavailable'],
    ] as const)('stops at the start when the account %s', async (_name, code) => {
        const { flow, deps } = setup();
        deps.root = jest.fn(async () => {
            throw new TangemBackupError(code);
        });
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'intro', error: code });
    });

    it('stops at the start when the master key is disabled: the own key cannot sign the change', async () => {
        const { flow } = setup({ Flags: 0x00100000 });
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'intro', error: 'masterDisabled' });
    });

    it('uses a card that is an account in the app already, with no question and no new account', async () => {
        const { flow, deps } = setup({}, [cardAccount]);
        await flow.start();
        await flow.scanBackup();
        expect(deps.confirmImport).not.toHaveBeenCalled();
        expect(deps.save).not.toHaveBeenCalled();
        expect(flow.state.backup).toMatchObject({ account: cardAccount, newlyAdded: false });
    });

    it('asks before it takes a card whose account is in the app as read-only', async () => {
        const readOnly = { address: cardAddress, type: AccountTypes.Regular, accessLevel: AccessLevels.Readonly };
        const { flow, deps } = setup({}, [readOnly]);
        deps.confirmImport = jest.fn(async () => false);
        await flow.start();
        await flow.scanBackup();
        expect(deps.confirmImport).toHaveBeenCalledWith(backupCard, false);
        expect(deps.save).not.toHaveBeenCalled();
        expect(flow.state.step).toBe('backup');
    });

    it('refuses a card whose address is the address of the account itself', async () => {
        const own = { ...source, address: cardAddress };
        const { deps } = setup();
        const flow = new TangemBackupFlow(own, deps, jest.fn(), undefined, true);
        deps.root = jest.fn(async () => ({
            Account: cardAddress, Balance: '100000000', Flags: 0, Sequence: 10, LedgerIndex: 1000,
        }));
        await flow.start();
        await flow.scanBackup();
        expect(flow.state).toMatchObject({ step: 'backup', error: 'sameCard' });
        expect(deps.save).not.toHaveBeenCalled();
    });

    it('refuses a card whose address is an account with its own key in the app', async () => {
        const software = { address: cardAddress, type: AccountTypes.Regular, accessLevel: AccessLevels.Full };
        const { flow, deps } = setup({}, [software]);
        await flow.start();
        await flow.scanBackup();
        expect(flow.state).toMatchObject({ step: 'backup', error: 'softwareAccount' });
        expect(deps.save).not.toHaveBeenCalled();
    });

    it('makes a wallet on an empty card after the question, as the two card flow does', async () => {
        const { flow, deps, events } = setup();
        const empty = { ...backupCard, wallets: [] };
        deps.scan = jest.fn(async () => empty);
        deps.create = jest.fn(async () => {
            events.push('create');
            return backupCard;
        });
        await flow.start();
        await flow.scanBackup();
        expect(deps.confirmImport).toHaveBeenCalledWith(empty, true);
        expect(events).toEqual(['start', 'stop', 'start', 'create', 'stop']);
        expect(flow.state.backup).toMatchObject({ createdWallet: true });
    });

    it('stays at the scan when the user cancels the scan', async () => {
        const { flow, deps } = setup();
        deps.scan = jest.fn(async () => {
            throw Object.assign(new Error('The user cancelled the operation'), { code: '50002' });
        });
        await flow.start();
        await flow.scanBackup();
        expect(flow.state).toMatchObject({ step: 'backup', error: 'cancelled' });
        expect(flow.state.backup).toBeUndefined();
    });

    it('stays at the review and sends nothing when the user closes the signing', async () => {
        const { flow, deps } = setup();
        deps.sign = jest.fn(async () => {
            throw new TangemBackupError('dismissed');
        });
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        await flow.sign();
        expect(flow.state).toMatchObject({ step: 'review', error: 'dismissed', busy: false });
        expect(deps.submit).not.toHaveBeenCalled();
        // and the user can sign again
        deps.sign = jest.fn(async () => ({ id: 'HASH', signedTransaction: 'BLOB' }));
        await flow.sign();
        expect(deps.submit).toHaveBeenCalledTimes(1);
    });

    it('does not pay when the balance is below the fee', async () => {
        const { flow, deps } = setup({ Balance: '5' });
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        expect(flow.state).toMatchObject({ step: 'ready', error: 'insufficientFee' });
        expect(deps.sign).not.toHaveBeenCalled();
    });

    it('goes back to the card step when the ledger refused the transaction', async () => {
        const { flow, deps, root } = setup();
        deps.lookup = jest.fn(async () => ({ validated: true, meta: { TransactionResult: 'tecNO_PERMISSION' } }));
        deps.submit = jest.fn(async () => {
            root({ LedgerIndex: 1002 });
            return {};
        });
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        await flow.sign();
        expect(flow.state).toMatchObject({ step: 'ready', error: 'failed', transaction: undefined });
        expect(deps.refresh).not.toHaveBeenCalled();
    });

    it('keeps checking when the node is gone after the submit, and ends when the ledger shows the key', async () => {
        const { flow, deps, root } = setup();
        deps.submit = jest.fn(async () => {
            throw new Error('socket closed');
        });
        deps.lookup = jest.fn(async () => {
            throw new Error('socket closed');
        });
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        await flow.sign();
        expect(flow.state).toMatchObject({ step: 'checking' });
        // no second signature while the first one waits
        await flow.sign();
        expect(deps.sign).toHaveBeenCalledTimes(1);
        root({ RegularKey: cardAddress, LedgerIndex: 1003 });
        await flow.checkStatus();
        expect(flow.state).toMatchObject({ step: 'done', error: undefined });
    });

    it('stops when the network changed before the signature', async () => {
        const { flow, deps, network } = setup();
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        network({ id: 'xrpl-main', key: 'MAINNET', networkId: 0 });
        await flow.sign();
        expect(flow.state).toMatchObject({ error: 'contextChanged' });
        expect(deps.sign).not.toHaveBeenCalled();
        expect(deps.submit).not.toHaveBeenCalled();
    });

    it('ends a signature that waits for the user when the screen closes (app lock), and sends nothing', async () => {
        const { flow, deps } = setup();
        let end: (error: Error) => void = () => undefined;
        deps.sign = jest.fn(() => new Promise<any>((_resolve, reject) => {
            end = reject;
        }));
        deps.abort = jest.fn(() => end(new TangemBackupError('contextChanged')));
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        const signing = flow.sign();
        await Promise.resolve();
        await flow.exit();
        await signing;
        expect(deps.abort).toHaveBeenCalled();
        expect(deps.submit).not.toHaveBeenCalled();
    });

    it('one step back from the review, then from the summary to the scan', async () => {
        const { flow } = setup();
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        flow.back();
        expect(flow.state).toMatchObject({ step: 'ready', transaction: undefined });
        flow.back();
        expect(flow.state.step).toBe('backup');
    });
});
