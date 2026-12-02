package libs.screenfacts;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Reads one public property of an object by its name and gives the value in a form that JS can take
 * (docs/screen-facts.md). Plain Java: no Android class is named here, so the JVM tests cover all of it.
 *
 * A property is a public field, or a public getter without arguments (getX, isX, hasX, ...). The type is
 * checked on the declaration, before anything is called: a number, a boolean, a string, or one of the
 * small value classes of Android (Rect, Point, Insets, Size). Anything else is refused. Never throws.
 */
public final class ScreenFactsReader {
    public static final String REASON_UNKNOWN_ROOT = "unknownRoot";
    public static final String REASON_INVALID_NAME = "invalidName";
    public static final String REASON_PRIVATE_NAME = "privateName";
    public static final String REASON_NO_OBJECT = "noObject";
    public static final String REASON_NOT_A_PROPERTY = "notAProperty";
    public static final String REASON_HAS_ARGUMENTS = "hasArguments";
    public static final String REASON_UNSUPPORTED_TYPE = "unsupportedType";
    public static final String REASON_EXCEPTION = "exception";

    private static final int NAME_MAX = 64;

    /** A getter starts with one of these: a method with another name (an action) is never called. */
    private static final String[] GETTER_PREFIXES = {"get", "is", "has", "can", "should", "supports"};

    /** The value classes of Android that are given as an object of their numbers. */
    private static final Set<String> VALUE_CLASSES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "android.graphics.Rect", "android.graphics.RectF", "android.graphics.Point",
            "android.graphics.PointF", "android.graphics.Insets", "android.util.Size", "android.util.SizeF")));

    private final Set<String> valueClasses;

    /** The reader of the app. */
    public static final ScreenFactsReader DEFAULT = new ScreenFactsReader(VALUE_CLASSES);

    /** For tests: a reader that takes other classes as value classes. */
    ScreenFactsReader(Set<String> valueClasses) {
        this.valueClasses = valueClasses;
    }

    private static Map<String, Object> refused(String reason, String type) {
        Map<String, Object> result = new HashMap<>();
        result.put("available", false);
        result.put("reason", reason);
        if (type != null) {
            result.put("type", type);
        }
        return result;
    }

    private static Map<String, Object> available(Object value, String type) {
        Map<String, Object> result = new HashMap<>();
        result.put("available", true);
        result.put("value", value);
        result.put("type", type);
        return result;
    }

    /** A number for JS: null when the value is not finite (JSON has no NaN and no infinity). */
    public static Object number(double value) {
        return Double.isNaN(value) || Double.isInfinite(value) ? null : (Object) value;
    }

    /**
     * True for a plain property name: a letter, then letters, digits and underscores (SDK_INT), at most
     * 64 characters.
     */
    public static boolean isValidName(Object name) {
        if (!(name instanceof String)) {
            return false;
        }
        String text = (String) name;
        if (text.isEmpty() || text.length() > NAME_MAX) {
            return false;
        }
        for (int index = 0; index < text.length(); index++) {
            char c = text.charAt(index);
            boolean letter = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
            boolean digit = c >= '0' && c <= '9';
            if (!(letter || ((digit || c == '_') && index > 0))) {
                return false;
            }
        }
        return true;
    }

    private static boolean isNumberOrBoolean(Class<?> type) {
        return (type.isPrimitive() && type != void.class)
                || type == Boolean.class || type == Byte.class || type == Short.class
                || type == Integer.class || type == Long.class || type == Float.class
                || type == Double.class || type == Character.class;
    }

    /** True when a value of this declared type can be given to JS. */
    boolean isValueType(Class<?> type) {
        return type != null && (isNumberOrBoolean(type) || type == String.class || type == CharSequence.class
                || valueClasses.contains(type.getName()));
    }

    private static boolean hasGetterPrefix(String name) {
        for (String prefix : GETTER_PREFIXES) {
            if (name.length() > prefix.length() && name.startsWith(prefix)
                    && Character.isUpperCase(name.charAt(prefix.length()))) {
                return true;
            }
        }
        return false;
    }

    /** A number, a boolean or a string as a value for JS. */
    private static Object plain(Object value) {
        if (value == null || value instanceof Boolean || value instanceof String) {
            return value;
        }
        if (value instanceof Character || value instanceof CharSequence) {
            return value.toString();
        }
        if (value instanceof Float || value instanceof Double) {
            return number(((Number) value).doubleValue());
        }
        if (value instanceof Number) {
            // JS numbers are doubles
            return ((Number) value).doubleValue();
        }
        return null;
    }

    /**
     * A value for JS. Numbers, booleans and strings as they are; a value class as a map of its public
     * number fields (Rect: left, top, right, bottom) or, when it has none, of its public number getters
     * (Size: width, height). Null for null. Throws IllegalArgumentException for any other object.
     */
    public Object convert(Object value) {
        if (value == null) {
            return null;
        }
        Class<?> type = value.getClass();
        if (isNumberOrBoolean(type) || value instanceof CharSequence) {
            return plain(value);
        }
        if (!valueClasses.contains(type.getName())) {
            throw new IllegalArgumentException(type.getName());
        }
        Map<String, Object> result = new HashMap<>();
        try {
            for (Field field : type.getFields()) {
                if (!Modifier.isStatic(field.getModifiers()) && isNumberOrBoolean(field.getType())) {
                    result.put(field.getName(), plain(field.get(value)));
                }
            }
            if (result.isEmpty()) {
                for (Method method : type.getMethods()) {
                    String name = method.getName();
                    if (method.getDeclaringClass() == type && !Modifier.isStatic(method.getModifiers())
                            && method.getParameterTypes().length == 0 && name.startsWith("get") && name.length() > 3
                            && isNumberOrBoolean(method.getReturnType())) {
                        String key = Character.toLowerCase(name.charAt(3)) + name.substring(4);
                        result.put(key, plain(method.invoke(value)));
                    }
                }
            }
        } catch (Throwable error) {
            throw new IllegalArgumentException(type.getName());
        }
        return result;
    }

    /** The method on a public class or interface: a public method of a class that is not public cannot be called. */
    private static Method onPublicClass(Class<?> type, String name) {
        if (type == null) {
            return null;
        }
        if (Modifier.isPublic(type.getModifiers())) {
            try {
                Method method = type.getMethod(name);
                if (Modifier.isPublic(method.getDeclaringClass().getModifiers())) {
                    return method;
                }
            } catch (NoSuchMethodException | SecurityException ignored) {
                // look further
            }
        }
        for (Class<?> parent : type.getInterfaces()) {
            Method method = onPublicClass(parent, name);
            if (method != null) {
                return method;
            }
        }
        return onPublicClass(type.getSuperclass(), name);
    }

    /** True when the class has a public method with this name that takes arguments. */
    private static boolean hasMethodWithArguments(Class<?> type, String name) {
        try {
            for (Method method : type.getMethods()) {
                if (method.getName().equals(name) && method.getParameterTypes().length > 0) {
                    return true;
                }
            }
        } catch (Throwable ignored) {
            // no answer
        }
        return false;
    }

    /**
     * Reads the property `name` of `target`: a public field of an instance, or a public getter without
     * arguments. Result: {available: true, value, type} or {available: false, reason, type?}.
     */
    public Map<String, Object> read(Object target, Object name) {
        return read(target, target == null ? null : target.getClass(), name);
    }

    /** The same for the static fields and getters of a class (`target` null): android.os.Build. */
    public Map<String, Object> readStatic(Class<?> type, Object name) {
        return read(null, type, name);
    }

    private Map<String, Object> read(Object target, Class<?> type, Object name) {
        if (name instanceof String && ((String) name).startsWith("_")) {
            return refused(REASON_PRIVATE_NAME, null);
        }
        if (!isValidName(name)) {
            return refused(REASON_INVALID_NAME, null);
        }
        if (type == null) {
            return refused(REASON_NO_OBJECT, null);
        }
        String property = (String) name;
        boolean wantStatic = target == null;
        try {
            // a public field
            Field field = null;
            try {
                field = type.getField(property);
            } catch (NoSuchFieldException | SecurityException ignored) {
                // no field with this name
            }
            if (field != null && Modifier.isStatic(field.getModifiers()) == wantStatic
                    && Modifier.isPublic(field.getDeclaringClass().getModifiers())) {
                String typeName = field.getType().getName();
                if (!isValueType(field.getType())) {
                    return refused(REASON_UNSUPPORTED_TYPE, typeName);
                }
                return available(convert(field.get(target)), typeName);
            }

            // a public getter without arguments: the name itself, or get<Name> / is<Name>
            String capital = Character.toUpperCase(property.charAt(0)) + property.substring(1);
            String[] candidates = hasGetterPrefix(property)
                    ? new String[]{property, "get" + capital, "is" + capital}
                    : new String[]{"get" + capital, "is" + capital};
            boolean withArguments = false;
            for (String candidate : candidates) {
                Method method = onPublicClass(type, candidate);
                if (method == null) {
                    withArguments = withArguments || hasMethodWithArguments(type, candidate);
                    continue;
                }
                if (Modifier.isStatic(method.getModifiers()) != wantStatic) {
                    continue;
                }
                String typeName = method.getReturnType().getName();
                if (!isValueType(method.getReturnType())) {
                    return refused(REASON_UNSUPPORTED_TYPE, typeName);
                }
                return available(convert(method.invoke(target)), typeName);
            }
            return refused(withArguments ? REASON_HAS_ARGUMENTS : REASON_NOT_A_PROPERTY, null);
        } catch (Throwable error) {
            return refused(REASON_EXCEPTION, null);
        }
    }

    /** The value of `read`, or null when it is not available. */
    public Object valueOf(Object target, String name) {
        Map<String, Object> result = read(target, name);
        return Boolean.TRUE.equals(result.get("available")) ? result.get("value") : null;
    }

    /**
     * The form of a snapshot that is compared to find a change: without the sequence number, and with the
     * hinge angle in steps of 10 degrees (the angle changes all the time while the phone opens).
     */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> comparable(Map<String, Object> snapshot) {
        Map<String, Object> comparable = new HashMap<>(snapshot);
        comparable.remove("seq");
        Object hinge = snapshot.get("hinge");
        if (hinge instanceof Map && ((Map<String, Object>) hinge).get("angle") instanceof Number) {
            Map<String, Object> stepped = new HashMap<>((Map<String, Object>) hinge);
            stepped.put("angle", Math.floor(((Number) stepped.get("angle")).doubleValue() / 10.0));
            comparable.put("hinge", stepped);
        }
        return comparable;
    }
}
