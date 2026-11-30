#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if [[ ! -x .venv/bin/python ]]; then
    if command -v python3.12 >/dev/null && python3.12 -m venv .venv; then
        :
    elif command -v python3.11 >/dev/null; then
        python3.11 -m venv .venv
    else
        printf '%s\n' 'Could not create .venv. Install Python 3.12 or 3.11 with venv support.' >&2
        exit 1
    fi
fi

.venv/bin/python -m pip install -r requirements.txt -r requirements-dev.txt
if [[ ! -e .env ]]; then
    cp .env.example .env
fi
