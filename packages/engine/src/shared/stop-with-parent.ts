const PARENT_CHECK_INTERVAL_MS = 500;

/** Calls `stop` when the process is asked to end, or when the process that started it is gone. */
export function stopWithParent(stop: () => void) {
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.once('SIGHUP', stop);

  const parentPid = process.ppid;
  setInterval(() => {
    if (process.ppid !== parentPid) stop();
  }, PARENT_CHECK_INTERVAL_MS).unref();
}
