// 听书 (modules/qingjian-tts): wires the built-in TTS engine into the
// generated Android project.
//  - the local Maven repository the module's build.gradle fills with the
//    pinned, checksum-verified sherpa-onnx AAR (git-ignored) is added to every
//    project's repositories (the App resolves the module's dependencies);
//  - only arm64-v8a and x86_64 (emulator) carry the engine: x86 is dropped and
//    32-bit ARM phones read with the system voice instead.
const { withAppBuildGradle, withProjectBuildGradle } = require('expo/config-plugins')

const REPO = '$rootDir/../modules/qingjian-tts/android/maven'
const EXCLUDES = ["'**/x86/*.so'", "'**/armeabi-v7a/libsherpa-onnx-jni.so'"]

const withTtsRepository = (config) =>
  withProjectBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents
    if (src.includes('qingjian-tts/android/maven')) return cfg
    const at = /allprojects\s*\{\s*repositories\s*\{/
    if (!at.test(src))
      throw new Error('with-tts: allprojects { repositories { … } } not found in build.gradle')
    src = src.replace(
      at,
      (m) => `${m}\n    // sherpa-onnx AAR (modules/qingjian-tts)\n    maven { url = uri("${REPO}") }`,
    )
    cfg.modResults.contents = src
    return cfg
  })

const withTtsAbis = (config) =>
  withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents
    if (src.includes('libsherpa-onnx-jni')) return cfg
    const at = /packagingOptions\s*\{\s*jniLibs\s*\{/
    if (!at.test(src))
      throw new Error('with-tts: packagingOptions { jniLibs { … } } not found in app/build.gradle')
    src = src.replace(
      at,
      (m) =>
        `${m}\n            // 听书: the engine only for arm64-v8a and x86_64.\n            excludes += [${EXCLUDES.join(', ')}]`,
    )
    cfg.modResults.contents = src
    return cfg
  })

module.exports = function withTts(config) {
  return withTtsAbis(withTtsRepository(config))
}
