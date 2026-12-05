/**
 * The gate for work that must wait until the user is in the app with the app unlocked.
 *
 * AuthenticationService owns the facts (the lock status, a lock check that runs, the app in front
 * since a check that passed) and tells the gate at every change. Code that starts by itself (a deep
 * link, a push action, an alert of a service, a command of an xApp page) waits here before it shows
 * something or changes a setting. This module has no import of a service: every service can use it.
 */

// Open until the lock service says otherwise: before its first lock check nothing is locked (the
// start of the app shows its own alerts then), and the tests of other code run with the gate open.
let open = true;
let waiters: Array<() => void> = [];

/** For AuthenticationService only: the user is / is not in the app with the app unlocked. */
const setUserInApp = (value: boolean) => {
    open = value;
    if (!open || waiters.length === 0) return;
    const ready = waiters;
    waiters = [];
    ready.forEach((resolve) => resolve());
};

/** The user is in the app with the app unlocked, and no lock check runs. */
const isUserInApp = (): boolean => open;

/**
 * Resolves when the user is in the app with the app unlocked: at once when that is so now, else at
 * the next unlock or lock check that passes with the app in front. It does not resolve while the
 * app is locked or away.
 */
const whenUserInApp = (): Promise<void> => {
    if (open) return Promise.resolve();
    return new Promise((resolve) => {
        waiters.push(resolve);
    });
};

export { setUserInApp, isUserInApp, whenUserInApp };
