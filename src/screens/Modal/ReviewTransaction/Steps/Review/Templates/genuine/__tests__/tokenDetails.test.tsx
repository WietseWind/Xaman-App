/**
 * issue 804: the token block of a review (icon, code, name) and its place in the review of a TrustSet.
 */
import React from 'react';
import { InteractionManager } from 'react-native';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import BackendService from '@services/BackendService';
import LedgerService from '@services/LedgerService';
import CurrencyRepository from '@store/repositories/currency';

import { Avatar } from '@components/General';
import { AccountElement } from '@components/Modules';

import TokenDetails from '../TokenDetails';
import TrustSetTemplate from '../TrustSet';

jest.mock('@services/NetworkService');
jest.mock('@services/LedgerService');
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { getCuratedIOUs: jest.fn() } }));
jest.mock('@store/repositories/currency', () => ({ __esModule: true, default: { findOne: jest.fn() } }));

const Issuer = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const Other = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';
const Icon = 'https://example.test/net.png';

const findOne = CurrencyRepository.findOne as jest.Mock;
const curated = BackendService.getCuratedIOUs as jest.Mock;

const list = (currencies: Record<string, object>) => ({ details: { Party: { name: 'Party', currencies } } });

describe('TokenDetails', () => {
    let tree: ReactTestRenderer | undefined;

    beforeEach(() => {
        jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((task: any) => {
            task?.();
            return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() } as any;
        });
        findOne.mockReset();
        curated.mockReset();
        findOne.mockReturnValue(undefined);
        curated.mockResolvedValue({ details: {} });
    });

    afterEach(() => {
        act(() => tree?.unmount());
        tree = undefined;
        jest.restoreAllMocks();
    });

    const render = async (currency = 'NET', issuer = Issuer) => {
        await act(async () => {
            tree = renderer.create(<TokenDetails issuer={issuer} currency={currency} />);
        });
        // the host element only: a component passes its test id on to it
        const byId = (testID: string) =>
            tree!.root.findAll((node) => node.props?.testID === testID && typeof node.type === 'string');
        return {
            code: byId('token-details-code').map((node) => node.props.children),
            name: byId('token-details-name').map((node) => node.props.children),
            icon: tree!.root.findByType(Avatar).props.source,
        };
    };

    it('a token the app has: its name and icon from the store, no request', async () => {
        findOne.mockReturnValue({ name: 'Net token', avatarUrl: Icon });
        const shown = await render();
        expect(findOne).toHaveBeenCalledWith({ issuer: Issuer, currencyCode: 'NET' });
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual(['Net token']);
        expect(shown.icon).toEqual({ uri: Icon });
        expect(curated).not.toHaveBeenCalled();
    });

    it('a token the app does not have: name and icon from the token list, for this issuer', async () => {
        curated.mockResolvedValue(list({ NET: { issuer: Issuer, currency: 'NET', name: 'Net token', avatar: Icon } }));
        const shown = await render();
        expect(curated).toHaveBeenCalledWith({ issuer: Issuer });
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual(['Net token']);
        expect(shown.icon).toEqual({ uri: Icon });
    });

    it('a store entry without details is no answer: the token list is asked', async () => {
        findOne.mockReturnValue({ name: '', avatarUrl: '' });
        curated.mockResolvedValue(list({ NET: { issuer: Issuer, currency: 'NET', name: 'Net token', avatar: Icon } }));
        expect((await render()).name).toEqual(['Net token']);
    });

    it('the same code of another issuer gives no name and no icon', async () => {
        curated.mockResolvedValue(list({ NET: { issuer: Other, currency: 'NET', name: 'Net token', avatar: Icon } }));
        const shown = await render();
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual([]);
        expect(shown.icon).not.toEqual({ uri: Icon });
    });

    it('another code of the same issuer gives no name', async () => {
        curated.mockResolvedValue(list({ ABC: { issuer: Issuer, currency: 'ABC', name: 'Abc token', avatar: Icon } }));
        expect((await render()).name).toEqual([]);
    });

    it('an unknown token, a store that throws, a request that fails: the code alone', async () => {
        findOne.mockImplementation(() => { throw new Error('no store'); });
        curated.mockRejectedValue(new Error('offline'));
        const shown = await render();
        expect(shown.code).toEqual(['NET']);
        expect(shown.name).toEqual([]);
    });

    it('a name that is the code is not shown twice; a long code shows as text', async () => {
        findOne.mockReturnValue({ name: 'NET', avatarUrl: Icon });
        expect((await render()).name).toEqual([]);

        act(() => tree?.unmount());
        findOne.mockReturnValue(undefined);
        // "SOLO" as a 40 character code
        const shown = await render('534F4C4F00000000000000000000000000000000');
        expect(shown.code).toEqual(['SOLO']);
        // the code is never cut to one line; the name is
        const lines = (testID: string) => tree!.root
            .findAll((node) => node.props?.testID === testID && typeof node.type === 'string')
            .map((node) => node.props.numberOfLines);
        expect(lines('token-details-code')).toEqual([undefined]);
    });

    describe('in the review of a TrustSet', () => {
        const renderTrustSet = async (props: object) => {
            (LedgerService.getAccountTransferRate as jest.Mock) = jest.fn().mockResolvedValue(0);
            await act(async () => {
                tree = renderer.create(React.createElement(TrustSetTemplate, props as any));
            });
            // the token block and the account block, in the order of the screen
            const blocks = tree!.root.findAll((node) => node.type === TokenDetails || node.type === AccountElement);
            return blocks;
        };

        it('the token is above the issuer, and no bare code row is left', async () => {
            const transaction = { Issuer, Currency: 'NET', Limit: 100, Flags: {}, JsonRaw: { Flags: 0 } };
            const source = { address: Other, flags: {}, lines: [] };
            const blocks = await renderTrustSet({ source, transaction, payload: {} });
            expect(blocks.map((node) => node.type)).toEqual([TokenDetails, AccountElement]);
            expect(blocks[0].props).toEqual({ issuer: Issuer, currency: 'NET' });
            expect(blocks[1].props.address).toBe(Issuer);
        });

        it('the repair of an issuer: the token is of the account itself, the block under is the holder', async () => {
            const transaction = { Issuer: Other, Currency: 'ABC', Limit: 0, Flags: { tfClearNoRipple: true },
                JsonRaw: { Flags: 0x00040000 } };
            const source = { address: Issuer, flags: { defaultRipple: true }, lines: [] };
            const blocks = await renderTrustSet({ source, transaction, payload: { issuerRepair: 'line' } });
            expect(blocks[0].props).toEqual({ issuer: Issuer, currency: 'ABC' });
            expect(blocks[1].props.address).toBe(Other);
        });
    });
});
