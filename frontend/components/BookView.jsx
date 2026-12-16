"use client";
// An open book: two facing pages on a wide screen, one page on a phone. Shows what
// has been read, what is being read and what is to come, and turns the pages.
import { useEffect, useRef, useState } from "react";
import * as store from "@/lib/store";
import { useFullScreen } from "./useFullScreen";

const found = new Map(); // pictures already located, so a turning page is never blank

// Uses the downloaded copy of a picture when there is one.
export function StoredImage({ url, alt, ...rest }) {
  const [source, setSource] = useState(() => found.get(url) || null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    setFailed(false);
    setSource(found.get(url) || null);
    if (!found.has(url)) {
      store.get("audio", url).catch(() => null).then((blob) => {
        const made = blob ? URL.createObjectURL(blob) : url;
        found.set(url, made);
        if (!gone) setSource(made);
      });
    }
    return () => { gone = true; };
  }, [url]);
  if (failed) {
    return (
      <span className="missing">
        {navigator.onLine ? "This page could not be loaded. " : "This page is not downloaded."}
        {navigator.onLine &&
          <button onClick={(e) => { e.stopPropagation(); setFailed(false); }}>Try again</button>}
      </span>
    );
  }
  return source ? <img src={source} alt={alt} draggable="false" onError={() => setFailed(true)} {...rest} /> : null;
}

function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 900px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

function Page({ number, book, side = "" }) {
  const { layout, current, onMark, currentRef, count, size, urlOf } = book;
  if (number < 1 || number > count) return <div className={`page endpaper ${side}`} style={size} />;
  const marks = [];
  layout.sentences.forEach((sentence, i) => {
    sentence.boxes.forEach((box, j) => {
      if (box.page !== number || current === null) return;
      const state = i > current ? "ahead" : i === current ? "now" : "read";
      marks.push(
        <span key={`${i}-${j}`} className={`mark ${state}`} ref={state === "now" && j === 0 ? currentRef : null}
          onClick={(event) => onMark(event, i)}
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />,
      );
    });
  });
  return (
    <div className={`page ${side}`} style={size}>
      <StoredImage url={urlOf(number)} alt={`Page ${number}`} />
      {marks}
      <span className="number">{number}</span>
    </div>
  );
}

// layout: from the server. current: the sentence being read (null = no highlighting).
// onToggle (play or pause) is left out until reading has started.
export default function BookView({ layout, current, onJump, playing, onToggle, onSkipPicture }) {
  const wide = useWide();
  const step = wide ? 2 : 1;
  const count = layout.page_count;
  const first = layout.pages[0];
  const urlOf = (number) => first.url.replace(/\d+$/, number);
  // Even pages go on the left and odd pages on the right, as in a printed book.
  const openingFor = (number) => (wide ? number - (number % 2) : number);
  const at = Math.min(current ?? 0, layout.sentences.length - 1);
  const readingPage = layout.sentences[at]?.page ?? first.number;
  const reading = openingFor(readingPage);

  const [shown, setShown] = useState(reading);
  const [follow, setFollow] = useState(true);   // turn pages with the voice
  const [turn, setTurn] = useState(null);       // { from, direction }
  const currentRef = useRef(null);
  const scroller = useRef(null);
  const drag = useRef(null);    // where the pointer went down
  const moved = useRef(false);  // true after a swipe or a drag, which is not a click
  const asking = useRef(false); // a tap that only brings the hidden buttons back

  const here = openingFor(shown);

  function open(number) {
    const next = openingFor(number);
    if (next === here) return;
    setTurn({ from: here, direction: next > here ? "forward" : "back" });
    setShown(next);
    if (scroller.current) scroller.current.scrollTop = 0;
  }

  useEffect(() => { if (follow) open(reading); }, [reading, follow]); // eslint-disable-line
  useEffect(() => {
    if (!turn) return undefined;
    const timer = setTimeout(() => setTurn(null), 800);
    return () => clearTimeout(timer);
  }, [turn]);

  // Fetch the neighbouring pages early, so they are there when the page turns.
  useEffect(() => {
    for (let n = here - step; n < here + 2 * step; n++) {
      if (n >= 1 && n <= count) new Image().src = urlOf(n);
    }
  }, [here, step, count]); // eslint-disable-line

  const canGoBack = here > openingFor(1);
  const canGoOn = here + step <= count;

  function flip(direction) {
    if (direction < 0 ? !canGoBack : !canGoOn) return;
    const next = here + direction * step;
    setFollow(next === reading);
    open(next);
  }

  const full = useFullScreen(scroller, { flip, onToggle, onSkipPicture });
  const { zoom } = full;

  // On a narrow or magnified view, keep the line being read in sight.
  useEffect(() => {
    const box = scroller.current;
    const mark = currentRef.current;
    if (!follow || !box || !mark || turn || (wide && !full.on)) return;
    const line = mark.getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    const top = line.top - frame.top;
    const left = line.left - frame.left;
    const by = {};
    if (top < 20 || top > box.clientHeight - 60) by.top = top - box.clientHeight / 3;
    if (left < 0 || line.right > frame.right) by.left = left - 20;
    if (by.top !== undefined || by.left !== undefined) box.scrollBy({ ...by, behavior: "smooth" });
  }, [current, here, follow, turn, wide, full.on, zoom]);

  // Swipe turns the page. When magnified, dragging moves around the page instead.
  const magnified = full.on && zoom > 1;

  function pointerDown(event) {
    moved.current = false;
    asking.current = full.on && !full.tools && event.pointerType !== "mouse";
    drag.current = { x: event.clientX, y: event.clientY, mouse: event.pointerType === "mouse" };
  }

  function pointerMove(event) {
    const from = drag.current;
    if (!from || !from.mouse || !magnified || !event.buttons) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    if (!moved.current && Math.hypot(dx, dy) < 6) return;
    moved.current = true;
    scroller.current.scrollBy(-dx, -dy);
    drag.current = { ...from, x: event.clientX, y: event.clientY };
  }

  function pointerUp(event) {
    const from = drag.current;
    drag.current = null;
    if (!from || magnified) return;
    const across = event.clientX - from.x;
    if (Math.abs(across) > 60) {
      moved.current = true;
      flip(across < 0 ? 1 : -1);
    }
  }

  // A click on the book fills the screen with it. There, a click on a sentence reads from it.
  function clickBook() {
    if (!moved.current && !full.on) full.enter();
  }

  function onMark(event, i) {
    if (!full.on || moved.current || asking.current) return;
    event.stopPropagation();
    onJump(i);
  }

  const size = { aspectRatio: `${first.width} / ${first.height}` };
  const book = { layout, current, onMark, currentRef, count, size, urlOf };
  const still = { ...book, currentRef: undefined };
  const forward = turn?.direction === "forward";
  const done = layout.sentences.length && current !== null ? Math.round((current / layout.sentences.length) * 100) : 0;
  const visible = (wide ? [here, here + 1] : [here]).filter((n) => n >= 1 && n <= count);

  let pages;
  if (wide) {
    // While a leaf turns, the page it uncovers is already underneath it.
    const left = turn && forward ? turn.from : here;
    const right = turn && !forward ? turn.from + 1 : here + 1;
    pages = (
      <>
        <Page number={left} book={book} side="left" />
        <Page number={right} book={book} side="right" />
        {turn && (
          <div key={`${turn.from}-${here}`} className={`leaf ${turn.direction}`} aria-hidden="true">
            <div className="face front">
              <Page number={forward ? turn.from + 1 : turn.from} book={still} side={forward ? "right" : "left"} />
            </div>
            <div className="face behind">
              <Page number={forward ? here : here + 1} book={still} side={forward ? "left" : "right"} />
            </div>
          </div>
        )}
      </>
    );
  } else {
    pages = (
      <>
        <Page number={turn && !forward ? turn.from : here} book={book} />
        {turn && (
          <div key={`${turn.from}-${here}`} className={`single ${turn.direction}`} aria-hidden="true">
            <Page number={forward ? turn.from : here} book={still} />
          </div>
        )}
      </>
    );
  }

  return (
    <div className={`book ${full.on ? "full" : ""} ${magnified ? "magnified" : ""}`} ref={full.root}>
      <div className="leaves" ref={scroller} onPointerDown={pointerDown} onPointerMove={pointerMove}
        onPointerUp={pointerUp} onClick={clickBook}>
        <div className={`spread ${wide ? "two" : "one"}`}
          style={{ "--ratio": (first.width * step) / first.height, "--zoom": zoom }}>
          {pages}
        </div>
      </div>
      {full.on && (
        <div className={`floating ${full.tools ? "" : "hidden"}`} role="toolbar" aria-label="Full screen"
          onMouseDown={(event) => event.preventDefault()}> {/* a clicked button must not stay selected */}
          <button onClick={() => full.magnify(-1)} disabled={zoom <= 1}>Zoom out</button>
          <button onClick={() => full.magnify(0)} title="Back to the whole page">{Math.round(zoom * 100)}%</button>
          <button onClick={() => full.magnify(1)} disabled={zoom >= 3}>Zoom in</button>
          <button onClick={() => flip(-1)} disabled={!canGoBack}>Previous page</button>
          <button onClick={() => flip(1)} disabled={!canGoOn}>Next page</button>
          {onToggle && <button onClick={onToggle}>{playing ? "Pause" : "Play"}</button>}
          {!follow && <button onClick={() => setFollow(true)}>Back to the reading</button>}
          {onSkipPicture && <button onClick={onSkipPicture}>Skip picture</button>}
          <button className="primary" onClick={full.leave}>Close (Esc)</button>
        </div>
      )}
      <div className="pager">
        <button onClick={() => flip(-1)} disabled={!canGoBack}>Previous page</button>
        <span className="muted">{visible.length > 1 ? `Pages ${visible.join(" and ")}` : `Page ${visible[0]}`}</span>
        <button onClick={() => flip(1)} disabled={!canGoOn}>Next page</button>
        <button onClick={full.enter}>Full screen</button>
        {!follow && <button className="primary" onClick={() => setFollow(true)}>Back to the reading</button>}
      </div>
      <div className="legend">
        <span><i className="key read" />Read</span>
        <span><i className="key now" />Reading now</span>
        <span><i className="key ahead" />To come</span>
        <progress value={done} max="100" aria-label={`${done}% of this section read`} />
      </div>
    </div>
  );
}
