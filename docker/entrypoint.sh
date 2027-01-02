#!/bin/sh
# Runs the container's command as the `node` user, with the three abilities it needs to run the site's code as the
# user `site`: to change its user and group, and to stop a process of another user. A host may mount the volume
# owned by root, so a DATA_DIR that belongs to another user is given to `node` first. DATA_DIR is never created
# here: with no volume the server stops and says so.
set -eu

# Started with --user: there is nothing this script may change.
if [ "$(id -u)" != 0 ]; then
  exec "$@"
fi

data=${DATA_DIR:-/data}
volume=
case $data in
  /*)
    if [ -d "$data" ]; then
      folder=$(realpath "$data")
      case $folder in
        # Never the whole disk, the CMS's own code, or the site's folder and its packages.
        / | /cms | /cms/* | /app | /app/node_modules | /app/node_modules/*) ;;
        *)
          volume=$folder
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
# The clone must be readable by `site`. What it must not read, the server closes by itself.
umask 022

as_node="--reuid=node --regid=node --init-groups"
abilities=+setuid,+setgid,+kill
keep="--inh-caps=$abilities --ambient-caps=$abilities"
# Only with a second user that is neither root nor `node`: without one the server has no use for the abilities.
uid=$(id -u "${CMS_SITE_USER:-}" 2>/dev/null) || uid=0
[ -n "${CMS_SITE_USER:-}" ] && [ "$uid" != 0 ] && [ "$uid" != "$(id -u node)" ] && two_users=yes || two_users=no
# Nothing the server starts can ever get another ability. Without the right to say so, the start goes on only when
# the host already allows no more than these three.
if [ $two_users = yes ] && setpriv $as_node $keep --bounding-set=-all,$abilities -- true 2>/dev/null; then
  exec setpriv $as_node $keep --bounding-set=-all,$abilities -- "$@"
fi
if [ $two_users = yes ] && grep -q '^CapBnd:[[:space:]]*0*e0$' /proc/self/status && setpriv $as_node $keep -- true 2>/dev/null; then
  exec setpriv $as_node $keep -- "$@"
fi
# No second user, or a host that gives fewer abilities: the server runs the site's code as its own user, and says so in the log. It could
# not delete what an earlier start left as `site`.
if [ -n "$volume" ]; then
  find "$volume" \( -user site -o -group site \) -exec chown -h node:node {} + || true
fi
exec setpriv $as_node -- "$@"
