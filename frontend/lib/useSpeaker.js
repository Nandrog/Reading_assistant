"use client";
// One audio element that plays a list of sentences, one clip each.
// A sentence may carry a picture: a function that fetches sentences describing it, played after it.
// Speed uses playbackRate with preservesPitch, so the voice stays natural.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { request } from "./api";
import * as store from "./store";

export function useSpeaker() {
  const audio = useRef(null);
  const job = useRef(null);        // what is being played: { items, index, onIndex, onDone }
  const turn = useRef(0);          // changes whenever playback changes, so old events are ignored
  const rate = useRef(1);
  const loaded = useRef(new Map()); // sentences already in memory, so there is no gap between them
  const hurry = useRef(false);      // "Start now" was pressed
  const pictures = useRef(true);    // read picture descriptions
  const [picture, setPicture] = useState(null); // "looking" or "reading" while on a description
  const [missed, setMissed] = useState(false);  // a picture could not be described
  const [playing, setPlaying] = useState(false);
  const [problem, setProblem] = useState("");
  const [preparing, setPreparing] = useState(null); // { ready, total, wait } while audio is being made

  const element = useCallback(() => {
    if (!audio.current) {
      audio.current = new Audio();
      audio.current.preservesPitch = true;
      audio.current.webkitPreservesPitch = true;
    }
    return audio.current;
  }, []);

  const applyRate = useCallback(() => {
    const a = element();
    a.defaultPlaybackRate = rate.current;
    a.playbackRate = rate.current;
  }, [element]);

  const load = useCallback((url) => {
    if (!loaded.current.has(url)) {
      loaded.current.set(url, (async () => {
        let blob = await store.get("audio", url).catch(() => null);
        if (!blob) {
          let response = null;
          for (let attempt = 0; attempt < 4; attempt++) {
            try {
              response = await fetch(url);
              if (response.ok) break;
              if (![502, 503, 504].includes(response.status) || attempt === 3) break;
            } catch {
              if (attempt === 3) throw new Error("audio unavailable");
            }
            await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
          }
          if (!response?.ok) throw new Error("no audio");
          blob = await response.blob();
        }
        return URL.createObjectURL(blob);
      })().catch(() => {
        loaded.current.delete(url); // try again next time
        return null;
      }));
    }
    return loaded.current.get(url);
  }, []);

  const forget = useCallback((keep) => {
    for (const [url, made] of loaded.current) {
      if (keep.has(url)) continue;
      loaded.current.delete(url);
      made.then((objectUrl) => objectUrl && URL.revokeObjectURL(objectUrl));
    }
  }, []);

  // part is -1 for the sentence itself, or the position within its picture's description.
  const playIndex = useCallback(async (index, part = -1) => {
    const current = job.current;
    if (!current) return;
    const mine = ++turn.current;
    const a = element();
    if (index >= current.items.length) {
      setPlaying(false);
      job.current = null;
      current.onDone?.();
      return;
    }
    current.index = index;
    current.part = part;
    current.onIndex?.(index);
    setProblem("");
    setPlaying(true);
    const item = current.items[index];
    let url = item.audio;
    let after = () => (pictures.current && typeof item.picture === "function"
      ? playIndex(index, 0) : playIndex(index + 1));
    if (part < 0) setPicture(null);
    else {
      a.pause();
      setPicture("looking");
      const clips = await item.picture().catch(() => null);
      if (mine !== turn.current) return;
      if (!clips) setMissed(true);
      if (!clips || part >= clips.length || !pictures.current) return playIndex(index + 1);
      setPicture("reading");
      url = clips[part].audio;
      after = () => playIndex(index, part + 1);
      if (clips[part + 1]) load(clips[part + 1].audio);
    }
    const source = await load(url);
    if (mine !== turn.current) return;
    a.src = source || url;
    applyRate();
    a.onended = () => mine === turn.current && after();
    a.onerror = () => {
      if (mine !== turn.current) return;
      setPlaying(false);
      setProblem("The audio is still being prepared or could not be reached. Please try again.");
    };
    try {
      await a.play();
    } catch (error) {
      if (mine === turn.current && error.name === "NotAllowedError") setPlaying(false);
    }
    // Bring the next sentences into memory now.
    const nearby = current.items.slice(index, index + 4).map((item) => item.audio);
    nearby.slice(1).forEach(load);
    forget(new Set([url, ...nearby]));
  }, [element, applyRate, load, forget]);

  // Wait until enough audio is made that playing will not have to stop and wait for the voice.
  const start = useCallback(async (index) => {
    const current = job.current;
    if (!current) return;
    if (current.gate) {
      const mine = ++turn.current;
      hurry.current = false;
      current.index = index;
      setPlaying(true);
      const downloaded = new Set(await store.keys("audio").catch(() => []));
      const ids = current.items.slice(index).filter((i) => !downloaded.has(i.audio))
        .map((i) => i.audio.split("/").pop());
      while (ids.length && mine === turn.current && !hurry.current) {
        let status;
        try {
          status = await request("/audio/prepare", { method: "POST", json: { ids, speed: rate.current } });
        } catch {
          break; // offline or an older server: just play
        }
        if (mine !== turn.current || status.wait <= 1) break;
        setPreparing(status);
        await new Promise((done) => setTimeout(done, Math.min(2000, status.wait * 1000)));
      }
      if (mine !== turn.current) return;
      setPreparing(null);
    }
    playIndex(index, current.part);
  }, [playIndex]);

  const methods = useMemo(() => ({
    // gate: for long reading, get far enough ahead before starting.
    play(items, from = 0, { onIndex, onDone, gate = false, part = -1 } = {}) {
      job.current = { items, index: from, onIndex, onDone, gate, part };
      setPreparing(null);
      setPicture(null);
      setMissed(false);
      start(Math.min(from, Math.max(0, items.length - 1)));
    },
    startNow() {
      hurry.current = true;
    },
    pause() {
      turn.current++;
      setPreparing(null);
      element().pause();
      setPlaying(false);
    },
    // Starts the sentence you stopped at again, from its beginning.
    resume() {
      if (job.current) start(job.current.index);
    },
    stop() {
      turn.current++;
      setPreparing(null);
      job.current = null;
      setPicture(null);
      element().pause();
      for (const [url, made] of loaded.current) {
        made.then((objectUrl) => objectUrl && URL.revokeObjectURL(objectUrl));
      }
      loaded.current.clear();
      setPlaying(false);
    },
    jump(index) {
      if (!job.current) return;
      job.current.part = -1;
      start(Math.max(0, Math.min(index, job.current.items.length - 1)));
    },
    skipPicture() {
      if (!job.current || job.current.part < 0) return;
      job.current.part = -1;
      setPicture(null);
      start(job.current.index + 1);
    },
    setPictures(wanted) {
      pictures.current = wanted;
      if (!wanted) this.skipPicture();
    },
    snapshot: () => job.current && { ...job.current },
    setRate(value) {
      rate.current = value;
      applyRate();
    },
  }), [start, element, applyRate]);

  useEffect(() => () => {
    methods.stop();
    forget(new Set());
  }, [methods, forget]);

  return { ...methods, playing, problem, preparing, picture, missed };
}
