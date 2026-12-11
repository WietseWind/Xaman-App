/**
 * Issues 831 and 832: the "Add a token" button of Home (the list header and the empty list). It opens the tokens
 * xApp only when that xApp can open on the connected network (services/tokensXApp has the rule); else the
 * "Add a token" panel of the app. Before, the button followed the swap switch alone: on XRPL Testnet it ended on
 * the stop screen "This xApp is not available on the network you are connected with".
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { InteractionManager } from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';
import { opensTokensXApp } from '@services/tokensXApp';
import { SortableFlatList } from '@components/General';
import { ListHeader } from '@components/Modules/AssetsList/Tokens/ListHeader';
import { ListEmpty } from '@components/Modules/AssetsList/Tokens/ListEmpty';

import TokensList from '../TokensList';

jest.mock('@store/repositories', () => ({
    CoreRepository: {
        getSettings: jest.fn(() => ({ network: { key: 'MAINNET' }, accountWorthActive: false })),
        on: jest.fn(), off: jest.fn(),
    },
    TrustLineRepository: { on: jest.fn(), off: jest.fn(), update: jest.fn() },
    CurrencyRepository: { on: jest.fn(), off: jest.fn() },
}));
jest.mock('@store/repositories/core', () => ({ __esModule: true, default: {} }));
jest.mock('@components/General/SortableFlatList', () => {
    const { Component } = jest.requireActual('react');
    class MockSortableFlatList extends Component { render() { return null; } }
    return { SortableFlatList: MockSortableFlatList };
});
jest.mock('@components/Modules/AssetsList/Tokens/TokenItem', () => ({
    TokenItem: Object.assign(() => null, { Height: 60 }),
}));
jest.mock('@components/Modules/AssetsList/Tokens/NativeItem', () => ({ NativeItem: () => null }));
jest.mock('@components/Modules/AssetsList/Tokens/ListHeader', () => ({ ListHeader: () => null }));
jest.mock('@common/helpers/device', () => ({
    GetLayoutInsets: () => ({ top: 20, bottom: 34 }), HasBottomNotch: () => true,
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { showOverlay: jest.fn(), push: jest.fn() } }));
jest.mock('@services/AccountService', () => ({
    __esModule: true,
    default: { getIssuerHolders: jest.fn(), on: jest.fn(), off: jest.fn(), updateAccountInfo: jest.fn() },
}));
jest.mock('@services/NetworkService', () => ({
    __esModule: true, default: { getNativeAsset: () => 'XRP', hasSwap: () => true },
}));
jest.mock('@services/tokensXApp', () => ({ opensTokensXApp: jest.fn() }));

/* Helpers ==================================================================== */
const account = (address = 'rTheAccount') => ({
    address, balance: 100, ownerCount: 0, sequence: 7, flags: {}, isValid: () => true, getStateVersion: () => 7,
    lines: Object.assign([], { sorted: () => [] }),
}) as any;

let tree: renderer.ReactTestRenderer;
const addTokenPress = jest.fn();
const element = (owner: any, withXAppRoute = true) => React.createElement(TokensList, {
    account: owner, discreetMode: false, spendable: true, network: { key: 'MAINNET' } as any,
    onChangeCategoryPress: jest.fn(), hideTopElements: jest.fn(),
    ...(withXAppRoute ? { addTokenPress } : {}),
});
const mount = (owner: any, withXAppRoute = true) => {
    act(() => {
        tree = renderer.create(element(owner, withXAppRoute));
    });
};
// the button of the list header
const tapAddToken = async () => {
    await act(async () => {
        await tree.root.findByType(ListHeader).props.onTokenAddPress();
    });
};
const route = (toXApp: boolean) => jest.mocked(opensTokensXApp).mockResolvedValue(toXApp);

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockReturnValue({ cancel: jest.fn() } as any);
});
afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
});

/* Tests ==================================================================== */
describe('the "Add a token" button of Home', () => {
    it('opens the tokens xApp when it can open on the connected network', async () => {
        route(true);
        mount(account());
        await tapAddToken();

        expect(addTokenPress).toHaveBeenCalledTimes(1);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('opens the panel of the app, for the account on screen, when the xApp can not open there', async () => {
        route(false);
        const owner = account();
        mount(owner);
        await tapAddToken();

        expect(addTokenPress).not.toHaveBeenCalled();
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
        expect(Navigator.showOverlay).toHaveBeenCalledWith(AppScreens.Overlay.AddToken, { account: owner });
    });

    it('opens the panel of the app when the rule gives an error', async () => {
        jest.mocked(opensTokensXApp).mockRejectedValue(new Error('no answer'));
        mount(account());
        await tapAddToken();

        expect(addTokenPress).not.toHaveBeenCalled();
        expect(Navigator.showOverlay).toHaveBeenCalledWith(AppScreens.Overlay.AddToken, expect.anything());
    });

    it('a list without the xApp route opens the panel of the app and does not ask', async () => {
        route(true);
        mount(account(), false);
        await tapAddToken();

        expect(opensTokensXApp).not.toHaveBeenCalled();
        expect(Navigator.showOverlay).toHaveBeenCalledWith(AppScreens.Overlay.AddToken, expect.anything());
    });

    it('a second tap while the route is not known yet opens nothing more', async () => {
        let answer!: (toXApp: boolean) => void;
        jest.mocked(opensTokensXApp).mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            }),
        );
        mount(account());

        const header = tree.root.findByType(ListHeader);
        let first!: Promise<void>;
        let second!: Promise<void>;
        act(() => {
            first = header.props.onTokenAddPress();
            second = header.props.onTokenAddPress();
        });
        await act(async () => {
            answer(false);
            await first;
            await second;
        });

        expect(opensTokensXApp).toHaveBeenCalledTimes(1);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);

        // the next tap works again
        route(true);
        await tapAddToken();
        expect(addTokenPress).toHaveBeenCalledTimes(1);
    });

    it('the list is gone before the answer: nothing opens', async () => {
        let answer!: (toXApp: boolean) => void;
        jest.mocked(opensTokensXApp).mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            }),
        );
        mount(account());
        const header = tree.root.findByType(ListHeader);
        let tap!: Promise<void>;
        act(() => {
            tap = header.props.onTokenAddPress();
        });
        act(() => tree.unmount());
        await act(async () => {
            answer(false);
            await tap;
        });

        expect(Navigator.showOverlay).not.toHaveBeenCalled();
        expect(addTokenPress).not.toHaveBeenCalled();
    });

    it('the button of the empty list has the same route', async () => {
        route(false);
        mount(account());
        // the list draws this element when the account has no token
        const empty = tree.root.findByType(SortableFlatList).props.renderEmptyList();
        expect(empty.type).toBe(ListEmpty);
        expect(empty.props.onTokenAddButtonPress).toBe(tree.root.findByType(ListHeader).props.onTokenAddPress);

        await act(async () => {
            await empty.props.onTokenAddButtonPress();
        });
        expect(Navigator.showOverlay).toHaveBeenCalledWith(AppScreens.Overlay.AddToken, expect.anything());
    });
});
