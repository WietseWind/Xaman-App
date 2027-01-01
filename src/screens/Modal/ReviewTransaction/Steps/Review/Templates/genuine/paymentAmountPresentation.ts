import BigNumber from 'bignumber.js';
import type { Payment } from '@common/libs/ledger/transactions';

type PaymentAmounts = Pick<Payment, 'Flags' | 'Amount' | 'SendMax' | 'DeliverMin'>;

const currencyKey = (currency: string): string =>
    /^[A-Fa-f0-9]{40}$/.test(currency) ? currency.toUpperCase() : currency;

/** A display-only choice: never substitute DeliverMin for the signed Amount. */
export const showMinimumReceiveFirst = (transaction: PaymentAmounts): boolean => {
    const { Flags: flags, Amount: amount, SendMax: sendMax, DeliverMin: minimum } = transaction;
    if (flags?.tfPartialPayment !== true || !amount || !sendMax || !minimum) return false;
    if (amount.mpt_issuance_id || minimum.mpt_issuance_id || sendMax.mpt_issuance_id) return false;
    if (!amount.currency || !minimum.currency || !sendMax.currency) return false;
    if (currencyKey(amount.currency) !== currencyKey(minimum.currency) || amount.issuer !== minimum.issuer) {
        return false;
    }

    const maximumValue = new BigNumber(amount.value);
    const minimumValue = new BigNumber(minimum.value);
    const sendValue = new BigNumber(sendMax.value);
    return maximumValue.isFinite() && minimumValue.isFinite() && sendValue.isFinite() &&
        minimumValue.gt(0) && sendValue.gt(0) && maximumValue.gt(minimumValue.times(2));
};

const tfPartialPayment = 0x00020000;

/**
 * Can this payment deliver less than its Amount, with no lower limit (issue 905)? The partial payment flag is
 * set and the payment has no DeliverMin. The ledger then takes the Amount as the most that is delivered. The same
 * rule for each kind of amount (native, token, MPT).
 *
 * @param transaction.Flags the flags by name (as the transaction gives them), or the number of the request
 */
export const canDeliverLess = (transaction: { Flags?: unknown; DeliverMin?: unknown }): boolean => {
    const { Flags: flags, DeliverMin: minimum } = transaction;

    let partial = false;
    if (flags && typeof flags === 'object') {
        partial = (flags as { tfPartialPayment?: unknown }).tfPartialPayment === true;
    } else if (typeof flags === 'number' || (typeof flags === 'string' && /^\d+$/.test(flags))) {
        // eslint-disable-next-line no-bitwise
        partial = Number.isInteger(Number(flags)) && ((Number(flags) & tfPartialPayment) >>> 0) !== 0;
    }

    return partial && (minimum === undefined || minimum === null);
};

/**
 * The balance of the "Available" line next to an amount (display only, issue 894).
 * At least 8 decimals, and as many as the amount of the row has, so that a balance does not look lower than
 * the amount that is sent from it. Cut, never rounded up. No calculation uses this text.
 */
export const availableWithAmountPrecision = (balance: unknown, amount: unknown): string => {
    const held = new BigNumber(String(balance ?? '0'));
    if (!held.isFinite()) return '0';
    const value = new BigNumber(String(amount ?? ''));
    const decimals = Math.max(8, value.isFinite() ? value.decimalPlaces() ?? 0 : 0);
    return held.decimalPlaces(decimals, BigNumber.ROUND_DOWN).toFixed();
};
