import Localize from '@locale';

import { ExplainerFactory, TransactionFactory } from '@common/libs/ledger/factory';
import { MixingTypes } from '@common/libs/ledger/mixin/types';
import { InstanceTypes, PseudoTransactionTypes, TransactionTypes } from '@common/libs/ledger/types/enums';

import { getEventTitle, getTransactionTypeTitle, splitTransactionTypeName } from '@common/utils/transactionTypeTitle';

import networkTypes from './fixtures/networkTransactionTypes.json';

jest.mock('@services/NetworkService');

const VIEWER = { address: 'rrrrrrrrrrrrrrrrrrrrBZbvji' } as any;
const SENDER = 'rrrrrrrrrrrrrrrrrrrrrholvtp';

const english = require('@locale/en.json');

// every text of the English locale file, to prove that a title is a text of the locale files
const englishTexts = new Set<string>();
const collect = (messages: any) =>
    Object.values(messages).forEach((value) => {
        if (typeof value === 'string') englishTexts.add(value);
        else if (value && typeof value === 'object') collect(value);
    });
collect(english);

// The fields without which the explainer of a type has no label to give.
const FIELDS: Record<string, Record<string, unknown>> = {
    OfferCreate: { TakerGets: '1000000', TakerPays: { currency: 'USD', issuer: SENDER, value: '1' } },
    TrustSet: { LimitAmount: { currency: 'USD', issuer: VIEWER.address, value: '10' } },
    DepositPreauth: { AuthorizeCredentials: [{ Credential: { Issuer: SENDER, CredentialType: 'AB' } }] },
};

const isSingleWord = (type: string) => !splitTransactionTypeName(type).includes(' ');

const titleOf = (type: string, pseudo = false) => {
    const json: any = { TransactionType: type, Account: SENDER, ...FIELDS[type] };
    const item: any = pseudo
        ? TransactionFactory.getPseudoTransaction(json, type as PseudoTransactionTypes, [MixingTypes.Mutation])
        : TransactionFactory.getTransaction(json, {} as any, [MixingTypes.Mutation]);
    const explainer = ExplainerFactory.fromTransaction(item, VIEWER);

    return { title: getEventTitle(item, explainer), label: explainer.getEventsLabel(), item };
};

const expectHumanTitle = (type: string, title: string) => {
    expect(typeof title).toBe('string');
    expect(title.trim()).not.toBe('');
    expect(title).not.toMatch(/missing|\[|\]|__fallback/i);
    // not the raw name of the type (a one word type has the same word as its title in English)
    if (!isSingleWord(type)) {
        expect(title).not.toBe(type);
    }
};

describe('a title for every transaction type', () => {
    describe('the types that the app has a class for', () => {
        it.each(Object.values(TransactionTypes))('%s', (type) => {
            const { title, label, item } = titleOf(type);

            expect(item.InstanceType).toBe(InstanceTypes.GenuineTransaction);
            expectHumanTitle(type, title);
            // the label of the explainer itself is the title: no fall-back needed
            expect(label).toBe(title);
        });

        it.each(Object.values(PseudoTransactionTypes))('%s (pseudo)', (type) => {
            const { title, label } = titleOf(type, true);

            expectHumanTitle(type, title);
            expect(label).toBe(title);
        });

        it('the labels are texts of the locale files', () => {
            const notFromLocale = Object.values(TransactionTypes).filter((type) => {
                // Batch puts numbers in its text
                if (type === TransactionTypes.Batch) return false;
                return !englishTexts.has(titleOf(type).title);
            });

            expect(notFromLocale).toEqual([]);
        });
    });

    describe.each(Object.entries(networkTypes.networks))('the types of %s', (_network, types) => {
        it('has types', () => {
            expect(types.length).toBeGreaterThan(50);
        });

        it.each(types)('%s', (type) => {
            const { title, item } = titleOf(type);

            expectHumanTitle(type, title);
            if (!(type in TransactionTypes)) {
                // no class: the fallback transaction, with a title from the locale files
                expect(item.InstanceType).toBe(InstanceTypes.FallbackTransaction);
                expect(title).toBe(getTransactionTypeTitle(type));
            }
        });
    });

    describe('the types that the app has no class for', () => {
        const unknown = [...new Set(Object.values(networkTypes.networks).flat())]
            .filter((type) => !(type in TransactionTypes))
            .sort();

        it('is this list (a change of it = a new type on a network, or a new class in the app)', () => {
            expect(unknown).toEqual([
                'ConfidentialMPTClawback',
                'ConfidentialMPTConvert',
                'ConfidentialMPTConvertBack',
                'ConfidentialMPTHolderKeyUpdate',
                'ConfidentialMPTMergeInbox',
                'ConfidentialMPTMirrorUpdate',
                'ConfidentialMPTSend',
                'Cron',
                'EmitFailure',
                'Entropy',
                'SetFee',
                'SetManifest',
                'SponsorshipSet',
                'SponsorshipTransfer',
                'TransactionProposalCancel',
                'TransactionProposalCreate',
                'UNLModify',
                'UNLReport',
                'XChainAccountCreateCommit',
                'XChainAddAccountCreateAttestation',
                'XChainAddClaimAttestation',
                'XChainClaim',
                'XChainCommit',
                'XChainCreateBridge',
                'XChainCreateClaimID',
                'XChainModifyBridge',
            ]);
        });

        it('each has a title in the locale files, and the locale files have no title for another type', () => {
            expect(Object.keys(english.events.txTypeTitles).sort()).toEqual(unknown);
        });

        it('none uses the generic fall-back (the name split into words)', () => {
            const generic = unknown.filter(
                (type) => Localize.t(`events.txTypeTitles.${type}`, { defaultValue: '' }) === '',
            );

            expect(generic).toEqual([]);
        });
    });

    it('a type that no list has gets the generic title, not the raw name', () => {
        const { title, item } = titleOf('XChainFutureThing');

        expect(item.InstanceType).toBe(InstanceTypes.FallbackTransaction);
        expect(title).toBe('XChain Future Thing');
    });
});
