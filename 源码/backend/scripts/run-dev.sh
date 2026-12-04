#!/bin/sh
# 本机联调：用真实 DeepSeek，其它外部服务仍 mock。密钥只从 ~/.secrets 注入，不落盘。
cd "$(dirname "$0")/.."
set -a; . ./.env.dev; set +a
export MOCK_LLM=false LLM_API_KEY="$DEEPSEEK_API_KEY" LLM_BASE_URL="$DEEPSEEK_BASE_URL"
case "$1" in
  api) exec .venv/bin/uvicorn main:app --port 8000 ;;
  worker) exec .venv/bin/python admin_cli.py worker --forever ;;
esac
