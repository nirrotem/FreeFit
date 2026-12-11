// What counts as a native change for the runtime version (see .github/workflows/android-apk.yml).
// An app.json change that only JavaScript reads, or that CI stamps into each build, must not
// force a new APK: the version numbers, the runtimeVersion string CI writes in, the `extra`
// section (read through expo-constants from each update), and package.json scripts.
/** @type {import('expo/fingerprint').Config} */
const { SourceSkips } = require('expo/fingerprint');

module.exports = {
  sourceSkips:
    SourceSkips.ExpoConfigVersions |
    SourceSkips.ExpoConfigRuntimeVersionIfString |
    SourceSkips.ExpoConfigExtraSection |
    SourceSkips.PackageJsonScriptsAll |
    SourceSkips.GitIgnore,
  // patch-package patches to pure-JavaScript libraries: they reach the phone in the bundle, like
  // any other JS change. A patch to a library with native code must NOT be listed here.
  ignorePaths: ['patches/react-native-reorderable-list+*.patch'],
};
