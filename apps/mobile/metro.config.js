// Expo's Metro config detects the pnpm workspace (watch folders and
// node_modules lookup) on its own; nothing to add for the monorepo.
const { getDefaultConfig } = require('expo/metro-config')

module.exports = getDefaultConfig(__dirname)
