// Talking to the Python server, with offline fall-backs.
import * as store from "./store";
import { createClient } from "./supabase/client";

export class Offline extends Error {
  constructor() {
    super("The reading server is waking up or temporarily unavailable. Please try again in a moment.");
  }
}

export async function request(path, { method = "GET", json, form } = {}) {
  let response;
  let networkError = false;
  const supabase = createClient();
  const { data: { session } } = await supabase.auth.getSession();
  const headers = {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await fetch(`/api${path}`, {
        method,
        headers,
        body: json ? JSON.stringify(json) : form,
      });
      networkError = false;
      if (response.ok || ![502, 503, 504].includes(response.status) || attempt === 2) break;
    } catch {
      networkError = true;
      if (attempt === 2) throw new Offline();
    }
    await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
  }
  if (networkError && !response) throw new Offline();
  if (response && [502, 503, 504].includes(response.status)) throw new Offline();
  const data = await response.json().catch(() => null);
  if (response.ok) return data;
  if (!data) throw new Offline(); // the web app answers, but the Python server does not
  throw new Error(typeof data.detail === "string" ? data.detail : `Server error ${response.status}`);
}

export async function loadLibrary() {
  try {
    const library = await request("/library");
    await store.put("cache", library, "library");
    return { ...library, offline: false };
  } catch (error) {
    const saved = await store.get("cache", "library");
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
    const { progress: server } = await request(`/progress/${bookId}`);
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
    const data = await request(`/books/${bookId}/estimate`);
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

// withExplanation is false in the reading modes: those downloads never use the AI.
export async function downloadSection(sectionId, depth, withExplanation, onStep = () => {}) {
  const section = await request(`/sections/${sectionId}`);
  const explanations = { ...(await store.get("sections", sectionId))?.explanations };
  if (withExplanation) {
    onStep("writing the explanation");
    const made = await request(`/sections/${sectionId}/explanation`, { method: "POST", json: { depth } });
    explanations[depth] = made.sentences;
  }
  const layout = await request(`/sections/${sectionId}/layout`);
  const files = [...section.sentences.map((s) => s.audio), ...Object.values(explanations).flat().map((s) => s.audio),
    ...section.figures.map((f) => f.url), ...layout.pages.map((p) => p.url)];
  for (let i = 0; i < files.length; i++) {
    onStep(`audio ${i + 1} of ${files.length}`);
    await keepFile(files[i]);
  }
  await store.put("sections", { ...section, explanations, layout }, sectionId);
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
