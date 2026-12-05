#!/bin/sh
# Stands in for agy: reads the stdin message, prints a recorded stream (first argument names
# the fixture), ignores the other flags.
cat >/dev/null
cat "$(dirname "$0")/$AGY_FIXTURE"
