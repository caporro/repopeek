#!/bin/sh
case "$*" in
  *"--crate-name repopeek_core "*|*"--crate-name repopeek_test_driver "*|*"--crate-name repopeek "*|*"--crate-name campaign "*|*"--crate-name ipc "*) RUSTC_BOOTSTRAP=1 exec "$@" -Cinstrument-coverage -Zcoverage-options=branch ;;
  *) exec "$@" ;;
esac
