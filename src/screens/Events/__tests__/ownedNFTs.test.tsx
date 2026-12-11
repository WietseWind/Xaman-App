/**
 * Events, tab "Owned" (issue 829): a block with the count of the NFTs of the account, and a tap on it
 * that goes to the NFTs on Home.
 */
import renderer, { act } from 'react-test-renderer';

import { CoreRepository } from '@store/repositories';
import { Navigator } from '@common/helpers/navigator';
import { takeAssetsCategoryRequest } from '@common/helpers/assetsCategoryRequest';
import LedgerService from '@services/LedgerService';
import NetworkService from '@services/NetworkService';
import { EventsList } from '@components/Modules';

import EventsView from '../EventsView';
import OwnedNFTsBlock from '../OwnedNFTsBlock';

jest.mock('@services/NetworkService');
jest.mock('@services/BackendService', () => ({ __esModule: true, default: { ping: jest.fn() } }));
jest.mock('@components/General', () => ({
    Spacer: () => null,
    Button: () => null,
    Header: () => null,
    SearchBar: () => null,
    SegmentButtons: class extends jest.requireActual('react').Component {
        render() {
            return null;
        }
    },
    Icon: () => null,
    TouchableDebounce: 'TouchableDebounce',
}));
jest.mock('@components/Modules', () => ({ EventsFilterChip: () => null, EventsList: () => null }));

const ACCOUNT = 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM';
const OTHER = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';

const flush = async () => {
    for (let i = 0; i < 20; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

/** The view on a tab, with the answer of the ledger for the count. */
const setup = async (section: string, answer: any, uriToken = true) => {
    jest.spyOn(NetworkService, 'getNetwork').mockReturnValue({
        key: uriToken ? 'XAHAUTESTNET' : 'TESTNET',
        isFeatureEnabled: (amendment: string) => amendment === 'URIToken' && uriToken,
    } as any);
    const count = jest.spyOn(LedgerService, 'getAccountNFTCount').mockResolvedValue(answer);
    const view = new EventsView({});
    Object.assign(view.state, { activeSection: section, canLoadMore: false });
    jest.spyOn(view, 'setState').mockImplementation((update: any, callback?: () => void) => {
        Object.assign(view.state, typeof update === 'function' ? update(view.state, view.props) : update);
        callback?.();
    });
    if (section === 'OWNED') {
        view.loadOwnedNFTs();
        await flush();
    }
    return { view, count };
};
const block = (view: EventsView) => renderer.create(view.render()).root.findAllByType(OwnedNFTsBlock)[0];
const titleOf = (found: any) =>
    found.findAll((node: any) => node.props.testID === 'owned-nfts-title' && typeof node.type === 'string')[0].props
        .children;

beforeEach(() => {
    jest.spyOn(CoreRepository, 'getSettings').mockReturnValue({} as any);
    jest.spyOn(CoreRepository, 'getDefaultAccount').mockReturnValue({ address: ACCOUNT, isValid: () => true } as any);
    jest.spyOn(Navigator, 'navigateToTab').mockImplementation(() => undefined);
    takeAssetsCategoryRequest();
});
afterEach(() => jest.restoreAllMocks());

describe('the block of the NFTs on the "Owned" tab', () => {
    it('URIToken network: "[count] NFTs (URIToken)" with the line about Home', async () => {
        const { view, count } = await setup('OWNED', { count: 3, more: false });

        expect(count).toHaveBeenCalledWith(ACCOUNT);
        const found = block(view);
        expect(titleOf(found)).toBe('3 NFTs (URIToken)');
        const texts = found.findAll((node: any) => node.type === 'Text').map((node: any) => node.props.children);
        expect(texts).toContain('View on Xaman Home Screen');
    });

    it('NFToken network: "[count] NFTs (NFToken)"', async () => {
        const { view } = await setup('OWNED', { count: 12, more: false }, false);

        expect(titleOf(block(view))).toBe('12 NFTs (NFToken)');
    });

    it('one NFT: "1 NFT"', async () => {
        const { view } = await setup('OWNED', { count: 1, more: false });

        expect(titleOf(block(view))).toBe('1 NFT (URIToken)');
    });

    it('more NFTs than one page: the count with a plus, not a number that looks exact', async () => {
        const { view } = await setup('OWNED', { count: 400, more: true }, false);

        expect(titleOf(block(view))).toBe('400+ NFTs (NFToken)');
    });

    it('no block without an NFT, and the list says that there is nothing', async () => {
        const { view } = await setup('OWNED', { count: 0, more: false });

        expect(block(view)).toBeUndefined();
        const list = renderer.create(view.render()).root.findByType(EventsList as any);
        expect(list.props.hideEmptyText).toBe(false);
    });

    it('no block when the ledger gave no count', async () => {
        const { view } = await setup('OWNED', undefined);

        expect(block(view)).toBeUndefined();
    });

    it('with the block the empty list does not say "no information"', async () => {
        const { view } = await setup('OWNED', { count: 2, more: false });

        const list = renderer.create(view.render()).root.findByType(EventsList as any);
        expect(list.props.hideEmptyText).toBe(true);
    });

    it.each(['ALL', 'PLANNED', 'REQUESTS'])('not on the %s tab, and no request for the count', async (section) => {
        const { view, count } = await setup(section, { count: 3, more: false });
        Object.assign(view.state, { ownedNFTs: { account: ACCOUNT, count: 3, more: false, kind: 'URIToken' } });

        expect(block(view)).toBeUndefined();
        await view.updateDataSource([]);
        expect(count).not.toHaveBeenCalled();
    });

    it('the "Owned" tab asks for the count when it loads', async () => {
        const { view, count } = await setup('OWNED', { count: 3, more: false });
        count.mockClear();

        await view.updateDataSource([]);

        expect(count).toHaveBeenCalledTimes(1);
    });

    it('drops the count of an account that is not on screen any more', async () => {
        const { view } = await setup('OWNED', { count: 3, more: false });
        Object.assign(view.state, { ownedNFTs: undefined });

        view.loadOwnedNFTs();
        // the user changed the account before the answer came
        view.state.account = { address: OTHER, isValid: () => true } as any;
        await flush();

        expect(view.state.ownedNFTs).toBeUndefined();
    });

    it('does not show the count of another account', async () => {
        const { view } = await setup('OWNED', { count: 3, more: false });
        view.state.account = { address: OTHER, isValid: () => true } as any;

        expect(block(view)).toBeUndefined();
    });

    it('a new account or network starts without a count', async () => {
        const { view } = await setup('OWNED', { count: 3, more: false });
        jest.spyOn(view, 'updateDataSource').mockImplementation(() => Promise.resolve());

        view.reloadState();

        expect(view.state.ownedNFTs).toBeUndefined();
    });
});

describe('a tap on the block', () => {
    it('goes to Home and asks the asset list for the NFTs', async () => {
        const { view } = await setup('OWNED', { count: 3, more: false });

        const found = block(view);
        const target = found.findAll((node: any) => node.props.testID === 'owned-nfts-block')[0];
        expect(target.props.accessibilityRole).toBe('button');
        act(() => target.props.onPress());

        expect(Navigator.navigateToTab).toHaveBeenCalledWith('Home');
        expect(takeAssetsCategoryRequest()).toBe('NFTs');
    });
});
