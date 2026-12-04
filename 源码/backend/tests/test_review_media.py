from datetime import timedelta
from io import BytesIO
from urllib.parse import urlsplit
import wave

import pytest
from PIL import Image
from sqlalchemy import select

from admin_cli import run_one
from conftest import account
from config import get_settings, validate_runtime
from gateway.storage import ObjectStore, StorageError
from gateway.vision import VisionClient
from memory import models as m
from memory.b07_models import Job
from memory.db import _RawSessionLocal
from memory.media_cleanup import queue_media_deletion


def retry_media_cleanup(expected_key):
    with _RawSessionLocal() as db:
        job = db.scalars(select(Job).where(Job.kind == 'media_delete')).one()
        assert job.payload == {'key': expected_key}
        job.due_at = m.utcnow() - timedelta(seconds=1)
        db.commit()
    assert run_one()
    with _RawSessionLocal() as db:
        assert db.scalar(select(Job.id).where(Job.kind == 'media_delete')) is None


@pytest.mark.parametrize('delete_fails', [False, True])
def test_speech_presign_failure_removes_temporary_upload(client, monkeypatch, delete_fails):
    _, headers, _ = account(client)
    data = BytesIO()
    with wave.open(data, 'wb') as audio:
        audio.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
        audio.writeframes(b'\x00\x00' * 1000)

    keys = []
    presign = ObjectStore.presigned_url

    def fail_presign(self, key):
        keys.append(key)
        raise StorageError('presign failed')

    def fail_delete(self, key):
        raise StorageError('storage unavailable')

    with monkeypatch.context() as patch:
        patch.setattr(get_settings(), 'asr_provider', 'maas')
        patch.setattr(ObjectStore, 'presigned_url', fail_presign)
        if delete_fails:
            patch.setattr(ObjectStore, 'delete', fail_delete)
        response = client.post('/api/speech/recognize', headers=headers,
                               files={'file': ('test.wav', data.getvalue(), 'audio/wav')})
    assert response.status_code == 503
    assert response.json()['code'] == 'EXTERNAL_SERVICE_UNAVAILABLE'
    url = presign(ObjectStore(), keys[0])
    if delete_fails:
        assert client.get(url).status_code == 200
        retry_media_cleanup(keys[0])
    else:
        assert not run_one()
    assert client.get(url).status_code == 404


@pytest.mark.parametrize('matting_fails', [False, True])
def test_item_crop_delete_failure_is_durable_even_if_matting_aborts(client, monkeypatch, matting_fails):
    user_id, headers, _ = account(client)
    image = BytesIO()
    Image.new('RGBA', (10, 10), (200, 0, 0, 255)).save(image, 'PNG')
    png = image.getvalue()

    monkeypatch.setattr(VisionClient, 'ground', lambda *args: {'label': 'test', 'bbox': [0, 0, 1, 1]})
    monkeypatch.setattr(ObjectStore, 'ai_crop', lambda *args: png)
    crop_keys = []
    delete = ObjectStore.delete

    def matte(self, key):
        assert key.endswith('_crop.png')
        crop_keys.append(key)
        if matting_fails:
            raise RuntimeError('matting aborted')
        return png

    def fail_crop_delete(self, key):
        if key.endswith('_crop.png'):
            raise StorageError('storage unavailable')
        delete(self, key)

    monkeypatch.setattr(ObjectStore, 'ai_matte', matte)
    with monkeypatch.context() as patch:
        patch.setattr(ObjectStore, 'delete', fail_crop_delete)
        response = client.post('/api/item/upload', headers=headers, data={'user_id': user_id, 'intent': 'keep'},
                               files={'file': ('item.png', png, 'image/png')})
    assert response.status_code == (503 if matting_fails else 200), response.json()
    with _RawSessionLocal() as db:
        item = db.scalar(select(m.ItemMemory).where(m.ItemMemory.user_id == user_id))
        assert (item is None) == matting_fails
    url = ObjectStore().presigned_url(crop_keys[0])
    assert client.get(url).status_code == 200
    retry_media_cleanup(crop_keys[0])
    assert client.get(url).status_code == 404
    if not matting_fails:
        assert client.get(response.json()['cutout_url']).status_code == 200


def test_temporary_upload_is_reserved_before_an_ambiguous_provider_write(client, monkeypatch):
    from memory.media_cleanup import temporary_upload

    storage = ObjectStore()
    upload = ObjectStore.upload
    saved = []

    def interrupted(self, *args, **kwargs):
        with _RawSessionLocal() as db:
            job = db.scalars(select(Job).where(Job.kind == 'media_delete')).one()
            assert job.due_at > m.utcnow()
        saved.append(upload(self, *args, **kwargs))
        raise StorageError('response lost after upload')

    def unavailable(self, key):
        raise StorageError('storage unavailable')

    with monkeypatch.context() as patch:
        patch.setattr(ObjectStore, 'upload', interrupted)
        patch.setattr(ObjectStore, 'delete', unavailable)
        with pytest.raises(StorageError, match='response lost'):
            with temporary_upload(storage, 'interrupted.wav', b'audio', content_type='audio/wav', prefix='test-asr'):
                pytest.fail('the failed upload cannot produce a URL')
    url = storage.presigned_url(saved[0])
    assert client.get(url).status_code == 200
    retry_media_cleanup(saved[0])
    assert client.get(url).status_code == 404


def test_production_local_item_round_trip_and_cleanup(client, monkeypatch, tmp_path):
    user_id, headers, _ = account(client)
    settings = get_settings()
    for field, value in {
        'environment': 'production',
        'storage_backend': 'local',
        'storage_local_dir': str(tmp_path),
        'public_base_url': 'https://makeagain.edsionc.top',
        'asr_provider': 'deepseek',
        'tts_enabled': None,
        'llm_api_key': 'test-llm',
        'asr_api_key': 'test-asr',
        'free_llm_api_key': 'test-free',
        'wechat_appid': 'test-app',
        'wechat_secret': 'test-wechat',
        'maas_api_key': '',
        'cos_secret_id': '',
        'cos_secret_key': '',
        'cos_bucket': '',
        'vision_secret_id': '',
        'vision_secret_key': '',
        'mock_storage': False,
        'mock_speech': False,
        'mock_vision': False,
        'mock_wechat': False,
        'mock_llm': False,
    }.items():
        monkeypatch.setattr(settings, field, value)
    validate_runtime()

    image = BytesIO()
    Image.new('RGBA', (10, 10), (200, 0, 0, 255)).save(image, 'PNG')
    response = client.post('/api/item/upload', headers=headers, data={'user_id': user_id, 'intent': 'keep'},
                           files={'file': ('item.png', image.getvalue(), 'image/png')})
    assert response.status_code == 200, response.json()
    data = response.json()
    assert data['backend'] == 'local'
    assert data['item']['status'] == 'original_fallback'
    url = data['item']['cutout_url']
    parts = urlsplit(url)
    assert (parts.scheme, parts.hostname) == ('https', 'makeagain.edsionc.top')
    assert parts.path.startswith('/api/media/local/')
    original = client.get(data['item']['original_url'])
    cutout = client.get(url)
    assert original.status_code == cutout.status_code == 200
    assert original.content == cutout.content == image.getvalue()
    assert cutout.headers['content-type'] == 'image/png'
    assert client.get(url.replace('signature=', 'signature=%E4%B8%AD')).status_code == 403

    with _RawSessionLocal() as db:
        item = db.get(m.ItemMemory, data['item_id'])
        key = item.cutout_key
        queue_media_deletion(db, [key])
        db.commit()
    path = tmp_path / key
    assert path.is_file()
    retry_media_cleanup(key)
    assert not path.exists()
    assert client.get(url).status_code == 404
