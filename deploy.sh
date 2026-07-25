#!/usr/bin/env bash
# One-shot deploy for the VRChat World Organizer on an Ubuntu Docker host
# (e.g. an Oracle Cloud Always Free VM). Run it from the project directory:
#
#   cp .env.example .env   # then edit SITE_ADDRESS + VRCHAT_USER_AGENT
#   ./deploy.sh
#
# Idempotent: safe to re-run to update (it rebuilds and restarts the containers).
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  echo "ERROR: .env is missing. Run: cp .env.example .env  then edit it." >&2
  exit 1
fi

# Open the host firewall for HTTP/HTTPS (OCI Ubuntu images block these by default).
if command -v iptables >/dev/null 2>&1; then
  if ! sudo iptables -C INPUT -m state --state NEW -p tcp -m multiport --dports 80,443 -j ACCEPT 2>/dev/null; then
    echo "Opening ports 80 and 443 in the host firewall..."
    sudo iptables -I INPUT 6 -m state --state NEW -p tcp -m multiport --dports 80,443 -j ACCEPT
    command -v netfilter-persistent >/dev/null 2>&1 && sudo netfilter-persistent save || true
  fi
fi

# Install Docker (with the compose plugin) if it isn't here yet.
if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker..."
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

# Build the image and start the app + Caddy (HTTPS). sudo so it works even before
# this shell picks up the new docker group membership.
echo "Building and starting containers..."
sudo docker compose up -d --build

echo
echo "Done. Status: sudo docker compose ps"
echo "Logs:         sudo docker compose logs -f"
