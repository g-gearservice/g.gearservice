#!/bin/sh
# Builds mac/build/Companior.app (Apple silicon + Intel) from Companior.swift and zips it to
# public/companior/Companior-mac.zip, which the landing page links to. Needs Xcode's command line tools.
# Bump CFBundleVersion in Info.plist for every release: running apps compare theirs with mac-version.json (written
# here) and update themselves (Companior.swift `update`).
# SIGN="Developer ID Application: …" mac/build.sh signs it for Gatekeeper (then notarize the zip); without it the
# app is signed ad hoc and a teammate has to allow it once in System Settings > Privacy & Security.
set -e
cd "$(dirname "$0")"
app=build/Companior.app
rm -rf build
mkdir -p $app/Contents/MacOS $app/Contents/Resources build/icon.iconset
for arch in arm64 x86_64; do swiftc -O -swift-version 5 -parse-as-library -target $arch-apple-macos14 Companior.swift -o build/$arch; done
build/$(uname -m) --check
lipo -create build/arm64 build/x86_64 -output $app/Contents/MacOS/Companior
for s in 16 32 128 256 512; do
  sips -z $s $s icon.png --out build/icon.iconset/icon_${s}x$s.png
  sips -z $((s * 2)) $((s * 2)) icon.png --out build/icon.iconset/icon_${s}x$s@2x.png
done > /dev/null
iconutil -c icns build/icon.iconset -o $app/Contents/Resources/AppIcon.icns
cp Info.plist $app/Contents/
cp mark.svg $app/Contents/Resources/
codesign --force --options runtime --sign "${SIGN:--}" $app
ditto -c -k --keepParent $app ../public/companior/Companior-mac.zip
printf '{"v":%s}\n' "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' Info.plist)" > ../public/companior/mac-version.json
echo "built $app and public/companior/Companior-mac.zip"
