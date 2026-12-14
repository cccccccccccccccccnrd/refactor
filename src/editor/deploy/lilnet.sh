#!/usr/bin/env bash
# Deploy the current working copy to lilnet, the stand-in for the Raspberry Pi print box.
# The app runs in Docker there (host network, port 8040); the zine lives in /srv/refactor/data and is kept.
#   deploy/lilnet.sh            ship the code, rebuild, restart
#   deploy/lilnet.sh --data     also overwrite lilnet's zine and uploads with the local ones
set -euo pipefail
cd "$(dirname "$0")/.."
HOST=${HOST:-lilnet}
# lilnet's /root/.docker is a dangling link, so Docker gets its own config dir
DOCKER="export DOCKER_CONFIG=/srv/refactor/.docker; mkdir -p \$DOCKER_CONFIG;"

ssh "$HOST" 'mkdir -p /srv/refactor/app /srv/refactor/data'
rsync -az --delete --exclude node_modules --exclude data --exclude .git ./ "$HOST:/srv/refactor/app/"
ssh "$HOST" "$DOCKER cd /srv/refactor/app && docker build -q -t refactor . >/dev/null"
[[ "${1:-}" == --data ]] && ssh "$HOST" "$DOCKER docker stop refactor >/dev/null 2>&1 || true" \
  && rsync -az data/zines data/uploads "$HOST:/srv/refactor/data/"
ssh "$HOST" "$DOCKER docker rm -f refactor >/dev/null 2>&1 || true
  docker run -d --name refactor --restart unless-stopped --network host \
    -e PORT=8040 -e HOST=0.0.0.0 \${PRINTER:+-e PRINTER=\$PRINTER} \
    \$( [ -f /srv/refactor/refactor.env ] && echo --env-file /srv/refactor/refactor.env ) \
    -v /srv/refactor/data:/data refactor >/dev/null
  sleep 2; docker logs --tail 6 refactor"
echo "→ http://$HOST:8040"
