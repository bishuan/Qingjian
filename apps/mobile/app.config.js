// Expo config for the 青简 Android app. `expo prebuild --platform android`
// generates android/ from this (the directory is not committed).
const { withAppBuildGradle } = require('expo/config-plugins')
const pkg = require('./package.json')
const withAndroidAssets = require('./plugins/with-android-assets')
const withTts = require('./plugins/with-tts')
const withArchive = require('./plugins/with-archive')

const BRAND = '../../assets/brand'

/**
 * Release signing from the environment (CI secrets), falling back to the
 * debug key so a build without secrets still produces an installable APK:
 *   QJ_UPLOAD_STORE_FILE, QJ_UPLOAD_STORE_PASSWORD, QJ_UPLOAD_KEY_ALIAS, QJ_UPLOAD_KEY_PASSWORD
 */
const withReleaseSigning = (config) =>
  withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents
    if (src.includes('QJ_UPLOAD_STORE_FILE')) return cfg
    const signing = /signingConfigs \{\n(\s*)debug \{/
    if (!signing.test(src)) throw new Error('withReleaseSigning: signingConfigs block not found')
    src = src.replace(
      signing,
      (_, indent) => `signingConfigs {
${indent}release {
${indent}    if (System.getenv('QJ_UPLOAD_STORE_FILE')) {
${indent}        storeFile file(System.getenv('QJ_UPLOAD_STORE_FILE'))
${indent}        storePassword System.getenv('QJ_UPLOAD_STORE_PASSWORD')
${indent}        keyAlias System.getenv('QJ_UPLOAD_KEY_ALIAS')
${indent}        keyPassword System.getenv('QJ_UPLOAD_KEY_PASSWORD')
${indent}    }
${indent}}
${indent}debug {`,
    )
    const release = /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/
    if (!release.test(src)) throw new Error('withReleaseSigning: release buildType not found')
    src = src.replace(
      release,
      (_, head) =>
        `${head}signingConfig System.getenv('QJ_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug`,
    )
    cfg.modResults.contents = src
    return cfg
  })

/** @type {import('expo/config').ExpoConfig} */
const config = {
  name: '青简',
  slug: 'qingjian',
  scheme: 'qingjian',
  version: pkg.version,
  orientation: 'portrait',
  icon: `${BRAND}/icon-1024.png`,
  userInterfaceStyle: 'automatic',
  backgroundColor: '#F6F5F1',
  android: {
    package: 'io.github.bishuan.qingjian',
    // CI passes the run number so every build installs over the previous one.
    versionCode: Number(process.env.QJ_VERSION_CODE) || 1,
    adaptiveIcon: {
      foregroundImage: `${BRAND}/icon-maskable-1024.png`,
      backgroundColor: '#6DB0A5',
    },
    predictiveBackGestureEnabled: false,
    softwareKeyboardLayoutMode: 'resize',
    // "Open with 青简" from file managers and other apps: the file is imported
    // into the local library (src/app/+native-intent.tsx).
    intentFilters: [
      {
        action: 'VIEW',
        category: ['DEFAULT'],
        data: [
          'application/epub+zip',
          'application/pdf',
          'text/plain',
          'application/x-mobipocket-ebook',
          'application/vnd.amazon.ebook',
          'application/x-fictionbook+xml',
          'application/x-fictionbook',
          'application/vnd.comicbook+zip',
          'application/x-cbz',
          // CBR / CB7 (repacked on the phone, modules/qingjian-archive).
          'application/vnd.comicbook-rar',
          'application/x-cbr',
          'application/x-cb7',
        ].flatMap((mimeType) => [
          { scheme: 'content', mimeType },
          { scheme: 'file', mimeType },
        ]),
      },
    ],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-sqlite',
    'expo-localization',
    [
      'expo-splash-screen',
      {
        image: `${BRAND}/icon-rounded-1024.png`,
        imageWidth: 112,
        backgroundColor: '#F6F5F1',
        dark: { image: `${BRAND}/icon-rounded-1024.png`, backgroundColor: '#141517' },
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          // The optional sync server usually lives on plain HTTP in the LAN.
          usesCleartextTraffic: true,
          buildArchs: ['armeabi-v7a', 'arm64-v8a', 'x86_64'],
          // Native libraries compressed in the APK (smaller download, extracted
          // on install): the built-in TTS engine is ~26–30 MB per ABI unpacked.
          useLegacyPackaging: true,
        },
      },
    ],
    withReleaseSigning,
    // The offline reading page and pdf.js data (scripts/generate.mjs).
    withAndroidAssets,
    // 听书: the sherpa-onnx AAR repository and ABIs (modules/qingjian-tts).
    withTts,
    // CBR / CB7: the gomobile AAR repository (modules/qingjian-archive).
    withArchive,
  ],
  experiments: { typedRoutes: false },
}

module.exports = config
