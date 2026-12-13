"""Disposable database for browser tests. Never points at sdu_campus.db."""
import os
import tempfile
from pathlib import Path
import sys
import uvicorn
# Browser regression tests never make paid model calls. USE_AI=1 keeps the key for trying the
# real assistant by hand (the assistant-api launch configuration).
if os.getenv("USE_AI") != "1":
    os.environ.pop("OPENROUTER_API_KEY", None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
with tempfile.TemporaryDirectory(prefix='sdu-web-e2e-') as folder:
    os.environ['DATABASE_URL'] = f'sqlite:///{folder}/e2e.db'
    os.environ['CORS_ORIGINS'] = 'http://127.0.0.1:5174,http://localhost:5174'
    uvicorn.run('app.main:app', host='127.0.0.1', port=8001)
