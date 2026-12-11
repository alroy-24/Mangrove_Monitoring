#!/bin/sh
# Pack what a server needs into two archives (run on the laptop, from the repo root, in Git Bash):
#   app.tar.gz           code as it is in the working tree (tracked + new, not git-ignored files),
#                        plus the git-ignored results the API serves (outputs/real) and the
#                        per-tile mangrove masks live tracking uses when a region starts fresh
#   backend-data.tar.gz  alerts DB, watch zones + Telegram links, tracker state, triage, evidence
#                        (stop the local backend first, so the snapshot is consistent)
# Neither contains backend/.env or the Earth Engine key: copy those separately.
# Usage: sh deploy/pack-for-server.sh <output dir>
set -eu
out="${1:?usage: sh deploy/pack-for-server.sh <output dir>}"
mkdir -p "$out"

list="$out/app-files.txt"
git ls-files --cached --others --exclude-standard > "$list"
find mangrove_loss_prediction/outputs -type f >> "$list"
find mangrove_loss_prediction/data/gmw_real -type f \( -name gmw_2020.npz -o -name india.npz \) >> "$list"
sort -u "$list" -o "$list"
tar -czf "$out/app.tar.gz" --ignore-failed-read -T "$list"

tar -czf "$out/backend-data.tar.gz" --exclude=backend/data/backups backend/data

ls -lh "$out/app.tar.gz" "$out/backend-data.tar.gz"
