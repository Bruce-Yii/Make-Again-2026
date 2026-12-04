"""模型网关:OpenAI 兼容的 LLM 客户端,默认指向 deepseek-v4-pro。

无 API key 时自动进入 mock 模式,返回确定性占位回复,保证链路可跑通。
"""
from __future__ import annotations

import os
import sqlite3
import threading
from contextlib import closing
import time
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import text

from config import get_settings
from gateway.schemas import parse_json

_TZ = ZoneInfo("Asia/Shanghai")


class LLMError(Exception):
    """LLM 调用失败。"""


# 共享 httpx 连接池(线程安全):多用户并发时复用与 LLM 网关的连接,避免每请求重开 TLS。
# max_connections 兜底并发上限,防止小服务器(2 核 4G)瞬时打开过多 socket。
_shared_client: httpx.Client | None = None
_shared_client_lock = threading.Lock()


def _get_shared_client() -> httpx.Client:
    global _shared_client
    if _shared_client is None:
        with _shared_client_lock:
            if _shared_client is None:
                _shared_client = httpx.Client(
                    timeout=get_settings().llm_timeout,
                    limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
                )
    return _shared_client


class LLMClient:
    def __init__(self, settings=None):
        self.settings = settings or get_settings()
        self._client = _get_shared_client()

    @property
    def mock(self) -> bool:
        if self.settings.environment == "production" and self.settings.mock_llm: raise RuntimeError("Production forbids mock gateway")
        if not self.settings.mock_llm and not self.settings.llm_api_key: raise RuntimeError("Gateway configuration missing")
        return self.settings.mock_llm

    def chat(self, messages: list[dict], temperature: float = 0.7,
             max_tokens: int | None = None, model: str | None = None,
             tools: list[dict] | None = None) -> dict:
        """返回 {"content": str, "usage": {prompt_tokens, completion_tokens}, "tool_calls": [...]}。

        model 为空时用冷路径模型(llm_model);热路径可传 settings.llm_fast_model。
        传入 tools 时启用 function calling,响应里的 tool_calls 原样透出;mock 下为空列表。
        """
        if self.mock:
            return {
                "content": self._mock_reply(messages),
                "usage": {"prompt_tokens": 0, "completion_tokens": 0},
                "tool_calls": [],
            }

        s = self.settings
        day = _today()  # 判断和记账用同一天,跨午夜的调用不会挤占次日额度
        free = self._use_free(day)
        url = (s.free_llm_base_url if free else s.llm_base_url).rstrip("/") + "/chat/completions"
        headers = {
            "Authorization": f"Bearer {s.free_llm_api_key if free else s.llm_api_key}",
            "Content-Type": "application/json",
        }
        payload: dict[str, Any] = {
            "model": s.free_llm_model if free else (model or s.llm_model),
            "messages": messages,
            "temperature": temperature,
        }
        # 热路径关闭思考：智谱 GLM-4.5+ 和 deepseek-flash 默认先思考，max_tokens 小时 content 会被截成空串
        if free or (model and model == s.llm_fast_model):
            payload["thinking"] = {"type": "disabled"}
        if max_tokens:
            payload["max_tokens"] = max_tokens
        if tools:
            payload["tools"] = tools

        resp = self._post_with_retry(url, headers, payload)
        data = resp.json()
        message = (data["choices"][0].get("message") or {}) if data.get("choices") else {}
        content = (message.get("content") or "").strip()  # 智谱回复常带开头换行
        tool_calls = message.get("tool_calls") or []
        usage = data.get("usage") or {}
        if not free:
            _add_paid_tokens(day, int(usage.get("total_tokens") or 0))
        return {"content": content, "usage": usage, "tool_calls": tool_calls}

    def _use_free(self, day: str) -> bool:
        """当前用户打开了「免费模型」，或付费模型当天的全站用量已到上限，就改走免费模型。

        上限是预算线：只在发请求前判断，正在进行的请求会让当天略超一点(每次至多几千 token)。
        """
        s = self.settings
        if not free_model_available(s):
            return False
        from memory.scope import current_db
        db = current_db.get()  # 请求和后台任务都在会话上标了当前用户
        user_id = db.info.get("user_id") if db is not None else None
        if user_id and db.execute(text("SELECT free_model FROM user_states WHERE user_id=:u"), {"u": user_id}).scalar():
            return True
        return s.paid_llm_daily_tokens > 0 and paid_tokens(day) >= s.paid_llm_daily_tokens

    def chat_json(self, messages: list[dict], temperature: float = 0.2,
                  max_tokens: int | None = None, model: str | None = None) -> tuple[Any | None, dict]:
        """要求模型返回 JSON 并解析;失败时 parsed 为 None,附带原始文本。"""
        result = self.chat(messages, temperature=temperature, max_tokens=max_tokens, model=model)
        parsed, raw = parse_json(result["content"])
        return parsed, {"usage": result["usage"], "raw": raw}

    def _post_with_retry(self, url: str, headers: dict, payload: dict,
                         retries: int = 3, backoff: float = 2.0) -> httpx.Response:
        """带重试的 POST:抗瞬时断连/限流/5xx,避免一次抖动打断长链路(如评估)。"""
        last: Exception | None = None
        for attempt in range(retries):
            try:
                resp = self._client.post(url, headers=headers, json=payload)
            except httpx.HTTPError as e:
                last = e
            else:
                if resp.status_code == 200:
                    return resp
                last = LLMError(f"LLM 返回 {resp.status_code}: {resp.text[:300]}")
            if attempt < retries - 1:
                time.sleep(backoff * (attempt + 1))
        raise LLMError(f"LLM 调用失败(重试 {retries} 次): {last}") from last

    def _mock_reply(self, messages: list[dict]) -> str:
        last_user = next((m["content"] for m in reversed(messages) if m["role"] == "user"), "")
        return "（mock）我在这里,愿意听你慢慢说。你可以告诉我现在最难受的是什么。"


def free_model_available(settings=None) -> bool:
    return bool((settings or get_settings()).free_llm_api_key)


def _today() -> str:
    return datetime.now(_TZ).date().isoformat()


def _usage_db() -> sqlite3.Connection:
    """付费用量单独存一个 SQLite 文件：立即提交，不随业务回滚，也不和主库抢写锁。

    api 和 worker 容器共用数据卷，所以放在主库同目录。
    """
    url = get_settings().database_url
    folder = os.path.dirname(url.replace("sqlite:///", "", 1)) if url.startswith("sqlite:///") else ""
    conn = sqlite3.connect(os.path.join(folder or "data", "llm_usage.sqlite3"), timeout=5)
    conn.execute("CREATE TABLE IF NOT EXISTS daily (day TEXT PRIMARY KEY, tokens INTEGER NOT NULL)")
    return conn


def paid_tokens(day: str) -> int:
    with closing(_usage_db()) as conn:
        row = conn.execute("SELECT tokens FROM daily WHERE day=?", (day,)).fetchone()
    return row[0] if row else 0


def _add_paid_tokens(day: str, n: int) -> None:
    if n <= 0:
        return
    with closing(_usage_db()) as conn, conn:
        conn.execute("INSERT INTO daily (day, tokens) VALUES (?, ?) "
                     "ON CONFLICT(day) DO UPDATE SET tokens = tokens + excluded.tokens", (day, n))
