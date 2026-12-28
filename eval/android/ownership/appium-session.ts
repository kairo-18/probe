// Appium as its own program with its own home, over plain WebDriver HTTP. Only the settings of the plan.
import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import path from 'node:path';
import { hasEnded } from './adb-server.ts';
import { confineToThisMac } from './confinement.ts';
import { PACKAGE } from './fixture-app.ts';
import { type Side, environmentOf, serialOf } from './side.ts';
import { waitUntil } from './wait-until.ts';
import { work } from './work.ts';

const REQUEST_TIMEOUT_MS = 120_000;
const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';

/** Copies inside the folder of the side. */
export interface DriverPrograms {
  node: string;
  javaHome: string;
}

export interface AppiumPorts {
  server: number;
  system: number;
}

const logOf = (side: Side) => path.join(side.folder, 'appium.log');

export async function startAppium(side: Side, { node, javaHome }: DriverPrograms, port: number): Promise<ChildProcess> {
  const program = path.join(side.folder, 'appium/server/node_modules/appium/index.js');
  const options = ['server', '--address', '127.0.0.1', '--port', String(port), '--use-drivers', 'uiautomator2'];
  work.signal.throwIfAborted();
  const log = openSync(logOf(side), 'w');
  const appium = spawn(
    '/usr/bin/sandbox-exec',
    ['-p', confineToThisMac(side), node, program, ...options, '--log-no-colors'],
    {
      env: {
        ...environmentOf(side),
        JAVA_HOME: javaHome,
        APPIUM_HOME: path.join(side.folder, 'appium/drivers'),
      },
      cwd: side.folder,
      stdio: ['ignore', log, log],
    },
  );
  // Appium has its own copy by now.
  closeSync(log);
  await waitUntil('Appium', 40_000, async () => {
    if (hasEnded(appium)) throw Error('Appium ended during its start');
    return fetch(`http://127.0.0.1:${port}/status`).then(
      (response) => response.ok,
      () => false,
    );
  });
  return appium;
}

export async function openSession(side: Side, ports: AppiumPorts) {
  const capabilities = {
    platformName: 'Android',
    'appium:automationName': 'UiAutomator2',
    'appium:udid': serialOf(side),
    'appium:adbPort': side.serverPort,
    'appium:suppressKillServer': true,
    'appium:systemPort': ports.system,
    'appium:appPackage': PACKAGE,
    'appium:appActivity': '.MainActivity',
    'appium:noReset': true,
    'appium:forceAppLaunch': true,
    'appium:skipLogcatCapture': true,
    'appium:newCommandTimeout': 0,
  };
  const { sessionId } = (await request(ports.server, 'POST', '/session', {
    capabilities: { alwaysMatch: capabilities, firstMatch: [{}] },
  })) as { sessionId: string };
  const call = (method: string, command: string, body?: object) =>
    request(ports.server, method, `/session/${sessionId}${command}`, body);
  return {
    addItem: async () => {
      await call('POST', `/element/${await findOnly(call, `${PACKAGE}:id/add`)}/click`, {});
    },
    readItems: async () =>
      (await call('GET', `/element/${await findOnly(call, `${PACKAGE}:id/items`)}/text`)) as string,
    close: () => call('DELETE', ''),
  };
}

type Call = (method: string, command: string, body?: object) => Promise<unknown>;

async function findOnly(call: Call, resourceId: string) {
  const found = (await call('POST', '/elements', { using: 'id', value: resourceId })) as Record<string, string>[];
  const element = found[0]?.[ELEMENT_KEY];
  if (found.length !== 1 || !element) throw Error('The screen does not show exactly one match');
  return element;
}

async function request(port: number, method: string, route: string, body?: object): Promise<unknown> {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.any([AbortSignal.timeout(REQUEST_TIMEOUT_MS), work.signal]),
  });
  const { value } = (await response.json()) as { value: unknown };
  if (!response.ok) throw Error('Appium refused a request');
  return value;
}
