import pytest

from app import config
from app.tutor import groq_client
from app.tutor.tutor import chunks


class Clock:
    def __init__(self):
        self.now, self.slept = 0.0, []

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.slept.append(seconds)
        self.now += seconds


def test_limiter_waits_for_the_minute_to_pass():
    clock = Clock()
    limiter = groq_client.Limiter(8000, 30, clock=clock, sleep=clock.sleep)
    limiter.acquire(6000)
    limiter.acquire(6000)
    assert clock.now >= 60


def test_background_work_leaves_room_for_questions():
    clock = Clock()
    limiter = groq_client.Limiter(8000, 30, clock=clock, sleep=clock.sleep)
    limiter.acquire(5000, background=True)
    assert limiter.wait_needed(2000, background=True) > 0
    assert limiter.wait_needed(2000, background=False) == 0


class Response:
    def __init__(self, status, headers=None, body=None):
        self.status_code, self.headers, self.body, self.text = status, headers or {}, body, ""

    def json(self):
        return self.body


def test_429_waits_for_retry_after_then_retries(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "test")
    replies = [Response(429, {"retry-after": "7"}), Response(200, body={"ok": True})]
    slept = []
    result = groq_client.send("/x", post=lambda *a, **k: replies.pop(0), sleep=slept.append)
    assert result == {"ok": True} and slept == [7.0]


def test_a_very_long_limit_is_reported_to_the_user(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "test")
    with pytest.raises(groq_client.RateLimited):
        groq_client.send("/x", post=lambda *a, **k: Response(429, {"retry-after": "3600"}), sleep=lambda _: None)


def test_long_material_is_cut_into_request_sized_chunks():
    pieces = ["word " * 700] * 5
    out = chunks(pieces, limit=8000)
    assert len(out) > 1 and all(len(c) <= 8000 for c in out)
