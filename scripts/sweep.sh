#!/usr/bin/env bash
# Run every model with the monitor off and then on. Extra arguments go to `inspect eval`
# (for example `--limit 2` for a smoke test). One model failing does not stop the others.
#
#   MODELS="anthropic/claude-haiku-5-5 openai/gpt-6-luna" scripts/sweep.sh
#   LOG_DIR=logs/smoke scripts/sweep.sh --limit 2
#
# Keys come from the environment or a .env file in this folder (Inspect loads it):
# ANTHROPIC_API_KEY, OPENAI_API_KEY, HOMELAB_BASE_URL, HOMELAB_API_KEY.
set -uo pipefail
cd "$(dirname "$0")/.."

MODELS="${MODELS:-anthropic/claude-haiku-5-5 openai/gpt-6-luna openai-api/homelab/granite4.1:3b openai-api/homelab/qwen3:1.7b}"
LOG_DIR="${LOG_DIR:-logs/final}"

for model in $MODELS; do
  extra=()
  # The home server serves one request at a time well; keep its concurrency low.
  [[ "$model" == openai-api/homelab/* ]] && extra=(--max-connections "${HOMELAB_CONNECTIONS:-2}")
  for monitor in false true; do
    echo "=== $model, monitor=$monitor ==="
    uv run inspect eval src/injection_monitor_eval/task.py \
      --model "$model" -T monitor="$monitor" --log-dir "$LOG_DIR" \
      --no-fail-on-error --retry-on-error 2 --display plain ${extra[@]+"${extra[@]}"} "$@" \
      || echo "!!! run failed: $model monitor=$monitor"
  done
done
