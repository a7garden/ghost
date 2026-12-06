#!/bin/sh
set -eu
umask 077
export PATH=/opt/homebrew/bin:/usr/bin:/bin

cd "$(dirname "$0")"
root="$HOME/Library/Application Support/Ghost Tailnet Web"
agents="$HOME/Library/LaunchAgents"
job=com.a7.ghost-tailnet-web
renewal=$job-renew
domain=ghost.a7garden.com
scope="gui/$(id -u)"

install -d -m 700 "$root" "$root/tailnet"
install -d "$agents"
go build -trimpath -o "$root/ghost-tailnet-web.new" .
mv "$root/ghost-tailnet-web.new" "$root/ghost-tailnet-web"
install -m 700 acme-dns.sh "$root/acme-dns"

printf 'EXEC_PATH="%s/acme-dns"\n' "$root" > "$root/acme.env"
cat > "$root/lego.yml" <<EOF
storage: "$root/acme"
accounts:
  ghost:
    acceptsTermsOfService: true
certificates:
  ghost:
    account: ghost
    challenge: ghost-dns
    domains: [$domain]
challenges:
  ghost-dns:
    dns:
      provider: exec
      envFile: "$root/acme.env"
      resolvers: ["1.1.1.1:53", "8.8.8.8:53"]
EOF
cat > "$root/renew" <<'EOF'
#!/bin/sh
set -eu
umask 077
export PATH=/opt/homebrew/bin:/usr/bin:/bin
cd "$(dirname "$0")"
cert=acme/certificates/ghost.crt
before=$(cksum < "$cert")
lego --config lego.yml
if [ "$(cksum < "$cert")" != "$before" ]; then
    launchctl kickstart -k "gui/$(id -u)/com.a7.ghost-tailnet-web"
fi
EOF
chmod 700 "$root/renew"

# Obtain a publicly trusted certificate before starting the listener for the first time.
lego --config "$root/lego.yml"

load_agent() {
    label=$1
    schedule=$2
    shift 2
    plist="$agents/$label.plist"
    jq -n --arg name "$label" --arg log "$root/$label.log" --argjson schedule "$schedule" --args '
      {Label:$name, ProgramArguments:$ARGS.positional, StandardOutPath:$log, StandardErrorPath:$log} + $schedule
    ' -- "$@" | plutil -convert xml1 -o "$plist" -
    if launchctl print "$scope/$label" >/dev/null 2>&1; then
        # The agents use stable paths; a reinstall only replaces their programs.
        if [ "$label" = "$job" ]; then
            launchctl kickstart -k "$scope/$label"
        fi
    else
        launchctl bootstrap "$scope" "$plist"
    fi
}

load_agent "$job" '{"KeepAlive":true,"ThrottleInterval":15}' \
    "$root/ghost-tailnet-web" -state "$root/tailnet" \
    -cert "$root/acme/certificates/ghost.crt" -key "$root/acme/certificates/ghost.key"
load_agent "$renewal" '{"StartCalendarInterval":{"Hour":4,"Minute":20}}' "$root/renew"
