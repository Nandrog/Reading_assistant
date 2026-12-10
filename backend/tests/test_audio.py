from app.speech import audio


def test_no_wait_when_everything_is_ready():
    assert audio.seconds_to_wait([5, 5, 5], [True] * 3, 1.5, 1.0) == 0


def test_no_wait_when_the_voice_is_faster_than_listening():
    assert audio.seconds_to_wait([5] * 10, [True] + [False] * 9, 0.5, 1.0) == 0


def test_a_slow_voice_needs_a_head_start_long_enough_to_never_stall():
    durations, work = [5.0] * 10, 1.5
    wait = audio.seconds_to_wait(durations, [False] * 10, work, 1.0)
    finished = 0.0
    playing = wait
    for seconds in durations:
        finished += seconds * work * audio.SAFETY
        assert finished <= playing + 1e-6  # made before it is needed
        playing += seconds


def test_faster_listening_needs_a_longer_head_start():
    arguments = ([5.0] * 10, [False] * 10, 1.0)
    assert audio.seconds_to_wait(*arguments, 2.0) > audio.seconds_to_wait(*arguments, 1.0)


def test_prepare_for_playback_reports_progress(data_dir):
    ids = audio.register(["One sentence.", "Another sentence."])
    first = audio.prepare_for_playback(ids, 1.0)
    assert first["total"] == 2
    for clip_id in ids:
        audio.get(clip_id, timeout=20)
    assert audio.prepare_for_playback(ids, 1.0) == {"ready": 2, "total": 2, "wait": 0}
