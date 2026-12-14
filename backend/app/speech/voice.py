"""The voice interface. To use Piper or a paid service, write another Voice class
and return it from make_voice()."""
from abc import ABC, abstractmethod

from .. import config


class Voice(ABC):
    name: str  # part of the audio cache key, so changing voice makes new audio

    @abstractmethod
    def synthesize(self, text: str):
        """Return (samples as float32 numpy array, samples per second) at normal speed."""


class KokoroVoice(Voice):
    def __init__(self, voice=None):
        self.voice = voice or config.TTS_VOICE
        self.name = f"kokoro:{self.voice}"
        self._engine = None

    def synthesize(self, text):
        if self._engine is None:
            if not config.KOKORO_MODEL_PATH.is_file() or not config.KOKORO_VOICES_PATH.is_file():
                raise RuntimeError(f"Kokoro model files are missing in {config.KOKORO_MODEL_PATH.parent}. "
                                   "See the README, step 'Download the voice'.")
            import onnxruntime
            from kokoro_onnx import Kokoro
            options = onnxruntime.SessionOptions()
            # Measured on a 4-core laptop: 8 threads that sleep when idle were twice as fast as 4.
            options.intra_op_num_threads = config.TTS_THREADS
            options.add_session_config_entry("session.intra_op.allow_spinning", "0")
            session = onnxruntime.InferenceSession(str(config.KOKORO_MODEL_PATH), options,
                                                   providers=["CPUExecutionProvider"])
            self._engine = Kokoro.from_session(session, str(config.KOKORO_VOICES_PATH))
        language = "en-gb" if self.voice.startswith("b") else "en-us"
        return self._engine.create(text, voice=self.voice, speed=1.0, lang=language)


def make_voice(voice=None) -> Voice:
    if config.TTS_ENGINE == "kokoro":
        return KokoroVoice(voice)
    raise ValueError(f"Unknown TTS_ENGINE: {config.TTS_ENGINE}")
