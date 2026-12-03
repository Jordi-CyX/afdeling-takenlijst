#!/bin/sh
# Start één Firestore-emulator (poort 8097) en draai de v4-regeltests.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FIREBASE="$ROOT/tests/node_modules/.bin/firebase"
cd "$ROOT"
"$FIREBASE" emulators:exec --config zl-tests/emu-firebase.json --only firestore --project demo-zeiklijst-v4 \
  "node zl-tests/emu-b1-herverdelen.mjs && node zl-tests/emu-sluitchecklist.mjs && node zl-tests/emu-plattegrond.mjs && node zl-tests/emu-login-lookup.mjs"
