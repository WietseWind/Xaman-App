package libs.bluetoothle;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

/** JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.bluetoothle.*' */
public class BluetoothLeDeviceListTest {
    @Test
    public void aDeviceAboveTheLimitIsNotKept() {
        BluetoothLeDeviceList<String> list = new BluetoothLeDeviceList<>(3);
        assertTrue(list.put("A", "a"));
        assertTrue(list.put("B", "b"));
        assertTrue(list.put("C", "c"));
        assertFalse("a sender with a new address for each packet", list.put("D", "d"));
        assertNull(list.get("D"));
        assertEquals(3, list.size());
        // a device that is in the list gets its new object
        assertTrue(list.put("A", "a2"));
        assertEquals("a2", list.get("A"));
        assertEquals(3, list.size());
    }

    @Test
    public void aNewScanStartsWithTheDevicesInUseOnly() {
        // one scan with many addresses must not make the next scans blind
        BluetoothLeDeviceList<String> list = new BluetoothLeDeviceList<>(4);
        for (String id : Arrays.asList("A", "B", "C", "D")) {
            list.put(id, id);
        }
        assertFalse(list.put("REAL", "real"));
        list.keepOnly(Collections.singletonList("B"));
        assertEquals(1, list.size());
        assertEquals("B", list.get("B"));
        assertTrue(list.put("REAL", "real"));

        list.keepOnly(Collections.<String>emptyList());
        assertEquals(0, list.size());
    }

    @Test
    public void whichRefusalOfThePermissionIsForGood() {
        // granted, or no answer for the permissions (Android cancelled the request): never "refused for good"
        for (boolean before : new boolean[]{false, true}) {
            for (boolean after : new boolean[]{false, true}) {
                for (boolean shown : new boolean[]{false, true}) {
                    assertFalse(BluetoothLeCodec.permissionBlocked(true, true, before, after, shown));
                    assertFalse(BluetoothLeCodec.permissionBlocked(false, false, before, after, shown));
                }
            }
        }
        // the first "no" to a question on the screen: Android will ask again
        assertFalse(BluetoothLeCodec.permissionBlocked(false, true, false, true, true));
        // the question was closed without an answer (Android 11 and later): it will ask again
        assertFalse(BluetoothLeCodec.permissionBlocked(false, true, false, false, true));
        // the second "no": Android wanted an explanation before, and does not any more
        assertTrue(BluetoothLeCodec.permissionBlocked(false, true, true, false, true));
        // "no" at once, with no question on the screen: Android does not ask any more (also after a restart of the app)
        assertTrue(BluetoothLeCodec.permissionBlocked(false, true, false, false, false));
        // Android still wants an explanation: it will ask again
        assertFalse(BluetoothLeCodec.permissionBlocked(false, true, true, true, true));
    }
}
