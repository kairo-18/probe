import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.file.Files;

/**
 * Runs on the device as the shell user and answers every line on its input with the controls on the screen.
 * It is `uiautomator dump` without its end: that command needs 2 s for each answer, nearly all of it to start and to
 * wait for a second of silence. The classes are Android's own, so the answer has the same form. They are found by name,
 * so that this file compiles without an Android SDK.
 */
public final class ScreenReader {
    /** Long enough for one layout to finish. Whether the screen rests is decided by comparing answers. */
    private static final long QUIET_MS = 80;
    private static final long QUIET_LIMIT_MS = 1000;

    public static void main(String[] args) throws Exception {
        PrintStream answers = System.out;
        System.setOut(System.err);
        File file = new File(args[0]);
        Class<?> wrapperClass = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object wrapper = wrapperClass.getConstructor().newInstance();
        wrapperClass.getMethod("connect").invoke(wrapper);
        Object automation = wrapperClass.getMethod("getUiAutomation").invoke(wrapper);
        BufferedReader requests = new BufferedReader(new InputStreamReader(System.in));
        while (requests.readLine() != null) {
            byte[] answer;
            try {
                answer = read(automation, file);
            } catch (Exception failure) {
                answer = new byte[0];
            }
            answers.write((answer.length + "\n").getBytes("US-ASCII"));
            answers.write(answer);
            answers.flush();
        }
        System.exit(0);
    }

    private static byte[] read(Object automation, File file) throws Exception {
        try {
            call(automation, "waitForIdle", QUIET_MS, QUIET_LIMIT_MS);
        } catch (InvocationTargetException stillMoving) {
            // Read it as it is.
        }
        // A connection that stays open remembers controls. An answer must never be older than its question.
        if (!Boolean.TRUE.equals(call(automation, "clearCache"))) throw new IllegalStateException("The cache stayed");
        Object root = call(automation, "getRootInActiveWindow");
        if (root == null) return new byte[0];
        Class<?> dumper = Class.forName("com.android.uiautomator.core.AccessibilityNodeInfoDumper");
        Class<?> node = Class.forName("android.view.accessibility.AccessibilityNodeInfo");
        int[] size = displaySize();
        try {
            dumper.getMethod("dumpWindowToFile", node, File.class, int.class, int.class, int.class)
                .invoke(null, root, file, 0, size[0], size[1]);
            return Files.readAllBytes(file.toPath());
        } finally {
            file.delete();
        }
    }

    /** What the dumper cuts the boxes of controls to. */
    private static int[] displaySize() throws Exception {
        Class<?> global = Class.forName("android.hardware.display.DisplayManagerGlobal");
        Object display = call(global.getMethod("getInstance").invoke(null), "getRealDisplay", 0);
        Class<?> pointClass = Class.forName("android.graphics.Point");
        Object point = pointClass.getConstructor().newInstance();
        display.getClass().getMethod("getRealSize", pointClass).invoke(display, point);
        return new int[] {pointClass.getField("x").getInt(point), pointClass.getField("y").getInt(point)};
    }

    private static Object call(Object target, String name, Object... values) throws Exception {
        Class<?>[] types = new Class<?>[values.length];
        for (int index = 0; index < values.length; index++)
            types[index] = values[index] instanceof Long ? long.class : int.class;
        Method method = target.getClass().getMethod(name, types);
        return method.invoke(target, values);
    }
}
