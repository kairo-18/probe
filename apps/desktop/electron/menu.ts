import { app, Menu, type MenuItemConstructorOptions } from 'electron';

export function setApplicationMenu(checkForUpdates: () => void): void {
  const isMac = process.platform === 'darwin';
  const developerItems: MenuItemConstructorOptions[] = [{ role: 'reload' }, { role: 'toggleDevTools' }];
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac ? [appMenu(checkForUpdates)] : []),
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [{ role: 'togglefullscreen' }, ...(app.isPackaged ? [] : developerItems)],
      },
      { role: 'windowMenu' },
      ...(isMac
        ? []
        : [
            {
              role: 'help' as const,
              submenu: [{ label: 'Check for Updates…', click: checkForUpdates }],
            },
          ]),
    ]),
  );
}

/** Electron's own app menu, with the update check where Mac apps have it. */
const appMenu = (checkForUpdates: () => void): MenuItemConstructorOptions => ({
  label: app.name,
  submenu: [
    { role: 'about' },
    { label: 'Check for Updates…', click: checkForUpdates },
    { type: 'separator' },
    { role: 'services' },
    { type: 'separator' },
    { role: 'hide' },
    { role: 'hideOthers' },
    { role: 'unhide' },
    { type: 'separator' },
    { role: 'quit' },
  ],
});
