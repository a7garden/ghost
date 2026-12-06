#!/bin/sh
set -eu

export PATH=/opt/homebrew/bin:/usr/bin:/bin
export CLOUDFLARE_ACCOUNT_ID=7b0997efedebe08ac375388d849878c0
zone=a7garden.com
record=_acme-challenge.ghost.a7garden.com
comment='Ghost Tailnet Web ACME'

if [ "$#" -ne 3 ] || [ "${2%.}" != "$record" ]; then
    echo 'Refusing a DNS challenge outside the Ghost Tailnet Web record' >&2
    exit 2
fi
case "$3" in
    ''|*[!a-zA-Z0-9_-]*) echo 'Invalid DNS challenge value' >&2; exit 2 ;;
esac

case "$1" in
    present)
        body=$(jq -cn --arg name "$record" --arg content "$3" --arg comment "$comment" \
            '{name:$name, type:"TXT", content:$content, comment:$comment, ttl:60}')
        cf dns records create --zone "$zone" --body "$body" >/dev/null
        ;;
    cleanup)
        records=$(cf dns records list --zone "$zone" --type TXT --name "$record" --comment "$comment")
        ids=$(printf '%s\n' "$records" | jq -r --arg value "$3" \
            '(if type == "array" then . else .result end)[] | select((.content | gsub("^\"|\"$"; "")) == $value) | .id')
        for id in $ids; do
            cf dns records delete "$id" --zone "$zone" --force >/dev/null
        done
        ;;
    *) exit 2 ;;
esac
