"use client";
// An open book: two facing pages on a wide screen, one page on a phone. Shows what
// has been read, what is being read and what is to come, and turns the pages.
import { useEffect, useRef, useState } from "react";
import * as store from "@/lib/store";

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
  if (failed) return <span className="missing">This page is not downloaded.</span>;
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
  const { layout, current, onJump, currentRef, count, size, urlOf } = book;
  if (number < 1 || number > count) return <div className={`page endpaper ${side}`} style={size} />;
  const marks = [];
  layout.sentences.forEach((sentence, i) => {
    sentence.boxes.forEach((box, j) => {
      if (box.page !== number || current === null) return;
      const state = i > current ? "ahead" : i === current ? "now" : "read";
      marks.push(
        <span key={`${i}-${j}`} className={`mark ${state}`} ref={state === "now" && j === 0 ? currentRef : null}
          onClick={() => onJump(i)}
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
export default function BookView({ layout, current, onJump }) {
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
  const swipe = useRef(null);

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

  // On a narrow screen, keep the line being read in view.
  useEffect(() => {
    const box = scroller.current;
    const mark = currentRef.current;
    if (!follow || !box || !mark || turn || wide) return;
    const top = mark.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top < 20 || top > box.clientHeight - 60) {
      box.scrollBy({ top: top - box.clientHeight / 3, behavior: "smooth" });
    }
  }, [current, here, follow, turn, wide]);

  const canGoBack = here > openingFor(1);
  const canGoOn = here + step <= count;

  function flip(direction) {
    if (direction < 0 ? !canGoBack : !canGoOn) return;
    const next = here + direction * step;
    setFollow(next === reading);
    open(next);
  }

  function pointerUp(event) {
    if (swipe.current === null) return;
    const moved = event.clientX - swipe.current;
    swipe.current = null;
    if (Math.abs(moved) > 60) flip(moved < 0 ? 1 : -1);
  }

  const size = { aspectRatio: `${first.width} / ${first.height}` };
  const book = { layout, current, onJump, currentRef, count, size, urlOf };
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
    <div className="book">
      <div className="leaves" ref={scroller} onPointerDown={(e) => { swipe.current = e.clientX; }}
        onPointerUp={pointerUp}>
        <div className={`spread ${wide ? "two" : "one"}`}
          style={{ "--ratio": (first.width * step) / first.height }}>
          {pages}
        </div>
      </div>
      <div className="pager">
        <button onClick={() => flip(-1)} disabled={!canGoBack}>Previous page</button>
        <span className="muted">{visible.length > 1 ? `Pages ${visible.join(" and ")}` : `Page ${visible[0]}`}</span>
        <button onClick={() => flip(1)} disabled={!canGoOn}>Next page</button>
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
