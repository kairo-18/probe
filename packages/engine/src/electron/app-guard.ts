// What Probe changes in an app under test, before the first line of the app runs. Each function is sent to the main
// process of the app as text, so it may not use anything from outside itself.

/** The parts of Electron's API that the guard replaces. The engine has no Electron imports. */
type Callable = (...args: any[]) => any;
type Replaceable = Record<string, Callable>;
type AppWindow = Replaceable & { isShownToUser?: boolean };
export interface ElectronModule {
  app: Replaceable & { dock?: Replaceable; on: Callable };
  BrowserWindow: { prototype: AppWindow; getAllWindows: () => AppWindow[]; fromWebContents: Callable };
  Notification: { prototype: Replaceable };
  autoUpdater: Replaceable;
  clipboard: Replaceable;
  dialog: Replaceable;
  globalShortcut: Replaceable;
  shell: Replaceable;
  systemPreferences: Replaceable;
  webContents: { fromDevToolsTargetId: Callable };
}
type SendNote = (json: string) => void;

/** Windows are never drawn on the user's screen and never take the focus. The app is told that they are. */
export function hideWindows({ app, BrowserWindow }: ElectronModule) {
  app.setActivationPolicy!('prohibited');
  for (const name of ['setActivationPolicy', 'focus', 'show']) app[name] = () => undefined;
  if (app.dock) app.dock.show = async () => undefined;

  const window = BrowserWindow.prototype;
  const { hide: hideForReal, isVisible: isVisibleForReal } = window;
  /** Only one window of an app has the focus. */
  let focused: AppWindow | null = null;
  const show = (shown: AppWindow, takesFocus: boolean) => {
    const wasShown = shown.isShownToUser;
    shown.isShownToUser = true;
    if (!wasShown) setImmediate(() => !shown.isDestroyed!() && shown.emit!('show'));
    if (!takesFocus || focused === shown) return;
    focused = shown;
    setImmediate(() => !shown.isDestroyed!() && shown.emit!('focus'));
  };
  const hide = (hidden: AppWindow) => {
    if (focused === hidden) focused = null;
    if (!hidden.isShownToUser) return;
    hidden.isShownToUser = false;
    setImmediate(() => !hidden.isDestroyed!() && hidden.emit!('hide'));
  };
  Object.assign(window, {
    show(this: AppWindow) {
      show(this, true);
    },
    showInactive(this: AppWindow) {
      show(this, false);
    },
    focus(this: AppWindow) {
      if (this.isShownToUser) show(this, true);
    },
    restore(this: AppWindow) {
      show(this, true);
    },
    hide(this: AppWindow) {
      hide(this);
    },
    minimize(this: AppWindow) {
      hide(this);
    },
    isVisible(this: AppWindow) {
      return !!this.isShownToUser;
    },
    isFocused(this: AppWindow) {
      return focused === this;
    },
  });
  for (const name of ['maximize', 'moveTop', 'setFullScreen', 'setSimpleFullScreen', 'setKiosk', 'setAlwaysOnTop'])
    window[name] = () => undefined;
  app.on('browser-window-created', (_event: unknown, created: AppWindow) => {
    // Without `show: false` it is put on the screen right after this event. It leaves again before anything is drawn.
    queueMicrotask(() => {
      if (created.isDestroyed!() || !isVisibleForReal!.call(created)) return;
      hideForReal!.call(created);
      show(created, true);
    });
  });
}

/** Nothing of the user's computer outside the app changes: no links, files, sign-in items, shortcuts or updates. */
export function keepToItself({ app, shell, globalShortcut, autoUpdater, Notification }: ElectronModule) {
  const note = (text: string) =>
    (globalThis as unknown as { probeNote: SendNote }).probeNote(JSON.stringify({ level: 'info', text }));
  const replace = (owner: Replaceable, name: string, answer: unknown, describe?: (value: string) => string) => {
    if (typeof owner[name] !== 'function') return;
    owner[name] = (value: unknown) => {
      if (describe) note(`${describe(String(value).slice(0, 200))} Probe did not let it, so nothing happens here.`);
      return answer;
    };
  };
  for (const name of ['setAsDefaultProtocolClient', 'removeAsDefaultProtocolClient']) replace(app, name, true);
  for (const name of ['setLoginItemSettings', 'addRecentDocument', 'setUserTasks', 'moveToApplicationsFolder'])
    replace(app, name, undefined);
  replace(app, 'relaunch', undefined, () => 'The app asked to be started again.');
  replace(shell, 'openExternal', Promise.resolve(), (url) => `The app asked the system to open ${url}.`);
  replace(shell, 'openPath', Promise.resolve(''), (file) => `The app asked the system to open ${file}.`);
  replace(shell, 'showItemInFolder', undefined, (file) => `The app asked the Finder to show ${file}.`);
  replace(shell, 'trashItem', Promise.resolve(), (file) => `The app asked to move ${file} to the Trash.`);
  replace(shell, 'beep', undefined);
  replace(globalShortcut, 'register', true);
  replace(globalShortcut, 'registerAll', undefined);
  for (const name of ['checkForUpdates', 'quitAndInstall', 'setFeedURL']) replace(autoUpdater, name, undefined);
  Notification.prototype.show = function (this: { title?: string; body?: string }) {
    note(`The app shows a system notification: "${this.title ?? ''}" ${this.body ?? ''}`.trim());
  };
}

/** The user's clipboard stays theirs. What the app copies, it can also paste. */
export function keepClipboardInMain({ clipboard }: ElectronModule) {
  const note = (text: string) =>
    (globalThis as unknown as { probeNote: SendNote }).probeNote(JSON.stringify({ level: 'info', text }));
  const copied = new Map<string, unknown>();
  const buffers = new Map<string, Buffer>();
  let findText = '';
  let bookmark = { title: '', url: '' };
  for (const kind of ['Text', 'HTML', 'Image', 'RTF']) {
    clipboard['write' + kind] = (value: unknown) => {
      copied.set(kind, value);
      if (kind === 'Text') note('Copied to the clipboard: ' + String(value).slice(0, 200));
    };
    clipboard['read' + kind] = () => copied.get(kind) ?? '';
  }
  clipboard.writeBuffer = (format: string, buffer: Buffer) => void buffers.set(format, buffer);
  clipboard.readBuffer = (format: string) => buffers.get(format) ?? Buffer.alloc(0);
  clipboard.read = (format: string) => {
    const stored = buffers.get(format)?.toString('utf8') ?? copied.get(format);
    return typeof stored === 'string' ? stored : '';
  };
  clipboard.has = (format: string) => buffers.has(format) || copied.has(format);
  clipboard.availableFormats = () => [...new Set([...copied.keys(), ...buffers.keys()])];
  clipboard.writeFindText = (value: unknown) => {
    findText = typeof value === 'string' ? value : '';
  };
  clipboard.readFindText = () => findText;
  clipboard.writeBookmark = (title: unknown, url: unknown) => {
    bookmark = { title: typeof title === 'string' ? title : '', url: typeof url === 'string' ? url : '' };
  };
  clipboard.readBookmark = () => ({ ...bookmark });
  clipboard.write = (content: Record<string, unknown>) => {
    for (const [key, method] of [
      ['text', 'writeText'],
      ['html', 'writeHTML'],
      ['rtf', 'writeRTF'],
    ] as const)
      if (typeof content[key] === 'string') clipboard[method]!(content[key]);
    if (typeof content.bookmark === 'string') bookmark = { title: content.bookmark, url: '' };
  };
  clipboard.clear = () => {
    copied.clear();
    buffers.clear();
  };
}

/** Nobody can see or press a native dialog. Each is answered as if the user cancelled it, and the tester hears so. */
export function answerDialogs({ dialog, systemPreferences }: ElectronModule) {
  const send = (level: string, text: string) =>
    (globalThis as unknown as { probeNote: SendNote }).probeNote(JSON.stringify({ level, text }));
  interface DialogOptions {
    title?: string;
    message?: string;
    buttons?: string[];
    cancelId?: number;
  }
  /** The window that the dialog belongs to may come first. */
  const readOptions = (args: unknown[]) =>
    (args.find((value) => value && Object.getPrototypeOf(value) === Object.prototype) ?? {}) as DialogOptions;
  const cancelChooser = (kind: string, args: unknown[]) => {
    const { title, message } = readOptions(args);
    const name = title || message;
    send('info', `A system dialog to ${kind}${name ? ` ("${name}")` : ''} opened. Probe cancelled it.`);
  };
  const cancelMessage = (args: unknown[]) => {
    const { title, message, buttons = [], cancelId } = readOptions(args);
    const named = buttons.findIndex((label) => /^(cancel|no)$/i.test(label.replace('&', '')));
    const response = cancelId ?? (named < 0 ? 0 : named);
    const answer = buttons[response] ?? 'OK';
    send(
      'info',
      `A system message appeared: "${[title, message].filter(Boolean).join(': ')}". Probe chose "${answer}".`,
    );
    return response;
  };
  dialog.showOpenDialog = async (...args) => {
    cancelChooser('choose a file or folder', args);
    return { canceled: true, filePaths: [] };
  };
  dialog.showOpenDialogSync = (...args) => {
    cancelChooser('choose a file or folder', args);
  };
  dialog.showSaveDialog = async (...args) => {
    cancelChooser('save a file', args);
    return { canceled: true, filePath: '' };
  };
  dialog.showSaveDialogSync = (...args) => {
    cancelChooser('save a file', args);
    return '';
  };
  dialog.showMessageBox = async (...args) => ({ response: cancelMessage(args), checkboxChecked: false });
  dialog.showMessageBoxSync = (...args) => cancelMessage(args);
  // Electron itself reports uncaught errors of the main process this way.
  dialog.showErrorBox = (title, content) => send('error', `Uncaught error box: ${title}: ${content}`.slice(0, 600));
  if (systemPreferences.askForMediaAccess) systemPreferences.askForMediaAccess = async () => false;
}

/** The app must not outlive Probe, and does not see how it was started. */
export function liveWithProbe({ app }: ElectronModule, probeProcessId: number, args: string[]) {
  process.argv.splice(1, process.argv.length, ...args);
  setInterval(() => {
    if (process.ppid !== probeProcessId) app.exit!(0);
  }, 1000).unref();
}

/** True when the page has a window of its own that the user would see. */
export function isWindowShown({ BrowserWindow, webContents }: ElectronModule, targetId: string) {
  const contents = webContents.fromDevToolsTargetId(targetId);
  const window = contents && BrowserWindow.fromWebContents(contents);
  return window?.isVisible() === true;
}

export function resizeWindow(
  { BrowserWindow, webContents }: ElectronModule,
  targetId: string,
  width: number,
  height: number,
) {
  const contents = webContents.fromDevToolsTargetId(targetId);
  const window = contents && BrowserWindow.fromWebContents(contents);
  window?.setContentSize(width, height);
}

/** What a click on the Dock icon does: most apps then open their window again. */
export function activateApp({ app }: ElectronModule) {
  app.emit!('activate', {}, false);
}

export function quitApp({ app }: ElectronModule) {
  // Leaves the call first: an app may quit before it could be answered.
  setImmediate(() => app.quit!());
}

/** Runs in the pages: what they copy does not reach the user's clipboard. */
export function keepClipboardInPage() {
  let copied = '';
  const clipboard = {
    writeText: async (text: string) => void (copied = text),
    readText: async () => copied,
    write: async () => undefined,
    read: async () => [],
  };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => clipboard });
  const originalExec = document.execCommand?.bind(document);
  if (originalExec) {
    document.execCommand = (commandId: string, showUI?: boolean, value?: string) => {
      if (/^(copy|cut|paste)$/i.test(commandId)) return false;
      return originalExec(commandId, showUI, value);
    };
  }
}
