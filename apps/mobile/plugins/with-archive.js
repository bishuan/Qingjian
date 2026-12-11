// CBR / CB7 on the phone (modules/qingjian-archive): the local Maven
// repository the module's build.gradle fills with the gomobile AAR it builds
// from go/ (git-ignored) is added to every project's repositories (the App
// resolves the module's dependencies).
const { withProjectBuildGradle } = require('expo/config-plugins')

const REPO = '$rootDir/../modules/qingjian-archive/android/maven'

module.exports = function withArchive(config) {
  return withProjectBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents
    if (src.includes('qingjian-archive/android/maven')) return cfg
    const at = /allprojects\s*\{\s*repositories\s*\{/
    if (!at.test(src))
      throw new Error('with-archive: allprojects { repositories { … } } not found in build.gradle')
    src = src.replace(
      at,
      (m) =>
        `${m}\n    // CBR / CB7 AAR built with gomobile (modules/qingjian-archive)\n    maven { url = uri("${REPO}") }`,
    )
    cfg.modResults.contents = src
    return cfg
  })
}
