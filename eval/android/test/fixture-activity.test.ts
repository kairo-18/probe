// Runs the fixture's real MainActivity on the computer, with stand-ins for the few Android classes it uses.
// It checks the count and the clock. How a device draws and taps is a question for G1. Opt-in: needs a JDK.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const { PROBE_ANDROID, JAVA_HOME = '' } = process.env;
const ACTIVITY = path.join(import.meta.dirname, '../../../fixtures/android/MainActivity.java');

const STAND_INS: Record<string, string> = {
  'android/os/Bundle': 'public class Bundle {}',
  'android/os/Looper': 'public class Looper { public static Looper getMainLooper() { return null; } }',
  'android/os/Handler': `public class Handler {
    public static long now;
    // Android keeps callbacks for the same millisecond, in the order they were posted.
    public static final java.util.TreeMap<Long, java.util.List<Runnable>> PENDING = new java.util.TreeMap<>();
    public Handler(Looper looper) {}
    public boolean postDelayed(Runnable task, long delay) {
      return PENDING.computeIfAbsent(now + delay, time -> new java.util.ArrayList<>()).add(task);
    }
    public void removeCallbacksAndMessages(Object token) { PENDING.clear(); }
    public static void advanceTo(long time) {
      now = time;
      while (!PENDING.isEmpty() && PENDING.firstKey() <= time) PENDING.pollFirstEntry().getValue().forEach(Runnable::run);
    }
  }`,
  'android/util/Log': 'public class Log { public static int i(String tag, String text) { return 0; } }',
  'android/view/View': `public class View {
    public interface OnClickListener { void onClick(View view); }
    public OnClickListener listener;
    public void setOnClickListener(OnClickListener listener) { this.listener = listener; }
  }`,
  'android/widget/TextView': `public class TextView extends android.view.View {
    public CharSequence text = "";
    public void setText(CharSequence text) { this.text = text; }
  }`,
  'android/content/SharedPreferences': `public class SharedPreferences {
    private static int saved;
    public int getInt(String key, int missing) { return saved; }
    public SharedPreferences edit() { return this; }
    public SharedPreferences putInt(String key, int value) { saved = value; return this; }
    public boolean commit() { return true; }
  }`,
  'android/app/Activity': `public class Activity {
    public static final int MODE_PRIVATE = 0;
    private final java.util.Map<Integer, android.widget.TextView> views = new java.util.HashMap<>();
    protected void onCreate(android.os.Bundle state) {}
    protected void onDestroy() {}
    public void setContentView(int layout) {}
    public android.content.SharedPreferences getSharedPreferences(String name, int mode) {
      return new android.content.SharedPreferences();
    }
    @SuppressWarnings("unchecked") public <T extends android.view.View> T findViewById(int id) {
      return (T) views.computeIfAbsent(id, key -> new android.widget.TextView());
    }
  }`,
  'dev/probe/fixture/R': `class R {
    static class layout { static final int main = 0; }
    static class id { static final int items = 1, status = 2, add = 3; }
  }`,
  // Each argument is the time of a tap, or of the end of the screen, in milliseconds.
  'dev/probe/fixture/Script': `public class Script {
    public static void main(String[] events) {
      MainActivity activity = open();
      for (String event : events) {
        String[] parts = event.split("@");
        android.os.Handler.advanceTo(Long.parseLong(parts[1]));
        if (parts[0].equals("tap")) activity.<android.widget.TextView>findViewById(R.id.add).listener.onClick(null);
        if (parts[0].equals("reopen")) { activity.onDestroy(); activity = open(); }
        android.widget.TextView items = activity.findViewById(R.id.items);
        android.widget.TextView status = activity.findViewById(R.id.status);
        System.out.println(items.text + " " + status.text);
      }
    }
    private static MainActivity open() {
      MainActivity activity = new MainActivity();
      activity.onCreate(null);
      return activity;
    }
  }`,
};

test('the delayed fixture shows what the plan says', { skip: PROBE_ANDROID !== '1' }, async (context) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-activity-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const broken = await compileActivity(path.join(folder, 'broken'), 2);
  const corrected = await compileActivity(path.join(folder, 'corrected'), 1);

  // The recipe: a second tap after the first has settled. "Saved" is left over while the count is still optimistic.
  const recipe = ['tap@0', 'look@1500', 'tap@5000', 'look@6499', 'look@6500'];
  assert.deepEqual(await broken(recipe), [
    'Items: 1 ',
    'Items: 2 Saved',
    'Items: 3 Saved',
    'Items: 3 Saved',
    'Items: 4 Saved',
  ]);
  assert.deepEqual(await corrected(recipe), [
    'Items: 1 ',
    'Items: 1 Saved',
    'Items: 2 Saved',
    'Items: 2 Saved',
    'Items: 2 Saved',
  ]);

  const overlapping = ['tap@0', 'tap@100', 'tap@200', 'look@1500', 'look@1600', 'look@1700'];
  assert.deepEqual(counts(await corrected(overlapping)), [1, 2, 3, 3, 3, 3]);
  assert.deepEqual(counts(await broken(overlapping)), [1, 2, 3, 3, 4, 6]);

  // Reopening shows the count that was saved, so a lost save cannot hide behind the optimistic one.
  const atTheSameTime = ['tap@0', 'tap@0', 'look@1500', 'reopen@1500'];
  assert.deepEqual(counts(await corrected(atTheSameTime)), [1, 2, 2, 2]);
  assert.deepEqual(counts(await broken(atTheSameTime)), [1, 2, 4, 4]);

  const closedWhilePending = ['tap@0', 'reopen@1000', 'look@3000', 'reopen@4000'];
  assert.deepEqual(await corrected(closedWhilePending), ['Items: 1 ', 'Items: 0 ', 'Items: 0 ', 'Items: 0 ']);
});

function counts(lines: string[]) {
  return lines.map((line) => Number(/^Items: (\d+)/.exec(line)?.[1]));
}

async function compileActivity(folder: string, addedPerTap: number) {
  const variant = `class Variant { static final int ADDED_PER_TAP = ${addedPerTap}; static final boolean IS_DELAYED = true; }`;
  const sources = Object.entries({ ...STAND_INS, 'dev/probe/fixture/Variant': variant });
  const files = sources.map(([name]) => path.join(folder, name + '.java'));
  for (const [name, code] of sources) {
    const file = path.join(folder, name + '.java');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `package ${path.dirname(name).replaceAll('/', '.')};\n${code}\n`);
  }
  await run(path.join(JAVA_HOME, 'bin/javac'), ['-d', folder, ACTIVITY, ...files]);
  return async (events: string[]) => {
    const { stdout } = await run(path.join(JAVA_HOME, 'bin/java'), [
      '-cp',
      folder,
      'dev.probe.fixture.Script',
      ...events,
    ]);
    return stdout.split('\n').slice(0, -1);
  };
}
