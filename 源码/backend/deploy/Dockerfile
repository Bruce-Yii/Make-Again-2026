# 国内服务器拉不到 Docker Hub 时，可用本机已有的基础镜像和国内源：
#   PYTHON_IMAGE=python:3.11-slim PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/ APT_MIRROR=mirrors.aliyun.com
ARG PYTHON_IMAGE=python:3.12-slim
FROM ${PYTHON_IMAGE}
ARG PIP_INDEX_URL=https://pypi.org/simple
ARG APT_MIRROR=

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    ENVIRONMENT=production \
    DATABASE_URL=sqlite:////data/app.db \
    STORAGE_LOCAL_DIR=/data/uploads

# FFmpeg validates MP3 uploads and normalizes DeepSeek ASR audio to PCM WAV.
RUN if [ -n "$APT_MIRROR" ]; then sed -i "s#deb.debian.org#$APT_MIRROR#g" /etc/apt/sources.list.d/debian.sources 2>/dev/null || sed -i "s#deb.debian.org#$APT_MIRROR#g" /etc/apt/sources.list; fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 app \
    && useradd --uid 10001 --gid 10001 --no-create-home app \
    && install -d -o app -g app /data "$STORAGE_LOCAL_DIR"

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -i "$PIP_INDEX_URL" -r requirements.txt
COPY . .

USER app
EXPOSE 8000
CMD ["sh", "-c", "python preflight.py && python admin_cli.py migrate && exec uvicorn main:app --host 0.0.0.0 --port 8000"]
