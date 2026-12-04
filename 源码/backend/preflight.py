"""Offline runtime checks. Never prints environment values or accesses user rows."""
import argparse, json, os, shutil
from pathlib import Path
from pydantic import ValidationError
from config import get_settings,validate_runtime

def check():
    checks = ['runtime mode', 'SQLite path', 'FFmpeg availability', 'payment key files', 'message template structure']
    try:
        s = get_settings()
    except ValidationError as exc:
        fields = sorted({str(error['loc'][0]).upper() for error in exc.errors(include_input=False)})
        return {'ok': False, 'errors': [f'Invalid configuration: {", ".join(fields)}'], 'checks': checks}
    errors = []
    try:validate_runtime()
    except RuntimeError as e:errors.append(str(e))
    if not s.database_url.startswith('sqlite:///'):errors.append('B07 migration supports SQLite only')
    if not shutil.which('ffmpeg'):errors.append('FFmpeg missing from PATH (required for MP3 and DeepSeek ASR)')
    if s.environment=='production' and not s.database_url.startswith('sqlite:////'):errors.append('Production DATABASE_URL must use an explicit absolute path')
    payment_fields=[s.wechat_pay_mchid,s.wechat_pay_serial_no,s.wechat_pay_private_key_path,s.wechat_pay_platform_key_path,s.wechat_pay_platform_serial,s.wechat_pay_api_v3_key,s.wechat_pay_notify_url,s.payment_allowed_platforms]
    if any(payment_fields):
        from gateway.payments import configured
        if not configured():errors.append('Payment configuration is partial; complete it or leave payments unavailable')
        for filename in (s.wechat_pay_private_key_path,s.wechat_pay_platform_key_path):
            if not filename or not Path(filename).is_file():errors.append('Payment key file unavailable')
    if s.wechat_subscribe_templates not in ('', '[]'):
        from api.subscriptions import templates
        if not templates():errors.append('Message template configuration invalid')
    return {'ok':not errors,'errors':errors,'checks':checks}

def check_compose_env():
    """Check the production env file as loaded by Compose before its fixed overrides."""
    required = {
        'ENVIRONMENT': 'production',
        'DATABASE_URL': 'sqlite:////data/app.db',
    }
    errors = [
        f'Production env file conflicts with Compose {name}'
        for name, expected in required.items() if os.environ.get(name) != expected
    ]
    return {'ok': not errors, 'errors': errors}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--compose-env', action='store_true')
    args = parser.parse_args()
    report = check_compose_env() if args.compose_env else check()
    print(json.dumps(report, ensure_ascii=False))
    raise SystemExit(0 if report['ok'] else 1)
