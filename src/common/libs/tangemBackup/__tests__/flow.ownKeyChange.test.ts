/**
 * Issue 884, follow-up: an account with its own key in the app replaces or removes its back-up card. The own
 * key of the account signs the change. Each state in which the change could leave the account with no key that
 * signs is a stop before the first scan.
 */
import { generate, utils } from 'xrpl-accountlib';
import { Card } from 'tangem-sdk-react-native';
import { AccessLevels, AccountTypes } from '@store/types';
import { GetWalletDerivedPublicKey } from '@common/utils/tangem';
import {
    ownKeyBackupCardState,
    ownKeyChangePreflight,
    ownKeyIsMasterKey,
    TangemBackupError,
} from '@common/utils/tangemBackup';
import fixtures from '@common/utils/__tests__/fixtures/tangem.cards.json';
import { BackupDependencies, BackupRoot, TangemBackupFlow } from '../flow';

// Public, synthetic card data only.
const base = fixtures.multiCurrency.android as unknown as Card;
const card = (cardId: string, publicKey: string) =>
    ({
        ...base,
        cardId,
        settings: { ...base.settings, isHDWalletAllowed: false },
        wallets: [{ ...base.wallets[0], publicKey }],
    }) as Card;
// the back-up card that the account has now, and the card that replaces it
const presentCard = card('PRESENT', 'EDB4E6AC653A4D4B489466C478B7B3266C9D1D128B7EDCF7C0A453DAE68C931AB1');
const newCard = card('NEWCARD', 'ED5F5AC8B98974A3CA843326D9B88CEBD0560177B973EE0B149F782CFAA06DC66A');
const presentAddress = utils.deriveAddress(GetWalletDerivedPublicKey(presentCard));
const newAddress = utils.deriveAddress(GetWalletDerivedPublicKey(newCard));
const source = { address: 'rQHGELnuopj4fWjsrbMA53ViqRLt5bS8Hb', label: 'Savings', card: {} as Card };
const account = (address: string, additionalInfo: Card) => ({
    address,
    label: 'Card',
    type: AccountTypes.Tangem,
    accessLevel: AccessLevels.Full,
    additionalInfo,
});
const presentAccount = account(presentAddress, presentCard);
const newAccount = account(newAddress, newCard);

const setup = (change: 'replace' | 'remove', rootChanges: Partial<BackupRoot> = {}) => {
    let root: BackupRoot = {
        Account: source.address,
        Balance: '100000000',
        Flags: 0,
        Sequence: 10,
        LedgerIndex: 1000,
        RegularKey: presentAddress,
        ...rootChanges,
    };
    const events: string[] = [];
    const deps: BackupDependencies = {
        network: () => ({ id: 'xahau-test', key: 'XAHAUTESTNET', networkId: 21338, definitionsHash: 'd' }),
        valid: () => true,
        root: jest.fn(async () => ({ ...root })),
        ledger: () => ({ Fee: 12, LastLedger: 1000 }),
        fee: jest.fn(async () => '12'),
        accounts: () => [presentAccount],
        save: jest.fn(async () => newAccount),
        start: jest.fn(async () => {
            events.push('start');
        }),
        stop: jest.fn(async () => {
            events.push('stop');
        }),
        scan: jest.fn(async () => {
            events.push('scan');
            return newCard;
        }),
        confirmImport: jest.fn(async () => true),
        create: jest.fn(async () => newCard),
        sign: jest.fn(async () => {
            events.push('sign');
            return { id: 'HASH', signedTransaction: 'BLOB' };
        }),
        abort: jest.fn(),
        submit: jest.fn(async () => ({})),
        lookup: jest.fn(async () => ({})),
        refresh: jest.fn(async () => undefined),
    };
    const flow =
        change === 'remove'
            ? new TangemBackupFlow(source, deps, jest.fn(), presentAddress, true)
            : new TangemBackupFlow(source, deps, jest.fn(), undefined, true, presentAddress);
    return {
        flow,
        deps,
        events,
        root: (changes: Partial<BackupRoot>) => {
            root = { ...root, ...changes };
        },
    };
};
const common = {
    TransactionType: 'SetRegularKey',
    Account: source.address,
    Fee: '12',
    Sequence: 10,
    LastLedgerSequence: 1150,
    NetworkID: 21338,
};

describe('replace the back-up card with the own key of the account', () => {
    // issue 901
    it('stops a new card that did not pass the card check: the present back-up card stays', async () => {
        const { flow, deps } = setup('replace');
        await flow.start();
        deps.scan = jest.fn(async () => ({
            ...newCard,
            attestation: { ...newCard.attestation, cardKeyAttestation: 'failed' },
        })) as any;
        await flow.scanBackup();
        expect(flow.state).toMatchObject({ step: 'backup', error: 'cardCheckFailed', existingKey: presentAddress });
        expect(flow.state.backup).toBeUndefined();
        expect(deps.confirmImport).not.toHaveBeenCalled();
        expect(deps.create).not.toHaveBeenCalled();
        expect(deps.save).not.toHaveBeenCalled();
        await flow.review();
        expect(flow.state.transaction).toBeUndefined();
        expect(deps.sign).not.toHaveBeenCalled();
        expect(deps.submit).not.toHaveBeenCalled();
    });

    it('one scan of the new card, a SetRegularKey to the address of the new card, signed by the own key', async () => {
        const { flow, deps, events, root } = setup('replace');
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'backup', existingKey: presentAddress, error: undefined });
        await flow.scanBackup();
        expect(flow.state.backup).toMatchObject({ account: newAccount });
        await flow.review();
        // the new card, and nothing else changes
        const transaction = { ...common, RegularKey: newAddress };
        expect(flow.state.transaction).toEqual(transaction);
        deps.submit = jest.fn(async () => {
            root({ RegularKey: newAddress, LedgerIndex: 1002 });
            return {};
        });
        await flow.sign();
        expect(deps.sign).toHaveBeenCalledWith(source.card, transaction);
        expect(deps.submit).toHaveBeenCalledWith('BLOB', 'HASH');
        expect(deps.refresh).toHaveBeenCalledWith(expect.objectContaining({ RegularKey: newAddress }));
        expect(flow.state).toMatchObject({ step: 'done', error: undefined });
        // one card session: the scan of the new card. No card signs.
        expect(events).toEqual(['start', 'scan', 'stop', 'sign']);
    });

    it('stops before the scan when the master key is disabled', async () => {
        const { flow, deps } = setup('replace', { Flags: 0x00100000 });
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'intro', error: 'masterDisabled' });
        expect(deps.scan).not.toHaveBeenCalled();
    });

    it.each([
        ['another key', 'rrrrrrrrrrrrrrrrrrrrBZbvji'],
        ['no key', undefined],
    ])('stops before the scan when the ledger has %s in place of the card of the screen', async (_name, key) => {
        const { flow, deps } = setup('replace', { RegularKey: key });
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'intro', error: 'accountChanged' });
        expect(deps.scan).not.toHaveBeenCalled();
    });

    it('refuses the card that is the back-up card now, and saves nothing', async () => {
        const { flow, deps } = setup('replace');
        deps.scan = jest.fn(async () => presentCard);
        await flow.start();
        await flow.scanBackup();
        expect(flow.state).toMatchObject({ step: 'backup', error: 'sameCard' });
        expect(deps.save).not.toHaveBeenCalled();
        expect(deps.confirmImport).not.toHaveBeenCalled();
    });

    it('stops before the signature when the key on the ledger changed after the scan', async () => {
        const { flow, deps, root } = setup('replace');
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        root({ RegularKey: 'rrrrrrrrrrrrrrrrrrrrBZbvji' });
        await flow.sign();
        expect(flow.state).toMatchObject({ error: 'accountChanged' });
        expect(deps.sign).not.toHaveBeenCalled();
    });

    it('stops before the signature when the master key was disabled after the review', async () => {
        const { flow, deps, root } = setup('replace');
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        root({ Flags: 0x00100000 });
        await flow.sign();
        expect(flow.state).toMatchObject({ error: 'masterDisabled' });
        expect(deps.sign).not.toHaveBeenCalled();
        expect(deps.submit).not.toHaveBeenCalled();
    });

    it('sends nothing when the user closes the signing, and when the screen closes during it', async () => {
        const { flow, deps } = setup('replace');
        deps.sign = jest.fn(async () => {
            throw new TangemBackupError('dismissed');
        });
        await flow.start();
        await flow.scanBackup();
        await flow.review();
        await flow.sign();
        expect(flow.state).toMatchObject({ step: 'review', error: 'dismissed' });
        let end: (error: Error) => void = () => undefined;
        deps.sign = jest.fn(() => new Promise<any>((_resolve, reject) => {
            end = reject;
        }));
        deps.abort = jest.fn(() => end(new TangemBackupError('contextChanged')));
        const signing = flow.sign();
        await Promise.resolve();
        await flow.exit();
        await signing;
        expect(deps.abort).toHaveBeenCalled();
        expect(deps.submit).not.toHaveBeenCalled();
    });
});

describe('remove the back-up card with the own key of the account', () => {
    it('no scan: a SetRegularKey without a regular key, signed by the own key', async () => {
        const { flow, deps, events, root } = setup('remove');
        await flow.start();
        // no card, and nothing else changes
        expect(flow.state).toMatchObject({ step: 'review', error: undefined });
        expect(flow.state.transaction).toEqual(common);
        expect(flow.state.transaction).not.toHaveProperty('RegularKey');
        deps.submit = jest.fn(async () => {
            root({ RegularKey: undefined, LedgerIndex: 1002 });
            return {};
        });
        await flow.sign();
        expect(deps.sign).toHaveBeenCalledWith(source.card, common);
        expect(deps.refresh).toHaveBeenCalledWith(expect.not.objectContaining({ RegularKey: expect.anything() }));
        expect(flow.state).toMatchObject({ step: 'done', error: undefined });
        expect(events).toEqual(['sign']);
        expect(deps.scan).not.toHaveBeenCalled();
    });

    it('stops when the master key is disabled (with or without a signer list): nothing to sign', async () => {
        const { flow, deps } = setup('remove', { Flags: 0x00100000 });
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'intro', error: 'masterDisabled' });
        expect(flow.state.transaction).toBeUndefined();
        await flow.sign();
        expect(deps.sign).not.toHaveBeenCalled();
    });

    it('stops when the ledger has another key than the card of the screen', async () => {
        const { flow, deps } = setup('remove', { RegularKey: newAddress });
        await flow.start();
        expect(flow.state).toMatchObject({ step: 'intro', error: 'accountChanged' });
        await flow.sign();
        expect(deps.sign).not.toHaveBeenCalled();
    });

    it('ends with no transaction and no fee when the card is gone from the ledger already', async () => {
        const { flow, deps, root } = setup('remove');
        await flow.start();
        root({ RegularKey: undefined });
        await flow.sign();
        expect(flow.state).toMatchObject({ step: 'done' });
        expect(deps.sign).not.toHaveBeenCalled();
        expect(deps.submit).not.toHaveBeenCalled();
    });

    it('stops before the signature when the master key was disabled after the review', async () => {
        const { flow, deps, root } = setup('remove');
        await flow.start();
        root({ Flags: 0x00100000 });
        await flow.sign();
        expect(flow.state).toMatchObject({ error: 'masterDisabled' });
        expect(deps.sign).not.toHaveBeenCalled();
    });

    it('does not pay when the balance is below the fee', async () => {
        const { flow, deps } = setup('remove', { Balance: '5' });
        await flow.start();
        expect(flow.state).toMatchObject({ error: 'insufficientFee' });
        expect(flow.state.transaction).toBeUndefined();
        expect(deps.sign).not.toHaveBeenCalled();
    });

    it('sends nothing when the user closes the signing', async () => {
        const { flow, deps } = setup('remove');
        deps.sign = jest.fn(async () => {
            throw new TangemBackupError('dismissed');
        });
        await flow.start();
        await flow.sign();
        expect(flow.state).toMatchObject({ step: 'review', error: 'dismissed' });
        expect(deps.submit).not.toHaveBeenCalled();
    });
});

describe('the row and the check before a change', () => {
    const owner = generate.familySeed();
    const own = {
        address: owner.address!,
        publicKey: owner.keypair.publicKey!,
        type: AccountTypes.Regular,
        accessLevel: AccessLevels.Full,
        regularKey: presentAddress,
        flags: { disableMasterKey: false },
    };
    const tangem = { type: AccountTypes.Tangem };
    const info = (data: object = {}) => ({
        validated: true,
        account_data: { Account: own.address, Flags: 0, RegularKey: presentAddress, ...data },
    });

    it('the key in the app is the master key only when it gives the address of the account', () => {
        expect(ownKeyIsMasterKey(own)).toBe(true);
        expect(ownKeyIsMasterKey({ ...own, address: source.address })).toBe(false);
        expect(ownKeyIsMasterKey({ ...own, publicKey: undefined })).toBe(false);
        expect(ownKeyIsMasterKey({ ...own, publicKey: 'not a key' })).toBe(false);
    });

    it('the card can be changed when the own key signs on this network', () => {
        expect(ownKeyBackupCardState(own, tangem)).toBe('change');
    });

    it('a disabled master key: the card is shown with the reason, and not changed', () => {
        expect(ownKeyBackupCardState({ ...own, flags: { disableMasterKey: true } }, tangem)).toBe('locked');
    });

    it('a key in the app that is not the master key: the card is shown, and not changed', () => {
        expect(ownKeyBackupCardState({ ...own, address: source.address }, tangem)).toBe('shown');
    });

    it.each([
        ['a Tangem card account', { type: AccountTypes.Tangem }, tangem],
        ['a read-only account', { accessLevel: AccessLevels.Readonly }, tangem],
        ['an account with no regular key', { regularKey: undefined }, tangem],
        ['a regular key that is not in the app', {}, undefined],
        ['a regular key that is not a card', {}, { type: AccountTypes.Regular }],
    ])('no row for %s', (_name, changes, key) => {
        expect(ownKeyBackupCardState({ ...own, ...changes } as any, key)).toBe('none');
    });

    it('the check passes for the card of the screen with an enabled master key', () => {
        expect(ownKeyChangePreflight(own, presentAddress, info(), [])).toEqual({ signerList: false });
        expect(ownKeyChangePreflight(own, presentAddress, info(), undefined)).toEqual({ signerList: false });
    });

    it('a signer list with an enabled master key: no stop, the warning names the list', () => {
        expect(ownKeyChangePreflight(own, presentAddress, info(), ['rSigner'])).toEqual({ signerList: true });
    });

    it('a disabled master key is a stop, with and without a signer list', () => {
        const disabled = info({ Flags: 0x00100000 });
        expect(ownKeyChangePreflight(own, presentAddress, disabled, [])).toMatchObject({ stop: 'masterDisabled' });
        expect(ownKeyChangePreflight(own, presentAddress, disabled, ['rSigner'])).toEqual({
            stop: 'masterDisabled',
            signerList: true,
        });
    });

    it('another key on the ledger than the card of the screen is a stop', () => {
        expect(ownKeyChangePreflight(own, presentAddress, info({ RegularKey: newAddress }), [])).toMatchObject({
            stop: 'accountChanged',
        });
        expect(ownKeyChangePreflight(own, presentAddress, info({ RegularKey: undefined }), [])).toMatchObject({
            stop: 'accountChanged',
        });
    });

    it.each([
        ['no answer', undefined],
        ['an error', { error: 'actNotFound' }],
        ['a ledger that is not validated', { ...info(), validated: false }],
        ['another account', info({ Account: source.address })],
        ['no flags', info({ Flags: undefined })],
    ])('%s is a stop: the app cannot tell that the own key signs', (_name, answer) => {
        expect(ownKeyChangePreflight(own, presentAddress, answer, [])).toMatchObject({ stop: 'unavailable' });
    });
});
