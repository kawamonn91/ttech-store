#!/usr/bin/env bash
# usage: web-ctl.sh stop|start
set -euo pipefail
pm2 "$1" ttech-store-web
