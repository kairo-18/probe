// The builds G0 is about, each pinned to a source. Only the seven required cases can complete the gate.
import type { Framework } from './apk-files.ts';

export type Role = 'required' | 'supplementary' | 'fixture';

/** Why a file may not be the build the project documents. It never hides in the result: the gate says so. */
export type Deviation =
  /** Only in rows of the first run. */
  | 'previous-template'
  | 'substitute-ndk'
  /** Nobody recorded how this file was made. Its package and variant cannot tell. */
  | 'unverified-provenance';

export interface CohortCase {
  id: string;
  role: Role;
  applicationId: string;
  framework: Framework;
  isDebuggable: boolean;
  source: string;
  /** Commit, or generator and template version. */
  revision: string;
  variant: string;
  buildCommand: string;
  /** Known only when the project itself publishes the file. Any other file is refused. */
  publishedDigest?: string;
  /** SHA-256 of files whose making is on record in report.md, with how each differs from the documented build. */
  recordedBuilds: Record<string, Deviation[]>;
}

const REACT_NATIVE_TEMPLATE = {
  applicationId: 'com.rncurrent',
  framework: 'react-native',
  source: 'https://github.com/react-native-community/template',
  revision: '@react-native-community/cli@21.1.2 init RnCurrent --version 0.89.1',
} as const;

const JOPLIN = {
  applicationId: 'net.cozic.joplin',
  framework: 'react-native',
  source: 'https://github.com/laurent22/joplin',
  revision: '3ec2bd990b2d2039bad3965a346138a9dbf03198',
} as const;

export const COHORT: CohortCase[] = [
  {
    id: 'loop',
    role: 'required',
    applicationId: 'org.isoron.uhabits',
    framework: 'native',
    isDebuggable: true,
    source: 'https://github.com/iSoron/uhabits/releases/tag/v2.3.2',
    revision: '7afc799cfb6959f8a9d892417d6427a262bfb13a',
    variant: 'debug',
    buildCommand: 'none: loop-2.3.2-debug.apk as published by the project',
    publishedDigest: 'a377173a87f39f39a02e811c85b4fcc4e8ef8abc74dbb0d914172784154c2980',
    recordedBuilds: { a377173a87f39f39a02e811c85b4fcc4e8ef8abc74dbb0d914172784154c2980: [] },
  },
  {
    id: 'architecture-samples',
    role: 'required',
    applicationId: 'com.example.android.architecture.blueprints.main',
    framework: 'native',
    isDebuggable: true,
    source: 'https://github.com/android/architecture-samples',
    revision: 'ee66e1526b84c026615df032c705842b7d2a521f',
    variant: 'debug',
    buildCommand: './gradlew :app:assembleDebug',
    recordedBuilds: { '70b4d6fcfcc3e6459362665958b28284410d55aa8e6891ae9f97bd73f93d3aea': [] },
  },
  {
    id: 'compass',
    role: 'required',
    applicationId: 'com.example.compass_app',
    framework: 'flutter',
    isDebuggable: true,
    source: 'https://github.com/flutter/samples/tree/main/compass_app',
    revision: '744a2653c915203b6b4d6bac48842fb87fcb9bb6',
    variant: 'debug, development data',
    buildCommand: 'flutter build apk --debug --target lib/main_development.dart (Flutter 3.35.7)',
    recordedBuilds: { '603f08dbce67c53b0e05e37f8cecabe7d50041b1e72f9e992ecc2696316dcf5c': [] },
  },
  {
    ...JOPLIN,
    id: 'joplin',
    role: 'required',
    isDebuggable: true,
    variant: 'debug',
    buildCommand: 'corepack yarn install; ./gradlew :app:assembleDebug',
    recordedBuilds: {
      ee59c0c2be42aa8468ea53148d06f12d39b932ed15b76eed30ddfb6c68a4aa35: [],
      '30792f535714d8375623e0b58467083a0729217b4dd303f20f1e4296a28972e4': ['substitute-ndk'],
    },
  },
  {
    ...REACT_NATIVE_TEMPLATE,
    id: 'react-native-template',
    role: 'required',
    isDebuggable: false,
    variant: 'release, debug key',
    buildCommand: './gradlew :app:assembleRelease',
    recordedBuilds: { '84b2944f4ab0b7d150d3185900d22ea5aa143cd68d9adf088cb08d4f3da7591b': [] },
  },
  {
    id: 'expo-template',
    role: 'required',
    applicationId: 'com.anonymous.expocurrent',
    framework: 'react-native',
    isDebuggable: false,
    source: 'https://github.com/expo/expo/tree/main/templates/expo-template-default',
    revision: 'create-expo-app@5.0.0 expo-current --template expo-template-default@58.0.41',
    variant: 'release, debug key',
    buildCommand: 'npx expo prebuild --platform android --no-install; ./gradlew :app:assembleRelease',
    recordedBuilds: { '8c4738672f131e2b792170509f5871e7def3b57beb6a872cec67e766ce9cd4e3': [] },
  },
  {
    id: 'flutter-template',
    role: 'required',
    applicationId: 'com.example.flutter_350',
    framework: 'flutter',
    isDebuggable: true,
    source: 'https://github.com/flutter/flutter',
    revision:
      'flutter create --platforms=android flutter_350, Flutter 3.50.4 (fd84ba6db81a704a5cc59ea539c3ecc244c930b3)',
    variant: 'debug',
    buildCommand: 'flutter build apk --debug',
    recordedBuilds: {
      '60d65d2eb0043e7cbfbb5f4469fb9d9ee634d33a983737e0fe4851c3147419a0': [],
      '0c8203e746d839f3e3f1e7afd084d337e73de31f3ac19cff83dadf62da64dafb': ['substitute-ndk'],
    },
  },
  {
    ...JOPLIN,
    id: 'joplin-release',
    role: 'supplementary',
    isDebuggable: false,
    variant: 'release, experiment key',
    buildCommand:
      'corepack yarn install; ./gradlew -PJOPLIN_RELEASE_STORE_FILE=<key> (and its three companions) :app:assembleRelease',
    recordedBuilds: {
      a4d35be76b3a1e6b6ebbf7d9c3b89169f97d99f62d63584e58b76efc16409799: [],
      '9d233191d45192c30af45253590c7eb47e6de6d45a886b6a153662d9a61869fe': ['substitute-ndk'],
    },
  },
  {
    ...REACT_NATIVE_TEMPLATE,
    id: 'react-native-template-debug',
    role: 'supplementary',
    isDebuggable: true,
    variant: 'debug',
    buildCommand: './gradlew :app:assembleDebug',
    recordedBuilds: { '130a4a7c90fd2da958da0b2e85046096f415b1bfafebe83210963ff255828c66': [] },
  },
  {
    id: 'flutter-template-3.35',
    role: 'supplementary',
    applicationId: 'com.example.flutter_335',
    framework: 'flutter',
    isDebuggable: true,
    source: 'https://github.com/flutter/flutter',
    revision: 'flutter create, Flutter 3.35.7',
    variant: 'debug',
    buildCommand: 'flutter build apk --debug',
    recordedBuilds: { '8cbfb5129006b5203be067343416860d4ecb4363f7c94a1f390dc153718af3f7': [] },
  },
  ...['broken', 'corrected', 'delayed-broken', 'delayed-corrected', 'dead-button'].map(fixtureCase),
];

export function findCase(id: string) {
  return COHORT.find((candidate) => candidate.id === id);
}

/** Goes by the bytes of the file alone: a substitute build can have the same package, variant and version. */
export function deviationsOf({ recordedBuilds }: CohortCase, digest: string): Deviation[] {
  return recordedBuilds[digest] ?? ['unverified-provenance'];
}

function fixtureCase(variant: string): CohortCase {
  return {
    id: 'fixture-' + variant,
    role: 'fixture',
    applicationId: 'dev.probe.fixture',
    framework: 'native',
    isDebuggable: true,
    source: 'fixtures/android',
    revision: 'working tree',
    variant,
    buildCommand: 'node fixtures/android/build.ts --out <folder>',
    // Every build makes its own key, so no digest lasts.
    recordedBuilds: {},
  };
}
