#!/bin/sh
# start.sh <name> <data volume> <folder with key> [more docker run options]: one server on the throwaway SSH remote.
set -eu
name=$1; volume=$2; keys=$3; shift 3
hosts=$(docker exec ananke-spike-remote cat /etc/ssh/ssh_host_ed25519_key.pub | cut -d' ' -f1,2)
docker run -d --name "$name" --network ananke-spike-net -v "$volume:/app/data" \
  -e CMS_PUBLIC_URL=http://cms.localhost:4400 -e PREVIEW_PUBLIC_URL=http://preview.localhost:4400 \
  -e SITE_REPO=ssh://node@ananke-spike-remote/remote/site.git \
  -e GIT_SSH_KEY="$(cat "$keys/key")" -e GIT_KNOWN_HOSTS="ananke-spike-remote $hosts" "$@" ${IMAGE:-ananke-spike-site} ${COMMAND:-}
