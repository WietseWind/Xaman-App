/**
 * Issue 660: the app locks by the time it was away, not by the time since the last unlock.
 *
 * The events come through the real AppService, in the order that each platform sends them:
 * - Android: a pause is "background", a resume is "active" (a system permission question, the
 *   share sheet and the pause after a card session are a pause + a resume).
 * - iOS: "inactive" (control centre, a system alert, the Face ID sheet) is not passed on by
 *   AppService; home is "inactive" + "background", the return is "active".
 * - Both: 15 s after "background" AppService goes to its own Inactive state (a native timer).
 */
import { NativeModules } from 'react-native';
import RNTangemSdk from 'tangem-sdk-react-native';

import { AppScreens } from '@common/constants';
import { Navigator } from '@common/helpers/navigator';
import { Biometric } from '@common/libs/biometric';
import { InAppPurchase } from '@common/libs/iap';
import { TangemCard } from '@common/utils/tangemSession';
import CoreRepository from '@store/repositories/core';

import AppService, { AppStateStatus } from '../AppService';
import NavigationService, { RootType } from '../NavigationService';
import AuthenticationService, { LockStatus } from '../AuthenticationService';

jest.mock('tangem-sdk-react-native', () => ({
    __esModule: true,
    default: { startSession: jest.fn(), stopSession: jest.fn(), scanCard: jest.fn() },
    EllipticCurve: { Secp256k1: 'secp256k1', Secp256r1: 'secp256r1', Ed25519: 'ed25519' },
}));

// every value that Settings > Security > Auto lock offers, minutes ("0 seconds" has its own tests)
const SETTINGS_VALUES = [1, 5, 10, 15, 30, 60, 240, 480, 1440, 10080];

let settings: any;
// the elapsed real time of the device, seconds
let clock: number;
// the wall clock, ms
let wall: number;
let clockRead: jest.Mock;

const status = () => (AuthenticationService as any).lockStatus as LockStatus;
const leaveOnRecord = () => (AuthenticationService as any).leftActive !== undefined;

const settle = async () => {
    for (let i = 0; i < 5; i++) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
    }
};

// time goes on, on both clocks
const pass = (seconds: number) => {
    clock += seconds;
    wall += seconds * 1000;
};

// what the operating system sends
const os = async (state: 'active' | 'background' | 'inactive') => {
    AppService.handleAppStateChange(state);
    await settle();
};
// the native timer of AppService, 15 s after "background"
const inactivityTimer = async () => {
    AppService.onInactivityTimeout('timeout_event');
    await settle();
};

// Android: a pause and a resume. iOS: home and back.
const leaveAndReturn = async (seconds: number, platform: 'android' | 'ios' = 'android') => {
    if (platform === 'ios') await os('inactive');
    await os('background');
    if (seconds >= 15) {
        pass(15);
        await inactivityTimer();
        pass(seconds - 15);
    } else {
        pass(seconds);
    }
    await os('active');
};

const unlock = async () => {
    await AuthenticationService.authenticatePasscode('correct');
    await settle();
};

beforeAll(async () => {
    await AuthenticationService.initialize();
});

beforeEach(() => {
    AuthenticationService.reinstate();
    AppService.stopInactivityListener();
    AppService.prevAppState = undefined;
    AppService.currentAppState = AppStateStatus.Active;

    clock = 1000;
    wall = 1700000000000;
    settings = {
        passcode: 'hash',
        passcodeFailedAttempts: 0,
        lastPasscodeFailedTimestamp: 0,
        // the app was unlocked at 1000
        lastUnlockedTimestamp: 1000,
        minutesAutoLock: 1,
        purgeOnBruteForce: false,
    };

    jest.spyOn(Date, 'now').mockImplementation(() => wall);
    jest.spyOn(CoreRepository, 'getSettings').mockImplementation(() => settings);
    jest.spyOn(CoreRepository, 'saveAuthenticationSettings').mockImplementation((changes) => {
        Object.assign(settings, changes);
    });
    jest.spyOn(CoreRepository, 'hashPasscode').mockImplementation(async (passcode) =>
        passcode === 'correct' ? 'hash' : 'wrong-hash',
    );
    clockRead = jest
        .spyOn(NativeModules.DeviceUtilsModule, 'getElapsedRealtime')
        .mockImplementation(async () => `${clock}`) as unknown as jest.Mock;
    jest.spyOn(NativeModules.AppUtilsModule, 'timeoutEvent').mockImplementation(() => {});
    jest.spyOn(InAppPurchase, 'isUserPurchasing').mockReturnValue(false);
    jest.spyOn(Navigator, 'showOverlay').mockResolvedValue(AppScreens.Overlay.Lock);
    jest.spyOn(AuthenticationService, 'runAfterSuccessAuth').mockImplementation(() => {});

    // the app shows its main screens: the lock check listens to the app state
    NavigationService.emit('setRoot', RootType.DefaultRoot);
});

afterEach(() => {
    NavigationService.emit('setRoot', RootType.OnboardingRoot);
    AuthenticationService.reinstate();
    AppService.stopInactivityListener();
    jest.restoreAllMocks();
});

describe('a short pause does not lock, however long ago the last unlock was', () => {
    it.each(['android', 'ios'] as const)(
        '%s: unlocked 20 minutes ago (auto lock 1 minute), away for 1 s',
        async (platform) => {
            pass(1200);
            await leaveAndReturn(1, platform);
            expect(status()).toBe(LockStatus.UNLOCKED);
            expect(Navigator.showOverlay).not.toHaveBeenCalled();
            expect(leaveOnRecord()).toBe(false);
        },
    );

    it('Android: the pause of 0.15 s after a card session, three times in one import', async () => {
        pass(90);
        for (let i = 0; i < 3; i++) {
            // eslint-disable-next-line no-await-in-loop
            await os('background');
            wall += 150;
            // eslint-disable-next-line no-await-in-loop
            await os('active');
            pass(40);
        }
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('Android: a system permission question that stays in front for 12 s (the finding of the issue)', async () => {
        pass(300);
        await leaveAndReturn(12);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('a pause of 20 s: the inactive state after 15 s does not lock, the return does not lock', async () => {
        pass(300);
        await os('background');
        pass(15);
        await inactivityTimer();
        expect(AppService.currentAppState).toBe(AppStateStatus.Inactive);
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(5);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('iOS: "inactive" alone (control centre, a system alert, the Face ID sheet) runs no check', async () => {
        pass(1200);
        clockRead.mockClear();
        await os('inactive');
        pass(600);
        await os('active');
        expect(clockRead).not.toHaveBeenCalled();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
    });

    it.each(SETTINGS_VALUES)('auto lock %s min: 1 s away after a use of ten times that time', async (minutes) => {
        settings.minutesAutoLock = minutes;
        pass(minutes * 600);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

describe('a long time away locks', () => {
    it.each(['android', 'ios'] as const)('%s: away for 61 s with auto lock 1 minute', async (platform) => {
        await leaveAndReturn(61, platform);
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it.each(SETTINGS_VALUES)('auto lock %s min: away for that time does not lock, 1 s more locks', async (minutes) => {
        settings.minutesAutoLock = minutes;
        await leaveAndReturn(minutes * 60);
        expect(status()).toBe(LockStatus.UNLOCKED);
        await leaveAndReturn(minutes * 60 + 1);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the lock comes at the return, not when the app leaves', async () => {
        pass(1200);
        await os('background');
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(15);
        await inactivityTimer();
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(120);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the time counts from the first event of a leave: background, then inactive, is one leave', async () => {
        await os('background');
        pass(15);
        await inactivityTimer();
        pass(50);
        // 65 s since "background", 50 s since the inactive state
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the native timer did not run (a frozen process): the return still measures the whole time', async () => {
        await os('background');
        pass(3600);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('each leave has its own time: two short pauses, then a long one', async () => {
        pass(500);
        await leaveAndReturn(2);
        pass(45);
        await leaveAndReturn(2);
        expect(status()).toBe(LockStatus.UNLOCKED);
        pass(45);
        await leaveAndReturn(90);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('short pauses do not add up, and do not move the moment of a later leave', async () => {
        for (let i = 0; i < 10; i++) {
            // eslint-disable-next-line no-await-in-loop
            await leaveAndReturn(20);
        }
        // 200 s away in total, each pause under the limit
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

describe('strict cases: any doubt locks', () => {
    it('the clock gives no answer when the app leaves: the return locks', async () => {
        clockRead.mockRejectedValueOnce(new Error('no clock'));
        await os('background');
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it.each(['', 'abc', '-5', '0'])('the clock answers %p when the app leaves: the return locks', async (answer) => {
        pass(10);
        // the leave reads the clock first, then the check of the same event
        clockRead.mockResolvedValueOnce(answer);
        await os('background');
        // "0" is a valid clock answer for the check, so only the return decides
        if (status() === LockStatus.UNLOCKED) {
            pass(1);
            await os('active');
        }
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the clock gives no answer at the return: lock', async () => {
        await os('background');
        pass(1);
        (AuthenticationService.runAfterSuccessAuth as jest.Mock).mockClear();
        clockRead.mockRejectedValue(new Error('no clock'));
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(AuthenticationService.runAfterSuccessAuth).not.toHaveBeenCalled();
    });

    it('the settings can not be read at the return: lock', async () => {
        await os('background');
        pass(1);
        (CoreRepository.getSettings as jest.Mock).mockImplementation(() => {
            throw new Error('settings failed');
        });
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it.each([undefined, null, NaN, -1, '1'])('an auto lock setting of %p: lock', async (minutes) => {
        await os('background');
        settings.minutesAutoLock = minutes;
        pass(1);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the clock went back while the app was away: lock', async () => {
        pass(5000);
        await os('background');
        clock = 30;
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the wall clock shows a long time away and the elapsed real time does not: lock', async () => {
        await os('background');
        wall += 61 * 1000;
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a wall clock that was set back does not hide a long time away', async () => {
        await os('background');
        clock += 61;
        wall -= 3600 * 1000;
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a wall clock that was set back does not lock a short pause', async () => {
        await os('background');
        clock += 1;
        wall -= 3600 * 1000;
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('the answer for the moment of the leave comes late (after the return): the wall clock decides', async () => {
        let answerLeave!: (value: string) => void;
        clockRead.mockImplementationOnce(
            () =>
                new Promise<string>((resolve) => {
                    answerLeave = resolve;
                }),
        );
        await os('background');
        pass(300);
        // the native side answers only now, with the time of now
        const returned = os('active');
        answerLeave(`${clock}`);
        await returned;
        await settle();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a return with no leave on record (the listener started late): the last unlock decides', async () => {
        NavigationService.emit('setRoot', RootType.OnboardingRoot);
        await os('background');
        expect(leaveOnRecord()).toBe(false);
        NavigationService.emit('setRoot', RootType.DefaultRoot);
        pass(61);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('an event with no state is not a leave: the time since the last unlock decides', async () => {
        pass(61);
        await AuthenticationService.onAppStateChange();
        expect(leaveOnRecord()).toBe(false);
        expect(status()).toBe(LockStatus.LOCKED);
    });
});

describe('a new process (cold start): no leave on record', () => {
    // app.tsx calls checkLockScreen() once at the start, before any app state event
    it('inside the auto lock time since the last unlock: no lock, as before', async () => {
        settings.minutesAutoLock = 10080;
        pass(3600);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(AuthenticationService.runAfterSuccessAuth).toHaveBeenCalledTimes(1);
    });

    it.each(SETTINGS_VALUES)('auto lock %s min: 1 s over the time since the last unlock locks', async (minutes) => {
        settings.minutesAutoLock = minutes;
        pass(minutes * 60 + 1);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a process that died in front has no time of a leave: a start after the auto lock time locks', async () => {
        // unlocked at 1000, in use until 1500, the process dies, a start at 1505
        pass(505);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it.each([0, undefined, null, NaN, -1])('a stored unlock time of %p locks', async (stored) => {
        settings.minutesAutoLock = 10080;
        settings.lastUnlockedTimestamp = stored;
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the phone started again (the clock is before the stored time): lock', async () => {
        settings.minutesAutoLock = 10080;
        clock = 40;
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the clock gives no answer: lock', async () => {
        clockRead.mockRejectedValue(new Error('no clock'));
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the settings can not be read: lock', async () => {
        (CoreRepository.getSettings as jest.Mock).mockImplementation(() => {
            throw new Error('settings failed');
        });
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a leave of the process before is not on record in a new process', async () => {
        await os('background');
        expect(leaveOnRecord()).toBe(true);
        // the process ends; the new one starts with an empty service
        AuthenticationService.reinstate();
        expect(leaveOnRecord()).toBe(false);
    });
});

describe('the lock screen and the authentication of the app itself', () => {
    it('a pause while the app is locked shows no second lock screen', async () => {
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
        await leaveAndReturn(1);
        await leaveAndReturn(120);
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('after the unlock a leave from before counts no more', async () => {
        await leaveAndReturn(61);
        expect(leaveOnRecord()).toBe(true);
        await unlock();
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(leaveOnRecord()).toBe(false);
        expect(settings.lastUnlockedTimestamp).toBe(clock);
        // and the next short pause does not lock
        pass(600);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('no loop: a prompt of the unlock that pauses the app, then the resume, leaves the app unlocked', async () => {
        await leaveAndReturn(3600);
        expect(status()).toBe(LockStatus.LOCKED);
        // the biometrics prompt pauses the app on this phone
        jest.spyOn(Biometric, 'authenticate').mockResolvedValue(undefined as any);
        const prompted = AuthenticationService.authenticateBiometrics('unlock');
        await os('background');
        pass(4);
        await prompted;
        expect(status()).toBe(LockStatus.UNLOCKED);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('an unlock while the app is paused does not keep the app open after a long time away', async () => {
        await leaveAndReturn(3600);
        await os('background');
        await unlock();
        expect(status()).toBe(LockStatus.UNLOCKED);
        // the app does not come back to the front for an hour
        pass(3600);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a failed lock screen presentation keeps the lock; the next event shows it', async () => {
        (Navigator.showOverlay as jest.Mock).mockRejectedValueOnce(new Error('navigation failed'));
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(2);
    });

    it('an in-app purchase sheet sends no event (AppService), so no check and no lock', async () => {
        (InAppPurchase.isUserPurchasing as jest.Mock).mockReturnValue(true);
        pass(600);
        clockRead.mockClear();
        await os('background');
        pass(600);
        await os('active');
        expect(clockRead).not.toHaveBeenCalled();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

describe('after the passcode set-up (fresh install)', () => {
    beforeEach(() => {
        // a new install: nothing stored, and the set-up screens do not listen to the app state
        NavigationService.emit('setRoot', RootType.OnboardingRoot);
        settings.lastUnlockedTimestamp = 0;
    });

    // Setup/Finish calls onSuccessAuthentication() and then shows the main screens
    const finishSetup = async () => {
        await AuthenticationService.onSuccessAuthentication();
        NavigationService.emit('setRoot', RootType.DefaultRoot);
    };

    it('the end of the set-up stores the time of the unlock (not 0)', async () => {
        await finishSetup();
        expect(settings.lastUnlockedTimestamp).toBe(clock);
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a pause right after the set-up does not lock', async () => {
        await finishSetup();
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('a card import of 5 minutes after the set-up, with the pauses of Android: no lock', async () => {
        await finishSetup();
        for (let i = 0; i < 6; i++) {
            pass(50);
            // eslint-disable-next-line no-await-in-loop
            await leaveAndReturn(1);
        }
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('a real long pause after the set-up still locks', async () => {
        await finishSetup();
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('a pause during the set-up (no passcode yet) runs no check', async () => {
        clockRead.mockClear();
        await leaveAndReturn(600);
        expect(clockRead).not.toHaveBeenCalled();
        expect(status()).toBe(LockStatus.UNLOCKED);
    });
});

describe('"0 seconds": the app locks after more than 5 s away', () => {
    beforeEach(() => {
        settings.minutesAutoLock = 0;
    });

    it.each(['android', 'ios'] as const)('%s: a pause of 1 s does not lock', async (platform) => {
        pass(600);
        await leaveAndReturn(1, platform);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('Android: the pause of 0.15 s after a card session, three times in one import: no lock', async () => {
        for (let i = 0; i < 3; i++) {
            pass(40);
            // eslint-disable-next-line no-await-in-loop
            await os('background');
            wall += 150;
            // eslint-disable-next-line no-await-in-loop
            await os('active');
        }
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('the app does not lock at the moment it leaves', async () => {
        await os('background');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it.each([4, 5])('a pause of %s s does not lock', async (seconds) => {
        await leaveAndReturn(seconds);
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it.each(['android', 'ios'] as const)('%s: a pause of 6 s locks at the return', async (platform) => {
        await leaveAndReturn(6, platform);
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('a pause of 5.2 s locks (the wall clock gives the part of a second)', async () => {
        await os('background');
        clock += 5;
        wall += 5200;
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('an app that stays away: the lock is there after 15 s, before the return', async () => {
        await os('background');
        pass(15);
        await inactivityTimer();
        expect(status()).toBe(LockStatus.LOCKED);
        pass(600);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });

    it('iOS: "inactive" alone does not lock', async () => {
        await os('inactive');
        pass(60);
        await os('active');
        expect(status()).toBe(LockStatus.UNLOCKED);
    });

    it('a new process locks when any time passed since the last unlock, as before', async () => {
        pass(1);
        await AuthenticationService.checkLockScreen();
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('no loop: the unlock, then a pause of 1 s, leaves the app unlocked', async () => {
        await leaveAndReturn(20);
        expect(status()).toBe(LockStatus.LOCKED);
        await unlock();
        pass(30);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).toHaveBeenCalledTimes(1);
    });
});

describe('a card prompt of the Tangem SDK is no exception any more', () => {
    // Before issue 660 the lock check did not run for a pause + resume while a card prompt was
    // open (and 2 s after). The rule now measures the pause; the prompt state is gone.
    const scanning = () => {
        // a scan that does not answer: the prompt is open for the whole test
        jest.mocked(RNTangemSdk.scanCard).mockImplementation(() => new Promise(() => {}) as any);
        TangemCard.scanCard();
        expect(RNTangemSdk.scanCard).toHaveBeenCalled();
    };

    it.each([0, 1, 5, 10080])('auto lock %s min: the pause of a scan (1 s) does not lock', async (minutes) => {
        settings.minutesAutoLock = minutes;
        scanning();
        pass(600);
        await leaveAndReturn(1);
        await leaveAndReturn(1);
        await leaveAndReturn(1);
        expect(status()).toBe(LockStatus.UNLOCKED);
        expect(Navigator.showOverlay).not.toHaveBeenCalled();
    });

    it('"0 seconds", prompt open, away for 6 s: lock (before: no lock under 15 s)', async () => {
        settings.minutesAutoLock = 0;
        scanning();
        await leaveAndReturn(6);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('auto lock 1 minute, prompt open, away for 61 s: lock', async () => {
        scanning();
        await leaveAndReturn(61);
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('auto lock 1 minute, prompt open, away for 61 s with no timer event: lock', async () => {
        // before issue 660 this return was not checked at all (resume after "background" + prompt open)
        scanning();
        await os('background');
        pass(61);
        await os('active');
        expect(status()).toBe(LockStatus.LOCKED);
    });

    it('the service does not use the Tangem session helpers', () => {
        // eslint-disable-next-line global-require
        const source = require('fs').readFileSync(require.resolve('../AuthenticationService'), 'utf8');
        expect(source).not.toMatch(/tangemSession/);
    });
});
