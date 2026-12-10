#!/usr/bin/env bash
# Print the CHANGELOG.md section for a version tag (e.g. v0.1.2), without its heading.
# Exits non-zero when the section is missing or empty, so a release can't ship without notes.
set -euo pipefail
tag="${1:?usage: changelog-section.sh vX.Y.Z}"
file="${2:-CHANGELOG.md}"
out="$(awk -v tag="$tag" '
  /^## \[/ { if (on) exit; if (index($0, "## [" tag "]") == 1) { on = 1; next } }
  /^\[[^]]+\]: / { if (on) exit }
  on { print }
' "$file" | sed -e '/./,$!d')"
if [[ -z "${out//[[:space:]]/}" ]]; then
  echo "CHANGELOG.md has no notes for $tag" >&2
  exit 1
fi
printf '%s\n' "$out"
