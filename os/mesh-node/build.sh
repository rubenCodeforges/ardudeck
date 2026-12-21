#!/usr/bin/env bash
# Builds the ArduDeck Mesh SD image (arm64: Pi Zero 2 W, Pi 4, Pi 5) with pi-gen in Docker.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
WORK=${WORK:-$HERE/.work}
PIGEN_REF=${PIGEN_REF:-arm64}

mkdir -p "$WORK"
if [ ! -d "$WORK/pi-gen" ]; then
  git clone --depth 1 --branch "$PIGEN_REF" https://github.com/RPi-Distro/pi-gen "$WORK/pi-gen"
fi

(cd "$REPO" && pnpm --filter @ardudeck/companion-types --filter @ardudeck/ardudeck-agent build)
rm -rf "$WORK/agent"
(cd "$REPO" && pnpm --filter @ardudeck/ardudeck-agent deploy --prod "$WORK/agent")
tar -czf "$WORK/pi-gen/ardudeck-agent.tgz" -C "$WORK" agent

rm -rf "$WORK/pi-gen/stage-mesh" "$WORK/pi-gen/files"
cp -R "$HERE/stage-mesh" "$WORK/pi-gen/stage-mesh"
cp -R "$HERE/files" "$WORK/pi-gen/files"
touch "$WORK/pi-gen/stage2/SKIP_IMAGES"

cat > "$WORK/pi-gen/config" <<CONF
IMG_NAME=ardudeck-mesh
RELEASE=${RELEASE:-trixie}
TARGET_HOSTNAME=ardudeck-node
FIRST_USER_NAME=ardudeck
FIRST_USER_PASS=$(openssl rand -hex 16)
DISABLE_FIRST_BOOT_USER_RENAME=1
ENABLE_SSH=0
LOCALE_DEFAULT=en_US.UTF-8
STAGE_LIST="stage0 stage1 stage2 stage-mesh"
CONF

cd "$WORK/pi-gen"
./build-docker.sh
ls -1 deploy/
