// Facts from the final merged manifest, as printed by `apkanalyzer manifest print`.
import { type XmlElement, parseXml } from './manifest-xml.ts';

/** A resource reference cannot be resolved from the manifest alone, so it is unknown rather than false. */
export type Flag = boolean | 'unknown';

export interface Permission {
  name: string;
  /** Declared with uses-permission-sdk-23: requested on Android 6 and later only. */
  onlyFromSdk23: boolean;
  maxSdkVersion: number | null;
}

export interface Launcher {
  component: string;
  /** The real activity when the launcher entry is an activity-alias. */
  aliasOf: string | null;
  isEnabled: Flag;
  /** Other apps, so also the home screen, can start it. */
  isExported: Flag;
}

export interface ManifestFacts {
  applicationId: string;
  versionName: string | null;
  versionCode: string;
  minSdk: number;
  targetSdk: number;
  permissions: Permission[];
  isDebuggable: Flag;
  isTestOnly: Flag;
  /** This file is one split of an app, or needs other splits to run. */
  isSplit: Flag;
  launchers: Launcher[];
}

const JAVA_NAME = /^[A-Za-z_][\w$]*(\.[\w$]+)*$/;
const VERSION_NAME = /^[\w.+-]{1,64}$/;

export function readManifest(text: string): ManifestFacts {
  const manifest = parseXml(text);
  if (manifest.name !== 'manifest') throw Error('No manifest element');
  const applicationId = javaName(manifest.attributes.package);
  const application = onlyChild(manifest, 'application');
  const sdk = onlyChild(manifest, 'uses-sdk');
  const versionName = manifest.attributes['android:versionName'];
  const minSdk = wholeNumber(sdk.attributes['android:minSdkVersion']);
  return {
    applicationId,
    versionName: versionName !== undefined && VERSION_NAME.test(versionName) ? versionName : null,
    versionCode: String(wholeNumber(manifest.attributes['android:versionCode'])),
    minSdk,
    targetSdk: wholeNumber(sdk.attributes['android:targetSdkVersion'] ?? String(minSdk)),
    permissions: readPermissions(manifest),
    isDebuggable: flag(application.attributes['android:debuggable'], false),
    isTestOnly: flag(application.attributes['android:testOnly'], false),
    isSplit: readSplit(manifest, application),
    launchers: readLaunchers(application, applicationId),
  };
}

function readPermissions(manifest: XmlElement): Permission[] {
  return manifest.children
    .filter((element) => element.name === 'uses-permission' || element.name === 'uses-permission-sdk-23')
    .map(({ name, attributes }) => {
      const maxSdkVersion = attributes['android:maxSdkVersion'];
      return {
        name: permissionName(attributes['android:name']),
        onlyFromSdk23: name === 'uses-permission-sdk-23',
        maxSdkVersion: maxSdkVersion === undefined ? null : wholeNumber(maxSdkVersion),
      };
    })
    .sort(comparePermissions);
}

/** The same order on every machine: no locale, and a fixed order for a name that is declared twice. */
function comparePermissions(a: Permission, b: Permission) {
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  const bySdk = Number(a.onlyFromSdk23) - Number(b.onlyFromSdk23);
  return bySdk || (a.maxSdkVersion ?? Infinity) - (b.maxSdkVersion ?? Infinity) || 0;
}

/** Shared with the permission list, so both sides of the cross-check accept the same names. */
export function permissionName(value: string | undefined) {
  return javaName(value);
}

function readSplit(manifest: XmlElement, application: XmlElement): Flag {
  const { attributes } = manifest;
  if (attributes.split || attributes.configForSplit) return true;
  const playMarkers = application.children.filter(
    ({ name, attributes }) =>
      name === 'meta-data' && attributes['android:name'] === 'com.android.vending.splits.required',
  );
  const flags = [
    splitTypes(attributes['android:requiredSplitTypes']),
    flag(attributes['android:isSplitRequired'], false),
    flag(application.attributes['android:isSplitRequired'], false),
    // `android:resource` can stand in for `android:value`.
    ...playMarkers.map(({ attributes }) => flag(attributes['android:value'] ?? attributes['android:resource'], false)),
  ];
  return flags.includes(true) || (flags.includes('unknown') ? 'unknown' : false);
}

function splitTypes(value: string | undefined): Flag {
  return value?.startsWith('@') ? 'unknown' : Boolean(value);
}

function readLaunchers(application: XmlElement, applicationId: string): Launcher[] {
  const isApplicationEnabled = flag(application.attributes['android:enabled'], true);
  return application.children
    .filter(({ name }) => name === 'activity' || name === 'activity-alias')
    .filter(isLauncher)
    .map(({ name, attributes }) => ({
      component: componentName(attributes['android:name'], applicationId),
      aliasOf: name === 'activity-alias' ? componentName(attributes['android:targetActivity'], applicationId) : null,
      isEnabled: both(isApplicationEnabled, flag(attributes['android:enabled'], true)),
      // A launcher has an intent filter, and with one the platform default is exported.
      isExported: flag(attributes['android:exported'], true),
    }));
}

/** MAIN and LAUNCHER have to be in the same filter. */
function isLauncher(activity: XmlElement) {
  return activity.children.some((filter) => {
    if (filter.name !== 'intent-filter') return false;
    const has = (kind: string, value: string) =>
      filter.children.some(({ name, attributes }) => name === kind && attributes['android:name'] === value);
    return has('action', 'android.intent.action.MAIN') && has('category', 'android.intent.category.LAUNCHER');
  });
}

function both(first: Flag, second: Flag): Flag {
  if (first === false || second === false) return false;
  return first === true && second === true ? true : 'unknown';
}

function flag(value: string | undefined, platformDefault: boolean): Flag {
  if (value === undefined) return platformDefault;
  if (value === 'true' || value === 'false') return value === 'true';
  if (value.startsWith('@')) return 'unknown';
  throw Error('Not a boolean');
}

/** Android completes `.Main` and `Main` with the package. Only a name with a dot further on is complete. */
function componentName(value: string | undefined, applicationId: string) {
  if (value?.startsWith('.')) return javaName(applicationId + value);
  if (value && !value.includes('.')) return javaName(`${applicationId}.${value}`);
  return javaName(value);
}

function javaName(value: string | undefined) {
  if (value === undefined || value.length > 255 || !JAVA_NAME.test(value)) throw Error('Not a Java name');
  return value;
}

function wholeNumber(value: string | undefined) {
  if (value === undefined || !/^\d{1,10}$/.test(value)) throw Error('Not a whole number');
  return Number(value);
}

function onlyChild(parent: XmlElement, name: string) {
  const [child, ...others] = parent.children.filter((element) => element.name === name);
  if (!child || others.length > 0) throw Error(`Expected one ${name}`);
  return child;
}
