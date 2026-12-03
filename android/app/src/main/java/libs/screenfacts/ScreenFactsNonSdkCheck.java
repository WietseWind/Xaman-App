package libs.screenfacts;

import android.os.Build;
import android.os.StrictMode;
import android.os.strictmode.NonSdkApiUsedViolation;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Tells if a member that the read-by-name function looks up is part of the public SDK (docs/screen-facts.md).
 *
 * Android has no list of the public SDK at run time. What it has (API 28): StrictMode can tell each use of a
 * member that is not part of the SDK ("non-SDK interface"), at the moment of the reflective look-up. So the look-up
 * runs with that detection on, for this one call: the policy of the process before the call is put back after it.
 * A member that the system tells this way is refused, and nothing of the object is called. The system does not
 * give a member of its block list to a look-up at all (the app targets API 36): that one is "not a property".
 *
 * The answer for a class and name is kept: the policy changes once per class and name, not at each read.
 * The answer is also kept per member: the system tells the same member at most once in a second, so a member
 * that was told for one name (`type`) is not told again for another name of it (`getType`) a moment later.
 * Before API 28 the system cannot tell: nothing is read there.
 */
final class ScreenFactsNonSdkCheck implements ScreenFactsReader.MemberCheck {
    private final Map<String, Boolean> answers = new HashMap<>();
    private final Set<String> markedMembers = new HashSet<>();

    @Override
    public boolean isPublicMember(String member, boolean publicNow) {
        synchronized (answers) {
            if (!publicNow) {
                markedMembers.add(member);
            }
            return !markedMembers.contains(member);
        }
    }

    @Override
    public boolean isSupported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P;
    }

    @Override
    public boolean isPublicApi(Class<?> type, String name, Runnable lookUp) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            return false;
        }
        String key = type.getName() + "#" + name;
        synchronized (answers) {
            Boolean known = answers.get(key);
            if (known != null) {
                if (known) {
                    lookUp.run();
                }
                return known;
            }
            final AtomicBoolean told = new AtomicBoolean(false);
            StrictMode.VmPolicy before = StrictMode.getVmPolicy();
            try {
                StrictMode.setVmPolicy(new StrictMode.VmPolicy.Builder(before)
                        .detectNonSdkApiUsage()
                        // on the thread of the look-up, before it returns
                        .penaltyListener(Runnable::run, violation -> {
                            if (violation instanceof NonSdkApiUsedViolation) {
                                told.set(true);
                            }
                        })
                        .build());
                lookUp.run();
            } finally {
                StrictMode.setVmPolicy(before);
            }
            boolean publicApi = !told.get();
            answers.put(key, publicApi);
            return publicApi;
        }
    }
}
