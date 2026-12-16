# Textbook Reading Assistant

A personal tutor for your textbooks. It reads a section aloud, explains it, asks you
questions, and remembers what you find hard.

## The parts

| Part | Folder | What it does |
|---|---|---|
| Backend (the Python server, built with FastAPI) | `backend/` | All the logic: reading PDFs, the voice, the AI, saving progress |
| Frontend (the screens, built with Next.js) | `frontend/` | What you see and touch in the browser, and offline storage |
| Database (SQLite, a database kept in one file) | `data/reading_bot.db` | Books, sentences, explanations, progress, weak points |
| Voice (Kokoro, a free text-to-speech model) | `models/` | Turns sentences into audio on your own computer |

Groq (an online AI service) writes the explanations, looks at figures and turns your
spoken questions into text.

## First-time setup (Windows, PowerShell)

On the computer this was built on, steps 1 to 4 are already done. Only step 5 is left.

You need Python 3.12 (newer versions are too new for the voice library) and Node.js
(the program that runs the web app). Run these from the project folder.

1. **Create a virtual environment** (a private box of Python libraries for this project)
   and install the libraries:
   ```powershell
   py -3.12 -m venv backend\.venv
   backend\.venv\Scripts\python -m pip install -r backend\requirements.txt
   ```
2. **Install Marker** (needed for scanned pages and equations; it is large):
   ```powershell
   backend\.venv\Scripts\python -m pip install -r backend\requirements-marker.txt
   ```
3. **Download the voice** (two files into `models\`):
   ```powershell
   mkdir models -Force
   $base = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
   curl.exe -L -o models\kokoro-v1.0.int8.onnx "$base/kokoro-v1.0.int8.onnx"
   curl.exe -L -o models\voices-v1.0.bin "$base/voices-v1.0.bin"
   ```
4. **Install and build the web app.** "Build" means turning the source code into the
   fast version the browser loads:
   ```powershell
   cd frontend; npm install; npm run build; cd ..
   ```
5. **Add your Groq key.** An API key is a secret password that lets this program use Groq.
   Create one at <https://console.groq.com/keys>, open the `.env` file (copy it from
   `.env.example` if it is missing) and put the key after `GROQ_API_KEY=`.
   Never share that file.

## Run it

### The web app

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

Two windows open (the server and the web app). Go to <http://localhost:3000>.
Close both windows to stop. `localhost` means "this same computer".

Add a book with **Choose a PDF**, then press **Study**.

`start.ps1` rebuilds the web app each time, so close both windows and run it again after code changes.

### The command line

```powershell
cd backend
.\.venv\Scripts\python -m app.cli "D:\path\to\book.pdf"
```

To convert a whole chapter ahead of time (leave it running overnight for scanned or maths
books):

```powershell
.\.venv\Scripts\python -m app.cli --prepare
```

Pick a chapter and a section by number. It reads the section, then explains it.
Ctrl+C during the reading jumps to the explanation. After the first time, leave out the
path to choose from your library.

## The three modes

Switch at any time with the buttons at the top of the player. Set each book's default on the
book screen, or with the "Make default" link in the player.

| Mode | What happens | AI use | Internet |
|---|---|---|---|
| Just read | Reads section after section | None, unless you press "Explain this section" | Not needed once downloaded |
| Read and ask | The same, plus "Hold to ask" | Only when you ask | For questions only |
| Full tutor | Read, explain, section talk, chapter talk, book review | Throughout | For anything not downloaded |

All modes share one position. In Just read and Read and ask, "I didn't get that" adds the
paragraph to a **Needs explaining** list, which is offered in Full tutor mode.

To listen offline on the phone, set the book's default mode to Just read, then press
**Download chapter** while on Wi-Fi. On the laptop itself, reading needs no internet.

## The book view

While reading, the player shows your PDF as an open book (two facing pages on a wide screen, one on a phone): sentences already read are shaded
blue, the one being read is yellow, and what is still to come is left white. Pages turn with
the voice. Use **Previous page** and **Next page**, or swipe, to leaf through the whole book (the voice carries on), and press
**Back to the reading** to follow it again. **Plain text**
switches back to the simple view (it is under **Options**). Scanned books show their pages without highlighting.

**Full screen:** click the book (or press **Full screen**) to see only the book. **Esc** or **Close**
brings the buttons back. There, clicking a sentence reads from it, and you can magnify up to 300%
with **Zoom in** / **Zoom out**, the + and - keys, or Ctrl and the mouse wheel; drag to move around.
0 shows the whole page, the left and right keys turn pages, and the space bar pauses. The buttons disappear
after 2 seconds; move the mouse or tap to bring them back (on a phone, that first tap does not move the reading).

## Time left

The player shows how long is left in the chapter and in the book (books without chapters show
only the book). The contents page shows it for each chapter too. It is worked out from:

- **Length:** the audio still to hear, divided by your speed. A section you have not opened is
  estimated from its word count, so the figure is corrected a little as you open sections.
- **Your pace:** how long you really take, with pauses, questions and replays. Waiting for audio,
  and more than two minutes without touching anything while nothing plays, are not counted.
- **Conversations** (Full tutor only): your own average length, and the explanation depth you chose.

It starts with a guess (pauses and questions add 5 to 15 percent) and moves to your own figures
as you study. It is measured from your position, so sections you jumped over count as done.

## Reading goal

On a book's contents page, choose a goal such as **1 chapter a day** (up to 3 a day, or as slow as
1 a week). It shows the date you will finish, what is due today and how long that takes, and the
average time a day. The player and the library show a short version. A chapter counts as done once
you have moved on to the next one. If you fall behind, **Start the goal again from today** gives a
fresh plan. The goal is saved per book and shared by your laptop and phone.

## Pictures

When the reading reaches a figure, it reads the caption and then a description of what the picture
shows. Press **Skip picture** (or **s** in full screen) to go on, or choose **Options > Pictures >
Skip** to leave descriptions out. A description is written by the vision model the first time and
then kept, so this uses your Groq allowance, also in **Just read** mode. Code listings and tables are
not treated as pictures.

## Using the player

| Control | What it does |
|---|---|
| Hold to ask | Hold, speak, release. Reading pauses, you get an answer, then the same sentence starts again |
| Type a question | The same, typed |
| I didn't get that | Marks the paragraph as a weak point |
| Tap a sentence | Jump to it (in the book view, in full screen) |
| Speed | 0.5 to 2 times. Reading and explaining are remembered separately |
| Depth | quick, normal or deep. Applies from the next explanation |

Voice commands (say them with "Hold to ask"): "slower", "faster", "skip to explanation",
"continue".

## Your phone, and listening offline

Browsers only allow the microphone and installing the app over HTTPS (an encrypted web
address). The simplest safe way is **Tailscale**, a free private network between your own
devices. Nothing is put on the public internet, which matters because this app has no
password: anyone who could reach it could use your Groq allowance and read your books.

1. Install Tailscale on the laptop and the phone (<https://tailscale.com/download>) and
   sign in to the same account on both.
2. Start the app with `start.ps1`.
3. On the laptop run:
   ```powershell
   tailscale serve --bg 3000
   ```
   It prints an address ending in `.ts.net`. The first time, it may ask you to turn on
   HTTPS certificates; follow the link it shows.
4. Open that address on the phone. In Chrome choose **Add to Home screen**; in Safari use
   **Share**, then **Add to Home Screen**.

To stop sharing: `tailscale serve reset`.

**The laptop must be switched on and awake** for the phone to reach it. Without it, the
phone can still play downloaded sections.

**Download for offline use:** while on Wi-Fi, open a book and press **Download next 3
sections** or **Download chapter**. Keep the screen open until it says "Downloaded". Making
the audio takes about as long as listening to it, so start downloads well ahead.

Offline you can listen, and save questions (typed or spoken). They are answered when you
reconnect and appear on the library screen. Conversations are skipped while offline.

Progress syncs between devices; the most recent change wins.

## Render and Vercel deployment

The repository includes a Render Blueprint at `render.yaml` and sends browser API
requests through the Next.js frontend on Vercel.

1. In Render, create a new Blueprint and select this repository. Set `GROQ_API_KEY` to
   a newly created Groq key when prompted. Do not use the key from a local `.env` file.
2. Also set `DATABASE_URL` in Render (see "Where books are kept" below). The free plan's
   disk is wiped whenever the service restarts, so without it every uploaded book is lost.
3. Deploy the API and record its HTTPS URL, for example
   `https://reading-assistant-api.onrender.com`.
4. In Vercel, import the same repository and set the project root directory to
   `frontend`. Set `BACKEND_URL` to the Render URL.
5. Deploy the frontend. API requests such as `/api/library` are proxied to the Render
   backend through `next.config.mjs`.

The PDF parser is set to `fast` by default in the blueprint. The optional `marker`
parser also requires installing `backend/requirements-marker.txt`, native dependencies,
and enough Render memory. The Kokoro model files are downloaded during Render builds.

## Where books are kept

With no `DATABASE_URL`, everything is in `data/reading_bot.db` on this computer. With
`DATABASE_URL` set, the reading server keeps books and progress in PostgreSQL, so a
server on the internet and your laptop show the same library.

- The reading server creates its own tables, in a separate schema (a named group of
  tables) called `reading`. It does not touch the tables that Prisma manages.
- A copy of each PDF is stored there too. After a restart the server fetches the PDF back
  and makes page pictures, figures and audio again, so the first page is slower.
- Each book takes roughly its PDF size plus a little. Check your database's size limit.

To copy the books you already have on this laptop (run once, from `backend`):

```powershell
.\.venv\Scripts\python -m app.copy_to_postgres          # only lists what would be copied
.\.venv\Scripts\python -m app.copy_to_postgres --copy   # copies it
```

It does nothing if the online library already has books. Your local file is only read.

## Supabase authentication and collaboration

The frontend uses Supabase Auth and Prisma/PostgreSQL for accounts, shared books, roles,
chat, comments and assigned summary tasks.

1. Create a Supabase project and enable Email authentication.
2. Add the Supabase values to the repository-root `.env`.
3. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from Supabase.
4. Set `DATABASE_URL` to the Supabase pooled connection string and `DIRECT_URL` to the
   direct connection string. Both contain the database password; keep them secret.
5. Apply the migration from `frontend/prisma/migrations/20261214170000_collaboration/migration.sql`
   using the Supabase SQL editor.
6. In Supabase, enable Realtime for `Message`, `Comment`, `SummaryTask` and `Summary`.
7. Run `npm run prisma:generate` and `npm run prisma:migrate` for local development.

Set the same Supabase and database variables in Vercel. Set `BACKEND_URL` to the Render
service URL.

The collaboration routes require Supabase authentication. Vercel platform limits still
apply to uploads and serverless execution time; a public textbook upload may need direct
storage or a larger Vercel plan.

## Tests

```powershell
cd backend; .\.venv\Scripts\python -m pytest; cd ..
cd frontend; npm test; cd ..
```

The tests use a pretend voice and a pretend AI, so they need no internet and no key.

To run the Python tests against PostgreSQL as well, set `TEST_DATABASE_URL` to a throwaway
database. The tests erase its `reading` schema, so never point it at your real one.

## Settings in `.env`

| Name | Meaning |
|---|---|
| `LLM_MODEL` | The AI model that explains. LLM means large language model |
| `LLM_REASONING_EFFORT` | How long the model thinks: low, medium or high. Quick answers to interruptions always use low |
| `VISION_MODEL` | The model that describes figures. It is a preview model, so Groq may replace it |
| `WHISPER_MODEL` | Speech-to-text model |
| `GROQ_TOKENS_PER_MINUTE` | Your limit. A token is a small piece of a word |
| `TTS_VOICE` | Kokoro voice, for example `af_heart`, `am_michael`, `bf_emma`. TTS means text-to-speech |
| `PDF_ENGINE` | `auto`, `fast` or `marker` (see below) |
| `DATA_DIR` | Where everything is saved |

## Decisions, in plain words

- **Two ways to read a PDF.** The fast reader (PyMuPDF) handles ordinary PDFs in seconds.
  Marker handles scanned pages and equations but is slow on a computer without a graphics
  card. `auto` picks Marker for scanned or maths-heavy books. To force it, set
  `PDF_ENGINE=marker` before adding a book.
- **Pages are converted when you reach them**, not all at once, then saved.
- **Long sections are split** by their subsections, so one AI request always fits your
  tokens-per-minute limit. A whole chapter is never sent: the chapter conversation uses
  short section summaries.
- **Rate limits.** The app counts its own tokens and waits before going over. Preparing
  sections ahead may use only three quarters of the allowance, leaving room for your
  questions. If Groq says "too many requests" (error 429), it waits the time Groq asks for
  and retries. If that would be more than 90 seconds while you are waiting, it tells you.
- **One audio clip per sentence.** That makes "resume at the exact sentence" simple, and
  every clip is saved, so listening again costs nothing.
- **Speed changes playback only** (`playbackRate` with `preservesPitch`), so audio is
  made once.
- **The study order lives in the web app** (`frontend/lib/flow.js`) so it works offline.
  The server only stores where you are.
- **To change the voice engine,** write another `Voice` class in
  `backend/app/speech/voice.py`.

## Known limits

- **Marker is very slow on this laptop:** measured at about 8 minutes for each scanned page
  and 2 minutes for each page of equations. Use `--prepare` (above) the night before.
  Ordinary PDFs use the fast reader and take seconds.
- Making speech takes time: about 0.6 seconds for each second of audio on this laptop. For a
  new section the player may wait briefly ("Preparing audio...") so that reading never stops
  halfway, mostly at speeds above 1.5. **Start now** skips the wait but may pause.
  Sections prepared in advance (`--prepare`, above) start at once.
- Some e-book layouts place a sidebar in the middle of a sentence, and the reading follows
  that order.
- Hands-free listening (without holding a button) is not built.

## If something goes wrong

| Message or symptom | What to do |
|---|---|
| "No Groq API key" | Add it to `.env`, then restart the server window |
| "Groq refused the request (404)" or "model_not_found" | Groq retired a model. Change its name in `.env` |
| "Groq's usage limit is reached" | Wait, or use "quick" depth |
| "Kokoro model files are missing" | Do setup step 3 |
| "You are offline, or the server cannot be reached" | Check the server window is running |
