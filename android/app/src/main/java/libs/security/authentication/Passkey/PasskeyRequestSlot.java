package libs.security.authentication.Passkey;

/**
 * The open request of the passkey module: at most one, answered once.
 *
 * Plain Java, no Android classes, so that a JVM test can drive it: the answers of Credential Manager, a cancel,
 * a time limit, a provider that never answers, a late answer.
 */
public final class PasskeyRequestSlot {
    /** How a request gives its answer to JS. */
    public interface Answer {
        void resolve(String response);

        void reject(String code, String message, Object raw);
    }

    /** One create or get. */
    public static final class Pending {
        private final Answer answer;
        private boolean settled;
        // set when the module itself ends the request (cancel(), the time limit): the error value JS gets
        private String endCode;
        private String endMessage;

        private Pending(Answer answer) {
            this.answer = answer;
        }

        public synchronized boolean isSettled() {
            return settled;
        }

        public synchronized String getEndCode() {
            return endCode;
        }
    }

    private Pending current;

    /** The open request, or null. */
    public synchronized Pending current() {
        return current;
    }

    /** A new request. Null: another request is open (IN_PROGRESS). */
    public synchronized Pending begin(Answer answer) {
        if (current != null) {
            return null;
        }
        current = new Pending(answer);
        return current;
    }

    private boolean settle(Pending pending) {
        synchronized (this) {
            synchronized (pending) {
                if (pending.settled) {
                    return false;
                }
                pending.settled = true;
            }
            if (current == pending) {
                current = null;
            }
        }
        return true;
    }

    /**
     * The result of a request, given to JS once. A result for a request that already has its answer (a late
     * callback, after a forced end) is dropped, and it does not touch a newer request.
     */
    public boolean resolve(Pending pending, String response) {
        if (!settle(pending)) {
            return false;
        }
        pending.answer.resolve(response);
        return true;
    }

    /**
     * The error of a request, given to JS once. An error after the module asked for the end is that end
     * (CANCELLED, TIMED_OUT), with the raw values of the error.
     */
    public boolean reject(Pending pending, String code, String message, Object raw) {
        if (!settle(pending)) {
            return false;
        }
        String endCode = pending.getEndCode();
        if (endCode != null) {
            pending.answer.reject(endCode, pending.endMessage != null ? pending.endMessage : message, raw);
        } else {
            pending.answer.reject(code, message, raw);
        }
        return true;
    }

    /**
     * The module asks for the end of the open request: cancel() or the time limit. The caller then asks the system
     * to close its sheet, and calls {@link #reject} with the same code after a short time when no answer came.
     * Null: nothing is open, or the end was already asked.
     */
    public synchronized Pending markEnding(String code, String message) {
        if (current == null) {
            return null;
        }
        synchronized (current) {
            if (current.settled || current.endCode != null) {
                return null;
            }
            current.endCode = code;
            current.endMessage = message;
        }
        return current;
    }
}
