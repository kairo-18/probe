// What the pinned tools print for a small APK, so tests need no SDK. The layout is copied from their real output.
import type { AndroidTools } from '../android-tools.ts';

export const SIGNER = 'ab'.repeat(32);

export const MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<manifest
    xmlns:android="http://schemas.android.com/apk/res/android"
    android:versionCode="7"
    android:versionName="1.2"
    package="org.example.app"
    platformBuildVersionCode="36">

    <uses-sdk
        android:minSdkVersion="26"
        android:targetSdkVersion="36" />

    <uses-permission
        android:name="android.permission.VIBRATE" />

    <uses-permission
        android:name="android.permission.BLUETOOTH"
        android:maxSdkVersion="30" />

    <application
        android:debuggable="true">

        <activity
            android:name=".MainActivity"
            android:exported="true">

            <intent-filter>

                <action
                    android:name="android.intent.action.MAIN" />

                <category
                    android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

export const PERMISSIONS = "android.permission.BLUETOOTH' maxSdkVersion='30\nandroid.permission.VIBRATE\n";
export const FILES = '/\n/classes.dex\n/AndroidManifest.xml\n';
export const SIGNERS = `Signer #1 certificate DN: CN=Jane Private, O=Secret Company
Signer #1 certificate SHA-256 digest: ${SIGNER}
Signer #1 certificate SHA-1 digest: ${'cd'.repeat(20)}
WARNING: META-INF/NOTICE.md not protected by signature.
`;

/** An activity-alias as the only launcher, the way Loop declares it. */
export const ALIAS_LAUNCHER = MANIFEST.replace(
  '<activity\n            android:name=".MainActivity"',
  '<activity-alias\n            android:name=".Entry"\n            android:targetActivity=".MainActivity"',
).replace('</activity>', '</activity-alias>');

export function sampleTools(changes: Partial<AndroidTools> = {}): AndroidTools {
  return {
    setupId: 'sample',
    printManifest: async () => MANIFEST,
    listPermissions: async () => PERMISSIONS,
    listFiles: async () => FILES,
    verifySigner: async () => SIGNERS,
    ...changes,
  };
}
