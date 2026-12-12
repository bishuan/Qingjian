#!/usr/bin/env bash
# Builds and packages the desktop app for the host OS into apps/desktop/dist/:
#
#   Linux    qingjian-desktop-linux-<arch>.tar.gz  (binary, .desktop entry, icon, install.sh)
#   Windows  qingjian-desktop-windows-<arch>.zip   (qingjian-desktop.exe)
#   macOS    qingjian-desktop-macos-universal.zip  (Qingjian.app, arm64 + x86_64, ad-hoc signed)
#
# The Web UI must already be in server/internal/webui/dist (`make web`).
# Env: VERSION (default: git describe). Unsigned: see packaging/README.txt.
set -euo pipefail
cd "$(dirname "$0")/.."
DESKTOP="$PWD"
ROOT="$(cd ../.. && pwd)"
VERSION="${VERSION:-$(git -C "$ROOT" describe --tags --always --dirty 2>/dev/null || echo 0.0.0-dev)}"
SHORT="$(echo "$VERSION" | sed -E 's/^v//; s/^([0-9]+(\.[0-9]+){0,2}).*/\1/')"
[[ "$SHORT" =~ ^[0-9] ]] || SHORT=0.0.0
LDFLAGS="-s -w -X github.com/bishuan/Qingjian/server/pkg/engine.Version=$VERSION"
DIST="$DESKTOP/dist"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"; rm -f "$DESKTOP"/rsrc_windows_*.syso' EXIT
rm -rf "$DIST" && mkdir -p "$DIST"

[[ -f "$ROOT/server/internal/webui/dist/index.html" ]] || { echo "package: run 'make web' first" >&2; exit 1; }

case "$(go env GOOS)" in
linux)
  ARCH="$(go env GOARCH)"
  APP="$STAGE/qingjian-desktop-linux-$ARCH"
  mkdir -p "$APP"
  CGO_ENABLED=1 CGO_CFLAGS="${CGO_CFLAGS:--O2 -Wno-deprecated-declarations}" \
    go build -trimpath -ldflags "$LDFLAGS" -o "$APP/qingjian-desktop" .
  cp build/qingjian.png packaging/linux/qingjian-desktop.desktop packaging/linux/install.sh \
    packaging/README.txt "$ROOT/LICENSE" "$APP/"
  tar -C "$STAGE" -czf "$DIST/qingjian-desktop-linux-$ARCH.tar.gz" "qingjian-desktop-linux-$ARCH"
  ;;
windows)
  ARCH="$(go env GOARCH)"
  APP="$STAGE/qingjian-desktop-windows-$ARCH"
  mkdir -p "$APP"
  go run github.com/tc-hib/go-winres@v0.3.3 simply --arch "$ARCH" --out rsrc --icon build/icon.ico \
    --manifest gui --product-name "Qingjian 青简" --file-description "青简 Qingjian" \
    --product-version "$SHORT.0" --file-version "$SHORT.0" --original-filename qingjian-desktop.exe \
    --copyright "GPL-3.0-only"
  CGO_ENABLED=0 go build -trimpath -ldflags "$LDFLAGS -H windowsgui" -o "$APP/qingjian-desktop.exe" .
  cp packaging/README.txt "$ROOT/LICENSE" "$APP/"
  (cd "$STAGE" && 7z a -tzip -bd -bso0 "$DIST/qingjian-desktop-windows-$ARCH.zip" "qingjian-desktop-windows-$ARCH")
  ;;
darwin)
  APP="$STAGE/Qingjian.app"
  mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
  for arch in arm64 amd64; do
    cc="clang -arch $([[ $arch == amd64 ]] && echo x86_64 || echo arm64)"
    CGO_ENABLED=1 GOARCH=$arch CC="$cc" MACOSX_DEPLOYMENT_TARGET=12.0 \
      CGO_CFLAGS="-mmacosx-version-min=12.0" CGO_LDFLAGS="-mmacosx-version-min=12.0" \
      go build -trimpath -ldflags "$LDFLAGS" -o "$STAGE/qingjian-desktop-$arch" .
  done
  lipo -create -output "$APP/Contents/MacOS/qingjian-desktop" "$STAGE"/qingjian-desktop-arm64 "$STAGE"/qingjian-desktop-amd64
  sed "s/@SHORT_VERSION@/$SHORT/g" packaging/darwin/Info.plist >"$APP/Contents/Info.plist"
  cp build/icon.icns "$APP/Contents/Resources/icon.icns"
  plutil -lint "$APP/Contents/Info.plist"
  codesign --force --deep --sign - "$APP" # ad-hoc: arm64 refuses unsigned code
  cp packaging/README.txt "$ROOT/LICENSE" "$STAGE/"
  (cd "$STAGE" && ditto -c -k --sequesterRsrc --keepParent Qingjian.app "$DIST/qingjian-desktop-macos-universal.zip" &&
    zip -q "$DIST/qingjian-desktop-macos-universal.zip" README.txt LICENSE)
  ;;
*)
  echo "package: unsupported OS $(go env GOOS)" >&2
  exit 1
  ;;
esac
ls -l "$DIST"
