import { app, Menu, type MenuItemConstructorOptions } from 'electron';

export function setApplicationMenu(): void {
  const isMac = process.platform === 'darwin';
  const developerItems: MenuItemConstructorOptions[] = [{ role: 'reload' }, { role: 'toggleDevTools' }];
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac ? [{ role: 'appMenu' as const }] : []),
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [{ role: 'togglefullscreen' }, ...(app.isPackaged ? [] : developerItems)],
      },
      { role: 'windowMenu' },
    ]),
  );
}
