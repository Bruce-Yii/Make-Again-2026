from email import policy
from email.parser import BytesParser
from io import BytesIO
import shutil
import subprocess
import wave

import httpx
import pytest

from api import routes
from conftest import account
from config import get_settings
from gateway import speech


@pytest.fixture(scope="module")
def mp3():
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        pytest.skip("FFmpeg is required to exercise DeepSeek audio conversion")
    return subprocess.run(
        [ffmpeg, "-v", "error", "-f", "lavfi", "-i", "sine=frequency=400:duration=0.15",
         "-ac", "1", "-ar", "16000", "-f", "mp3", "pipe:1"],
        capture_output=True, check=True,
    ).stdout


@pytest.fixture
def deepseek(monkeypatch):
    settings = get_settings()
    for field, value in {
        "asr_provider": "deepseek",
        "mock_speech": False,
        "llm_api_key": "test-llm",
        "asr_api_key": "test-asr",
        "llm_base_url": "https://llm.example/v1/",
        "asr_base_url": "https://api.deepseek.com",
        "maas_api_key": "",
    }.items():
        monkeypatch.setattr(settings, field, value)

    def unexpected_storage():
        pytest.fail("DeepSeek ASR must not construct a storage client")

    monkeypatch.setattr(routes, "ObjectStore", unexpected_storage)
    return settings


@pytest.mark.parametrize(("asr_base", "llm_base", "asr_key", "expected_host"), [
    ("https://api.deepseek.com", "https://llm.example/v1/", "test-asr", "api.deepseek.com"),
    ("https://asr.example/v1/", "https://llm.example/v1/", "test-asr", "asr.example"),
])
def test_deepseek_uploads_pcm_wav_directly(
    client, monkeypatch, deepseek, mp3, asr_base, llm_base, asr_key, expected_host,
):
    _, headers, _ = account(client)
    monkeypatch.setattr(deepseek, "asr_base_url", asr_base)
    monkeypatch.setattr(deepseek, "llm_base_url", llm_base)
    monkeypatch.setattr(deepseek, "asr_api_key", asr_key)

    def asr(request):
        assert request.method == "POST"
        assert request.url == httpx.URL(f"https://{expected_host}/v1/tools/asr")
        assert request.headers["Authorization"] == f"Bearer {asr_key}"
        message = BytesParser(policy=policy.default).parsebytes(
            f"Content-Type: {request.headers['Content-Type']}\r\n\r\n".encode() + request.read(),
        )
        (part,) = message.iter_parts()
        assert part.get_param("name", header="Content-Disposition") == "file"
        assert part.get_filename() == "audio.wav"
        assert part.get_content_type() == "audio/wav"
        wav = part.get_payload(decode=True)
        assert len(wav) <= 8 * 1024 * 1024
        with wave.open(BytesIO(wav), "rb") as recording:
            assert (recording.getnchannels(), recording.getsampwidth(), recording.getframerate()) == (1, 2, 16000)
            assert 0 < recording.getnframes() < 16000
            assert any(recording.readframes(recording.getnframes()))
        return httpx.Response(200, json={"request_id": "test-asr-id", "text": "你好", "duration_ms": 150})

    with httpx.Client(transport=httpx.MockTransport(asr)) as upstream:
        monkeypatch.setattr(speech, "_get_shared_client", lambda: upstream)
        response = client.post("/api/speech/recognize", headers=headers,
                               files={"file": ("recording.mp3", mp3, "audio/mpeg")})
    assert response.status_code == 200, response.json()
    data = response.json()
    assert data["text"] == "你好" and data["mock"] is False
    assert data["request_id"] == data["client_request_id"] != "test-asr-id"
    assert "raw" not in data and "input_url" not in data


@pytest.mark.parametrize("error", ["http", "timeout", "invalid-json", "invalid-text"])
def test_deepseek_upstream_errors_are_normalized(client, monkeypatch, deepseek, mp3, error):
    _, headers, _ = account(client)

    def asr(request):
        if error == "timeout":
            raise httpx.ReadTimeout("upstream timed out", request=request)
        if error == "http":
            return httpx.Response(401, json={"error": "private upstream details"})
        if error == "invalid-json":
            return httpx.Response(200, text="not JSON")
        return httpx.Response(200, json={"text": None})

    with httpx.Client(transport=httpx.MockTransport(asr)) as upstream:
        monkeypatch.setattr(speech, "_get_shared_client", lambda: upstream)
        response = client.post("/api/speech/recognize", headers=headers,
                               files={"file": ("recording.mp3", mp3, "audio/mpeg")})
    assert response.status_code == 502
    assert response.json()["code"] == "EXTERNAL_SERVICE_UNAVAILABLE"
    assert "private upstream details" not in response.text


@pytest.mark.parametrize("invalid", ["mp3", "too-long"])
def test_deepseek_rejects_invalid_audio_before_sending(client, monkeypatch, deepseek, invalid):
    if not shutil.which("ffmpeg"):
        pytest.skip("FFmpeg is required to exercise DeepSeek audio validation")
    _, headers, _ = account(client)
    upload = ("invalid.mp3", b"ID3bogus", "audio/mpeg")
    if invalid == "too-long":
        wav = BytesIO()
        with wave.open(wav, "wb") as recording:
            # One extra sample verifies that the recording is rejected instead of truncated.
            recording.setparams((1, 2, 16000, 0, "NONE", ""))
            recording.writeframes(b"\0\0" * (120 * 16000 + 1))
        upload = ("long.wav", wav.getvalue(), "audio/wav")

    def asr(request):
        pytest.fail("Invalid audio must not reach DeepSeek")

    with httpx.Client(transport=httpx.MockTransport(asr)) as upstream:
        monkeypatch.setattr(speech, "_get_shared_client", lambda: upstream)
        response = client.post("/api/speech/recognize", headers=headers, files={"file": upload})
    assert response.status_code == 415
    assert response.json()["code"] == "INVALID_AUDIO"


def test_mock_speech_needs_no_upstream_credentials(client, monkeypatch, deepseek, mp3):
    _, headers, _ = account(client)
    monkeypatch.setattr(deepseek, "mock_speech", True)
    monkeypatch.setattr(deepseek, "llm_api_key", "")
    monkeypatch.setattr(deepseek, "tts_enabled", None)

    def asr(request):
        pytest.fail("Mock speech must not call an upstream service")

    with httpx.Client(transport=httpx.MockTransport(asr)) as upstream:
        monkeypatch.setattr(speech, "_get_shared_client", lambda: upstream)
        recognized = client.post("/api/speech/recognize", headers=headers,
                                 files={"file": ("recording.mp3", mp3, "audio/mpeg")})
        synthesized = client.post("/api/speech/tts", headers=headers, json={"text": "你好"})
    assert recognized.status_code == synthesized.status_code == 200
    assert recognized.json()["mock"] is True and recognized.json()["text"] == ""
    assert synthesized.json()["mock"] is True and synthesized.json()["audio_url"] is None


def test_tts_without_maas_credentials_is_unavailable(client, monkeypatch):
    _, headers, _ = account(client)
    settings = get_settings()
    monkeypatch.setattr(settings, "mock_speech", False)
    monkeypatch.setattr(settings, "maas_api_key", "")
    monkeypatch.setattr(settings, "tts_enabled", None)

    def unexpected_client():
        pytest.fail("Unavailable TTS must not construct a speech client")

    monkeypatch.setattr(speech, "_get_shared_client", unexpected_client)
    response = client.post("/api/speech/tts", headers=headers, json={"text": "你好"})
    assert response.status_code == 503
    assert response.json()["code"] == "FEATURE_UNAVAILABLE"
