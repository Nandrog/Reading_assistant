"""Talk to Groq while staying inside its rate limits.

Two protections:
1. A "limiter" remembers the tokens used in the last 60 seconds and waits before
   sending a request that would not fit. Background work (preparing sections
   ahead) may only use part of the allowance, leaving room for your questions.
2. If Groq still answers "429 Too Many Requests", wait for the time in its
   retry-after header and try again.
"""
import base64
import re
import threading
import time

import httpx

from .. import config

BACKGROUND_SHARE = 0.75
LONGEST_INTERACTIVE_WAIT = 90  # seconds; beyond this, tell the user instead of hanging


class GroqError(RuntimeError):
    pass


class RateLimited(GroqError):
    def __init__(self, seconds):
        self.seconds = seconds
        minutes = max(1, round(seconds / 60))
        super().__init__(f"Groq's usage limit is reached. Try again in about {minutes} minute(s).")


def estimate_tokens(text):
    return len(text) // 4 + 1


class Limiter:
    def __init__(self, tokens_per_minute, requests_per_minute, clock=time.monotonic, sleep=time.sleep):
        self.tokens, self.requests = tokens_per_minute, requests_per_minute
        self.clock, self.sleep = clock, sleep
        self.log: list = []  # [time, tokens]
        self.guard = threading.Lock()

    def wait_needed(self, tokens, background):
        now = self.clock()
        self.log = [entry for entry in self.log if now - entry[0] < 60]
        if not self.log:
            return 0  # an oversized request is allowed when nothing else is running
        allowance = self.tokens * (BACKGROUND_SHARE if background else 1)
        used = sum(t for _, t in self.log)
        if used + tokens <= allowance and len(self.log) < self.requests:
            return 0
        return max(0.1, 60 - (now - self.log[0][0]))

    def acquire(self, tokens, background=False):
        while True:
            with self.guard:
                wait = self.wait_needed(tokens, background)
                if wait <= 0:
                    entry = [self.clock(), tokens]
                    self.log.append(entry)
                    return entry
            self.sleep(min(wait, 5))


_limiters: dict = {}


def limiter_for(model):
    return _limiters.setdefault(model, Limiter(config.TOKENS_PER_MINUTE, config.REQUESTS_PER_MINUTE))


def _retry_after(response, attempt):
    try:
        return float(response.headers["retry-after"])
    except (KeyError, ValueError):
        return min(60, 5 * 2 ** attempt)


def send(path, background=False, sleep=time.sleep, post=None, attempts=6, **request):
    """POST to Groq, retrying on rate limits and temporary server errors."""
    if not config.GROQ_API_KEY:
        raise GroqError("No Groq API key. Put GROQ_API_KEY=... in the .env file.")
    post = post or httpx.post
    for attempt in range(attempts):
        try:
            response = post(config.GROQ_BASE_URL + path,
                            headers={"Authorization": f"Bearer {config.GROQ_API_KEY}"}, timeout=120, **request)
        except httpx.HTTPError as error:
            if attempt == attempts - 1:
                raise GroqError(f"Could not reach Groq: {error}") from error
            sleep(2 ** attempt)
            continue
        if response.status_code == 429:
            wait = _retry_after(response, attempt)
            if (not background and wait > LONGEST_INTERACTIVE_WAIT) or attempt == attempts - 1:
                raise RateLimited(wait)
            sleep(wait)
            continue
        if response.status_code >= 500 and attempt < attempts - 1:
            sleep(2 ** attempt)
            continue
        if response.status_code >= 400:
            raise GroqError(f"Groq refused the request ({response.status_code}): {response.text[:400]}")
        return response.json()
    raise GroqError("Groq did not answer.")


def _complete(body, estimate, background):
    entry = limiter_for(body["model"]).acquire(estimate, background)
    data = send("/chat/completions", background=background, json=body)
    entry[1] = data.get("usage", {}).get("total_tokens", estimate)  # replace the guess with the real number
    text = data["choices"][0]["message"].get("content") or ""
    return re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()


def chat(messages, max_tokens, background=False, effort=None):
    effort = effort or config.LLM_REASONING_EFFORT
    prompt = sum(estimate_tokens(m["content"]) for m in messages)
    body = {"model": config.LLM_MODEL, "messages": messages, "max_completion_tokens": max_tokens}
    reasons = "gpt-oss" in config.LLM_MODEL
    if reasons:
        body.update(reasoning_effort=effort, include_reasoning=False)
    text = _complete(body, prompt + int(max_tokens * 0.8), background)
    if not text and reasons:  # all the tokens went on thinking: ask again, thinking less
        body["reasoning_effort"] = "low"
        text = _complete(body, prompt + max_tokens, background)
    if not text:
        raise GroqError("The AI returned an empty answer. Try again.")
    return text


def describe_image(image_bytes, instruction, background=False):
    url = "data:image/png;base64," + base64.b64encode(image_bytes).decode()
    body = {"model": config.VISION_MODEL, "max_completion_tokens": 900,
            "messages": [{"role": "user", "content": [{"type": "text", "text": instruction},
                                                      {"type": "image_url", "image_url": {"url": url}}]}]}
    return _complete(body, 3200, background)


def transcribe(audio_bytes, filename):
    data = send("/audio/transcriptions", data={"model": config.WHISPER_MODEL, "language": "en"},
                files={"file": (filename, audio_bytes)})
    return data.get("text", "").strip()
