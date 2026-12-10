// Copies build/android-assets/ (made by scripts/generate.mjs: the offline
// reading page and pdf.js data) into the Android project's assets, where the
// reader's WebView loads them from file:///android_asset/.
const { cpSync, existsSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { withDangerousMod } = require('expo/config-plugins')

module.exports = function withAndroidAssets(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const src = join(cfg.modRequest.projectRoot, 'build/android-assets')
      if (!existsSync(join(src, 'qingjian/reader.html'))) {
        throw new Error(
          'with-android-assets: build/android-assets is missing; run `pnpm --filter @qingjian/mobile generate` first',
        )
      }
      const dest = join(cfg.modRequest.platformProjectRoot, 'app/src/main/assets')
      mkdirSync(dest, { recursive: true })
      cpSync(src, dest, { recursive: true })
      return cfg
    },
  ])
}
