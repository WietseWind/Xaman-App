import * as AccountLib from 'xrpl-accountlib';

import { SignedObjectType } from '@common/libs/ledger/types';

/* Types ==================================================================== */
export type PreparedRawMultiSign = {
    signAs: string;
    signingPubKey: string;
    transaction: Record<string, any>;
    message: string;
    hashToSign: string;
};

/* Utils ==================================================================== */
/**
 * Multi sign with a key that only signs a hash (a Tangem card), "as" a given account.
 *
 * The signer of a multi signature (Signer.Account) is the account in the signer list. Its key can be the
 * key of another account: its regular key. xrpl-accountlib's rawSigning always signs as the account of the
 * key itself, so a signer with a card as regular key came out as the card account.
 *
 * @param txJson the transaction to sign
 * @param publicKey public key of the card (as the card gives it, or compressed / with the ED prefix)
 * @param signAs the account the signature is made as (Signer.Account)
 * @param definitions network definitions
 * @returns the data and the hash the card has to sign
 */
const prepareRawMultiSign = (
    txJson: Record<string, any>,
    publicKey: string,
    signAs: string,
    definitions?: AccountLib.XrplDefinitions,
): PreparedRawMultiSign => {
    if (!AccountLib.utils.isValidClassicAddress(signAs)) {
        throw new Error('Multi sign: the account to sign as is not a valid address');
    }

    const signingPubKey = AccountLib.utils.compressPubKey(publicKey);
    const transaction = { ...txJson, SigningPubKey: '' };
    // the signing data ends with the account the signature is made as
    const message = AccountLib.utils.encodeTransaction(transaction, signAs, definitions);

    return {
        signAs,
        signingPubKey,
        transaction,
        message,
        // an ed25519 card signs the data itself, a secp256k1 card its SHA-512Half
        hashToSign:
            AccountLib.utils.getAlgorithmFromKey(signingPubKey) === 'ed25519'
                ? message
                : AccountLib.utils.bytesToHex(AccountLib.utils.hash(message)),
    };
};

type SignerEntry = { Signer: { Account: string; [name: string]: any } };

// the account id of a signer (20 bytes) as hex: the ledger wants the signers in the order of this number
const accountIdOf = (entry: any): string | undefined => {
    const account = entry?.Signer?.Account;
    if (typeof account !== 'string' || !AccountLib.utils.isValidClassicAddress(account)) return undefined;
    try {
        // (not the bytesToHex of the library: it takes a list of numbers, and this is a byte array)
        return Array.from(AccountLib.libraries.rippleAddressCodec.decodeAccountID(account), (byte: number) =>
            byte.toString(16).padStart(2, '0'),
        ).join('');
    } catch {
        return undefined;
    }
};

/**
 * The signers of a multi signed transaction: the signers that the request has already (the signatures of
 * the signers before this one) and this signer, in the order that the ledger needs (the number of the
 * account id, low to high).
 *
 * As the signing library does it for a key: every entry of the request stays as it is, this signer is put
 * next to them, also when the request has an entry of the same account already. An entry of the request
 * without a valid account has no place in that order and can not be a signature: it is left out.
 *
 * @param requestSigners `Signers` of the request (can be absent)
 * @param signer the entry of this signer
 */
const mergeSigners = (requestSigners: unknown, signer: SignerEntry): SignerEntry[] => {
    const entries = (Array.isArray(requestSigners) ? requestSigners : [])
        .filter((entry) => accountIdOf(entry) !== undefined);
    return [...entries, signer]
        .map((entry, index) => ({ entry, index, id: String(accountIdOf(entry)) }))
        // same length hex: the order of the text is the order of the number; the same account: as they came
        .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : left.index - right.index))
        .map(({ entry }) => entry);
};

/**
 * Put the raw signature of the card in the transaction, next to the signers that the request has already.
 * Throws when the signature is not a signature of the prepared data by the prepared key, and when the
 * transaction that comes out is not the transaction that the signature is over.
 */
const completeRawMultiSign = (
    prepared: PreparedRawMultiSign,
    signature: string,
    definitions?: AccountLib.XrplDefinitions,
): SignedObjectType => {
    const rawSignature = String(signature).trim().toUpperCase();
    if (!/^[0-9A-F]{128}$/.test(rawSignature)) {
        throw new Error('Multi sign: the card did not give a 64 byte signature');
    }

    const txnSignature =
        AccountLib.utils.getAlgorithmFromKey(prepared.signingPubKey) === 'ed25519'
            ? rawSignature
            : AccountLib.utils.secp256k1_p1363ToFullyCanonicalDerSignature(rawSignature);

    if (!AccountLib.utils.verifySignature(prepared.message, txnSignature, prepared.signingPubKey)) {
        throw new Error(`Invalid signature by/for ${prepared.signAs}`);
    }

    const signedTransaction = AccountLib.utils.encodeTransaction(
        {
            ...prepared.transaction,
            // the signers that the request has stay, this signer is put next to them (as with a key)
            Signers: mergeSigners(prepared.transaction.Signers, {
                Signer: {
                    Account: prepared.signAs,
                    SigningPubKey: prepared.signingPubKey,
                    TxnSignature: txnSignature,
                },
            }),
        },
        undefined,
        definitions,
    );

    // What goes out is the transaction that the card signed: its bytes for this signer are the prepared
    // bytes, and the signature of this signer is in it. The signers next to it changed nothing of that.
    const txJson = AccountLib.binary.decode(signedTransaction, definitions) as Record<string, any>;
    const sameHex = (left: unknown, right: string) => String(left).toUpperCase() === right.toUpperCase();
    const signed = (Array.isArray(txJson.Signers) ? txJson.Signers : []).some(
        (entry: any) =>
            entry?.Signer?.Account === prepared.signAs &&
            sameHex(entry?.Signer?.SigningPubKey, prepared.signingPubKey) &&
            sameHex(entry?.Signer?.TxnSignature, txnSignature),
    );
    if (!signed || AccountLib.utils.encodeTransaction(txJson, prepared.signAs, definitions) !== prepared.message) {
        throw new Error(`Multi sign: the signed transaction is not the transaction that ${prepared.signAs} signed`);
    }

    return {
        type: 'MultiSignedTx',
        id: AccountLib.utils.computeBinaryTransactionHash(signedTransaction),
        signedTransaction,
        txJson,
        signers: [prepared.signAs],
    };
};

export { prepareRawMultiSign, completeRawMultiSign, mergeSigners };
