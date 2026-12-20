#!/bin/sh
while ! curl --noproxy '*' --silent --fail --max-time 2 -o /dev/null http://127.0.0.1:4173/; do
  sleep 2
done
exec /usr/bin/epiphany http://127.0.0.1:4173/
