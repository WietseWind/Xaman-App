/**
 * The update-needed screen (issue 608): what the user sees in each state, that it asks for the update by
 * itself and on "Try again", and that it offers nothing else (no reset, no wipe).
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';

import { InteractionManager } from 'react-native';

import UpdateService from '@services/UpdateService';
import { HideLaunchSplash } from '@common/helpers/device';

import UpdateRequiredView from '../UpdateRequiredView';

jest.mock('@services/UpdateService', () => ({
    __esModule: true,
    default: { fetchRequiredUpdate: jest.fn(), getAppFullVersion: () => '5.5.0.595' },
    RequiredUpdateResult: {
        Restarting: 'restarting',
        NotAvailable: 'notAvailable',
        Failed: 'failed',
        Disabled: 'disabled',
    },
}));
jest.mock('@services/StyleService', () => ({
    __esModule: true,
    default: { create: (styles: any) => styles, getImageIfLightModeIfDarkMode: (light: string) => ({ uri: light }) },
}));
jest.mock('@common/helpers/device', () => ({ HideLaunchSplash: jest.fn() }));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: new Proxy({}, { get: () => ({}) }),
    AppSizes: { screen: { width: 400, height: 800 } },
}));
jest.mock('@components/General/Button', () => ({ Button: 'Button' }));
jest.mock('@components/General/Footer', () => ({ Footer: 'Footer' }));

const fetchRequiredUpdate = UpdateService.fetchRequiredUpdate as jest.Mock;

/** a look for the update that the test ends by hand */
const pendingLook = () => {
    let finish: (result: string) => void = () => undefined;
    fetchRequiredUpdate.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    );
    return (result: string) => finish(result);
};

const textOf = (tree: ReactTestRenderer, testID: string): string => {
    const node = tree.root.findByProps({ testID });
    return [].concat(node.props.children).join('');
};

const buttonsOf = (tree: ReactTestRenderer) => tree.root.findAllByType('Button' as any);

const mount = async (fileSchemaVersion = 24, codeSchemaVersion = 23) => {
    let tree: ReactTestRenderer;
    await act(async () => {
        tree = renderer.create(
            <UpdateRequiredView fileSchemaVersion={fileSchemaVersion} codeSchemaVersion={codeSchemaVersion} />,
        );
    });
    return tree!;
};

beforeEach(() => {
    jest.clearAllMocks();
    // run "after interactions" work at once
    jest.spyOn(InteractionManager, 'runAfterInteractions').mockImplementation((task: any) => {
        task();
        return { then: jest.fn(), done: jest.fn(), cancel: jest.fn() } as any;
    });
});

afterEach(() => {
    jest.restoreAllMocks();
});

it('takes the launch image of Android away itself: the navigation service does not run in this state', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    await mount();
    expect(HideLaunchSplash).toHaveBeenCalledTimes(1);
});

it('asks for the update at once and says so', async () => {
    const finish = pendingLook();
    const tree = await mount();

    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(1);
    expect(textOf(tree, 'update-required-title')).toBe('global.updateNeededTitle');
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededChecking');
    // the button shows that the app is busy and takes no press
    expect(buttonsOf(tree)).toHaveLength(1);
    expect(buttonsOf(tree)[0].props).toMatchObject({ isLoading: true, isDisabled: true });

    await act(async () => finish('notAvailable'));
});

it('no update yet: says so, and "Try again" asks the server again', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    const tree = await mount();

    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededNotAvailable');
    const [button] = buttonsOf(tree);
    expect(button.props).toMatchObject({
        testID: 'update-required-retry-button',
        label: 'global.tryAgain',
        isLoading: false,
        isDisabled: false,
    });

    const finish = pendingLook();
    // the press returns the promise of the look: do not wait for it here
    await act(async () => {
        button.props.onPress();
    });
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(2);
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededChecking');

    // a second press while the app looks does not start a second look
    await act(async () => {
        buttonsOf(tree)[0].props.onPress();
    });
    expect(fetchRequiredUpdate).toHaveBeenCalledTimes(2);

    await act(async () => finish('restarting'));
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededRestarting');
    // a restart is on its way: nothing to press
    expect(buttonsOf(tree)).toHaveLength(0);
});

it('no network: says so, and the user can try again later', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('failed');
    const tree = await mount();

    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededCheckFailed');
    expect(buttonsOf(tree)).toHaveLength(1);

    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    await act(async () => buttonsOf(tree)[0].props.onPress());
    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededNotAvailable');
});

it('a build without over-the-air updates: asks for the newest version, no button', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('disabled');
    const tree = await mount();

    expect(textOf(tree, 'update-required-status')).toBe('global.updateNeededInstallNewest');
    expect(buttonsOf(tree)).toHaveLength(0);
});

it('shows the version of the app and the two schema versions, for support', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('notAvailable');
    const tree = await mount(24, 23);
    expect(textOf(tree, 'update-required-version')).toBe('5.5.0.595 · v23 < v24');
});

it('offers nothing but "Try again": no reset, no wipe', async () => {
    fetchRequiredUpdate.mockResolvedValueOnce('failed');
    const tree = await mount();

    const pressables = tree.root.findAll((node) => typeof node.props.onPress === 'function');
    expect(pressables.map((node) => node.props.testID)).toEqual(['update-required-retry-button']);
    expect(JSON.stringify(tree.toJSON())).not.toMatch(/wipe|reset|erase/i);
});

it('does not set state after it is gone', async () => {
    const finish = pendingLook();
    const tree = await mount();
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await act(async () => tree.unmount());
    await act(async () => finish('notAvailable'));

    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
});
