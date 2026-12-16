"""Audio cache: every sentence is spoken once, saved as MP3, and reused forever.

One worker thread makes the audio, most urgent first, so a sentence you are
waiting for jumps ahead of sentences being prepared for later.
"""
import hashlib
import itertools
import queue
import threading
import time
from concurrent.futures import Future

from .. import config, db
from .voice import make_voice

NOW, PLAYING, CURRENT, SOON, LATER = 0, 1, 2, 3, 4  # priorities
SAFETY = 1.15  # allow for the computer slowing down

# Measured while running: seconds of work per second of audio, and letters spoken per second.
_pace = {"work_per_second": 1.3, "letters_per_second": 15.0}

_voice = None
_queue: queue.PriorityQueue = queue.PriorityQueue()
_order = itertools.count()
_waiting: dict = {}
_priority: dict = {}  # most urgent priority already queued for each clip
_guard = threading.Lock()
_worker = None


VOICE_NAMES = {
    "female": "af_heart",
    "male": "am_michael",
}


def set_voice_gender(gender):
    global _voice
    if gender not in VOICE_NAMES:
        raise ValueError("Voice gender must be male or female.")
    _voice = make_voice(VOICE_NAMES[gender])


def voice():
    global _voice
    if _voice is None:
        gender = db.get_settings().get("voice_gender", "female")
        _voice = make_voice(VOICE_NAMES.get(gender, "af_heart"))
    return _voice


def clip_hash(text):
    return hashlib.sha256(f"{voice().name}\n{text}".encode()).hexdigest()[:24]


def register(texts):
    """Remember which text belongs to which audio id. Returns the ids."""
    ids = [clip_hash(t) for t in texts]
    with db.connect() as c:
        c.executemany("INSERT INTO audio_clip (hash, text, voice, created) VALUES (?,?,?,?) "
                      "ON CONFLICT (hash) DO NOTHING",
                      [(i, t, voice().name, time.time()) for i, t in zip(ids, texts)])
    return ids


def path_for(clip_id):
    return config.DATA_DIR / "audio" / f"{clip_id}.mp3"


def _learn(text, audio_seconds, work_seconds):
    if audio_seconds < 1:
        return
    for key, value in (("work_per_second", work_seconds / audio_seconds),
                       ("letters_per_second", len(text) / audio_seconds)):
        _pace[key] += 0.2 * (value - _pace[key])


def seconds_to_wait(durations, ready, work_per_second, speed):
    """How long to wait before playing so that playback never catches up with the voice.

    Walks through the sentences: each missing one costs work time, and every sentence
    before it buys time while it is being heard. The worst shortfall is the wait."""
    work = heard = worst = 0.0
    for seconds, done in zip(durations, ready):
        if not done:
            work += seconds * work_per_second * SAFETY
            worst = max(worst, work - heard)
        heard += seconds / speed
    return worst


def prepare_for_playback(ids, speed):
    """Queue the missing clips, in order, and say how long until playback can start."""
    texts = {}
    with db.connect() as c:
        for i in range(0, len(ids), 500):
            part = ids[i:i + 500]
            marks = ",".join("?" * len(part))
            texts.update(c.execute(f"SELECT hash, text FROM audio_clip WHERE hash IN ({marks})", part).fetchall())
    ids = [i for i in ids if i in texts]
    ready = [path_for(i).is_file() for i in ids]
    for clip_id, done in zip(ids, ready):
        if not done:
            request(clip_id, texts[clip_id], PLAYING)
    durations = [len(texts[i]) / _pace["letters_per_second"] for i in ids]
    return {"ready": sum(ready), "total": len(ids),
            "wait": round(seconds_to_wait(durations, ready, _pace["work_per_second"], speed), 1)}


def _make(clip_id, text):
    import soundfile
    started = time.monotonic()
    samples, rate = voice().synthesize(text)
    _learn(text, len(samples) / rate, time.monotonic() - started)
    path = path_for(clip_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    soundfile.write(temporary, samples, rate, format="MP3")
    temporary.replace(path)  # a half-written file is never served
    db.run("UPDATE audio_clip SET path = ? WHERE hash = ?", str(path), clip_id)


def _work():
    while True:
        _, _, clip_id, text = _queue.get()
        with _guard:
            future = _waiting.get(clip_id)
        if future is None:
            continue  # already made by an earlier, more urgent request
        try:
            if not path_for(clip_id).is_file():
                _make(clip_id, text)
            future.set_result(path_for(clip_id))
        except Exception as error:
            future.set_exception(error)
        finally:
            with _guard:
                _waiting.pop(clip_id, None)
                _priority.pop(clip_id, None)


def request(clip_id, text, priority):
    global _worker
    with _guard:
        if path_for(clip_id).is_file():
            done = Future()
            done.set_result(path_for(clip_id))
            return done
        future = _waiting.get(clip_id)
        if future is None:
            future = _waiting[clip_id] = Future()
        if priority < _priority.get(clip_id, LATER + 1):  # do not queue the same request twice
            _priority[clip_id] = priority
            _queue.put((priority, next(_order), clip_id, text))
        if _worker is None:
            _worker = threading.Thread(target=_work, daemon=True)
            _worker.start()
    return future


def prefetch(texts, priority):
    for clip_id, text in zip(register(texts), texts):
        request(clip_id, text, priority)


def get(clip_id, timeout=180):
    """Path of the MP3 for a registered clip, making it now if needed."""
    row = db.one("SELECT text FROM audio_clip WHERE hash = ?", clip_id)
    if row is None:
        raise KeyError("Unknown audio clip")
    return request(clip_id, row["text"], NOW).result(timeout)
