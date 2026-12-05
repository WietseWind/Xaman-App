import { isUserInApp, setUserInApp, whenUserInApp } from '../lockGate';

const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('lock gate', () => {
    it('is open until the lock service closes it', () => {
        expect(isUserInApp()).toBe(true);
    });

    describe('closed', () => {
        beforeEach(() => {
            setUserInApp(false);
        });
        afterEach(() => {
            setUserInApp(true);
        });

        it('a waiter waits until the lock service opens it', async () => {
            expect(isUserInApp()).toBe(false);
            const done = jest.fn();
            whenUserInApp().then(done);
            await flush();
            expect(done).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(done).toHaveBeenCalledTimes(1);
        });

        it('resolves at once when the user is in the app', async () => {
            setUserInApp(true);
            const done = jest.fn();
            whenUserInApp().then(done);
            await flush();
            expect(done).toHaveBeenCalledTimes(1);
        });

        it('releases every waiter one time, in the order of the requests, and not again', async () => {
            const order: number[] = [];
            whenUserInApp().then(() => order.push(1));
            whenUserInApp().then(() => order.push(2));
            setUserInApp(false);
            await flush();
            expect(order).toEqual([]);
            setUserInApp(true);
            await flush();
            expect(order).toEqual([1, 2]);
            setUserInApp(false);
            setUserInApp(true);
            await flush();
            expect(order).toEqual([1, 2]);
        });

        it('a waiter that comes while the gate is closed again waits for the next opening', async () => {
            setUserInApp(true);
            setUserInApp(false);
            const done = jest.fn();
            whenUserInApp().then(done);
            await flush();
            expect(done).not.toHaveBeenCalled();
            setUserInApp(true);
            await flush();
            expect(done).toHaveBeenCalledTimes(1);
        });
    });
});
