#!/usr/bin/env bash
# usage: get-env.sh <env-file> <NAME>
# Prints the value of NAME from the env file (for passing to a local process without showing it).
set -euo pipefail
grep -m1 "^$2=" "$1" | cut -d= -f2-
