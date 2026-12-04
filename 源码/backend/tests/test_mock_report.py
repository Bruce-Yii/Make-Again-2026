from agent.interview import _build_report_parsed, _valid_report
from gateway.client import LLMClient


def test_mock_gateway_produces_displayable_report():
    # 本机模拟模式下报告信必须能生成,否则全流程冒烟卡在报告这一步。
    parsed = _build_report_parsed(LLMClient(), "pet", [{"role": "user", "content": "它叫豆豆"}], "豆豆")
    assert _valid_report(parsed)
    assert "豆豆" in parsed["title"]
