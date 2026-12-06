import * as AccountLib from 'xrpl-accountlib';
import { verify } from 'ripple-keypairs';

import mockTangemCard from '@common/utils/__tests__/helpers/mockTangemCard';

import { completeRawMultiSign, mergeSigners, prepareRawMultiSign } from '../rawMultiSign';

const A = String(AccountLib.derive.passphrase('xaman-test-raw-multisign-A').address); // transaction Account
const S = String(AccountLib.derive.passphrase('xaman-test-raw-multisign-S').address); // signer list member

const tx = () => ({ TransactionType: 'AccountSet', Account: A, Sequence: 7, Fee: '200' });

const signOnCard = async (card: ReturnType<typeof mockTangemCard>, hash: string) => {
    const { signatures } = await card.sign({
        cardId: card.cardId, walletPublicKey: card.card.wallets[0].publicKey, hashes: [hash],
    });
    return signatures[0];
};

describe('raw multi sign (a key that only signs a hash)', () => {
    describe.each(['secp256k1', 'ed25519'] as const)('%s card', (curve) => {
        const card = mockTangemCard(`raw-multisign-${curve}`, { curve });

        it('as the account of the card: the same hash and the same blob as xrpl-accountlib rawSigning', async () => {
            const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, card.address);
            const library = AccountLib.rawSigning.prepare(tx(), card.cardPublicKey, true);
            expect(prepared.hashToSign).toBe(library.hashToSign);
            expect(prepared.message).toBe(library.message);

            const signature = await signOnCard(card, prepared.hashToSign);
            const signed = completeRawMultiSign(prepared, signature);
            const fromLibrary = AccountLib.rawSigning.completeMultiSigned(tx(), [
                { pubKey: card.cardPublicKey, signature },
            ]);

            expect(signed.signedTransaction).toBe(fromLibrary.signedTransaction);
            expect(signed.id).toBe(fromLibrary.id);
            expect(signed.txJson).toStrictEqual(fromLibrary.txJson);
            expect(signed).toMatchObject({ type: 'MultiSignedTx', signers: [card.address] });
        });

        it('as another account (the card is its regular key): that account is the signer', async () => {
            const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, S);
            expect(prepared.message).toBe(AccountLib.binary.encodeForMultisigning({ ...tx(), SigningPubKey: '' }, S));

            const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
            const json: any = AccountLib.binary.decode(signed.signedTransaction);

            expect(json).toMatchObject({ ...tx(), SigningPubKey: '' });
            expect(json.Signers).toHaveLength(1);
            const { Signer } = json.Signers[0];
            expect(Signer).toMatchObject({ Account: S, SigningPubKey: card.publicKey });
            expect(verify(AccountLib.binary.encodeForMultisigning(json, S), Signer.TxnSignature, card.publicKey)).toBe(
                true,
            );
            // not valid as the card account: the signing data names the signer
            const asCardAccount = AccountLib.binary.encodeForMultisigning(json, card.address);
            expect(verify(asCardAccount, Signer.TxnSignature, card.publicKey)).toBe(false);
            expect(signed).toMatchObject({
                type: 'MultiSignedTx',
                signers: [S],
                id: AccountLib.utils.computeBinaryTransactionHash(signed.signedTransaction),
            });
        });

        it('takes the public key as the card gives it or as the app keeps it', () => {
            const fromCard = prepareRawMultiSign(tx(), card.cardPublicKey, S);
            const fromAccount = prepareRawMultiSign(tx(), card.publicKey, S);

            expect(fromCard).toStrictEqual(fromAccount);
            expect(fromCard.signingPubKey).toBe(card.publicKey);
        });

        it('refuses a signature for another account or of another key', async () => {
            const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, S);
            const forCardAccount = prepareRawMultiSign(tx(), card.cardPublicKey, card.address);
            const otherCard = mockTangemCard(`raw-multisign-other-${curve}`, { curve });

            expect(() => completeRawMultiSign(prepared, 'AB'.repeat(64))).toThrow(`Invalid signature by/for ${S}`);
            const forOtherAccount = await signOnCard(card, forCardAccount.hashToSign);
            expect(() => completeRawMultiSign(prepared, forOtherAccount)).toThrow(`Invalid signature by/for ${S}`);
            const ofOtherKey = await signOnCard(otherCard, prepared.hashToSign);
            expect(() => completeRawMultiSign(prepared, ofOtherKey)).toThrow(`Invalid signature by/for ${S}`);
        });
    });

    it('a secp256k1 signature with s in the high half comes out fully canonical and valid', async () => {
        const card = mockTangemCard('raw-multisign-high-s', { highS: true });
        const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, S);
        const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
        const { Signer } = (AccountLib.binary.decode(signed.signedTransaction) as any).Signers[0];

        expect(verify(prepared.message, Signer.TxnSignature, card.publicKey)).toBe(true);
    });

    it('keeps the transaction as it is and always leaves the top level SigningPubKey empty', () => {
        const prepared = prepareRawMultiSign({ ...tx(), SigningPubKey: 'ED00' }, mockTangemCard('x').cardPublicKey, S);

        expect(prepared.transaction).toStrictEqual({ ...tx(), SigningPubKey: '' });
    });

    it('refuses an invalid account to sign as and a signature that is not 64 bytes', () => {
        const card = mockTangemCard('raw-multisign-invalid');

        expect(() => prepareRawMultiSign(tx(), card.cardPublicKey, 'rNotAnAccount')).toThrow('not a valid address');
        expect(() => completeRawMultiSign(prepareRawMultiSign(tx(), card.cardPublicKey, S), 'ABCD')).toThrow(
            '64 byte signature',
        );
    });
});

/**
 * Issue 704: a request for one of several signers can have the signatures of the signers before this one
 * (`Signers`). With a key the signing library keeps them and puts this signer next to them. A card does the same.
 */
describe('raw multi sign: the signers that the request has already', () => {
    const { decodeAccountID } = AccountLib.libraries.rippleAddressCodec;
    const idOf = (address: string) => Buffer.from(decodeAccountID(address)).toString('hex');
    const byId = (left: string, right: string) => (idOf(left) < idOf(right) ? -1 : idOf(left) > idOf(right) ? 1 : 0);

    // what the key path does (VaultOverlay.signWithPrivateKey): the signing library with "sign as"
    const withKey = (json: Record<string, any>, signer: any, signAs = String(signer.address)) =>
        AccountLib.sign(json, AccountLib.derive.privatekey(String(signer.keypair.privateKey)).signAs(signAs));
    type Card = ReturnType<typeof mockTangemCard>;
    const withCard = async (json: Record<string, any>, card: Card, signAs = card.address) => {
        const prepared = prepareRawMultiSign(json, card.cardPublicKey, signAs);
        return completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
    };
    const signersOf = (blob: string): any[] =>
        ((AccountLib.binary.decode(blob) as any).Signers ?? []).map((item: any) => item.Signer);
    const inLedgerOrder = (blob: string) => {
        const accounts = signersOf(blob).map((signer) => signer.Account);
        return accounts.every((account, index) => index === 0 || byId(accounts[index - 1], account) < 0);
    };
    // every entry is a valid signature of its key over the bytes for its account
    const allValid = (blob: string) => {
        const json = AccountLib.binary.decode(blob);
        return signersOf(blob).every((signer) => verify(
            AccountLib.binary.encodeForMultisigning(json, signer.Account), signer.TxnSignature, signer.SigningPubKey,
        ));
    };
    const request = (Signers?: unknown) =>
        ({ ...tx(), SigningPubKey: '', ...(Signers === undefined ? {} : { Signers }) });

    describe.each(['secp256k1', 'ed25519'] as const)('%s card', (curve) => {
        // five signers with a key and the card, in the order of the ledger
        const keys = ['one', 'two', 'three', 'four', 'five']
            .map((name) => AccountLib.derive.passphrase(`xaman-test-raw-multisign-signer-${name}`))
            .sort((left, right) => byId(String(left.address), String(right.address)));
        const card = mockTangemCard(`raw-multisign-signers-${curve}`, { curve });
        const ordered = [...keys.map((key) => String(key.address)), card.address].sort(byId);
        const place = ordered.indexOf(card.address);
        const lower = keys.filter((key) => byId(String(key.address), card.address) < 0);
        const higher = keys.filter((key) => byId(String(key.address), card.address) > 0);
        // The Signers of a request that these signers signed one after the other, each with the result before.
        // (Low to high: a key that signs after a signer with a higher account, and not as the lowest, gives a
        // list that is not in the ledger order; see the test of the signers on both sides.)
        const signedBefore = (signers: any[]) =>
            signers.reduce(
                (Signers: any, signer) =>
                    (AccountLib.binary.decode(withKey(request(Signers), signer).signedTransaction) as any).Signers,
                undefined,
            );

        it('the test accounts are on both sides of the card account', () => {
            expect(place).toBeGreaterThan(0);
            expect(place).toBeLessThan(ordered.length - 1);
        });

        it.each([['absent', undefined], ['an empty list', []], ['null', null]])(
            'no signers in the request (%s): one signer, the same blob as before and as a key gives',
            async (_label, Signers) => {
                const json = Signers === undefined ? tx() : { ...tx(), Signers };
                const signed = await withCard(json, card);
                const prepared = prepareRawMultiSign(json, card.cardPublicKey, card.address);
                // the library function that the app used before it had its own (one signer, no request signers)
                const before = AccountLib.rawSigning.completeMultiSigned(tx(), [
                    { pubKey: card.cardPublicKey, signature: await signOnCard(card, prepared.hashToSign) },
                ]);
                const key = withKey(json, card.keyAccount);
                expect(signed.signedTransaction).toBe(before.signedTransaction);
                expect(signed.signedTransaction).toBe(key.signedTransaction);
                expect(signed.id).toBe(key.id);
                expect(signersOf(signed.signedTransaction)).toHaveLength(1);
            },
        );

        it.each([
            ['one signer before the card account', () => [lower[0]]],
            ['one signer after the card account', () => [higher[0]]],
            ['two signers before the card account', () => lower.slice(0, 2)],
            ['all signers after the card account', () => higher],
            ['all signers before the card account', () => lower],
        ])('%s: all signers stay, the card signer is added, the same bytes as a key', async (_label, before) => {
            const Signers = signedBefore(before());
            const signed = await withCard(request(Signers), card);
            const key = withKey(request(Signers), card.keyAccount);

            expect(signed.signedTransaction).toBe(key.signedTransaction);
            expect(signed.id).toBe(key.id);
            expect(signed.id).toBe(AccountLib.utils.computeBinaryTransactionHash(signed.signedTransaction));
            expect(signed.txJson).toStrictEqual(AccountLib.binary.decode(key.signedTransaction));

            const result = signersOf(signed.signedTransaction);
            expect(result).toHaveLength(before().length + 1);
            // the signers of the request are in the result as they were
            Signers.forEach((item: any) => expect(result).toContainEqual(item.Signer));
            expect(result.filter((signer) => signer.Account === card.address)).toHaveLength(1);
            expect(inLedgerOrder(signed.signedTransaction)).toBe(true);
            expect(allValid(signed.signedTransaction)).toBe(true);
            expect((signed.txJson as any).SigningPubKey).toBe('');
            expect(signed).toMatchObject({ type: 'MultiSignedTx', signers: [card.address] });
        });

        it('signers on both sides of the card account: the card signer goes between them', async () => {
            const Signers = signedBefore([lower[0], higher[0]]);
            const signed = await withCard(request(Signers), card);

            expect(signersOf(signed.signedTransaction).map((signer) => signer.Account)).toStrictEqual(
                [String(lower[0].address), card.address, String(higher[0].address)],
            );
            expect(inLedgerOrder(signed.signedTransaction)).toBe(true);
            expect(allValid(signed.signedTransaction)).toBe(true);

            // A key: the signing library puts this signer at the end here, which is not the order of the ledger
            // (it only moves a signer to the front). The same signers, the same signatures, another order.
            const key = withKey(request(Signers), card.keyAccount);
            expect(signersOf(key.signedTransaction).map((signer) => signer.Account)).toStrictEqual(
                [String(lower[0].address), String(higher[0].address), card.address],
            );
            expect(inLedgerOrder(key.signedTransaction)).toBe(false);
            expect(signersOf(signed.signedTransaction)).toStrictEqual(
                [...signersOf(key.signedTransaction)].sort((left, right) => byId(left.Account, right.Account)),
            );
        });

        it('every set of signers before the card: the ledger order, the bytes of a key where it is right', async () => {
            const sets: any[][] = [];
            // every not empty set of the five key signers, in the order of signing and in the reverse order
            for (let mask = 1; mask < 2 ** keys.length; mask++) {
                const set = keys.filter((_key, index) => mask & (2 ** index));
                sets.push(set, [...set].reverse());
            }
            let same = 0;
            let repaired = 0;
            for (const set of sets) {
                // a request with signers in the order of the ledger (what a chain of signers gives)
                const Signers = [...signedBefore([set[0]]), ...set.slice(1).map((signer) => signedBefore([signer])[0])]
                    .sort((left: any, right: any) => byId(left.Signer.Account, right.Signer.Account));
                const signed = await withCard(request(Signers), card);
                const key = withKey(request(Signers), card.keyAccount);

                expect(signersOf(signed.signedTransaction)).toHaveLength(set.length + 1);
                expect(inLedgerOrder(signed.signedTransaction)).toBe(true);
                expect(allValid(signed.signedTransaction)).toBe(true);
                if (inLedgerOrder(key.signedTransaction)) {
                    expect(signed.signedTransaction).toBe(key.signedTransaction);
                    expect(signed.id).toBe(key.id);
                    same += 1;
                } else {
                    expect(signersOf(signed.signedTransaction)).toStrictEqual(
                        [...signersOf(key.signedTransaction)].sort((left, right) => byId(left.Account, right.Account)),
                    );
                    repaired += 1;
                }
            }
            expect(same + repaired).toBe(62);
            expect(same).toBeGreaterThan(0);
        });

        it('a request with signers that are not in the ledger order: the result is in the ledger order', async () => {
            const Signers = [...signedBefore([higher[0]]), ...signedBefore([lower[0]])];
            expect(byId(Signers[0].Signer.Account, Signers[1].Signer.Account)).toBeGreaterThan(0);
            const signed = await withCard(request(Signers), card);

            expect(signersOf(signed.signedTransaction)).toHaveLength(3);
            expect(inLedgerOrder(signed.signedTransaction)).toBe(true);
            expect(allValid(signed.signedTransaction)).toBe(true);
        });

        it('the card is the regular key of the signer: the signers stay, the signer account is added', async () => {
            const Signers = signedBefore([lower[0], higher[0]]);
            const signed = await withCard(request(Signers), card, S);
            const key = withKey(request(Signers), card.keyAccount, S);
            const accounts = signersOf(signed.signedTransaction).map((signer) => signer.Account);

            expect(accounts).toStrictEqual([String(lower[0].address), String(higher[0].address), S].sort(byId));
            expect(signersOf(signed.signedTransaction).find((signer) => signer.Account === S)).toMatchObject({
                SigningPubKey: card.publicKey,
            });
            expect(allValid(signed.signedTransaction)).toBe(true);
            expect(signed.signers).toStrictEqual([S]);
            if (inLedgerOrder(key.signedTransaction)) expect(signed.signedTransaction).toBe(key.signedTransaction);
        });

        it('the request has an entry of this signer already: a second entry is added, as with a key', async () => {
            // an entry without a signature (a place holder), and an entry with a signature of this signer
            const placeHolder = [{ Signer: { Account: card.address, SigningPubKey: '', TxnSignature: '' } }];
            const signedAlready = signedBefore([card.keyAccount]);

            for (const Signers of [placeHolder, signedAlready, [...signedBefore([lower[0]]), ...placeHolder]]) {
                const signed = await withCard(request(Signers), card);
                const key = withKey(request(Signers), card.keyAccount);
                const own = (blob: string) => signersOf(blob).filter((signer) => signer.Account === card.address);
                const sorted = (list: any[]) => list.map((signer) => JSON.stringify(signer)).sort();

                // a key: two entries of this account (the ledger takes no transaction with that)
                expect(own(key.signedTransaction)).toHaveLength(2);
                // a card: the same entries
                expect(own(signed.signedTransaction)).toHaveLength(2);
                expect(sorted(signersOf(signed.signedTransaction))).toStrictEqual(
                    sorted(signersOf(key.signedTransaction)),
                );
                // the entry of the request stays in front of the new one
                expect(own(signed.signedTransaction)[0]).toStrictEqual(Signers[Signers.length - 1].Signer);
                expect(verify(
                    AccountLib.binary.encodeForMultisigning(signed.txJson as any, card.address),
                    own(signed.signedTransaction)[1].TxnSignature, card.publicKey,
                )).toBe(true);
            }
        });

        it('an entry of the request without a valid account is left out (a key signs nothing then)', async () => {
            const good = signedBefore([lower[0]]);
            for (const bad of [{ Signer: { Account: '', SigningPubKey: '', TxnSignature: '' } }, { Signer: {} }, {}]) {
                const Signers = [...good, bad];
                expect(() => withKey(request(Signers), card.keyAccount)).toThrow();
                // prepared from the request without that entry: the codec can not make bytes of some of them
                const prepared = prepareRawMultiSign(request(good), card.cardPublicKey, card.address);
                prepared.transaction.Signers = Signers;
                const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));

                expect(signersOf(signed.signedTransaction).map((signer) => signer.Account)).toStrictEqual(
                    [String(lower[0].address), card.address],
                );
                expect(allValid(signed.signedTransaction)).toBe(true);
            }
            // a value that is not a list: as no signers
            const prepared = prepareRawMultiSign(tx(), card.cardPublicKey, card.address);
            prepared.transaction.Signers = { Signer: good[0].Signer };
            const signed = completeRawMultiSign(prepared, await signOnCard(card, prepared.hashToSign));
            expect(signersOf(signed.signedTransaction)).toHaveLength(1);
        });

        it('the signers of the request are not a part of what the card signs', async () => {
            const Signers = signedBefore([lower[0], higher[0]]);
            const withSigners = prepareRawMultiSign(request(Signers), card.cardPublicKey, card.address);
            const without = prepareRawMultiSign(tx(), card.cardPublicKey, card.address);

            expect(withSigners.message).toBe(without.message);
            expect(withSigners.hashToSign).toBe(without.hashToSign);
            expect(withSigners.message.startsWith('534D5400')).toBe(true);
        });

        it('a transaction that changed after the card got its bytes does not come out', async () => {
            const Signers = signedBefore([lower[0]]);
            const prepared = prepareRawMultiSign(request(Signers), card.cardPublicKey, card.address);
            const signature = await signOnCard(card, prepared.hashToSign);

            for (const change of [{ Sequence: 8 }, { Fee: '201' }, { Account: S }, { Flags: 1 }, { SetFlag: 4 }]) {
                const changed = { ...prepared, transaction: { ...prepared.transaction, ...change } };
                expect(() => completeRawMultiSign(changed, signature)).toThrow('is not the transaction that');
            }
            // other signers change nothing of what this signer signed
            const other = { ...prepared, transaction: { ...prepared.transaction, Signers: signedBefore([higher[0]]) } };
            expect(signersOf(completeRawMultiSign(other, signature).signedTransaction)).toHaveLength(2);
            expect(signersOf(completeRawMultiSign(prepared, signature).signedTransaction)).toHaveLength(2);
        });
    });

    it('mergeSigners: the order of the account id, the same account stays in the order of arrival', () => {
        const accounts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((name) =>
            String(AccountLib.derive.passphrase(`xaman-test-raw-multisign-order-${name}`).address));
        const entry = (Account: string, mark = '') => ({ Signer: { Account, SigningPubKey: mark, TxnSignature: '' } });
        const [first, ...rest] = accounts;
        const merged = mergeSigners(rest.map((account) => entry(account)), entry(first));

        expect(merged.map((item) => item.Signer.Account)).toStrictEqual([...accounts].sort(byId));
        // against the big number compare of the library (utils.combine)
        const combined: any = AccountLib.binary.decode(AccountLib.utils.combine(accounts.map((account) =>
            AccountLib.binary.encode({ ...tx(), SigningPubKey: '', Signers: [entry(account)] }))).signedTransaction);
        expect(merged.map((item) => item.Signer.Account)).toStrictEqual(
            combined.Signers.map((item: any) => item.Signer.Account),
        );

        const twice = mergeSigners(
            [entry(accounts[1], 'AA'), entry(accounts[0]), entry(accounts[1], 'BB')], entry(accounts[1], 'CC'),
        );
        expect(twice.filter((item) => item.Signer.Account === accounts[1]).map((item) => item.Signer.SigningPubKey))
            .toStrictEqual(['AA', 'BB', 'CC']);
        expect(mergeSigners(undefined, entry(first))).toStrictEqual([entry(first)]);
        expect(mergeSigners('Signers', entry(first))).toStrictEqual([entry(first)]);
    });
});
