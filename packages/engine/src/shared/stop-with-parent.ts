const PARENT_CHECK_INTERVAL_MS = 500;

/** Calls `stop` once when the process is asked to end, or when the process that started it is gone. */
export function stopWithParent(stop: () => void) {
  let didStop = false;
  const trigger = () => {
    if (didStop) return;
    didStop = true;
    clearInterval(timer);
    stop();
  };
  process.once('SIGTERM', trigger);
  process.once('SIGINT', trigger);
  process.once('SIGHUP', trigger);

  const parentPid = process.ppid;
  const timer = setInterval(() => {
    if (process.ppid !== parentPid) trigger();
  }, PARENT_CHECK_INTERVAL_MS).unref();
}
