/**
 * The result of the card check of a Tangem card.
 *
 * When the app reads a card, the card proves that it holds its own card key. The Tangem SDK puts the result in
 * the card data: `attestation.cardKeyAttestation`. Android and iOS give the same field and the same values
 * (`failed`, `warning`, `skipped`, `verifiedOffline`, `verified`). With the check that needs no network, a card
 * that passed has `verifiedOffline`, and the SDK does not end the scan of a card that did not pass: it gives
 * the card data with `failed`.
 */
export type TangemCardCheckResult = 'failed' | 'warning' | 'skipped' | 'verifiedOffline' | 'verified';

/**
 * True only when the card data says that the card check failed. Card data with no result, or with a value that
 * the app does not know, is not a failed check: those cards go on as before.
 */
export const cardCheckFailed = (card: unknown): boolean => {
    const result = (card as { attestation?: { cardKeyAttestation?: unknown } } | null | undefined)?.attestation
        ?.cardKeyAttestation;
    return typeof result === 'string' && result.trim().toLowerCase() === 'failed';
};
