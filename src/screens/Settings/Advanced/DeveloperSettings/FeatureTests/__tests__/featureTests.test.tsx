/**
 * Developer settings > Feature tests (issue 745): the list of pages, the six screens, and the shared
 * result box. This test must pass with every page (see README.md of the Feature tests folder).
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';

import {
    BluetoothTest,
    NfcTransportTest,
    AgeRangeTest,
    PasskeysTest,
    VaultStoreTest,
    PostQuantumTest,
    FEATURE_TEST_PAGES,
    FEATURE_TEST_PAGE_LIST,
} from '..';
import { ResultBox, formatRaw } from '../components';

jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles },
}));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { paddingSml: 15, safeAreaBottomInset: 0, screen: { width: 400, height: 800 } },
    AppFonts: { base: { size: 15, family: 'f', familyBold: 'fb', familyMono: 'fm' }, small: { size: 12, family: 'f' } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: { push: jest.fn(), pop: jest.fn() } }));
jest.mock('@components/General', () => ({ Header: 'Header' }));

const SCREENS: Array<[keyof typeof FEATURE_TEST_PAGES, any]> = [
    ['Bluetooth', BluetoothTest],
    ['NfcTransport', NfcTransportTest],
    ['AgeRange', AgeRangeTest],
    ['Passkeys', PasskeysTest],
    ['VaultStore', VaultStoreTest],
    ['PostQuantum', PostQuantumTest],
];

describe('the list of test pages', () => {
    it('has the six pages, in the order of the panel', () => {
        expect(FEATURE_TEST_PAGE_LIST.map((page) => [page.id, page.title])).toEqual([
            ['bluetooth', 'Bluetooth LE'],
            ['nfc-transport', 'NFC transport'],
            ['age-range', 'Age range'],
            ['passkeys', 'Passkeys'],
            ['vault-store', 'Vault store'],
            ['post-quantum', 'Post-quantum engine'],
        ]);
    });

    it('gives every page its own screen name and its own test ids', () => {
        const unique = (values: string[]) => new Set(values).size === values.length;
        expect(unique(FEATURE_TEST_PAGE_LIST.map((page) => page.screen))).toBe(true);
        expect(unique(FEATURE_TEST_PAGE_LIST.map((page) => page.rowTestID))).toBe(true);
        expect(unique(FEATURE_TEST_PAGE_LIST.map((page) => page.viewTestID))).toBe(true);
        expect(FEATURE_TEST_PAGE_LIST.map((page) => page.screen).sort()).toEqual(
            Object.values(AppScreens.Settings.FeatureTests).sort(),
        );
    });

    it('has no screen name that another screen of the app has', () => {
        const names: string[] = [];
        const collect = (value: any) => {
            if (typeof value === 'string') names.push(value);
            else Object.values(value).forEach(collect);
        };
        collect(AppScreens);
        FEATURE_TEST_PAGE_LIST.forEach((page) => {
            expect(names.filter((name) => name === page.screen)).toHaveLength(1);
        });
    });
});

describe.each(SCREENS)('the %s test page', (key, Screen) => {
    const page = FEATURE_TEST_PAGES[key];
    let tree: ReactTestRenderer;

    beforeEach(() => {
        act(() => {
            tree = renderer.create(<Screen />);
        });
    });
    afterEach(() => {
        act(() => tree.unmount());
    });

    it('is the screen of its entry in the list, and hides the tab bar', () => {
        expect(Screen.screenName).toBe(page.screen);
        expect(Screen.options()).toEqual({ bottomTabs: { visible: false } });
    });

    it('has its root test id, the name of the module in the header, and a back button', () => {
        expect(tree.root.findAll((node) => node.props.testID === page.viewTestID).length).toBeGreaterThan(0);
        const header = tree.root.find((node) => (node.type as any) === 'Header');
        expect(header.props.centerComponent).toEqual({ text: page.title });
        expect(header.props.leftComponent.testID).toBe('back-button');
        expect(header.props.leftComponent.onPress).toBe(Navigator.pop);
    });
});

describe('formatRaw', () => {
    it('keeps a string as it is', () => {
        expect(formatRaw('tesSUCCESS')).toBe('tesSUCCESS');
        expect(formatRaw('')).toBe('');
    });

    it('gives other values as JSON', () => {
        expect(formatRaw({ status: 'on', count: 2, list: [true, null] })).toBe(
            JSON.stringify({ status: 'on', count: 2, list: [true, null] }, null, 2),
        );
        expect(formatRaw(42)).toBe('42');
        expect(formatRaw(null)).toBe('null');
        expect(formatRaw(false)).toBe('false');
        expect(formatRaw(undefined)).toBe('undefined');
    });

    it('shows the name, the message and the own fields of an error, not its stack', () => {
        const error: any = new Error('The user cancelled');
        error.code = 'E_CANCELLED';
        error.domain = 'ASAuthorizationError';
        error.userInfo = { reason: 1001 };
        error.nativeStackIOS = ['0x1', '0x2'];
        expect(JSON.parse(formatRaw(error))).toEqual({
            name: 'Error',
            message: 'The user cancelled',
            code: 'E_CANCELLED',
            domain: 'ASAuthorizationError',
            userInfo: { reason: 1001 },
        });
    });

    it('shows bytes as hex, and values that JSON does not have', () => {
        const value = { bytes: new Uint8Array([0, 10, 255]), big: BigInt(7), nothing: undefined };
        expect(JSON.parse(formatRaw(value))).toEqual({
            bytes: 'hex:000aff',
            big: '7n',
            nothing: '[undefined]',
        });
        expect(JSON.parse(formatRaw({ rate: NaN, when: new Date(0) }))).toEqual({
            rate: 'NaN',
            when: '1970-01-01T00:00:00.000Z',
        });
    });

    it('does not stop on a value that points to itself', () => {
        const loop: any = { name: 'loop' };
        loop.self = loop;
        expect(JSON.parse(formatRaw(loop))).toEqual({ name: 'loop', self: '[circular]' });
    });
});

describe('ResultBox', () => {
    const render = ({ title, result, error }: { title?: string; result?: unknown; error?: unknown }) => {
        let tree!: ReactTestRenderer;
        act(() => {
            tree = renderer.create(<ResultBox testID="scan-box" title={title} result={result} error={error} />);
        });
        return tree;
    };
    const text = (tree: ReactTestRenderer, testID: string) =>
        tree.root.findAll((node) => node.props.testID === testID)[0];

    it('shows the raw result as text that can be selected', () => {
        const tree = render({ title: 'scan()', result: { found: 2 } });
        const result = text(tree, 'scan-box-result');
        expect(result.props.selectable).toBe(true);
        expect(result.props.children).toBe(JSON.stringify({ found: 2 }, null, 2));
        expect(text(tree, 'scan-box-error')).toBeUndefined();
        expect(text(tree, 'scan-box-empty')).toBeUndefined();
        expect(text(tree, 'scan-box')).toBeDefined();
    });

    it('shows the raw error as text that can be selected', () => {
        const error: any = new Error('No Bluetooth');
        error.code = 'E_OFF';
        const tree = render({ error });
        const shown = text(tree, 'scan-box-error');
        expect(shown.props.selectable).toBe(true);
        expect(JSON.parse(shown.props.children)).toEqual({ name: 'Error', message: 'No Bluetooth', code: 'E_OFF' });
        expect(text(tree, 'scan-box-result')).toBeUndefined();
    });

    it('shows a result that is `null` or empty (only `undefined` is "no result")', () => {
        expect(text(render({ result: null }), 'scan-box-result').props.children).toBe('null');
        expect(text(render({ result: '' }), 'scan-box-result').props.children).toBe('');
    });

    it('says so while there is no result and no error', () => {
        const tree = render({});
        expect(text(tree, 'scan-box-empty')).toBeDefined();
        expect(text(tree, 'scan-box-result')).toBeUndefined();
        expect(text(tree, 'scan-box-error')).toBeUndefined();
    });
});
