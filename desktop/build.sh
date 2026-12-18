set -eu
cd "$(dirname "$0")"
node --check ../server.mjs
node --check ../public/app.js
node --check ../public/board.js
node --check ../public/overlay.js
node --test ../test/clips.test.mjs ../test/sound-global.test.mjs ../test/effects.test.mjs ../test/media-cleanup.test.mjs
node assemble-desktop.mjs
