#!/bin/sh
# Checks the device gate (worker/device.js) against a running `wrangler dev` (the "companior" entry in
# .claude/launch.json, after `astro build`): sh worker/device.check.sh [http://localhost:8788]
B=${1:-http://localhost:8788}; bad=0
is() { got=$(curl -s -o /dev/null -w '%{http_code}' "$@"); [ "$got" = "$want" ] || { echo "FAIL want $want got $got: $*"; bad=1; }; }
want=200; for p in / /icon.svg /mac-version.json /api/device; do is "$B$p"; done
want=403; for p in /app/ /app /Companior-mac.zip /untitledboard/ /%61pp/ //app/ /APP/ /companior/app/ /companior/Companior-mac.zip; do is "$B$p"; done
want=200; is -A 'Companior/3 CFNetwork/1568 Darwin/24' "$B/Companior-mac.zip" # the Mac app updating itself
want=403; is -A 'Companior/3 CFNetwork/1568 Darwin/24' "$B/app/"
want=403; is -H 'cookie: dev=00000000000000000000000000000000' "$B/app/" # an id nobody approved
want=405; is -X POST -d '{"name":"x"}' "$B/api/device" # not JSON: what another site's form could send
want=403; is -X POST -H 'content-type: application/json' -d '{"name":"x","admin":"wrong"}' "$B/api/device"
want=404; is "$B/api/device/approve?id=00000000000000000000000000000000&t=x"
[ $bad = 0 ] && echo "device gate ok"; exit $bad
