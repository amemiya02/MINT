#!/usr/bin/env bash
# Run the native smoke tests on Linux in a private X display, D-Bus session and
# keyring, away from the files and settings of whoever starts it.
#
# Needs MINT_APP (the built app), MINT_SMOKE_CODEX (the Codex CLI) and
# MINT_SMOKE_CODEX_BASE_URL. Writes /etc/codex/config.toml, so it is for CI machines.
set -euo pipefail
cd "$(dirname "$0")/.."

fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
# The app, driver, keyring and D-Bus-activated services share this fixture.
export HOME="$fixture/home" LC_ALL=C.UTF-8 NO_AT_BRIDGE=0
export XDG_DATA_HOME="$fixture/data" XDG_CONFIG_HOME="$fixture/config"
export XDG_RUNTIME_DIR="$fixture/runtime" XDG_CACHE_HOME="$fixture/cache"
unset GNOME_KEYRING_CONTROL GNOME_KEYRING_PID AT_SPI_BUS_ADDRESS
export CODEX_HOME="$HOME/.codex"
mkdir -m 700 "$HOME" "$CODEX_HOME" "$XDG_RUNTIME_DIR"
# Codex exec loads system settings even with --ignore-user-config. The
# loopback fixture uses the direct exec_command tool schema of gpt-5.2.
cat > "$fixture/codex-config.toml" <<EOF
openai_base_url = "$MINT_SMOKE_CODEX_BASE_URL"
chatgpt_base_url = "$MINT_SMOKE_CODEX_BASE_URL"
model = "gpt-5.2"
EOF
sudo test ! -e /etc/codex/config.toml
sudo install -D -m 644 "$fixture/codex-config.toml" /etc/codex/config.toml
trap 'sudo rm -f /etc/codex/config.toml; rm -rf "$fixture"' EXIT
export MINT_SMOKE_CREDENTIAL_POLICY="$fixture/credentials.conf"
echo '<busconfig/>' > "$MINT_SMOKE_CREDENTIAL_POLICY"
cat > "$fixture/session.conf" <<EOF
<busconfig>
  <include>/usr/share/dbus-1/session.conf</include>
  <include>$MINT_SMOKE_CREDENTIAL_POLICY</include>
</busconfig>
EOF
xvfb-run -a -s '-screen 0 1280x1024x24' \
  dbus-run-session --config-file="$fixture/session.conf" -- bash -euo pipefail -c '
  printf %s mint-smoke-fixture | timeout 15s gnome-keyring-daemon --unlock --components=secrets
  printf %s ready | timeout 15s secret-tool store --label="Smoke setup" mint-smoke setup
  test "$(timeout 15s secret-tool lookup mint-smoke setup)" = ready
  timeout 15s secret-tool clear mint-smoke setup
  gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.a11y.Bus.GetAddress
  gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled "<true>"
  # Block Codex startup discovery outside the loopback smoke endpoints.
  export HTTP_PROXY=http://127.0.0.1:1 HTTPS_PROXY=http://127.0.0.1:1
  export ALL_PROXY=http://127.0.0.1:1 NO_PROXY=127.0.0.1,localhost,::1
  export OPENAI_API_KEY=mint-smoke-fixture
  tauri-driver &
  driver_pid=$!
  cleanup() {
    kill "$driver_pid" 2>/dev/null || true
    wait "$driver_pid" 2>/dev/null || true
  }
  trap cleanup EXIT
  node --test --test-reporter=tap smoke/open-edit-save.smoke.ts
'
