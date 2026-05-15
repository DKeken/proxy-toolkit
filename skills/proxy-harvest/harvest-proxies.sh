#!/bin/bash
set -euo pipefail
exec bun "$HOME/.agents/skills/proxy-harvest/harvest-proxies.ts" "$@"
