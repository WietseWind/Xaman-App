import { Alert, NativeModules } from 'react-native';

import { alertNow, closeDialogsAtLock, installAlertGate, removeAlertGate, whenAllowed } from '../alertGate';
import { setUserInApp } from '../lockGate';

const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
};

describe('alert gate', () => {
    let alert: jest.SpyInstance;
    let prompt: jest.SpyInstance;
    let closeBefore: any;

    // what React Native got for the newest alert
    const shown = () => {
        const call = alert.mock.calls[alert.mock.calls.length - 1];
        return { buttons: call[2] as any[], options: call[3] as any };
    };

    beforeEach(() => {
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        prompt = jest.spyOn(Alert, 'prompt').mockImplementation(() => {});
        closeBefore = NativeModules.AppUtilsModule.closeOpenDialogs;
        NativeModules.AppUtilsModule.closeOpenDialogs = jest.fn(async () => 1);
        installAlertGate();
    });
    afterEach(() => {
        removeAlertGate();
        setUserInApp(true);
        NativeModules.AppUtilsModule.closeOpenDialogs = closeBefore;
        alert.mockRestore();
        prompt.mockRestore();
    });

    describe('a dialog waits while the app is locked or away', () => {
        it('with the user in the unlocked app an alert and a prompt show at once', () => {
            Alert.alert('Title', 'Message');
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert.mock.calls[0].slice(0, 2)).toEqual(['Title', 'Message']);
            Alert.prompt('Title', 'Message');
            expect(prompt).toHaveBeenCalledTimes(1);
        });

        it('while the app is locked or away an alert waits, and shows when the user is in the app again', async () => {
            setUserInApp(false);
            Alert.alert('One');
            Alert.prompt('Two');
            await flush();
            expect(alert).not.toHaveBeenCalled();
            expect(prompt).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert.mock.calls[0][0]).toBe('One');
            expect(prompt).toHaveBeenCalledTimes(1);
        });

        it('alertNow shows also while the app is locked (the alert of the lock screen)', () => {
            setUserInApp(false);
            alertNow('Error', 'text');
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert).toHaveBeenCalledWith('Error', 'text');
        });

        it('whenAllowed runs its work at once or after the gate opens', async () => {
            const work = jest.fn();
            whenAllowed(work);
            expect(work).toHaveBeenCalledTimes(1);
            setUserInApp(false);
            whenAllowed(work);
            await flush();
            expect(work).toHaveBeenCalledTimes(1);
            setUserInApp(true);
            await flush();
            expect(work).toHaveBeenCalledTimes(2);
        });

        it('a second install changes nothing, and removeAlertGate gives the functions of React Native back', () => {
            installAlertGate();
            setUserInApp(false);
            Alert.alert('One');
            expect(alert).not.toHaveBeenCalled();
            removeAlertGate();
            Alert.alert('Two');
            expect(alert).toHaveBeenCalledTimes(1);
            expect(alert).toHaveBeenCalledWith('Two');
        });
    });

    describe('a dialog that is open when the app locks goes with the answer "no"', () => {
        const yes = jest.fn();
        const no = jest.fn();
        const dismiss = jest.fn();
        beforeEach(() => {
            yes.mockClear();
            no.mockClear();
            dismiss.mockClear();
        });

        it('the system dialogs are closed', async () => {
            await closeDialogsAtLock();
            expect(NativeModules.AppUtilsModule.closeOpenDialogs).toHaveBeenCalledTimes(1);
        });

        it('a button of the user gives its own answer, one time', () => {
            Alert.alert('T', 'M', [
                { text: 'No', style: 'cancel', onPress: no },
                { text: 'Yes', onPress: yes },
            ]);
            shown().buttons[1].onPress();
            shown().buttons[1].onPress();
            shown().buttons[0].onPress();
            expect(yes).toHaveBeenCalledTimes(1);
            expect(no).not.toHaveBeenCalled();
        });

        it('closed at the lock: the cancel button answers, never another button', async () => {
            Alert.alert('T', 'M', [
                { text: 'No', style: 'cancel', onPress: no },
                { text: 'Yes', onPress: yes },
            ]);
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
            expect(yes).not.toHaveBeenCalled();
            // a button press that comes after it does nothing
            shown().buttons[1].onPress();
            expect(yes).not.toHaveBeenCalled();
            // and a second lock does not answer again
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
        });

        it('closed at the lock: onDismiss of the caller answers when there is one, not the cancel button', async () => {
            Alert.alert('T', 'M', [{ text: 'No', style: 'cancel', onPress: no }, { text: 'Yes', onPress: yes }], {
                onDismiss: dismiss,
            });
            await closeDialogsAtLock();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(no).not.toHaveBeenCalled();
            expect(yes).not.toHaveBeenCalled();
        });

        it('closed at the lock, Android: the dismiss that the system tells is the same answer, one time', async () => {
            Alert.alert('T', 'M', [
                { text: 'No', style: 'cancel', onPress: no },
                { text: 'Yes', onPress: yes },
            ]);
            const closing = closeDialogsAtLock();
            // React Native on Android calls onDismiss when the dialog goes
            shown().options.onDismiss();
            await closing;
            shown().options.onDismiss();
            expect(no).toHaveBeenCalledTimes(1);
            expect(yes).not.toHaveBeenCalled();
        });

        it('a dismiss by the user (Android: a tap beside the dialog) is not a lock: only onDismiss', async () => {
            Alert.alert('T', 'M', [{ text: 'No', style: 'cancel', onPress: no }], { onDismiss: dismiss });
            shown().options.onDismiss();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(no).not.toHaveBeenCalled();
            Alert.alert('T', 'M', [{ text: 'No', style: 'cancel', onPress: no }]);
            shown().options.onDismiss();
            expect(no).not.toHaveBeenCalled();
            // such a dialog is gone: a later lock gives it no answer
            await closeDialogsAtLock();
            expect(dismiss).toHaveBeenCalledTimes(1);
            expect(no).not.toHaveBeenCalled();
        });

        it('a dialog with one plain button has no "no": nothing runs at the lock', async () => {
            Alert.alert('T', 'M', [{ text: 'OK', onPress: yes }]);
            Alert.alert('T', 'M');
            await closeDialogsAtLock();
            expect(yes).not.toHaveBeenCalled();
        });

        it('a prompt with buttons has the same rule', async () => {
            Alert.prompt('T', 'M', [
                { text: 'Cancel', style: 'cancel', onPress: no },
                { text: 'Save', onPress: yes },
            ]);
            expect(prompt).toHaveBeenCalledTimes(1);
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
            expect(yes).not.toHaveBeenCalled();
        });

        it('the dialogs are closed also when the system call fails', async () => {
            NativeModules.AppUtilsModule.closeOpenDialogs = jest.fn(async () => {
                throw new Error('no activity');
            });
            Alert.alert('T', 'M', [{ text: 'No', style: 'cancel', onPress: no }]);
            await closeDialogsAtLock();
            expect(no).toHaveBeenCalledTimes(1);
        });
    });
});
