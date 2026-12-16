// Talking to the Python server, with offline fall-backs.
import * as store from "./store";
import { createClient } from "./supabase/client";

// The server cannot be reached, so saved copies are used where there are any.
export class Offline extends Error {
  constructor() {
    super(navigator.onLine === false
      ? "You are offline."
      : "The reading server is not answering. It may be waking up, so please try again in a minute.");
  }
}

const QUICK = [1.5, 3]; // seconds to wait before trying again
const PATIENT = [2, 4, 8, 15, 20, 25]; // a free server can take a minute to wake
// Asking twice for these does no harm, so it is safe to keep trying.
const repeatable = (method, path) => method === "GET" || /\/(explanation|pictures\/\d+)$/.test(path);

async function authorisation() {
  try {
    const { data: { session } } = await createClient().auth.getSession();
    return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
  } catch {
    return {}; // the reading itself does not need an account
  }
}

// patient: false when there is a saved copy to show instead of waiting.
export async function request(path, { method = "GET", json, form, patient = repeatable(method, path) } = {}) {
  const headers = { ...(json ? { "Content-Type": "application/json" } : {}), ...(await authorisation()) };
  const waits = patient ? PATIENT : QUICK;

  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`/api${path}`, { method, headers, body: json ? JSON.stringify(json) : form })
      .catch(() => null);
    const data = response && await response.json().catch(() => null);
    if (response?.ok) return data;
    // The server said what is wrong: show that, not "offline".
    if (data?.detail) throw new Error(typeof data.detail === "string" ? data.detail : `Server error ${response.status}`);
    // (500 is what the web app itself answers while it cannot reach the reading server.)
    const asleep = !response || [500, 502, 503, 504].includes(response.status);
    if (!asleep || attempt >= waits.length || navigator.onLine === false) throw new Offline();
    await new Promise((resolve) => setTimeout(resolve, waits[attempt] * 1000));
  }
}

export async function loadLibrary() {
  const saved = await store.get("cache", "library");
  try {
    const library = await request("/library", { patient: !saved });
    await store.put("cache", library, "library");
    return { ...library, offline: false };
  } catch (error) {
    if (error instanceof Offline && saved) return { ...saved, offline: true };
    throw error;
  }
}

export async function saveSettings(changes) {
  const library = await store.get("cache", "library");
  if (library) {
    await store.put("cache", { ...library, settings: { ...library.settings, ...changes } }, "library");
  }
  try {
    await request("/settings", { method: "PUT", json: changes });
  } catch (error) {
    if (!(error instanceof Offline)) throw error;
    await store.put("queue", { type: "settings", body: changes });
  }
}

export async function saveBookMode(bookId, mode) {
  const library = await store.get("cache", "library");
  if (library) {
    const books = library.books.map((b) => (b.id === bookId ? { ...b, mode } : b));
    await store.put("cache", { ...library, books }, "library");
  }
  try {
    await request(`/books/${bookId}/mode`, { method: "PUT", json: { mode } });
  } catch (error) {
    if (!(error instanceof Offline)) throw error;
    await store.put("queue", { type: "mode", bookId, body: { mode } });
  }
}

// goal = { chapters, started, first_chapter }, or null for no goal
export async function saveGoal(bookId, goal) {
  const library = await store.get("cache", "library");
  if (library) {
    const books = library.books.map((b) => (b.id === bookId ? { ...b, goal } : b));
    await store.put("cache", { ...library, books }, "library");
  }
  const body = goal || { chapters: null };
  try {
    await request(`/books/${bookId}/goal`, { method: "PUT", json: body });
  } catch (error) {
    if (!(error instanceof Offline)) throw error;
    await store.put("queue", { type: "goal", bookId, body });
  }
}

// ---------- progress: newest wins, on this device or the server ----------

export async function saveProgress(position) {
  const record = {
    chapter_id: position.chapterId, section_id: position.sectionId, sentence: position.sentence,
    phase: position.phase, updated: Date.now() / 1000, dirty: true,
  };
  await store.put("progress", record, position.bookId);
  await pushProgress(position.bookId);
}

async function pushProgress(bookId) {
  const record = await store.get("progress", bookId);
  if (!record?.dirty) return;
  const { dirty, ...body } = record;
  try {
    await request(`/progress/${bookId}`, { method: "PUT", json: body });
    const latest = await store.get("progress", bookId);
    if (latest.updated === record.updated) await store.put("progress", { ...latest, dirty: false }, bookId);
  } catch {
    // stays marked "dirty" and is sent later
  }
}

export async function loadProgress(bookId) {
  const local = await store.get("progress", bookId);
  try {
    const { progress: server } = await request(`/progress/${bookId}`, { patient: !local });
    if (server && (!local || server.updated >= local.updated)) {
      await store.put("progress", { ...server, dirty: false }, bookId);
      return server;
    }
    if (local) pushProgress(bookId);
  } catch (error) {
    if (!(error instanceof Offline)) throw error;
  }
  return local || null;
}

// ---------- time left ----------

export async function loadEstimate(bookId) {
  try {
    const data = await request(`/books/${bookId}/estimate`, { patient: false });
    await store.put("cache", data, `estimate-${bookId}`);
    return data;
  } catch (error) {
    const saved = await store.get("cache", `estimate-${bookId}`);
    if (error instanceof Offline && saved) return saved;
    throw error;
  }
}

export async function savePace(record) {
  try {
    await request("/pace", { method: "POST", json: record });
  } catch (error) {
    if (error instanceof Offline) await store.put("queue", { type: "pace", body: record });
  }
}

// ---------- downloads ----------

async function keepFile(url) {
  if (await store.get("audio", url)) return;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download audio (${response.status}).`);
  await store.put("audio", await response.blob(), url);
}

// What a picture shows, as sentences with audio. Downloaded sections have it already.
export async function loadPicture(sectionId, paragraph) {
  const saved = await store.get("sections", sectionId);
  return saved?.pictures?.[paragraph] ||
    (await request(`/sections/${sectionId}/pictures/${paragraph}`, { method: "POST" })).sentences;
}

// This device's choice: read pictures aloud (the default) or skip them.
export const picturesWanted = () => localStorage.getItem("pictures") !== "skip";

// withExplanation is false in the reading modes: those downloads write no explanations.
export async function downloadSection(sectionId, depth, withExplanation, onStep = () => {}) {
  const section = await request(`/sections/${sectionId}`);
  const explanations = { ...(await store.get("sections", sectionId))?.explanations };
  if (withExplanation) {
    onStep("writing the explanation");
    const made = await request(`/sections/${sectionId}/explanation`, { method: "POST", json: { depth } });
    explanations[depth] = made.sentences;
  }
  const layout = await request(`/sections/${sectionId}/layout`);
  const pictures = {};
  for (const s of picturesWanted() ? section.sentences.filter((x) => x.picture !== undefined) : []) {
    onStep("describing a picture");
    try {
      pictures[s.picture] = await loadPicture(sectionId, s.picture);
    } catch (error) {
      console.warn("Picture not downloaded", error); // the reading still works without it
    }
  }
  const files = [...section.sentences.map((s) => s.audio), ...Object.values(explanations).flat().map((s) => s.audio),
    ...Object.values(pictures).flat().map((s) => s.audio),
    ...section.figures.map((f) => f.url), ...layout.pages.map((p) => p.url)];
  for (let i = 0; i < files.length; i++) {
    onStep(`audio ${i + 1} of ${files.length}`);
    await keepFile(files[i]);
  }
  await store.put("sections", { ...section, explanations, layout, pictures }, sectionId);
}

export async function loadSection(sectionId) {
  return (await store.get("sections", sectionId)) || request(`/sections/${sectionId}`);
}

export async function loadLayout(sectionId) {
  const saved = await store.get("sections", sectionId);
  return saved?.layout || request(`/sections/${sectionId}/layout`);
}

export async function loadExplanation(sectionId, depth) {
  const saved = await store.get("sections", sectionId);
  if (saved?.explanations[depth]) return saved.explanations[depth];
  try {
    return (await request(`/sections/${sectionId}/explanation`, { method: "POST", json: { depth } })).sentences;
  } catch (error) {
    // Offline: a downloaded explanation at another depth is better than none.
    const other = saved && Object.values(saved.explanations)[0];
    if (error instanceof Offline && other) return other;
    throw error;
  }
}

// ---------- the offline queue ----------

export async function transcribe(blob) {
  const form = new FormData();
  const extension = blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
  form.append("file", blob, `question.${extension}`);
  return (await request("/transcribe", { method: "POST", form })).text;
}

let flushing = false;
export async function flushQueue() {
  if (flushing) return 0;
  flushing = true;
  let answered = 0;
  try {
    for (const bookId of await store.keys("progress")) await pushProgress(bookId);
    for (const key of await store.keys("queue")) {
      const item = await store.get("queue", key);
      try {
        if (item.type === "settings") await request("/settings", { method: "PUT", json: item.body });
        else if (item.type === "mode") await request(`/books/${item.bookId}/mode`, { method: "PUT", json: item.body });
        else if (item.type === "struggle") await request("/struggle", { method: "POST", json: item.body });
        else if (item.type === "goal") await request(`/books/${item.bookId}/goal`, { method: "PUT", json: item.body });
        else if (item.type === "pace") await request("/pace", { method: "POST", json: item.body });
        else {
          const question = item.audio ? await transcribe(item.audio) : item.body.question;
          if (question) {
            const answer = await request("/ask", { method: "POST", json: { ...item.body, question } });
            await store.put("answers", { question, answer: answer.text, sentences: answer.sentences });
            answered++;
          }
        }
        await store.remove("queue", key);
      } catch (error) {
        if (error instanceof Offline) break;
        console.warn("Queued item failed", error); // keep it and try again next time
      }
    }
  } finally {
    flushing = false;
  }
  return answered;
}
