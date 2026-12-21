#!/bin/sh
set -eu
cd "$(dirname "$0")"
cat imports.js core.js report.js immersion.js cursor.js plugin.js > main.js
if [ "$#" -gt 0 ]; then
  dest="$1/.obsidian/plugins/xijian"
  mkdir -p "$dest"
  cp manifest.json main.js styles.css "$dest/"
fi
