"use client";
// "Hold to ask" button (push-to-talk) and a box for typed questions.
import { useRef, useState } from "react";

export default function AskBar({ onStart, onRecording, onText, onCancel, busy, placeholder }) {
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const recorder = useRef(null);
  const holding = useRef(false);

  async function press(event) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (holding.current || busy) return;
    holding.current = true;
    setError("");
    onStart();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!holding.current) {
        stream.getTracks().forEach((t) => t.stop()); // released before the microphone was ready
        onCancel();
        return;
      }
      const parts = [];
      const media = new MediaRecorder(stream);
      const started = Date.now();
      media.ondataavailable = (e) => parts.push(e.data);
      media.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (Date.now() - started < 400) onCancel();
        else onRecording(new Blob(parts, { type: media.mimeType }));
      };
      media.start();
      recorder.current = media;
      setRecording(true);
    } catch {
      holding.current = false;
      setError("The microphone is not available. Type your question instead.");
      onCancel();
    }
  }

  function release() {
    holding.current = false;
    setRecording(false);
    if (recorder.current?.state === "recording") recorder.current.stop();
    recorder.current = null;
  }

  function submit(event) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    onText(text.trim());
    setText("");
  }

  return (
    <div className="askbar">
      <button type="button" className={`hold ${recording ? "recording" : ""}`} disabled={busy}
        onPointerDown={press} onPointerUp={release} onPointerCancel={release}
        onContextMenu={(e) => e.preventDefault()}>
        {recording ? "Listening… release to send" : "Hold to ask"}
      </button>
      <form onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} onFocus={onStart}
          placeholder={placeholder} aria-label={placeholder} />
        <button disabled={busy || !text.trim()}>Send</button>
      </form>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
