import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';

const FRAMEWORK = 'Contents/Frameworks/Electron Framework.framework';

export interface ElectronApp {
  name: string;
  /** The .app to run: the packaged app itself, or the Electron that is installed in the project. */
  bundle: string;
  /** The project that Electron loads. Absent for a packaged app, which contains its own code. */
  folder?: string;
}

/** Finds out how to start the app at this path. Throws with what is missing. */
export function findElectronApp(appPath: string): ElectronApp {
  if (process.platform !== 'darwin') throw Error('Electron apps can only be tested on macOS for now.');
  if (!existsSync(appPath)) throw Error(`There is nothing at ${appPath}.`);
  if (!statSync(appPath).isDirectory())
    throw Error('Choose the folder of an Electron project, or a packaged .app, not a file in it.');
  return appPath.endsWith('.app') ? readPackagedApp(appPath) : readProject(appPath);
}

function readPackagedApp(bundle: string): ElectronApp {
  if (!existsSync(join(bundle, FRAMEWORK))) throw Error(`${basename(bundle)} is not an Electron app.`);
  return { name: basename(bundle, '.app'), bundle };
}

interface PackageFile {
  name?: string;
  productName?: string;
  main?: string;
}

function readProject(folder: string): ElectronApp {
  const packagePath = join(folder, 'package.json');
  if (!existsSync(packagePath)) throw Error(`${folder} has no package.json. Choose the folder of the Electron app.`);
  const { name, productName, main = 'index.js' } = JSON.parse(readFileSync(packagePath, 'utf8')) as PackageFile;
  const bundle = findInstalledElectron(packagePath);
  if (!canLoad(join(folder, main)))
    throw Error(`${main}, the main file of this app, does not exist. Build the app first.`);
  return { name: productName || name || basename(folder), bundle, folder };
}

/** As Electron does it: the extension may be left out, and a folder stands for its index.js. */
function canLoad(mainFile: string) {
  return [mainFile, mainFile + '.js', join(mainFile, 'index.js')].some(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
  );
}

function findInstalledElectron(packagePath: string) {
  let electronPackage: string;
  try {
    electronPackage = createRequire(packagePath).resolve('electron/package.json');
  } catch (error) {
    throw Error('Electron is not installed in this project. Run its install command first.', { cause: error });
  }
  const bundle = join(dirname(electronPackage), 'dist/Electron.app');
  if (!existsSync(bundle)) throw Error('Electron is installed without its program. Run the install command again.');
  return bundle;
}
