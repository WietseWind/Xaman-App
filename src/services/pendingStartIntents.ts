import { isUserInApp, whenUserInApp } from '@common/helpers/lockGate';

export interface PendingStart {
    key: string;
    url?: string;
    messageId?: string;
}

interface Reader {
    peek: () => Promise<PendingStart | null>;
    finish: (key: string, messageRead: boolean) => Promise<void>;
    handle: (start: PendingStart) => Promise<boolean>;
}

// Root changes, returning to the foreground and tapping a notification can wake the same reader.
// Serialize those requests, including a wake delivered while the final empty peek is in flight.
export function pendingStartReader({ peek, finish, handle }: Reader) {
    let running: Promise<void> | undefined;
    let requested = false;
    const run = async () => {
        do {
            requested = false;
            if (!isUserInApp()) await whenUserInApp();
            const attempted = new Set<string>();
            let start = await peek();
            while (start && !attempted.has(start.key)) {
                attempted.add(start.key);
                if (!isUserInApp()) await whenUserInApp();
                const messageRead = await handle(start);
                await finish(start.key, messageRead);
                start = await peek();
            }
        } while (requested);
    };
    return () => {
        requested = true;
        if (!running) running = run().finally(() => { running = undefined; });
        return running;
    };
}
