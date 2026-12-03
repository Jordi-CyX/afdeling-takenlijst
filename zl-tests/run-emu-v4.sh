#!/bin/sh
# Start één Firestore-emulator (poort 8097) en draai alle v4-regeltests.
# Alle tests worden gedraaid; de runner eindigt pas daarna met een foutcode als er één faalde.
#
# Los draaien (met dezelfde emulatorconfig):
#   firebase emulators:exec --config zl-tests/emu-firebase.json --only firestore --project demo-zeiklijst-v4 \
#     "node zl-tests/emu-b1-herverdelen.mjs"
#   ... emu-sluitchecklist.mjs / emu-plattegrond.mjs / emu-login-lookup.mjs
#
# Andere checkout (gecombineerde stand): ZL_REPO_ROOT=/pad/naar/repo ./zl-tests/run-emu-v4.sh
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FIREBASE="$ROOT/tests/node_modules/.bin/firebase"
cd "$ROOT"
"$FIREBASE" emulators:exec --config zl-tests/emu-firebase.json --only firestore --project demo-zeiklijst-v4 \
  'fail=0; node zl-tests/emu-b1-herverdelen.mjs || fail=1; node zl-tests/emu-sluitchecklist.mjs || fail=1; node zl-tests/emu-plattegrond.mjs || fail=1; node zl-tests/emu-login-lookup.mjs || fail=1; exit $fail'
