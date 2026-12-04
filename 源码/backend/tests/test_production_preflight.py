from config import Settings
import config
import preflight
import pytest


def test_production_preflight_requires_only_runtime_credentials_and_https(monkeypatch):
    required = {
        "llm_api_key": "test-llm",
        "wechat_appid": "test-app",
        "wechat_secret": "test-wechat",
        "maas_api_key": "test-maas",
        "cos_secret_id": "test-id",
        "cos_secret_key": "test-cos",
        "cos_bucket": "test-bucket",
        "public_base_url": "https://makeagain.edsionc.top",
        "free_llm_api_key": "test-free",
    }
    settings = Settings(
        _env_file=None,
        environment="production",
        database_url="sqlite:////data/app.db",
        storage_backend="cos",
        asr_provider="maas",
        storage_local_dir="/data/uploads",
        cors_origins="",
        media_signing_key="",
        mock_llm=False,
        mock_wechat=False,
        mock_speech=False,
        mock_vision=False,
        mock_storage=False,
        **required,
    )
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    monkeypatch.setattr(preflight, "get_settings", lambda: settings)
    monkeypatch.setattr(preflight.shutil, "which", lambda _: "/usr/bin/ffmpeg")
    assert preflight.check()["ok"]

    for field in required:
        with monkeypatch.context() as patch:
            patch.setattr(settings, field, "")
            assert not preflight.check()["ok"], field
    with monkeypatch.context() as patch:
        patch.setattr(settings, "database_url", "sqlite:///./data/app.db")
        assert not preflight.check()["ok"]


@pytest.fixture
def local_production(monkeypatch):
    settings = Settings(
        _env_file=None,
        environment="production",
        database_url="sqlite:////data/app.db",
        storage_backend="local",
        storage_local_dir="/data/uploads",
        asr_provider="deepseek",
        llm_api_key="test-llm",
        asr_api_key="test-asr",
        free_llm_api_key="test-free",
        wechat_appid="test-app",
        wechat_secret="test-wechat",
        public_base_url="https://makeagain.edsionc.top",
        media_signing_key="a" * 32,
        maas_api_key="",
        cos_secret_id="",
        cos_secret_key="",
        cos_bucket="",
        vision_secret_id="",
        vision_secret_key="",
        mock_llm=False,
        mock_wechat=False,
        mock_speech=False,
        mock_vision=False,
        mock_storage=False,
    )
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    monkeypatch.setattr(preflight, "get_settings", lambda: settings)
    monkeypatch.setattr(preflight.shutil, "which", lambda _: "/usr/bin/ffmpeg")
    return settings


def test_preflight_accepts_deepseek_and_local_without_tencent_credentials(local_production):
    assert preflight.check()["ok"]


@pytest.mark.parametrize(("field", "value", "expected_error"), [
    ("media_signing_key", "", "MEDIA_SIGNING_KEY"),
    ("media_signing_key", "a" * 31, "MEDIA_SIGNING_KEY"),
    ("public_base_url", "http://makeagain.edsionc.top", "HTTPS PUBLIC_BASE_URL"),
    ("public_base_url", "https://", "HTTPS PUBLIC_BASE_URL"),
    ("asr_api_key", "", "ASR_API_KEY"),
    ("free_llm_api_key", "", "FREE_LLM_API_KEY"),
    ("asr_provider", "maas", "MAAS_API_KEY"),
    ("tts_enabled", True, "MAAS_API_KEY"),
    ("storage_backend", "cos", "COS_SECRET_ID"),
    ("mock_storage", True, "Production forbids mock gateways"),
])
def test_preflight_rejects_missing_credentials_for_enabled_services(
    local_production, monkeypatch, field, value, expected_error,
):
    monkeypatch.setattr(local_production, field, value)
    report = preflight.check()
    assert not report["ok"]
    assert any(expected_error in error for error in report["errors"])


def test_compose_shares_named_data_volume_and_preflights_unoverridden_env():
    from pathlib import Path

    import yaml

    root = Path(__file__).resolve().parents[1]
    compose = yaml.safe_load((root / "deploy/docker-compose.yml").read_text())
    services = compose["services"]
    expected = {"ENVIRONMENT": "production", "DATABASE_URL": "sqlite:////data/app.db"}
    for name in ("api", "worker"):
        assert services[name]["environment"] == expected
        assert services[name]["volumes"] == ["makeagain-data:/data"]
        assert services[name]["env_file"] == ".env.production"
    assert "makeagain-data" in compose["volumes"]
    guard = services["env-check"]
    assert guard["env_file"] == ".env.production"
    assert "environment" not in guard
    assert guard["command"] == ["sh", "-c", "python preflight.py --compose-env && python preflight.py"]
    assert services["api"]["depends_on"]["env-check"]["condition"] == "service_completed_successfully"
    assert services["worker"]["depends_on"]["api"]["condition"] == "service_healthy"


def test_compose_preflight_rejects_conflicting_mode_and_database_path(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("DATABASE_URL", "sqlite:////data/app.db")
    assert preflight.check_compose_env() == {"ok": True, "errors": []}
    for name, invalid in (("ENVIRONMENT", "development"), ("DATABASE_URL", "sqlite:///./wrong.db")):
        with monkeypatch.context() as patch:
            patch.setenv(name, invalid)
            result = preflight.check_compose_env()
            assert not result["ok"]
            assert name in result["errors"][0] and invalid not in result["errors"][0]
