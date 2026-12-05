/**
 * The show functions of the Navigator wait for the user in the unlocked app (lockGate): an overlay or
 * a modal that code asks for while the app is locked or away is not shown then.
 */
import { Navigation } from 'react-native-navigation';

import NavigationService from '@services/NavigationService';
import AppScreens from '@common/constants/screens';

import { Navigator } from '../navigator';
import { setUserInApp } from '../lockGate';

const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe('Navigator: nothing is shown while the user is not in the unlocked app', () => {
    let showOverlay: jest.SpyInstance;
    let showModal: jest.SpyInstance;

    beforeAll(() => {
        NavigationService.setCurrentScreen(AppScreens.TabBar.Home);
        jest.spyOn(Navigation, 'events').mockReturnValue({
            registerComponentListener: jest.fn(() => ({ remove: jest.fn() })),
            registerComponentDidAppearListener: jest.fn(() => ({ remove: jest.fn() })),
            registerCommandListener: jest.fn(() => ({ remove: jest.fn() })),
            registerCommandCompletedListener: jest.fn(() => ({ remove: jest.fn() })),
        } as any);
    });

    beforeEach(() => {
        showOverlay = jest.spyOn(Navigation, 'showOverlay').mockImplementation(async (layout: any) => {
            return layout.component.id;
        });
        showModal = jest.spyOn(Navigation, 'showModal').mockImplementation(async (layout: any) => layout.stack.id);
        setUserInApp(false);
    });

    afterEach(() => {
        setUserInApp(true);
        showOverlay.mockRestore();
        showModal.mockRestore();
    });

    const overlaysShown = () => showOverlay.mock.calls.map((call) => call[0].component.id);

    it('an overlay waits, and is shown when the user is in the unlocked app again', async () => {
        const shown = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        await flush();
        expect(showOverlay).not.toHaveBeenCalled();
        setUserInApp(true);
        await expect(shown).resolves.toBe(AppScreens.Overlay.ConnectionIssue);
        expect(overlaysShown()).toEqual([AppScreens.Overlay.ConnectionIssue]);
    });

    it('an alert overlay waits too (an overlay of a screen under the lock screen)', async () => {
        const shown = Navigator.showAlertModal({ type: 'error', text: 'x', buttons: [] } as any);
        await flush();
        expect(showOverlay).not.toHaveBeenCalled();
        setUserInApp(true);
        await shown;
        expect(overlaysShown()).toEqual([AppScreens.Overlay.Alert]);
    });

    it('the lock overlay itself shows at once', async () => {
        await Navigator.showOverlay(AppScreens.Overlay.Lock, {});
        expect(overlaysShown()).toEqual([AppScreens.Overlay.Lock]);
    });

    it('an alert of the lock screen (now) shows at once', async () => {
        await Navigator.showAlertModal({ type: 'error', text: 'x', buttons: [] } as any, true);
        expect(overlaysShown()).toEqual([AppScreens.Overlay.Alert]);
    });

    it('one waits per overlay: the first one; the same overlay again in that time gets false', async () => {
        const first = Navigator.showAlertModal({ type: 'error', text: 'first', buttons: [] } as any);
        const second = Navigator.showAlertModal({ type: 'error', text: 'second', buttons: [] } as any);
        const other = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        await expect(second).resolves.toBe(false);
        setUserInApp(true);
        await Promise.all([first, other]);
        expect(showOverlay).toHaveBeenCalledTimes(2);
        expect(showOverlay.mock.calls[0][0].component.passProps.text).toBe('first');
        expect(overlaysShown()).toEqual([AppScreens.Overlay.Alert, AppScreens.Overlay.ConnectionIssue]);
    });

    it('a modal waits, one per modal, and is shown after the unlock', async () => {
        const first = Navigator.showModal(AppScreens.Settings.TermOfUse, { asModal: true });
        const second = Navigator.showModal(AppScreens.Settings.TermOfUse, { asModal: true });
        await flush();
        expect(showModal).not.toHaveBeenCalled();
        await expect(second).resolves.toBe(false);
        setUserInApp(true);
        await expect(first).resolves.toBe(AppScreens.Settings.TermOfUse);
        expect(showModal).toHaveBeenCalledTimes(1);
    });

    it('with the user in the unlocked app an overlay and a modal are asked for in the same turn', () => {
        setUserInApp(true);
        Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        Navigator.showModal(AppScreens.Settings.TermOfUse, { asModal: true });
        expect(showOverlay).toHaveBeenCalledTimes(1);
        expect(showModal).toHaveBeenCalledTimes(1);
    });

    it('an overlay that its owner closes while it still waits is not shown after the unlock', async () => {
        const dismiss = jest.spyOn(Navigation, 'dismissOverlay').mockImplementation(async () => 'closed');
        const shown = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        await expect(Navigator.dismissOverlay(AppScreens.Overlay.ConnectionIssue)).resolves.toBe(false);
        expect(dismiss).not.toHaveBeenCalled();
        setUserInApp(true);
        await expect(shown).resolves.toBe(false);
        expect(showOverlay).not.toHaveBeenCalled();
        // and the overlay can be asked for again
        await Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        expect(showOverlay).toHaveBeenCalledTimes(1);
        dismiss.mockRestore();
    });

    it('the app locks again before the wait ends: still nothing is shown', async () => {
        const shown = Navigator.showOverlay(AppScreens.Overlay.ConnectionIssue, {});
        setUserInApp(true);
        setUserInApp(false);
        await flush();
        expect(showOverlay).not.toHaveBeenCalled();
        setUserInApp(true);
        await shown;
        expect(showOverlay).toHaveBeenCalledTimes(1);
    });
});
