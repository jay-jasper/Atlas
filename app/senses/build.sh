#!/bin/zsh
# 编译 atlas-senses，放进 target/release。
set -e
cd "${0:A:h}"
mkdir -p target/release
swiftc -O -swift-version 5 -target $(uname -m)-apple-macos14.0 -module-name Senses -o target/release/atlas-senses ../../tools/shared/native/{Tool,Process,Registry,Apps,Screen,Images,Freeze,Access,Menus,Devices,SystemKeys,Windows}.swift ../../tools/shared/Meeting.swift ../../tools/shared/sound/{Audio,Mic}.swift ../../tools/shared/speech/{Listen,Translate,Voice}.swift ../../tools/shared/switches/Switches.swift ../../tools/shared/film/{Camera,Keys,Movie}.swift ../../tools/shared/scroll/{Join,Auto}.swift ../../tools/shared/capture/Marks.swift links/Rules.swift *.swift
# 接链接的小应用里的程序，点链接时系统打开它，所以单独编，越小越快
swiftc -Osize -swift-version 5 -target $(uname -m)-apple-macos14.0 -module-name Links -o target/release/atlas-links links/*.swift
for one in atlas-senses atlas-links; do
  strip -x target/release/$one
  codesign -f -s - target/release/$one 2> /dev/null
done
