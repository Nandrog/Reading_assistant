"""Settings read from the .env file. Nothing secret is ever written in the code."""
import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")


def _path(name: str, default: str) -> Path:
    p = Path(os.getenv(name) or default)
    return p if p.is_absolute() else ROOT / p


def _get(name: str, default: str) -> str:
    return os.getenv(name) or default


GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")
SUPABASE_URL = _get("NEXT_PUBLIC_SUPABASE_URL", _get("SUPABASE_URL", ""))
SUPABASE_ANON_KEY = _get("NEXT_PUBLIC_SUPABASE_ANON_KEY", _get("SUPABASE_ANON_KEY", ""))
GROQ_BASE_URL = _get("GROQ_BASE_URL", "https://api.groq.com/openai/v1")
LLM_MODEL = _get("LLM_MODEL", "openai/gpt-oss-120b")
LLM_REASONING_EFFORT = _get("LLM_REASONING_EFFORT", "medium")
VISION_MODEL = _get("VISION_MODEL", "qwen/qwen3.8-27b")
WHISPER_MODEL = _get("WHISPER_MODEL", "whisper-large-v3-turbo")
TOKENS_PER_MINUTE = int(_get("GROQ_TOKENS_PER_MINUTE", "8000"))
REQUESTS_PER_MINUTE = int(_get("GROQ_REQUESTS_PER_MINUTE", "30"))

TTS_ENGINE = _get("TTS_ENGINE", "kokoro")
TTS_VOICE = _get("TTS_VOICE", "af_heart")
TTS_THREADS = int(_get("TTS_THREADS", str(os.cpu_count() or 4)))
KOKORO_MODEL_PATH = _path("KOKORO_MODEL_PATH", "models/kokoro-v1.0.int8.onnx")
KOKORO_VOICES_PATH = _path("KOKORO_VOICES_PATH", "models/voices-v1.0.bin")

DATA_DIR = _path("DATA_DIR", "data")
PDF_ENGINE = _get("PDF_ENGINE", "auto")

# A "section" you study is kept below this size so that one AI request for it
# always fits inside the tokens-per-minute limit.
MAX_UNIT_WORDS = int(_get("MAX_UNIT_WORDS", "1500"))
