#!/usr/bin/env bash
# Move live-tracking state between this machine and the scheduled GitHub Actions tracker
# (.github/workflows/live-tracker.yml, DEPLOY.md §6).
#
# The state lives as encrypted assets of this repository's "tracker-state" release. It holds the
# alerts, field reviews, watch zones with their Telegram chat IDs and link tokens, the detector
# state and the triage, so it is never uploaded unencrypted (the repository is public).
#
#   bash deploy/cloud-state.sh pull        newest state -> backend/data (keeps a copy of the old one)
#   bash deploy/cloud-state.sh push        backend/data -> a new newest state
#   bash deploy/cloud-state.sh push-risk   the model-risk files the Telegram messages quote (once,
#                                          and again after re-running historical.run)
#   bash deploy/cloud-state.sh pull-risk   (the workflow) fetch them if they were uploaded
#
# On a laptop, `pull` refuses while the backend is running (stop start.bat's windows first), and
# `push` refuses while a tracker run is in progress or when the cloud state changed since your
# last pull (pull again, redo your change, push). FORCE=1 skips both checks.
#
# Needs gh (logged in, or GH_TOKEN), openssl and tar, and the passphrase in STATE_KEY or in
# secrets/state-key.txt: the same value as the repository secret STATE_KEY.
set -euo pipefail

TAG=tracker-state
KEEP=8                       # newest state assets kept (two days of 6-hourly runs)
WORKFLOW=live-tracker.yml
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$ROOT/backend/data"
MARK="$DATA/.cloud-state"    # name of the state this copy was last pulled from or pushed as
ON_ACTIONS="${GITHUB_ACTIONS:-}"

die() { echo "cloud-state: $*" >&2; exit 1; }

if [ -z "${STATE_KEY:-}" ]; then
    [ -f "$ROOT/secrets/state-key.txt" ] || die "set STATE_KEY or create secrets/state-key.txt"
    STATE_KEY="$(tr -d '\r\n' < "$ROOT/secrets/state-key.txt")"
fi
export STATE_KEY
REPO_ARGS=()
[ -n "${GITHUB_REPOSITORY:-}" ] && REPO_ARGS=(--repo "$GITHUB_REPOSITORY")
cd "$ROOT"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

encrypt() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -salt -pass env:STATE_KEY -in "$1" -out "$2"; }
decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass env:STATE_KEY -in "$1" -out "$2" \
                || die "could not decrypt $(basename "$1"): wrong STATE_KEY?"; }

assets() { gh release view "$TAG" "${REPO_ARGS[@]}" --json assets --jq '.assets[].name' 2>/dev/null || true; }
newest_state() { local all; all="$(assets)"; printf '%s\n' "$all" | grep -E '^state-[0-9TZ]+\.tar\.gz\.enc$' | sort | tail -n 1 || true; }

ensure_release() {
    gh release view "$TAG" "${REPO_ARGS[@]}" >/dev/null 2>&1 && return
    gh release create "$TAG" "${REPO_ARGS[@]}" --prerelease --latest=false \
        --title "Live tracker state (encrypted, automated)" \
        --notes "Encrypted state of the scheduled live tracker (.github/workflows/$WORKFLOW). Not a software release; see DEPLOY.md §6."
}

backend_running() { curl -s -m 2 -o /dev/null http://localhost:8002/api/health; }

pull() {
    local name
    name="$(newest_state)"
    [ -n "$name" ] || die "no saved state on the '$TAG' release yet (push one first)"
    if [ -z "$ON_ACTIONS" ] && backend_running && [ "${FORCE:-}" != 1 ]; then
        die "the backend on port 8002 is running: close its window first"
    fi
    gh release download "$TAG" "${REPO_ARGS[@]}" -p "$name" -D "$TMP"
    decrypt "$TMP/$name" "$TMP/state.tar.gz"
    mkdir -p "$TMP/new"
    tar -xzf "$TMP/state.tar.gz" -C "$TMP/new"
    [ -f "$TMP/new/live_alerts.db" ] || die "$name has no live_alerts.db"

    mkdir -p "$DATA"
    if [ -f "$DATA/live_alerts.db" ]; then        # keep the copy being replaced (one generation)
        rm -rf "$DATA/backups/before-pull"
        mkdir -p "$DATA/backups/before-pull"
        for f in live_alerts.db live_state triage.json evidence; do
            if [ -e "$DATA/$f" ]; then mv "$DATA/$f" "$DATA/backups/before-pull/"; fi
        done
    fi
    rm -f "$DATA/.restored"
    (cd "$TMP/new" && tar -cf - .) | (cd "$DATA" && tar -xf -)
    echo "$name" > "$MARK"
    echo "Pulled $name into backend/data"
    [ -n "$ON_ACTIONS" ] || echo "(the previous copy is in backend/data/backups/before-pull)"
}

push() {
    [ -f "$DATA/live_alerts.db" ] || die "backend/data/live_alerts.db is missing"
    if [ -z "$ON_ACTIONS" ] && [ "${FORCE:-}" != 1 ]; then
        if backend_running; then die "the backend on port 8002 is running: close its window first"; fi
        local busy
        busy="$(gh run list "${REPO_ARGS[@]}" --workflow "$WORKFLOW" --limit 5 --json status \
                --jq '[.[] | select(.status != "completed")] | length' 2>/dev/null || echo 0)"
        [ "$busy" = 0 ] || die "a tracker run is in progress on GitHub: wait for it to finish, then pull and push"
        local newest last
        newest="$(newest_state)"
        last="$(cat "$MARK" 2>/dev/null || true)"
        if [ -n "$newest" ] && [ "$newest" != "$last" ]; then
            die "the cloud state changed since your last pull ($newest): pull, redo your change, then push"
        fi
    fi
    local name
    name="state-$(date -u +%Y%m%dT%H%M%SZ).tar.gz.enc"
    tar -C "$DATA" --exclude=./backups --exclude=./.restored --exclude=./.cloud-state --exclude='*.tmp' \
        -czf "$TMP/state.tar.gz" .
    encrypt "$TMP/state.tar.gz" "$TMP/$name"
    ensure_release
    gh release upload "$TAG" "${REPO_ARGS[@]}" "$TMP/$name"
    echo "$name" > "$MARK"
    echo "Pushed $name ($(du -h "$TMP/$name" | cut -f1))"
    # drop older states, keeping the newest $KEEP
    local all old
    all="$(assets)"
    for old in $(printf '%s\n' "$all" | grep -E '^state-[0-9TZ]+\.tar\.gz\.enc$' | sort -r | tail -n +$((KEEP + 1)) || true); do
        if gh release delete-asset "$TAG" "$old" "${REPO_ARGS[@]}" --yes >/dev/null; then echo "Removed old $old"; fi
    done
}

RISK=model-risk.tar.gz.enc
push_risk() {
    local real=mangrove_loss_prediction/outputs/real
    [ -f "$real/index.json" ] || die "$real is missing: run python -m historical.run first"
    (find "$real" -maxdepth 1 -name index.json; find "$real/belts" -name summary.json
     find "$real/tiles" \( -name px_idx.npy -o -name px_risk.npy \)) | sort > "$TMP/list"
    tar -czf "$TMP/risk.tar.gz" -T "$TMP/list"
    encrypt "$TMP/risk.tar.gz" "$TMP/$RISK"
    ensure_release
    gh release upload "$TAG" "${REPO_ARGS[@]}" "$TMP/$RISK" --clobber
    echo "Pushed $RISK: $(wc -l < "$TMP/list") files, $(du -h "$TMP/$RISK" | cut -f1)"
}

pull_risk() {
    local all
    all="$(assets)"
    if ! printf '%s\n' "$all" | grep -qx "$RISK"; then
        echo "No $RISK on the release: Telegram messages will leave out the model-risk line"
        return
    fi
    gh release download "$TAG" "${REPO_ARGS[@]}" -p "$RISK" -D "$TMP"
    decrypt "$TMP/$RISK" "$TMP/risk.tar.gz"
    tar -xzf "$TMP/risk.tar.gz"
    echo "Pulled the model-risk files"
}

case "${1:-}" in
    pull) pull ;;
    push) push ;;
    push-risk) push_risk ;;
    pull-risk) pull_risk ;;
    *) die "usage: bash deploy/cloud-state.sh pull | push | push-risk | pull-risk" ;;
esac
