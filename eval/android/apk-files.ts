// What the list of files inside an APK proves: native ABIs, the UI framework, and whether its code is in the file.
export type Framework = 'native' | 'react-native' | 'flutter';

/** `not-found` means not at the framework's default path. A project can rename its bundle, so it is not a proof. */
export type BundledCode = 'bundled' | 'not-found' | 'not-applicable';

export interface FileFacts {
  abis: string[];
  framework: Framework;
  bundledCode: BundledCode;
}

const ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'armeabi', 'x86', 'x86_64', 'riscv64']);
const REACT_NATIVE_BUNDLE = '/assets/index.android.bundle';
const FLUTTER_DEBUG_CODE = '/assets/flutter_assets/kernel_blob.bin';

export function readFileList(text: string): FileFacts {
  const files = text.split(/\r?\n/).filter(Boolean);
  if (files.some((file) => !file.startsWith('/'))) throw Error('Unexpected line in the file list');
  if (!files.includes('/AndroidManifest.xml')) throw Error('No manifest in the file list');
  const libraries = files.flatMap((file) => {
    const [, abi, name] = /^\/lib\/([^/]+)\/([^/]+\.so)$/.exec(file) ?? [];
    return abi && name && ABIS.has(abi) ? [{ abi, name }] : [];
  });
  const libraryNames = new Set(libraries.map(({ name }) => name));
  const framework = readFramework(files, libraryNames);
  return {
    abis: [...new Set(libraries.map(({ abi }) => abi))].sort(),
    framework,
    bundledCode: readBundledCode(framework, files, libraryNames),
  };
}

function readFramework(files: string[], libraryNames: Set<string>): Framework {
  if (libraryNames.has('libflutter.so')) return 'flutter';
  const isReactNative = libraryNames.has('libreactnative.so') || libraryNames.has('libreactnativejni.so');
  return isReactNative || files.includes(REACT_NATIVE_BUNDLE) ? 'react-native' : 'native';
}

function readBundledCode(framework: Framework, files: string[], libraryNames: Set<string>): BundledCode {
  if (framework === 'native') return 'not-applicable';
  const isBundled =
    framework === 'flutter'
      ? files.includes(FLUTTER_DEBUG_CODE) || libraryNames.has('libapp.so')
      : files.includes(REACT_NATIVE_BUNDLE);
  return isBundled ? 'bundled' : 'not-found';
}
