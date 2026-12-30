#!/usr/bin/env bash
# Puts the Quillium website on a Debian or Ubuntu server with Caddy, which gets the HTTPS certificate itself.
# Run with: sudo bash website/setup.sh
# It stops without changing anything if another web server is already using port 80 or 443.
set -euo pipefail

domain=${DOMAIN:-quillium.dev}
here=$(cd "$(dirname "$0")" && pwd)

[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo." >&2; exit 1; }
command -v apt-get >/dev/null || { echo "This script only supports Debian and Ubuntu." >&2; exit 1; }
command -v ss >/dev/null || { echo "This script needs ss (apt-get install iproute2)." >&2; exit 1; }

others=$(ss -Hltnp '( sport = :80 or sport = :443 )' | grep -v '"caddy"' || true)
if [ -n "$others" ]; then
  echo "Something else is already using port 80 or 443, so nothing was changed:" >&2
  echo "$others" >&2
  exit 1
fi

if ! command -v caddy >/dev/null; then
  apt-get update
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt >/etc/apt/sources.list.d/caddy-stable.list
  chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

install -d -m 755 /var/www/quillium /etc/caddy
install -m 644 "$here"/site/* /var/www/quillium/

backup=$(mktemp)
touch /etc/caddy/Caddyfile
cp /etc/caddy/Caddyfile "$backup"
cat >/etc/caddy/quillium.caddy <<CADDY
$domain {
	root * /var/www/quillium
	encode gzip
	file_server
}

www.$domain {
	redir https://$domain{uri} permanent
}
CADDY
chmod 644 /etc/caddy/quillium.caddy
grep -qxF 'import quillium.caddy' /etc/caddy/Caddyfile || printf '\nimport quillium.caddy\n' >>/etc/caddy/Caddyfile

if ! caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile; then
  cp "$backup" /etc/caddy/Caddyfile
  echo "The new settings didn't check out, so your old Caddyfile is back." >&2
  exit 1
fi
systemctl enable --now caddy
systemctl reload caddy

if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then
  ufw allow 80/tcp
  ufw allow 443/tcp
fi

echo "Done. Once $domain points at this server, open https://$domain"
