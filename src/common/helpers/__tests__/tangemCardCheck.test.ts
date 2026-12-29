/**
 * Issue 901: the message for a card that did not pass the card check, and its Support button.
 */
import { Linking } from 'react-native';

import { AppConfig, AppScreens } from '@common/constants';
import BackendService from '@services/BackendService';
import Localize from '@locale';

import { Navigator } from '../navigator';
import { prepareSupport, showTangemCardCheckFailed, SUPPORT_CHECK_MS } from '../tangemCardCheck';

jest.mock('../navigator', () => ({
    Navigator: { showAlertModal: jest.fn(async () => 'alert'), showModal: jest.fn(async () => 'modal') },
}));
jest.mock('@services/BackendService', () => ({
    __esModule: true,
    default: { isXAppAvailable: jest.fn(), needXApp: jest.fn(), onXApp: jest.fn() },
}));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: { recordError: jest.fn() } }));

let available = false;
let listeners: Array<() => void> = [];
const backendAnswers = (value: boolean) => {
    available = value;
    [...listeners].forEach((listener) => listener());
};
let openURL: jest.SpyInstance;

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    Localize.setLocale('en');
    available = false;
    listeners = [];
    jest.mocked(BackendService.isXAppAvailable).mockImplementation(() => available);
    jest.mocked(BackendService.onXApp).mockImplementation((listener: () => void) => {
        listeners.push(listener);
        return () => {
            listeners = listeners.filter((item) => item !== listener);
        };
    });
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as any);
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const xAppOpened = () => {
    expect(Navigator.showModal).toHaveBeenCalledTimes(1);
    expect(jest.mocked(Navigator.showModal).mock.calls[0].slice(0, 2)).toEqual([
        AppScreens.Modal.XAppBrowser,
        { identifier: AppConfig.xappIdentifiers.support, origin: 'XUMM' },
    ]);
    expect(openURL).not.toHaveBeenCalled();
};
const linkOpened = () => {
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(openURL.mock.calls[0][0]).toMatch(/\/redir\/faq\/help-center\/en$/);
    expect(Navigator.showModal).not.toHaveBeenCalled();
};

describe('the Support button', () => {
    it('asks for the Support xApp, by its identifier', () => {
        expect(AppConfig.xappIdentifiers.support).toBe('xumm.support');
        prepareSupport();
        expect(BackendService.needXApp).toHaveBeenCalledWith('xumm.support');
    });

    it('the xApp is known already: it opens at once, with no question to the backend', async () => {
        available = true;
        const open = prepareSupport();
        expect(BackendService.needXApp).not.toHaveBeenCalled();
        await expect(open()).resolves.toBe('xapp');
        xAppOpened();
    });

    it('the answer "available" comes while the message shows: the xApp opens', async () => {
        const open = prepareSupport();
        backendAnswers(true);
        expect(listeners).toHaveLength(0);
        await expect(open()).resolves.toBe('xapp');
        xAppOpened();
    });

    it('the answer "not available" comes: the help centre link opens after the time limit', async () => {
        const open = prepareSupport();
        backendAnswers(false);
        const way = open();
        await jest.advanceTimersByTimeAsync(SUPPORT_CHECK_MS);
        await expect(way).resolves.toBe('link');
        linkOpened();
    });

    it('no answer at all: the help centre link opens when the time limit ends', async () => {
        const open = prepareSupport();
        const way = open();
        await jest.advanceTimersByTimeAsync(SUPPORT_CHECK_MS - 1);
        expect(openURL).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await expect(way).resolves.toBe('link');
        linkOpened();
        expect(listeners).toHaveLength(0);
    });

    it('a tap after the time limit, with no answer: the link opens with no wait', async () => {
        const open = prepareSupport();
        await jest.advanceTimersByTimeAsync(SUPPORT_CHECK_MS + 5000);
        const way = open();
        await jest.advanceTimersByTimeAsync(0);
        await expect(way).resolves.toBe('link');
        linkOpened();
    });

    it('the answer comes after the tap, in the time limit: the xApp opens', async () => {
        const open = prepareSupport();
        await jest.advanceTimersByTimeAsync(1000);
        const way = open();
        await jest.advanceTimersByTimeAsync(500);
        expect(Navigator.showModal).not.toHaveBeenCalled();
        backendAnswers(true);
        await expect(way).resolves.toBe('xapp');
        xAppOpened();
    });

    it('two taps open Support one time', async () => {
        available = true;
        const open = prepareSupport();
        await Promise.all([open(), open()]);
        expect(Navigator.showModal).toHaveBeenCalledTimes(1);
    });
});

describe('the message for a card that the app does not take', () => {
    it.each([
        ['new', 'checkFailedBody'],
        ['backup', 'checkFailedBackupBody'],
    ] as const)('%s: an error alert with Contact support and Close', async (use, body) => {
        await showTangemCardCheckFailed(use);
        const [alert] = jest.mocked(Navigator.showAlertModal).mock.calls[0];
        expect(alert).toMatchObject({
            testID: 'tangem-card-check-failed',
            type: 'error',
            title: 'Card check failed',
            text: Localize.t(`tangemImportMsgs.${body}`),
        });
        expect(alert.text).toContain('did not pass the card check');
        expect(alert.text).toContain('Xaman Support');
        expect(alert.buttons.map((button) => [button.text, button.testID])).toEqual([
            ['Contact support', 'tangem-card-check-support'],
            ['Close', 'tangem-card-check-close'],
        ]);
        // Close has no action
        expect(alert.buttons[1].onPress).toBeUndefined();
        // the question for the xApp starts when the message shows
        expect(BackendService.needXApp).toHaveBeenCalledWith('xumm.support');
    });

    it('the back-up variant says that the account did not change', () => {
        expect(Localize.t('tangemImportMsgs.checkFailedBackupBody')).toContain('Nothing changed on your account');
    });

    it('Contact support opens the xApp (the alert runs the action after it is closed)', async () => {
        available = true;
        await showTangemCardCheckFailed('new');
        const [alert] = jest.mocked(Navigator.showAlertModal).mock.calls[0];
        alert.buttons[0].onPress!();
        await jest.advanceTimersByTimeAsync(0);
        xAppOpened();
    });

    it('the texts are in every language, with the same line breaks', () => {
        const fs = require('fs');
        const folder = `${__dirname}/../../../locale/translations`;
        const english = require('@locale/en.json').tangemImportMsgs;
        const keys = ['checkFailedTitle', 'checkFailedBody', 'checkFailedBackupBody', 'checkFailedImportBody'];
        const files = fs.readdirSync(folder).filter((file: string) => file.endsWith('.json'));
        expect(files.length).toBeGreaterThan(50);
        for (const file of files) {
            const translated = JSON.parse(fs.readFileSync(`${folder}/${file}`, 'utf-8')).tangemImportMsgs;
            for (const key of keys) {
                expect([file, key, typeof translated[key]]).toEqual([file, key, 'string']);
                expect([file, key, translated[key].split('\n').length]).toEqual([
                    file,
                    key,
                    english[key].split('\n').length,
                ]);
                if (!file.startsWith('en')) {
                    expect([file, key, translated[key] !== english[key]]).toEqual([file, key, true]);
                }
            }
        }
    });
});
