#!/bin/sh
# Runs the container's command as the `node` user. A host may mount the volume owned by root, so a DATA_DIR
# that belongs to another user is given to `node` first. DATA_DIR is never created here: with no volume the
# server stops and says so.
set -eu

# Started with --user: there is nothing this script may change.
if [ "$(id -u)" != 0 ]; then
  exec "$@"
fi

data=${DATA_DIR:-/data}
case $data in
  /*)
    if [ -d "$data" ]; then
      folder=$(realpath "$data")
      case $folder in
        # Never the whole disk, and never the CMS's own code.
        / | /app) ;;
        *)
          if [ "$(stat -c %u "$folder")" != "$(id -u node)" ]; then
            # -h: a link in the volume is changed itself, never what it points to.
            chown -hR node:node "$folder"
          fi
          ;;
      esac
    fi
    ;;
esac

export HOME=/home/node
# The server keeps three abilities: to start the site's code as the user `site`, and to stop it.
exec setpriv --reuid=node --regid=node --init-groups \
  --inh-caps=+setuid,+setgid,+kill --ambient-caps=+setuid,+setgid,+kill -- "$@"
