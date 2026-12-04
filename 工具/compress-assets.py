"""把三个包的素材压缩后写回。

原图是单文件包里内联的 base64，体积 27MB。手机端加载不起。
策略：解码 → 限制最长边 → 重编码为 webp → 写回。
"""
import json
import re
import os
import base64
import io
from PIL import Image

BASE = r"D:\12412\作品库\Make Again\源码\pages"
MAX_SIDE = 300        # 最长边。界面装饰图和示例图，300 在手机上仍然清楚
QUALITY = 38          # webp 质量
SKIP_UNDER = 6 * 1024  # 小于 6KB 的不动，压了反而变大


def compress_data_uri(uri):
    m = re.match(r"data:image/(\w+);base64,(.+)$", uri, re.S)
    if not m:
        return uri, False
    fmt, b64 = m.group(1), m.group(2)
    try:
        raw = base64.b64decode(b64)
    except Exception:
        return uri, False
    if len(raw) < SKIP_UNDER:
        return uri, False
    try:
        im = Image.open(io.BytesIO(raw))
        im.load()
    except Exception:
        return uri, False

    # 透明通道保留
    has_alpha = im.mode in ("RGBA", "LA", "P") and (
        "transparency" in im.info if im.mode == "P" else True
    )
    if im.mode != "RGBA" and has_alpha:
        im = im.convert("RGBA")
    elif im.mode not in ("RGBA", "RGB"):
        im = im.convert("RGBA" if has_alpha else "RGB")

    w, h = im.size
    scale = min(1.0, MAX_SIDE / max(w, h))
    if scale < 1.0:
        im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.LANCZOS)

    buf = io.BytesIO()
    im.save(buf, format="WEBP", quality=QUALITY, method=4)
    out = buf.getvalue()
    if len(out) >= len(raw):
        return uri, False
    return "data:image/webp;base64," + base64.b64encode(out).decode(), True


def process(name):
    path = os.path.join(BASE, name, "assets.js")
    if not os.path.exists(path):
        print(f"{name}: 缺 assets.js")
        return
    txt = open(path, encoding="utf-8").read()
    m = re.match(r"^module\.exports = (.*?);?\s*$", txt, re.S)
    if not m:
        print(f"{name}: 格式不认识")
        return
    try:
        obj = json.loads(m.group(1))
    except Exception as e:
        print(f"{name}: JSON 解析失败 {e}")
        return

    before = 0
    changed = 0
    for k, v in list(obj.items()):
        # 两种结构都要处理：
        #   照片墙/时光相册：值是 data URI 字符串
        #   信箱：值是 {s: dataURI, w, h} 对象
        if isinstance(v, str) and v.startswith("data:image"):
            before += len(v)
            new, ok = compress_data_uri(v)
            if ok:
                obj[k] = new
                changed += 1
        elif isinstance(v, dict) and isinstance(v.get("s"), str) and v["s"].startswith("data:image"):
            before += len(v["s"])
            new, ok = compress_data_uri(v["s"])
            if ok:
                v["s"] = new
                changed += 1
    after = 0
    for v in obj.values():
        if isinstance(v, str) and v.startswith("data:"):
            after += len(v)
        elif isinstance(v, dict) and isinstance(v.get("s"), str):
            after += len(v["s"])

    out = "module.exports = " + json.dumps(obj, ensure_ascii=False) + ";\n"
    open(path, "w", encoding="utf-8").write(out)
    print(f"{name}: {changed} 张压缩  {before//1024//1024}MB → {after//1024//1024}MB")


for n in ("mailbox", "wall", "album"):
    process(n)

# 压缩完再生成 body.js：body 里的图片字面量要用压缩后的版本。
# 顺序反了的话 body.js 会内联未压缩的大图，产物体积翻倍。
import subprocess
import sys
node = subprocess.run(["node", r"D:\12412\作品库\Make Again\工具\rebuild-bodies.cjs"],
                      capture_output=True, text=True)
if node.returncode == 0:
    print(node.stdout.strip())
else:
    print("生成 body 失败:", node.stderr.strip()[:300])
