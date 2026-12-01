#!/usr/bin/env bash
# Headless Chromium needs NSS libraries that may be missing on minimal Linux/WSL installs.
# The normal fix is `sudo npx playwright install-deps chromium`. Without sudo, this script
# unpacks the two needed packages into ~/.cache/yanota/e2e-libs (used by playwright.config.ts).
set -euo pipefail
DEST="${HOME}/.cache/yanota/e2e-libs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
apt-get download libnspr4 libnss3
mkdir -p "$DEST"
for d in *.deb; do dpkg-deb -x "$d" "$DEST"; done
echo "Installed to $DEST/usr/lib/x86_64-linux-gnu"
