#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${HOME}/.local/bin"
TARGET="${TARGET_DIR}/visualizar-r-l"
SOURCE="${ROOT_DIR}/bin/visualizar-r-l"

mkdir -p "$TARGET_DIR"

cd "$ROOT_DIR"
npm install
chmod +x "$SOURCE" "$ROOT_DIR/src/fetch-usage.mjs"
ln -sf "$SOURCE" "$TARGET"

printf 'Instalado: %s\n' "$TARGET"
printf 'Prueba: visualizar-r-l doctor\n'
