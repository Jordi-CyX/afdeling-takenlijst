#!/bin/sh
# ZL v4.1: start één Firestore-emulator (poort 8097) en draai de v4-reeks plus de v4.1-test.
# Alle tests worden gedraaid; de runner eindigt pas daarna met een foutcode als er één faalde.
#   ZL_V41_RULES=/pad/naar/zla-regels ./zl-tests/run-emu-v41.sh   (ZLA's voorgestelde regels)
#   ZL_REPO_ROOT=/pad/naar/checkout ./zl-tests/run-emu-v41.sh      (gecombineerde stand)
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FIREBASE="$ROOT/tests/node_modules/.bin/firebase"
cd "$ROOT"
"$FIREBASE" emulators:exec --config zl-tests/emu-firebase.json --only firestore --project demo-zeiklijst-v4 \
  'fail=0; node zl-tests/emu-b1-herverdelen.mjs || fail=1; node zl-tests/emu-sluitchecklist.mjs || fail=1; node zl-tests/emu-plattegrond.mjs || fail=1; node zl-tests/emu-login-lookup.mjs || fail=1; node zl-tests/emu-v41.mjs || fail=1; exit $fail'
