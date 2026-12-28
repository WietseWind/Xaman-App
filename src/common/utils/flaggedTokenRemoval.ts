/**
 * "Remove" for a token with a balance whose issuer is flagged (issue 894): the facts and the transactions.
 *
 * The flow has two transactions of the account:
 *  1. a Payment of the full balance to the issuer of the token. Tokens that go back to their own issuer are
 *     destroyed, also when nobody controls the account of the issuer any more (a black-holed issuer);
 *  2. the TrustSet of "Remove" (`trustLineRemoveTransaction`).
 *
 * What can stop a direct payment of a token back to its issuer, and how the app knows it:
 *  - Deposit authorisation of the issuer: the ledger refuses the payment (tecNO_PERMISSION). Known before the
 *    payment, from `deposit_authorized` on the validated ledger.
 *  - A freeze of the issuer on the line, a deep freeze, a global freeze: none of them stops a payment of a holder
 *    direct to the issuer (the ledger does no freeze check for a payment that only redeems; results of both
 *    networks in `__tests__/fixtures/freezeEffectCases.json`, `holderSendsToIssuer`).
 *  - A freeze that the account itself set: Remove is not offered (`canRemoveFlaggedTrustLine`).
 *  - RequireDest of the issuer: the payment has a destination tag (0).
 *  - A transfer fee of the issuer: not charged on a payment to the issuer itself.
 *  - An amount that an escrow locks (Xahau): it cannot go back, so the line could not be removed after step 1.
 *    The flow does not start.
 *  - Something that only the ledger knows at the time of the payment (a Hook of the issuer on Xahau, for
 *    example): the payment fails with a `tec` code, and the user gets the explanation (`returnRefusedByLedger`).
 */

import BigNumber from 'bignumber.js';

import { TransactionTypes } from '@common/libs/ledger/types/enums';

import { canRemoveFlaggedTrustLine, canRemoveTrustLine, spendableLineBalance } from './trustLineSide';

/* Types ==================================================================== */
type RemovalLine = {
    balance: string;
    locked_balance?: string;
    limit?: string | number;
    limit_peer?: string | number;
    freeze?: boolean;
    deep_freeze?: boolean;
};

type RowKind = { flagged: boolean; mpToken?: boolean; liquidityPoolToken?: boolean; issuedTotal?: boolean };

/**
 * What a tap on "Remove" does for the line as the ledger has it now.
 *  remove   the balance is empty (or a small rest): the Remove of before
 *  return   the tokens can go back to the issuer: the warning, then the two transactions
 *  locked   an escrow locks a part of the balance: it cannot go back
 *  blocked  the issuer does not accept the payment (deposit authorisation)
 *  unknown  the node gave no answer about the deposit authorisation: nothing is started
 *  none     Remove is not for this line (an own freeze, the issuing side, no flag)
 */
export type FlaggedRemovalRoute = 'remove' | 'return' | 'locked' | 'blocked' | 'unknown' | 'none';

/**
 * The step of a token removal that the app made itself; display only, on the sign request of the app.
 *  return             step 1 of 2: the balance goes back to the issuer
 *  removeAfterReturn  step 2 of 2: the TrustSet of "Remove", after step 1
 *  remove             the TrustSet of "Remove" alone
 */
export type TokenRemovalStep = 'return' | 'removeAfterReturn' | 'remove';

/* Constants ==================================================================== */
const tfFullyCanonicalSig = 0x80000000;
const tfSetNoRipple = 0x00020000;
const tfClearNoRipple = 0x00040000;
const tfClearFreeze = 0x00200000;

/**
 * Result codes of a payment to the issuer that say "the issuer (or its settings) does not take this payment":
 * no permission (deposit authorisation), a Hook that rejects, no usable path, no authorisation, a freeze.
 */
const REFUSED_CODES = [
    'tecNO_PERMISSION',
    'tecHOOK_REJECTED',
    'tecPATH_DRY',
    'tecPATH_PARTIAL',
    'tecNO_AUTH',
    'tecFROZEN',
];

/* Functions ==================================================================== */
/**
 * The route of "Remove" for a line with a balance of a flagged issuer.
 *
 * @param line              the line as the ledger has it now (as the account sees it)
 * @param row               what the row is, and whether the issuer is flagged
 * @param depositAuthorized the answer of `deposit_authorized` for a payment of the account to the issuer;
 *                          undefined when there is no answer
 */
const flaggedRemovalRoute = (
    line: RemovalLine,
    row: RowKind,
    depositAuthorized: boolean | undefined,
): FlaggedRemovalRoute => {
    if (canRemoveTrustLine(line)) {
        return 'remove';
    }

    if (!canRemoveFlaggedTrustLine(line, row)) {
        return 'none';
    }

    if (line.locked_balance && new BigNumber(line.locked_balance).isGreaterThan(0)) {
        return 'locked';
    }

    if (depositAuthorized === false) {
        return 'blocked';
    }

    if (depositAuthorized !== true) {
        return 'unknown';
    }

    return 'return';
};

/**
 * The amount that goes back to the issuer: all that the account can spend of the line, as a decimal text.
 *
 * The value comes from the text of the ledger and never goes through a JavaScript number: a balance can have 16
 * significant digits. BigNumber keeps each digit; `toFixed()` gives it without an exponent. undefined when there
 * is nothing above zero.
 */
const flaggedReturnAmount = (line: { balance: string; locked_balance?: string }): string | undefined => {
    const amount = new BigNumber(spendableLineBalance(line));

    if (!amount.isFinite() || !amount.isGreaterThan(0)) {
        return undefined;
    }

    return amount.toFixed();
};

/**
 * Step 1: the Payment of `value` of the token to its issuer. No Send Max, no path and no flag: the ledger moves
 * the amount on the one line between the account and the issuer, and the line of the account is then empty.
 * A destination tag of 0, so that an issuer with RequireDest takes it.
 */
const flaggedReturnPayment = (options: { account: string; currency: string; issuer: string; value: string }) => {
    return {
        TransactionType: TransactionTypes.Payment as const,
        Account: options.account,
        Destination: options.issuer,
        DestinationTag: 0,
        Amount: {
            currency: options.currency,
            issuer: options.issuer,
            value: options.value,
        },
    };
};

/**
 * Did the ledger refuse the payment back for a reason on the side of the issuer? Then a new try does not help,
 * and the user gets the explanation of "the tokens cannot go back".
 */
const returnRefusedByLedger = (code?: string): boolean => {
    return typeof code === 'string' && REFUSED_CODES.includes(code);
};

/**
 * The Payment of a sign request is exactly "a token goes back to its own issuer": the destination is the issuer
 * of the amount, and nothing in it can send value another way (no Send Max, no path, no partial payment, no
 * other flag).
 */
const isTokenReturnShape = (json: {
    TransactionType?: string;
    Account?: string;
    Destination?: string;
    Amount?: any;
    SendMax?: unknown;
    DeliverMin?: unknown;
    Paths?: unknown;
    Flags?: number | string;
}): boolean => {
    const { Amount: amount } = json;

    if (json.TransactionType !== TransactionTypes.Payment || !amount || typeof amount !== 'object') {
        return false;
    }

    if (typeof amount.issuer !== 'string' || !amount.issuer || amount.mpt_issuance_id) {
        return false;
    }

    // eslint-disable-next-line no-bitwise
    const flags = (Number(json.Flags ?? 0) & ~tfFullyCanonicalSig) >>> 0;

    return (
        json.Destination === amount.issuer &&
        json.Account !== amount.issuer &&
        json.SendMax === undefined &&
        json.DeliverMin === undefined &&
        json.Paths === undefined &&
        flags === 0
    );
};

/**
 * The TrustSet of a sign request is exactly the "Remove" of the app: a limit of zero, only the flags of Remove
 * (`trustLineRemoveFlags`), and quality values only as 0.
 */
const isTokenRemoveShape = (json: {
    TransactionType?: string;
    LimitAmount?: any;
    Flags?: number | string;
    QualityIn?: unknown;
    QualityOut?: unknown;
}): boolean => {
    const { LimitAmount: limit } = json;

    if (json.TransactionType !== TransactionTypes.TrustSet || !limit || typeof limit !== 'object') {
        return false;
    }

    if (limit.value === undefined || limit.value === '' || !new BigNumber(limit.value).isZero()) {
        return false;
    }

    // eslint-disable-next-line no-bitwise
    const flags = (Number(json.Flags ?? 0) & ~tfFullyCanonicalSig) >>> 0;
    // eslint-disable-next-line no-bitwise
    const ripple = flags & (tfSetNoRipple | tfClearNoRipple);
    // eslint-disable-next-line no-bitwise
    const others = flags & ~(tfSetNoRipple | tfClearNoRipple | tfClearFreeze);

    const zeroOrNone = (value: unknown) => value === undefined || value === 0;

    return (
        (ripple === tfSetNoRipple || ripple === tfClearNoRipple) &&
        others === 0 &&
        zeroOrNone(json.QualityIn) &&
        zeroOrNone(json.QualityOut)
    );
};

/**
 * The step of a token removal that the review can trust, or undefined.
 *
 * Only for a sign request that the app made itself (`generated`), that the app marked (`step`), and whose
 * transaction has exactly the shape of that step. The review then explains the step, and does not treat it as a
 * request of another party that sends value to a flagged account: such a transaction takes the user away from
 * the flagged issuer.
 */
const tokenRemovalStepOf = (
    request: { generated?: boolean; step?: TokenRemovalStep } | undefined,
    json: object | undefined,
): TokenRemovalStep | undefined => {
    if (!request?.generated || !request.step || !json) {
        return undefined;
    }

    if (request.step === 'return') {
        return isTokenReturnShape(json) ? 'return' : undefined;
    }

    if (request.step === 'removeAfterReturn' || request.step === 'remove') {
        return isTokenRemoveShape(json) ? request.step : undefined;
    }

    return undefined;
};

/* Export ==================================================================== */
export {
    flaggedRemovalRoute,
    flaggedReturnAmount,
    flaggedReturnPayment,
    returnRefusedByLedger,
    isTokenReturnShape,
    isTokenRemoveShape,
    tokenRemovalStepOf,
};
