"""私有媒体存储，支持腾讯云 COS 和通过签名 URL 访问的本地目录。"""
from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from tempfile import NamedTemporaryFile

import httpx

from config import get_settings


class StorageError(Exception):
    """对象存储调用失败。"""


def object_key(key: str, prefix: str) -> str:
    prefix = prefix.strip("/")
    return f"{prefix}/{key.lstrip('/')}" if prefix else key.lstrip("/")


class ObjectStore:
    def __init__(self, settings=None, *, on_upload: Callable[[str], None] | None = None):
        self.settings = settings or get_settings()
        self._on_upload = on_upload
        self._cos = None
        self._bucket = None
        if self.settings.environment == "production" and self.settings.mock_storage:
            raise StorageError("Production forbids mock storage")
        if not self.settings.uses_local_storage:
            if not all((self.settings.cos_secret_id, self.settings.cos_secret_key,
                        self.settings.cos_region, self.settings.cos_bucket)):
                raise StorageError("Private object storage configuration missing")
            from qcloud_cos import CosConfig, CosS3Client
            cfg = CosConfig(Region=self.settings.cos_region,
                            SecretId=self.settings.cos_secret_id,
                            SecretKey=self.settings.cos_secret_key,
                            Timeout=self.settings.cos_timeout,
                            EnableOldDomain=self.settings.cos_use_old_domain,
                            EnableInternalDomain=False)
            # retry=1 限制重试:COS 不可达时 2 次 × 超时即失败,避免 3 次重试把上传挂满 2 分钟
            self._cos = CosS3Client(cfg, retry=1)
            self._bucket = self.settings.cos_bucket

    @property
    def backend(self) -> str:
        return "cos" if self._cos else "local"

    def _local_path(self, full_key: str) -> Path:
        root = Path(self.settings.storage_local_dir).resolve()
        dest = root / full_key
        if dest.name == ".." or not dest.parent.resolve().is_relative_to(root):
            raise StorageError("无效的本地对象 key")
        return dest

    def upload(self, key: str, data: bytes, content_type: str = "application/octet-stream",
               prefix: str | None = None) -> str:
        """上传字节,返回完整对象 key(含前缀)。prefix 缺省时用 cos_upload_prefix。"""
        full_key = object_key(key, self.settings.cos_upload_prefix if prefix is None else prefix)
        if self._cos:
            from qcloud_cos import CosClientError, CosServiceError
            try:
                self._cos.put_object(Bucket=self._bucket, Key=full_key, Body=data, ContentType=content_type)
            except (CosServiceError, CosClientError) as e:
                msg = e.get_error_msg() if hasattr(e, "get_error_msg") else str(e)
                raise StorageError(f"COS 上传失败: {msg}") from e
        else:
            try:
                dest = self._local_path(full_key)
                dest.parent.mkdir(parents=True, exist_ok=True)
                with NamedTemporaryFile(dir=dest.parent, delete=False) as staging:
                    temp_path = Path(staging.name)
                    try:
                        staging.write(data)
                        staging.close()
                        temp_path.replace(dest)
                    finally:
                        temp_path.unlink(missing_ok=True)
            except OSError as e:
                raise StorageError("本地对象上传失败") from e
        if self._on_upload:
            self._on_upload(full_key)
        return full_key

    def presigned_url(self, full_key: str, expires: int | None = None) -> str:
        """生成限时有效的 GET URL。"""
        expires = expires or self.settings.cos_presign_expires
        if self._cos:
            return self._cos.get_presigned_url(Method="GET", Bucket=self._bucket, Key=full_key, Expired=expires)
        from api.media import local_url
        return local_url(full_key, expires, settings=self.settings)

    def delete(self, full_key: str) -> None:
        """删除完整对象 key。对象已不存在时可安全重试。"""
        if self._cos:
            from qcloud_cos import CosClientError, CosServiceError
            try:
                self._cos.delete_object(Bucket=self._bucket, Key=full_key)
            except (CosServiceError, CosClientError) as e:
                msg = e.get_error_msg() if hasattr(e, "get_error_msg") else str(e)
                raise StorageError(f"COS 删除失败: {msg}") from e
        else:
            try:
                self._local_path(full_key).unlink(missing_ok=True)
            except OSError as e:
                raise StorageError("本地对象删除失败") from e

    def ai_matte(self, full_key: str) -> bytes:
        """数据万象通用抠图(主体分割):对桶内对象做 AIPicMatting,返回透明底 PNG 字节。

        需桶已开通并绑定数据万象;本地存储 / 未开通 / 失败时抛 StorageError,
        由调用方回退为「存原图」。
        """
        if not self._cos:
            raise StorageError("本地存储不支持数据万象抠图")
        try:
            url = self._cos.get_presigned_url(
                Bucket=self._bucket, Key=full_key, Method="GET",
                Params={"ci-process": "AIPicMatting"}, Expired=60,
            )
        except Exception as e:  # noqa: BLE001
            raise StorageError(f"生成抠图签名失败: {e}") from e
        try:
            resp = httpx.get(url, timeout=30.0)
        except httpx.HTTPError as e:
            raise StorageError(f"数据万象抠图网络错误: {e}") from e
        if resp.status_code != 200:
            raise StorageError(f"数据万象抠图返回 {resp.status_code}: {resp.text[:200]}")
        return resp.content

    def ai_crop(self, full_key: str, box: list[float]) -> bytes:
        """数据万象裁切:按像素框 [x1,y1,x2,y2] 裁桶内对象,返回裁切后图片字节(imageMogr2/cut)。"""
        if not self._cos:
            raise StorageError("本地存储不支持数据万象裁切")
        x1, y1, x2, y2 = [int(round(v)) for v in box]
        w, h = max(1, x2 - x1), max(1, y2 - y1)
        dx, dy = max(0, x1), max(0, y1)
        try:
            url = self._cos.get_presigned_url(
                Bucket=self._bucket, Key=full_key, Method="GET",
                Params={"imageMogr2/cut": f"{w}x{h}x{dx}x{dy}"}, Expired=60,
            )
        except Exception as e:  # noqa: BLE001
            raise StorageError(f"生成裁切签名失败: {e}") from e
        try:
            resp = httpx.get(url, timeout=30.0)
        except httpx.HTTPError as e:
            raise StorageError(f"数据万象裁切网络错误: {e}") from e
        if resp.status_code != 200:
            raise StorageError(f"数据万象裁切返回 {resp.status_code}: {resp.text[:200]}")
        return resp.content
