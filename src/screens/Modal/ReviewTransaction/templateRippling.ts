/**
 * A TrustSet from a scanned QR code or a link (issue 905): rippling off for the account that signs.
 *
 * The rule is `templateTrustSetFlags`. It is applied each time the signing account is set (the first time and
 * at each switch of the account in the review), always from the flags of the request as it came, with the
 * stored details of that account. So the review, the list of flags and the signed transaction show the same.
 */
import { TransactionTypes } from '@common/libs/ledger/types/enums';
import { isSameCurrencyCode } from '@common/utils/currencyCode';
import { templateTrustSetFlags } from '@common/utils/trustLineSide';

type TemplatePayload = {
    fromTemplate?: boolean;
    ripplingTurnedOff?: boolean;
    isGenerated: () => boolean;
    payload: { request_json: { Flags?: unknown } };
};

type TemplateTransaction = {
    Type?: string;
    Issuer?: string;
    Currency?: string;
    setFlagBits?: (value: number | string | undefined) => void;
};

type TemplateAccount = {
    flags?: { [key: string]: boolean };
    lines?: Iterable<{ balance?: string | number; currency: { issuer: string; currencyCode: string } }>;
};

/**
 * Sets the flags of the transaction for this account and the mark for the review. Returns true when the flags
 * are not the flags of the request.
 */
const applyTemplateRippling = (
    payload: TemplatePayload,
    transaction: TemplateTransaction,
    account: TemplateAccount,
): boolean => {
    if (
        payload.fromTemplate !== true ||
        !payload.isGenerated() ||
        transaction.Type !== TransactionTypes.TrustSet ||
        typeof transaction.setFlagBits !== 'function'
    ) {
        return false;
    }

    const requestFlags = payload.payload.request_json.Flags;

    let balance: string | number | undefined;
    for (const line of account.lines ?? []) {
        if (
            line.currency.issuer === transaction.Issuer &&
            isSameCurrencyCode(line.currency.currencyCode, transaction.Currency ?? '')
        ) {
            balance = line.balance;
            break;
        }
    }

    const result = templateTrustSetFlags(requestFlags, { defaultRipple: account.flags?.defaultRipple, balance });

    if (result.changed) {
        transaction.setFlagBits(result.flags as number);
    } else if (payload.ripplingTurnedOff) {
        // the account that was selected before got other flags: back to the flags of the request
        transaction.setFlagBits(requestFlags as number | string | undefined);
    }

    payload.ripplingTurnedOff = result.changed;

    return result.changed;
};

export { applyTemplateRippling };
