import { utils } from 'xrpl-accountlib';
import { Card, EllipticCurve } from 'tangem-sdk-react-native';

import { AccessLevels, AccountTypes } from '@store/types';
import { GetCardId, GetWalletDerivedPublicKey } from './tangem';

export type TangemBackupAccount = {
    address: string;
    label?: string;
    type?: string;
    publicKey?: string;
    accessLevel?: string;
    additionalInfo?: Card;
    additionalInfoString?: string;
    order?: number;
};

export type TangemBackupErrorCode =
    | 'cancelled'
    | 'dismissed'
    | 'contextChanged'
    | 'sourceUnavailable'
    | 'notActivated'
    | 'masterDisabled'
    | 'wrongSource'
    | 'sameCard'
    | 'invalidCard'
    | 'cardCheckFailed'
    | 'cardChanged'
    | 'cardNotRead'
    | 'softwareAccount'
    | 'accountChanged'
    | 'unavailable'
    | 'insufficientFee'
    | 'feeChanged'
    | 'failed'
    | 'expired'
    | 'nodeDefinitions';

export class TangemBackupError extends Error {
    constructor(public code: TangemBackupErrorCode) {
        super(code);
        this.name = 'TangemBackupError';
    }
}

export const backupCardSerial = (card?: Card): string => {
    try {
        return GetCardId(card!).trim().toUpperCase();
    } catch {
        return '';
    }
};

export const savedBackupCard = (account: TangemBackupAccount): Card | undefined => {
    try {
        return account.additionalInfo ?? JSON.parse(account.additionalInfoString || 'null') ?? undefined;
    } catch {
        return undefined;
    }
};

/** Identify the linked signing key, including cards not imported on this phone. Never creates a key. */
export const matchesBackupCard = (card: Card, address: string): boolean => {
    try {
        if (Array.isArray(card.wallets) && card.wallets.length === 0) return false;
        return utils.isValidAddress(address) && utils.deriveAddress(GetWalletDerivedPublicKey(card)) === address;
    } catch {
        return false;
    }
};

// The networks on which Home asks for a back-up card. The back-up card is the regular key of the account, and
// that is set on each network by itself.
const BACKUP_WARNING_NETWORKS = ['MAINNET', 'XAHAU'];

/**
 * On Xahau the warning says "(on this network)": a user who linked a back-up card on the XRP Ledger can think
 * that it is done. On the XRP Ledger the text stays as it was.
 */
export const tangemBackupWarningNamesNetwork = (networkKey?: string): boolean => networkKey === 'XAHAU';

export const showTangemBackupWarning = (
    account: TangemBackupAccount & {
        balance?: number;
        sequence?: number;
        regularKey?: string;
        flags?: { disableMasterKey?: boolean };
    },
    networkKey?: string,
): boolean =>
    !!networkKey &&
    BACKUP_WARNING_NETWORKS.includes(networkKey) &&
    account.type === AccountTypes.Tangem &&
    !!backupCardSerial(savedBackupCard(account)) &&
    ((account.sequence ?? 0) > 0 || (account.balance ?? 0) > 0) &&
    !account.flags?.disableMasterKey &&
    !account.regularKey;

/**
 * A back-up card for an account that is not a card (issue 884): the account signs the change of its regular key
 * with its own key. Only for an account with its own key in the app, that is activated on the network in use,
 * has no regular key there, and whose master key is not disabled. The regular key is set per network.
 */
export const canAddBackupCardWithOwnKey = (account: {
    type?: string;
    accessLevel?: string;
    balance?: number;
    sequence?: number;
    regularKey?: string;
    flags?: { disableMasterKey?: boolean };
}): boolean =>
    account.type === AccountTypes.Regular &&
    account.accessLevel === AccessLevels.Full &&
    ((account.sequence ?? 0) > 0 || (account.balance ?? 0) > 0) &&
    !account.flags?.disableMasterKey &&
    !account.regularKey;

/** The key of the account in the app is the master key of the account: it gives the address of the account. */
export const ownKeyIsMasterKey = (account: { address?: string; publicKey?: string }): boolean => {
    try {
        return !!account.publicKey && utils.deriveAddress(account.publicKey) === account.address;
    } catch {
        return false;
    }
};

export type OwnKeyBackupCardState = 'none' | 'change' | 'locked' | 'shown';

/**
 * The back-up card of an account with its own key in the app (issue 884), by the details of the network in use:
 * - 'change': the card can be replaced or removed, the own key of the account signs that change;
 * - 'locked': the card is shown with the reason, but not changed here. The own key cannot sign on this network
 *   (the master key is disabled). A change of the card could then leave the account with no key that signs;
 * - 'shown': the card is shown, with nothing else. The key in the app is not the master key of the account
 *   (an account that was added with the secret of its regular key), so it cannot sign this change;
 * - 'none': no row (not such an account, or the regular key is not a Tangem card in the app).
 */
export const ownKeyBackupCardState = (
    account: {
        address?: string;
        publicKey?: string;
        type?: string;
        accessLevel?: string;
        regularKey?: string;
        flags?: { disableMasterKey?: boolean };
    },
    regularKeyAccount?: { type?: string },
): OwnKeyBackupCardState => {
    if (
        account.type !== AccountTypes.Regular ||
        account.accessLevel !== AccessLevels.Full ||
        !account.regularKey ||
        regularKeyAccount?.type !== AccountTypes.Tangem
    ) {
        return 'none';
    }
    if (!ownKeyIsMasterKey(account)) return 'shown';
    return account.flags?.disableMasterKey ? 'locked' : 'change';
};

export type OwnKeyChangeStop = 'unavailable' | 'accountChanged' | 'masterDisabled';
export type OwnKeyChangePreflight = { stop?: OwnKeyChangeStop; signerList: boolean };

/**
 * The check before a change of the back-up card with the own key of the account, on what the validated ledger
 * of the network in use says now. A stop: the change does not start (and no card is asked for).
 * @param info the answer to account_info for the account
 * @param signers the accounts of the signer list of the account (undefined: not known)
 */
export const ownKeyChangePreflight = (
    account: { address: string },
    shownKey: string,
    info: any,
    signers?: string[],
): OwnKeyChangePreflight => {
    const data = info?.account_data;
    const signerList = Array.isArray(signers) && signers.length > 0;
    if (!info || 'error' in info || !info.validated || !data || data.Account !== account.address) {
        return { stop: 'unavailable', signerList };
    }
    if (!Number.isSafeInteger(data.Flags)) return { stop: 'unavailable', signerList };
    // the regular key is no longer the card that the screen shows
    if (data.RegularKey !== shownKey) return { stop: 'accountChanged', signerList };
    // lsfDisableMaster: the own key cannot sign. With or without a signer list: no change here.
    if (data.Flags & 0x00100000) return { stop: 'masterDisabled', signerList };
    return { signerList };
};

export type BackupCandidate = {
    card: Card;
    address: string;
    publicKey: string;
    existing?: TangemBackupAccount;
};

/** A backup is a scanned card, never an address supplied by navigation or a text field. */
export const inspectBackupCard = (
    card: Card,
    source: { address: string; card: Card },
    accounts: TangemBackupAccount[],
): BackupCandidate => {
    const serial = backupCardSerial(card);
    if (!serial) throw new TangemBackupError('invalidCard');
    if (serial === backupCardSerial(source.card)) throw new TangemBackupError('sameCard');
    const curve = card.wallets?.[0]?.curve;
    if (curve && curve !== EllipticCurve.Secp256k1 && curve !== EllipticCurve.Ed25519) {
        throw new TangemBackupError('invalidCard');
    }
    let publicKey: string;
    let address: string;
    try {
        publicKey = GetWalletDerivedPublicKey(card);
        address = utils.deriveAddress(publicKey);
        if (!utils.isValidAddress(address)) throw new Error('Invalid card address');
    } catch {
        throw new TangemBackupError('invalidCard');
    }
    if (address === source.address) throw new TangemBackupError('sameCard');
    const serialAccount = accounts.find(
        (account) =>
            account.type === AccountTypes.Tangem && backupCardSerial(savedBackupCard(account)) === serial,
    );
    if (serialAccount && serialAccount.address !== address) throw new TangemBackupError('cardChanged');
    const existing = serialAccount ?? accounts.find((account) => account.address === address);
    if (existing?.accessLevel === AccessLevels.Full && existing.type !== AccountTypes.Tangem) {
        throw new TangemBackupError('softwareAccount');
    }
    if (existing?.type === AccountTypes.Tangem && backupCardSerial(savedBackupCard(existing)) !== serial) {
        throw new TangemBackupError('cardChanged');
    }
    return { card, address, publicKey, existing };
};
