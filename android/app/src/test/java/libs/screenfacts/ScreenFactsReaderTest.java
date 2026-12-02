package libs.screenfacts;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;

/**
 * The read-by-name function of the screen facts module (docs/screen-facts.md): the conversion of values
 * and the refusals. The same rules are checked on iOS in ios/XamanTests/ScreenFactsTest.m.
 */
public class ScreenFactsReaderTest {

    /** Stand-ins for the value classes of Android: public number fields (Rect), or number getters (Size). */
    public static final class FakeRect {
        public static final FakeRect EMPTY = new FakeRect();
        public int left = 1;
        public int top = 2;
        public int right = 3;
        public int bottom = 4;
        public Object tag = "not a number";

        public int width() {
            throw new IllegalStateException("not a getter");
        }
    }

    public static final class FakeSize {
        private final int width = 5;
        private final float height = 6.5f;

        public int getWidth() {
            return width;
        }

        public float getHeight() {
            return height;
        }
    }

    public static final class Broken {
        public int value = 1;
    }

    /** An object with every kind of field and method the reader can meet. Every method counts its calls. */
    public static class Target {
        public int calls;

        public int count = -42;
        public long big = 1L << 40;
        public float ratio = 2.5f;
        public double notANumber = Double.NaN;
        public boolean flag = true;
        public String title = "a title";
        public String missing = null;
        public char letter = 'x';
        public FakeRect bounds = new FakeRect();
        public Object anything = "text";
        public int[] numbers = {1, 2};
        public Runnable action = () -> { };
        public static int shared = 7;
        int packagePrivate = 1;
        protected int guarded = 2;
        @SuppressWarnings("unused")
        private int secret = 3;

        public int getRotation() {
            calls++;
            return 3;
        }

        public float getRefreshRate() {
            calls++;
            return 120f;
        }

        public double getInfinite() {
            calls++;
            return Double.POSITIVE_INFINITY;
        }

        public boolean isHdr() {
            calls++;
            return true;
        }

        public boolean hasInsets() {
            calls++;
            return false;
        }

        public Boolean canRotate() {
            calls++;
            return Boolean.TRUE;
        }

        public boolean supportsWideColor() {
            calls++;
            return true;
        }

        public String getName() {
            calls++;
            return "Built-in Screen";
        }

        public CharSequence getLabel() {
            calls++;
            return new StringBuilder("label");
        }

        public Integer getBoxed() {
            calls++;
            return null;
        }

        public FakeSize getSize() {
            calls++;
            return new FakeSize();
        }

        public FakeRect getFrame() {
            calls++;
            return null;
        }

        // not value types: never called
        public Object getObject() {
            calls++;
            return new Object();
        }

        public int[] getArray() {
            calls++;
            return new int[0];
        }

        public Map<String, Object> getMap() {
            calls++;
            return new HashMap<>();
        }

        public Target getSelf() {
            calls++;
            return this;
        }

        public void getNothing() {
            calls++;
        }

        // actions: no getter name, never called
        public boolean release() {
            calls++;
            return true;
        }

        public int finish() {
            calls++;
            return 1;
        }

        public boolean isolate() {
            calls++;
            return true;
        }

        public int getter() {
            calls++;
            return 1;
        }

        // with arguments: never called
        public int getInsets(int type) {
            calls++;
            return type;
        }

        public boolean isVisible(int type) {
            calls++;
            return true;
        }

        public int getBroken() {
            calls++;
            throw new IllegalStateException("broken");
        }

        public static int getShared() {
            return 9;
        }

        int getPackagePrivate() {
            calls++;
            return 1;
        }

        @SuppressWarnings("unused")
        private int getSecret() {
            calls++;
            return 1;
        }
    }

    /** A class that is not public, with a public method: the method cannot be called from outside. */
    static class Hidden {
        public int getValue() {
            return 1;
        }

        public int value = 1;
    }

    public interface Shape {
        int getSides();
    }

    /** Not public, but its method is one of a public interface: that one can be called. */
    static class HiddenShape implements Shape {
        @Override
        public int getSides() {
            return 4;
        }
    }

    public static final class Statics {
        public static final String MODEL = "Pixel";
        public static final int SDK_INT = 36;
        public static final Object OTHER = new Object();
        public String instanceField = "instance";

        public static String getRadioVersion() {
            return "1.0";
        }

        public String getInstance() {
            return "instance";
        }
    }

    private final ScreenFactsReader reader = new ScreenFactsReader(new HashSet<>(Arrays.asList(
            FakeRect.class.getName(), FakeSize.class.getName(), Broken.class.getName())));

    private static void assertRefused(Map<String, Object> result, String reason, Object what) {
        assertEquals(String.valueOf(what), Boolean.FALSE, result.get("available"));
        assertEquals(String.valueOf(what), reason, result.get("reason"));
        assertFalse(String.valueOf(what), result.containsKey("value"));
    }

    private void assertValue(Object target, String name, Object expected) {
        Map<String, Object> result = reader.read(target, name);
        assertEquals(name, Boolean.TRUE, result.get("available"));
        assertEquals(name, expected, result.get("value"));
        assertTrue(name, result.get("type") instanceof String);
    }

    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> map = new HashMap<>();
        for (int index = 0; index < pairs.length; index += 2) {
            map.put((String) pairs[index], pairs[index + 1]);
        }
        return map;
    }

    // ---- conversion ----

    @Test
    public void numbersThatAreNotFiniteBecomeNull() {
        assertEquals(1.5, ScreenFactsReader.number(1.5));
        assertEquals(0.0, ScreenFactsReader.number(0));
        assertNull(ScreenFactsReader.number(Double.NaN));
        assertNull(ScreenFactsReader.number(Double.POSITIVE_INFINITY));
        assertNull(ScreenFactsReader.number(Double.NEGATIVE_INFINITY));
        assertEquals(Double.MAX_VALUE, ScreenFactsReader.number(Double.MAX_VALUE));
    }

    @Test
    public void convertsNumbersBooleansAndStrings() {
        assertNull(reader.convert(null));
        assertEquals(42.0, reader.convert(42));
        assertEquals(42.0, reader.convert(42L));
        assertEquals(42.0, reader.convert((short) 42));
        assertEquals(42.0, reader.convert((byte) 42));
        assertEquals(2.5, reader.convert(2.5f));
        assertEquals(2.5, reader.convert(2.5));
        assertNull(reader.convert(Float.NaN));
        assertNull(reader.convert(Double.NEGATIVE_INFINITY));
        assertEquals(true, reader.convert(true));
        assertEquals("text", reader.convert("text"));
        assertEquals("built", reader.convert(new StringBuilder("built")));
        assertEquals("x", reader.convert('x'));
    }

    @Test
    public void convertsValueClasses() {
        // public number fields; a static field and a field that is no number are left out
        assertEquals(map("left", 1.0, "top", 2.0, "right", 3.0, "bottom", 4.0), reader.convert(new FakeRect()));
        // no public field: the number getters
        assertEquals(map("width", 5.0, "height", 6.5), reader.convert(new FakeSize()));
    }

    @Test
    public void refusesToConvertOtherObjects() {
        for (Object value : new Object[]{new Object(), new int[]{1}, new HashMap<>(), Collections.emptyList(),
                new Target(), Object.class, new Hidden()}) {
            try {
                reader.convert(value);
                fail(value.getClass().getName());
            } catch (IllegalArgumentException expected) {
                // refused
            }
        }
        // the reader of the app does not know the stand-ins
        try {
            ScreenFactsReader.DEFAULT.convert(new FakeRect());
            fail("FakeRect");
        } catch (IllegalArgumentException expected) {
            // refused
        }
    }

    // ---- read by name: values ----

    @Test
    public void readsPublicFields() {
        Target target = new Target();
        assertValue(target, "count", -42.0);
        assertValue(target, "big", (double) (1L << 40));
        assertValue(target, "ratio", 2.5);
        assertValue(target, "notANumber", null);
        assertValue(target, "flag", true);
        assertValue(target, "title", "a title");
        assertValue(target, "missing", null);
        assertValue(target, "letter", "x");
        assertValue(target, "bounds", map("left", 1.0, "top", 2.0, "right", 3.0, "bottom", 4.0));
        assertEquals(0, target.calls);
    }

    @Test
    public void readsPublicGetters() {
        Target target = new Target();
        assertValue(target, "rotation", 3.0);
        assertValue(target, "getRotation", 3.0);
        assertValue(target, "refreshRate", 120.0);
        assertValue(target, "infinite", null);
        assertValue(target, "hdr", true);
        assertValue(target, "isHdr", true);
        assertValue(target, "hasInsets", false);
        assertValue(target, "canRotate", true);
        assertValue(target, "supportsWideColor", true);
        assertValue(target, "name", "Built-in Screen");
        assertValue(target, "label", "label");
        assertValue(target, "boxed", null);
        assertValue(target, "size", map("width", 5.0, "height", 6.5));
        assertValue(target, "frame", null);
        assertEquals(14, target.calls);
    }

    // ---- read by name: refusals ----

    @Test
    public void refusesNamesThatAreNotPlainPropertyNames() {
        Target target = new Target();
        StringBuilder tooLong = new StringBuilder();
        for (int index = 0; index < 65; index++) {
            tooLong.append('a');
        }
        Object[] names = {
                "", " ", "count ", " count", "a.b", "count.class", "getInsets(1)", "getRotation()", "a b", "a-b",
                "1count", "cöunt", "count\n", "count\u0000", "$count", "count$", "#", "this.count",
                "class.name", "java.lang.Runtime", tooLong.toString(), 42, 4.2, true,
                new String[]{"count"}, new HashMap<>(), new Object(), null,
        };
        for (Object name : names) {
            assertRefused(reader.read(target, name), ScreenFactsReader.REASON_INVALID_NAME, name);
            assertFalse(String.valueOf(name), ScreenFactsReader.isValidName(name));
        }
        assertEquals(0, target.calls);
    }

    @Test
    public void refusesPrivateNames() {
        Target target = new Target();
        for (String name : new String[]{"_count", "_", "__count", "_secret", "_getRotation"}) {
            assertRefused(reader.read(target, name), ScreenFactsReader.REASON_PRIVATE_NAME, name);
        }
        // with no object too: the name is checked first
        assertRefused(reader.read(null, "_count"), ScreenFactsReader.REASON_PRIVATE_NAME, "_count");
        assertEquals(0, target.calls);
    }

    @Test
    public void refusesWhatIsNotAPublicFieldOrGetter() {
        Target target = new Target();
        String[] names = {
                // methods without a getter name: never called
                "release", "finish", "isolate", "getter", "hashCode", "toString", "notify", "notifyAll", "wait",
                "clone", "finalize", "equals",
                // fields and methods that are not public
                "packagePrivate", "guarded", "secret", "getPackagePrivate", "getSecret",
                // a static field or getter of an instance
                "shared", "getShared",
                // names that do not exist
                "unknown", "Count", "COUNT", "isCount", "getCount", "rotations", "getrotation", "a_b", "count_",
        };
        for (String name : names) {
            assertRefused(reader.read(target, name), ScreenFactsReader.REASON_NOT_A_PROPERTY, name);
        }
        assertEquals(0, target.calls);
    }

    @Test
    public void refusesGettersWithArguments() {
        Target target = new Target();
        for (String name : new String[]{"getInsets", "insets", "isVisible", "visible"}) {
            assertRefused(reader.read(target, name), ScreenFactsReader.REASON_HAS_ARGUMENTS, name);
        }
        assertEquals(0, target.calls);
    }

    @Test
    public void refusesTypesThatAreNotValues() {
        Target target = new Target();
        for (String name : new String[]{"anything", "numbers", "action", "object", "getObject", "array", "map",
                "self", "nothing", "getNothing", "class", "getClass"}) {
            assertRefused(reader.read(target, name), ScreenFactsReader.REASON_UNSUPPORTED_TYPE, name);
        }
        // nothing was called: the type comes from the declaration
        assertEquals(0, target.calls);
    }

    @Test
    public void aGetterThatThrowsIsARefusal() {
        Target target = new Target();
        assertRefused(reader.read(target, "broken"), ScreenFactsReader.REASON_EXCEPTION, "broken");
        assertRefused(reader.read(target, "getBroken"), ScreenFactsReader.REASON_EXCEPTION, "getBroken");
    }

    @Test
    public void noObject() {
        assertRefused(reader.read(null, "count"), ScreenFactsReader.REASON_NO_OBJECT, "count");
        assertNull(reader.valueOf(null, "count"));
        assertNull(reader.valueOf(new Target(), "unknown"));
        assertEquals(3.0, reader.valueOf(new Target(), "rotation"));
    }

    @Test
    public void aClassThatIsNotPublic() {
        // the public method and field of a class that is not public cannot be read from outside: refused, no exception
        assertRefused(reader.read(new Hidden(), "value"), ScreenFactsReader.REASON_NOT_A_PROPERTY, "value");
        assertRefused(reader.read(new Hidden(), "getValue"), ScreenFactsReader.REASON_NOT_A_PROPERTY, "getValue");
        // the method of a public interface can
        assertValue(new HiddenShape(), "sides", 4.0);
    }

    @Test
    public void staticPropertiesOfAClass() {
        assertEquals("Pixel", reader.readStatic(Statics.class, "MODEL").get("value"));
        assertEquals(36.0, reader.readStatic(Statics.class, "SDK_INT").get("value"));
        assertEquals("1.0", reader.readStatic(Statics.class, "radioVersion").get("value"));
        assertRefused(reader.readStatic(Statics.class, "OTHER"), ScreenFactsReader.REASON_UNSUPPORTED_TYPE, "OTHER");
        // an instance field or getter is not one of the class
        assertRefused(reader.readStatic(Statics.class, "instanceField"), ScreenFactsReader.REASON_NOT_A_PROPERTY, "f");
        assertRefused(reader.readStatic(Statics.class, "instance"), ScreenFactsReader.REASON_NOT_A_PROPERTY, "g");
        assertRefused(reader.readStatic(Statics.class, "_MODEL"), ScreenFactsReader.REASON_PRIVATE_NAME, "_MODEL");
        assertRefused(reader.readStatic(Statics.class, "forName"), ScreenFactsReader.REASON_NOT_A_PROPERTY, "forName");
        assertRefused(reader.readStatic(null, "MODEL"), ScreenFactsReader.REASON_NO_OBJECT, "null");
    }

    @Test
    public void javaObjectsGiveNothingDangerous() {
        // any name on any object: a result, never an exception, and no object comes back
        Object[] targets = {new Object(), "text", 42, Runtime.getRuntime(), Thread.currentThread(), System.out,
                getClass().getClassLoader(), new HashMap<String, Object>(), Object.class};
        String[] names = {"class", "getClass", "classLoader", "runtime", "exit", "halt", "gc", "exec", "name",
                "contextClassLoader", "stackTrace", "bytes", "empty", "isEmpty", "length", "hashCode", "toString",
                "declaredFields", "methods", "interrupt", "stop", "run", "start", "close", "flush", "parent"};
        for (Object target : targets) {
            for (String name : names) {
                Map<String, Object> result = reader.read(target, name);
                Object value = result.get("value");
                assertTrue(target.getClass().getName() + "." + name,
                        value == null || value instanceof Boolean || value instanceof Double
                                || value instanceof String);
            }
        }
        assertTrue(Thread.currentThread().isAlive());
        assertFalse(Thread.currentThread().isInterrupted());
    }

    // ---- change detection ----

    @Test
    public void comparableLeavesOutTheSequenceNumberAndSmallHingeMoves() {
        Map<String, Object> one = map("seq", 1.0, "window", map("a", 1.0), "hinge", map("angle", 91.0, "unit", "deg"));
        Map<String, Object> two = map("seq", 9.0, "window", map("a", 1.0), "hinge", map("angle", 98.5, "unit", "deg"));
        Map<String, Object> far = map("seq", 9.0, "window", map("a", 1.0), "hinge", map("angle", 100.0, "unit", "deg"));
        Map<String, Object> other = map("seq", 1.0, "window", map("a", 2.0), "hinge", map("angle", 91.0, "unit", "deg"));
        Map<String, Object> none = map("seq", 1.0, "window", map("a", 1.0), "hinge", null);
        Map<String, Object> noAngle = map("seq", 1.0, "window", map("a", 1.0), "hinge", map("angle", null));
        assertEquals(ScreenFactsReader.comparable(one), ScreenFactsReader.comparable(two));
        assertNotEquals(ScreenFactsReader.comparable(one), ScreenFactsReader.comparable(far));
        assertNotEquals(ScreenFactsReader.comparable(one), ScreenFactsReader.comparable(other));
        assertNotEquals(ScreenFactsReader.comparable(one), ScreenFactsReader.comparable(none));
        assertNotEquals(ScreenFactsReader.comparable(none), ScreenFactsReader.comparable(noAngle));
        assertFalse(ScreenFactsReader.comparable(one).containsKey("seq"));
        // the snapshot itself is not changed
        assertEquals(1.0, one.get("seq"));
        assertEquals(91.0, ((Map<?, ?>) one.get("hinge")).get("angle"));
    }

    @Test
    public void theRootsOfTheModuleAreAFixedList() {
        assertEquals(Arrays.asList("display", "displayMode", "windowMetrics", "maximumWindowMetrics",
                "configuration", "insets", "displayCutout", "displayMetrics", "window", "decorView",
                "powerManager", "build", "buildVersion"), ScreenFactsModule.ROOTS);
    }
}
