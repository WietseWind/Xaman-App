/**
 * Issue 739, Android. A link or a tap on a notification that comes during the set-up of the app (the
 * onboarding) is not handled over the set-up screens: the lock gate is open there (no passcode yet),
 * so the reader also waits for the main screens. The entry is kept on the native side (not read, not
 * finished) and is handled one time, in its order, when the main screens are the root and the user
 * is in the unlocked app. An entry whose handling fails does not block the entries after it.
 */
import { NativeModules } from 'react-native';
import messaging from '@react-native-firebase/messaging';

import { setUserInApp } from '@common/helpers/lockGate';

import NavigationService, { RootType } from '../NavigationService';
import LinkingService from '../LinkingService';
import PushNotificationsService from '../PushNotificationsService';
import { pendingStartReader, PendingStart } from '../pendingStartIntents';

jest.mock('@react-native-firebase/messaging', () => {
    const api = {
        hasPermission: jest.fn(() => Promise.resolve(1)),
        requestPermission: jest.fn(() => Promise.resolve(1)),
        getToken: jest.fn(() => Promise.resolve('token')),
        onMessage: jest.fn(),
        onNotificationOpenedApp: jest.fn(),
        getInitialNotification: jest.fn(() => Promise.resolve(null)),
    };
    const module: any = () => api;
    module.AuthorizationStatus = { NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2 };
    return { __esModule: true, default: module };
});

const settle = (ms = 60) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

// the native list: `peek` gives the head, `finish` takes it off (as PendingStartQueue does)
const nativeList = (entries: PendingStart[]) => {
    const list = [...entries];
    return {
        list,
        peek: jest.fn(async () => list[0] ?? null),
        finish: jest.fn(async (key: string) => {
            if (list[0]?.key === key) list.shift();
        }),
    };
};

// the root of the app, with the "root changed" event
const roots = (first?: RootType) => {
    let root = first;
    let waiting: Array<() => void> = [];
    return {
        mainRoot: () => root === RootType.DefaultRoot,
        nextRoot: () =>
            new Promise<void>((resolve) => {
                waiting.push(resolve);
            }),
        set: (next: RootType) => {
            root = next;
            const ready = waiting;
            waiting = [];
            ready.forEach((resolve) => resolve());
        },
    };
};

describe('the reader of the Android starts', () => {
    afterEach(() => setUserInApp(true));

    it('keeps the entries during the set-up, and handles them one time, in order, on the main screens', async () => {
        // the set-up: the gate is open (there is no passcode yet)
        setUserInApp(true);
        const native = nativeList([{ key: 'k1', url: 'xumm://first' }, { key: 'k2', messageId: 'm2' }]);
        const root = roots(RootType.OnboardingRoot);
        const handled: string[] = [];
        const read = pendingStartReader({
            ...native,
            handle: async (start) => {
                handled.push(start.key);
                return true;
            },
            mainRoot: root.mainRoot,
            nextRoot: root.nextRoot,
        });

        // a wake at the start, one for a new intent, one for a return to the app
        read();
        read();
        await settle();
        expect(native.peek).not.toHaveBeenCalled();
        expect(native.finish).not.toHaveBeenCalled();
        expect(handled).toEqual([]);
        expect(native.list).toHaveLength(2);

        // a root change that is not the main screens (the set-up again)
        root.set(RootType.OnboardingRoot);
        read();
        await settle();
        expect(handled).toEqual([]);
        expect(native.list).toHaveLength(2);

        // The set-up is done: the main screens are asked for. The lock check of that moment has not
        // passed yet (the gate is closed): still nothing.
        setUserInApp(false);
        root.set(RootType.DefaultRoot);
        await settle();
        expect(handled).toEqual([]);
        expect(native.peek).not.toHaveBeenCalled();

        setUserInApp(true);
        await settle();
        expect(handled).toEqual(['k1', 'k2']);
        expect(native.finish.mock.calls).toEqual([['k1', true], ['k2', true]]);
        expect(native.list).toHaveLength(0);

        // a later wake finds nothing
        await read();
        expect(handled).toEqual(['k1', 'k2']);
    });

    it('stops between two entries when the main screens go away', async () => {
        setUserInApp(true);
        const native = nativeList([{ key: 'k1', url: 'xumm://first' }, { key: 'k2', url: 'xumm://second' }]);
        const root = roots(RootType.DefaultRoot);
        const handled: string[] = [];
        const read = pendingStartReader({
            ...native,
            handle: async (start) => {
                handled.push(start.key);
                // (the first link ends with a reset of the app: the set-up is the root again)
                if (start.key === 'k1') root.set(RootType.OnboardingRoot);
                return true;
            },
            mainRoot: root.mainRoot,
            nextRoot: root.nextRoot,
        });
        read();
        await settle();
        expect(handled).toEqual(['k1']);
        expect(native.list.map((entry) => entry.key)).toEqual(['k2']);
        root.set(RootType.DefaultRoot);
        await settle();
        expect(handled).toEqual(['k1', 'k2']);
    });

    it('with no root condition (an older caller) only the lock gate counts', async () => {
        setUserInApp(true);
        const native = nativeList([{ key: 'k1', url: 'xumm://first' }]);
        const handle = jest.fn(async () => true);
        await pendingStartReader({ ...native, handle })();
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('finishes an entry whose handling fails, so the next entries are not blocked', async () => {
        setUserInApp(true);
        const native = nativeList([
            { key: 'bad', url: 'xumm://bad', messageId: 'm-bad' },
            { key: 'good', url: 'xumm://good' },
        ]);
        const failure = new Error('handle failed');
        const handled: string[] = [];
        const onError = jest.fn();
        const read = pendingStartReader({
            ...native,
            handle: async (start) => {
                handled.push(start.key);
                if (start.key === 'bad') throw failure;
                return true;
            },
            onError,
        });
        await expect(read()).resolves.toBeUndefined();
        expect(handled).toEqual(['bad', 'good']);
        // as "read": the entry leaves the list, it does not come back at the end
        expect(native.finish.mock.calls).toEqual([['bad', true], ['good', true]]);
        expect(native.list).toHaveLength(0);
        expect(onError.mock.calls).toEqual([['handle', failure]]);
        // the next wake does not handle it again
        await read();
        expect(handled).toEqual(['bad', 'good']);
    });

    it('a finish that fails ends the round with a log, and the reader works at the next wake', async () => {
        setUserInApp(true);
        const native = nativeList([{ key: 'k1', url: 'xumm://first' }]);
        const failure = new Error('finish failed');
        native.finish.mockRejectedValueOnce(failure);
        const handle = jest.fn(async () => true);
        const onError = jest.fn();
        const read = pendingStartReader({ ...native, handle, onError });
        await expect(read()).resolves.toBeUndefined();
        expect(onError.mock.calls).toEqual([['finish', failure]]);
        expect(handle).toHaveBeenCalledTimes(1);
        await read();
        expect(native.list).toHaveLength(0);
    });
});

describe('a link and a notification tap during the set-up of the app (Android)', () => {
    const native = NativeModules.LocalNotificationModule;
    let link: jest.SpyInstance;
    let open: jest.SpyInstance;
    let logged: jest.SpyInstance;

    beforeEach(() => {
        link = jest.spyOn(LinkingService, 'handleDeepLink').mockResolvedValue(undefined);
        open = jest.spyOn(PushNotificationsService, 'handleNotificationOpen').mockResolvedValue(undefined);
        logged = jest.spyOn((PushNotificationsService as any).logger, 'error').mockImplementation(() => {});
    });

    afterEach(async () => {
        // leave no reader that waits
        NavigationService.onRootChange(RootType.DefaultRoot);
        setUserInApp(true);
        await settle();
        delete native.peekPendingStart;
        delete native.finishPendingStart;
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() => Promise.resolve(null));
        link.mockRestore();
        open.mockRestore();
        logged.mockRestore();
        // @ts-ignore
        NavigationService.currentRoot = undefined;
    });

    const useNativeList = (entries: PendingStart[]) => {
        const list = nativeList(entries);
        native.peekPendingStart = list.peek;
        native.finishPendingStart = list.finish;
        return list;
    };

    it('nothing opens over the set-up screens; after the set-up each entry opens one time, in order', async () => {
        const message = { messageId: 'message-a', data: { category: 'SIGNTX', payload: 'request-a' } };
        const list = useNativeList([{ key: 'k1', url: 'https://xaman.app/detect/first' }, { key: 'k2', messageId: 'message-a' }]);
        (messaging().getInitialNotification as jest.Mock).mockImplementation(() => Promise.resolve(message));

        // the set-up screens are the root, and the gate is open there
        NavigationService.onRootChange(RootType.OnboardingRoot);
        setUserInApp(true);

        // the events of the launch activity (a new intent, a return to the app) and a start check
        PushNotificationsService.checkInitialNotification();
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
        expect(list.peek).not.toHaveBeenCalled();
        expect(list.finish).not.toHaveBeenCalled();
        expect(list.list).toHaveLength(2);

        // the set-up is done
        NavigationService.onRootChange(RootType.DefaultRoot);
        await settle();
        expect(link.mock.calls).toEqual([[{ url: 'https://xaman.app/detect/first' }]]);
        expect(open.mock.calls).toEqual([[message]]);
        expect(link.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
        expect(list.finish.mock.calls).toEqual([['k1', true], ['k2', true]]);

        // the check after the first authentication on the main screens finds nothing more
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
        expect(logged).not.toHaveBeenCalled();
    });

    it('before any root (the start of the process) nothing is read either', async () => {
        const list = useNativeList([{ key: 'k1', url: 'https://xaman.app/detect/first' }]);
        // @ts-ignore
        NavigationService.currentRoot = undefined;
        setUserInApp(true);
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link).not.toHaveBeenCalled();
        expect(list.peek).not.toHaveBeenCalled();
        NavigationService.onRootChange(RootType.DefaultRoot);
        await settle();
        expect(link).toHaveBeenCalledTimes(1);
    });

    it('a link whose handling fails is logged and leaves the list; the next one opens', async () => {
        const list = useNativeList([{ key: 'k1', url: 'xumm://bad' }, { key: 'k2', url: 'xumm://good' }]);
        const failure = new Error('link failed');
        link.mockRejectedValueOnce(failure);
        NavigationService.onRootChange(RootType.DefaultRoot);
        setUserInApp(true);
        PushNotificationsService.checkInitialNotification();
        await settle();
        expect(link.mock.calls).toEqual([[{ url: 'xumm://bad' }], [{ url: 'xumm://good' }]]);
        expect(list.finish.mock.calls).toEqual([['k1', true], ['k2', true]]);
        expect(logged).toHaveBeenCalledWith('pending Android start: handle', failure);
    });

    it('without the native reader (iOS, an older Android build) the start check is the one of before', async () => {
        expect(native.peekPendingStart).toBeUndefined();
        const initial = messaging().getInitialNotification as jest.Mock;
        initial.mockClear();
        NavigationService.onRootChange(RootType.OnboardingRoot);
        setUserInApp(true);
        PushNotificationsService.checkInitialNotification();
        await settle();
        // (the root is not asked: this path did not change)
        expect(initial).toHaveBeenCalledTimes(1);
    });
});
