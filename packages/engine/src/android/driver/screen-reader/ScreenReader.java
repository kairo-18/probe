import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.lang.reflect.InvocationTargetException;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Runs on the device as the shell user and answers every line on its input with the controls on the screen.
 * It is `uiautomator dump` without its end: that command needs 2 s for each answer, nearly all of it to start and to
 * wait for a second of silence. The classes are Android's own, so the answer has the same form. They are found by name,
 * so that this file compiles without an Android SDK.
 * Any failure ends the program, and whoever asked starts it again.
 */
public final class ScreenReader {
    /** Long enough for one layout to finish. Whether the screen rests is decided by comparing answers. */
    private static final long QUIET_MS = 80;
    private static final long QUIET_LIMIT_MS = 1000;
    /** Shorter than the one who asks waits, so that this one is gone before the next is started. */
    private static final long ANSWER_LIMIT_MS = 10_000;

    public static void main(String[] args) throws Exception {
        PrintStream answers = System.out;
        System.setOut(System.err);
        ExecutorService worker = Executors.newCachedThreadPool();
        BufferedReader requests = new BufferedReader(new InputStreamReader(System.in));
        try {
            Object automation = worker.submit(ScreenReader::connect).get(ANSWER_LIMIT_MS, TimeUnit.MILLISECONDS);
            while (requests.readLine() != null) {
                byte[] answer = worker.submit(() -> read(automation, worker)).get(ANSWER_LIMIT_MS, TimeUnit.MILLISECONDS);
                answers.write((answer.length + "\n").getBytes("US-ASCII"));
                answers.write(answer);
                answers.flush();
            }
        } catch (Throwable failure) {
            failure.printStackTrace();
        }
        Runtime.getRuntime().halt(0);
    }

    private static Object connect() throws Exception {
        Class<?> wrapperClass = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object wrapper = wrapperClass.getConstructor().newInstance();
        wrapperClass.getMethod("connect").invoke(wrapper);
        return wrapperClass.getMethod("getUiAutomation").invoke(wrapper);
    }

    /** Empty while no window is in front. */
    private static byte[] read(Object automation, ExecutorService worker) throws Exception {
        try {
            call(automation, "waitForIdle", QUIET_MS, QUIET_LIMIT_MS);
        } catch (InvocationTargetException stillMoving) {
            // Read it as it is.
        }
        // A connection that stays open remembers controls. An answer must never be older than its question.
        if (!Boolean.TRUE.equals(call(automation, "clearCache"))) throw new IllegalStateException("The cache stayed");
        Object root = call(automation, "getRootInActiveWindow");
        return root == null ? new byte[0] : describe(root, worker);
    }

    /** The dumper only writes files. This one is a pipe, so that nothing of the screen ever lies on the disk. */
    private static byte[] describe(Object root, ExecutorService worker) throws Exception {
        Class<?> descriptor = Class.forName("android.os.ParcelFileDescriptor");
        Object[] pipe = (Object[]) descriptor.getMethod("createPipe").invoke(null);
        Class<?> input = Class.forName("android.os.ParcelFileDescriptor$AutoCloseInputStream");
        InputStream source = (InputStream) input.getConstructor(descriptor).newInstance(pipe[0]);
        Future<byte[]> content = worker.submit((Callable<byte[]>) () -> readAll(source));
        Class<?> dumper = Class.forName("com.android.uiautomator.core.AccessibilityNodeInfoDumper");
        Class<?> node = Class.forName("android.view.accessibility.AccessibilityNodeInfo");
        int[] size = displaySize();
        try {
            dumper.getMethod("dumpWindowToFile", node, File.class, int.class, int.class, int.class)
                .invoke(null, root, new File("/proc/self/fd/" + call(pipe[1], "getFd")), 0, size[0], size[1]);
        } finally {
            call(pipe[1], "close");
        }
        return content.get();
    }

    private static byte[] readAll(InputStream source) throws Exception {
        try (InputStream open = source) {
            ByteArrayOutputStream content = new ByteArrayOutputStream();
            byte[] part = new byte[65536];
            for (int count = open.read(part); count >= 0; count = open.read(part)) content.write(part, 0, count);
            return content.toByteArray();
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
        return target.getClass().getMethod(name, types).invoke(target, values);
    }
}
