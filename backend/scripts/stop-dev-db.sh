#!/usr/bin/env bash
DIR="$(cd "$(dirname "$0")/.." && pwd)/.data/pg"
pg_ctl -D "$DIR" -m fast stop
