/**
 * Issue 901: the result of the card check in the card data, as Android and iOS give it.
 */
import fixtures from './fixtures/tangem.cards.json';
import { cardCheckFailed } from '../tangemCardCheck';

const shapes = Object.entries(fixtures).flatMap(([kind, platforms]) =>
    Object.entries(platforms as Record<string, any>).map(([platform, card]) => [`${kind} ${platform}`, card] as const),
);
const withResult = (card: any, cardKeyAttestation: unknown) => ({
    ...card,
    attestation: { ...card.attestation, cardKeyAttestation },
});

describe('cardCheckFailed', () => {
    it('has real card data of both platforms to work with', () => {
        expect(shapes.length).toBeGreaterThanOrEqual(6);
        expect(shapes.some(([name]) => name.endsWith('android'))).toBe(true);
        expect(shapes.some(([name]) => name.endsWith('ios'))).toBe(true);
        for (const [, card] of shapes) expect(typeof card.attestation.cardKeyAttestation).toBe('string');
    });

    it.each(shapes)('%s: the card data as read (passed) is not a failed check', (_name, card) => {
        expect(['verifiedOffline', 'verified']).toContain(card.attestation.cardKeyAttestation);
        expect(cardCheckFailed(card)).toBe(false);
    });

    it.each(shapes)('%s: the result "failed" is a failed check', (_name, card) => {
        expect(cardCheckFailed(withResult(card, 'failed'))).toBe(true);
    });

    it.each(['failed', 'Failed', 'FAILED', ' failed '])('reads "%s" as failed, in each way of writing', (value) => {
        expect(cardCheckFailed(withResult(shapes[0][1], value))).toBe(true);
    });

    it.each(['verifiedOffline', 'VerifiedOffline', 'verified', 'skipped', 'warning', 'other', '', 0, null, {}, true])(
        'the result %p is not a failed check',
        (value) => {
            expect(cardCheckFailed(withResult(shapes[0][1], value))).toBe(false);
        },
    );

    it('only the result of the card key counts, not the other results', () => {
        const card = shapes[0][1];
        expect(
            cardCheckFailed({
                ...card,
                attestation: {
                    cardKeyAttestation: 'verifiedOffline',
                    walletKeysAttestation: 'failed',
                    firmwareAttestation: 'failed',
                    cardUniquenessAttestation: 'failed',
                },
            }),
        ).toBe(false);
    });

    it('card data with no result (an older shape) is not a failed check', () => {
        const { attestation, ...older } = shapes[0][1];
        expect(attestation).toBeDefined();
        const cards = [older, { ...older, attestation: {} }, { ...older, attestation: null }, {}, null, undefined];
        for (const card of cards) {
            expect(cardCheckFailed(card)).toBe(false);
        }
    });
});
