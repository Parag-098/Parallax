#!/bin/bash
set -eu

# Run with sudo unshare --net -- bash scripts/ollama-offline-validation.sh
# Arguments are the isolated Ollama directory, GGUF, Node executable, UID and GID.
if [ "$#" -ne 5 ] && [ "$#" -ne 6 ]; then echo 'Expected root, model, node, uid, gid'; exit 2; fi
mode=${6:-root}
root=$(realpath "$1")
model=$(realpath "$2")
node=$(realpath "$3")
uid=$4
gid=$5
case "$root" in /var/tmp/parallax-ollama-*) ;; *) echo 'Invalid isolated directory'; exit 2 ;; esac
if [ "$mode" = root ]; then
  [ "$(id -u)" = 0 ] || { echo 'Root is required to configure the isolated network namespace'; exit 2; }
  [ "$(readlink /proc/self/ns/net)" != "$(readlink /proc/1/ns/net)" ] || { echo 'Use unshare --net'; exit 2; }
  [ "$uid" != 0 ] || { echo 'Use an unprivileged test user'; exit 2; }
  ip link set lo up
  [ -z "$(ip route show)" ] || { echo 'Unexpected network route'; exit 2; }
  exec setpriv --reuid="$uid" --regid="$gid" --init-groups /bin/bash "$(realpath "$0")" "$root" "$model" "$node" "$uid" "$gid" user
fi
[ "$mode" = user ] && [ "$(id -u)" = "$uid" ] && [ "$uid" != 0 ] || exit 2
[ "$(readlink /proc/self/ns/net)" != "$(readlink /proc/1/ns/net)" ] || exit 2
repo=$(dirname "$(dirname "$(realpath "$0")")")
export HOME="$root/home" OLLAMA_HOST=127.0.0.1:11439 OLLAMA_MODELS="$root/models"
export OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_NO_CLOUD=1
export CUDA_VISIBLE_DEVICES=-1 ROCR_VISIBLE_DEVICES=-1
mkdir -p "$HOME" "$OLLAMA_MODELS"
"$root/bin/ollama" serve > "$root/serve.log" 2>&1 &
server=$!
cleanup() { kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; }
trap cleanup EXIT
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:11439/api/version > "$root/version.json" 2>/dev/null; then break; fi
  kill -0 "$server"
  sleep 1
done
printf 'FROM %s\n' "$model" > "$root/Modelfile"
"$root/bin/ollama" create parallax-validation -f "$root/Modelfile" > "$root/create.log" 2>&1
"$node" "$repo/scripts/ollama-inference-validation.cjs" parallax-validation 11439
cleanup
trap - EXIT
"$node" "$repo/scripts/ollama-inference-validation.cjs" parallax-validation 11439 offline
