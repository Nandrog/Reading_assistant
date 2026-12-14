ALTER TABLE "Book"
  ADD COLUMN IF NOT EXISTS "description" TEXT,
  ADD COLUMN IF NOT EXISTS "pdfUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "coverUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "source" TEXT,
  ADD COLUMN IF NOT EXISTS "file" TEXT,
  ADD COLUMN IF NOT EXISTS "libraryOrder" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "engine" TEXT NOT NULL DEFAULT 'fast',
  ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'full';

CREATE TABLE IF NOT EXISTS "Chapter" (
  "id" SERIAL PRIMARY KEY,
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "position" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("bookId", "position")
);

CREATE TABLE IF NOT EXISTS "Section" (
  "id" SERIAL PRIMARY KEY,
  "chapterId" INTEGER NOT NULL REFERENCES "Chapter"("id") ON DELETE CASCADE,
  "position" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "startPage" INTEGER NOT NULL,
  "startHeading" TEXT NOT NULL,
  "endPage" INTEGER NOT NULL,
  "endHeading" TEXT NOT NULL,
  "part" INTEGER NOT NULL,
  "parts" INTEGER NOT NULL,
  "blocks" JSONB,
  "summary" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("chapterId", "position")
);

CREATE TABLE IF NOT EXISTS "Sentence" (
  "sectionId" INTEGER NOT NULL REFERENCES "Section"("id") ON DELETE CASCADE,
  "idx" INTEGER NOT NULL,
  "paragraph" INTEGER NOT NULL,
  "text" TEXT NOT NULL,
  PRIMARY KEY ("sectionId", "idx")
);

CREATE TABLE IF NOT EXISTS "Figure" (
  "id" SERIAL PRIMARY KEY,
  "sectionId" INTEGER NOT NULL REFERENCES "Section"("id") ON DELETE CASCADE,
  "label" TEXT NOT NULL,
  "imagePath" TEXT NOT NULL,
  "caption" TEXT NOT NULL DEFAULT '',
  "description" TEXT
);

CREATE TABLE IF NOT EXISTS "Explanation" (
  "sectionId" INTEGER NOT NULL REFERENCES "Section"("id") ON DELETE CASCADE,
  "depth" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "sentences" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("sectionId", "depth")
);

CREATE TABLE IF NOT EXISTS "ChapterSummary" (
  "chapterId" INTEGER PRIMARY KEY REFERENCES "Chapter"("id") ON DELETE CASCADE,
  "text" TEXT NOT NULL,
  "sentences" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "AudioClip" (
  "hash" TEXT PRIMARY KEY,
  "text" TEXT NOT NULL,
  "voice" TEXT NOT NULL,
  "path" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "ReadingProgress" (
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "chapterId" INTEGER NOT NULL REFERENCES "Chapter"("id") ON DELETE CASCADE,
  "sectionId" INTEGER NOT NULL REFERENCES "Section"("id") ON DELETE CASCADE,
  "sentence" INTEGER NOT NULL,
  "phase" TEXT NOT NULL,
  "updatedAt" DOUBLE PRECISION NOT NULL,
  PRIMARY KEY ("userId", "bookId")
);

CREATE TABLE IF NOT EXISTS "UserSetting" (
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "key" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  PRIMARY KEY ("userId", "key")
);

CREATE TABLE IF NOT EXISTS "ReadingGoal" (
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "chapters" DOUBLE PRECISION NOT NULL,
  "started" TEXT NOT NULL,
  "firstChapter" INTEGER NOT NULL,
  PRIMARY KEY ("userId", "bookId")
);

CREATE TABLE IF NOT EXISTS "SectionSize" (
  "sectionId" INTEGER PRIMARY KEY REFERENCES "Section"("id") ON DELETE CASCADE,
  "words" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "Pace" (
  "id" SERIAL PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "kind" TEXT NOT NULL,
  "seconds" DOUBLE PRECISION NOT NULL,
  "covered" DOUBLE PRECISION NOT NULL,
  "createdAt" DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS "Struggle" (
  "id" SERIAL PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "chapterId" INTEGER REFERENCES "Chapter"("id") ON DELETE CASCADE,
  "sectionId" INTEGER REFERENCES "Section"("id") ON DELETE CASCADE,
  "kind" TEXT NOT NULL,
  "detail" TEXT NOT NULL,
  "createdAt" DOUBLE PRECISION NOT NULL,
  "pending" BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS "StudyMessage" (
  "id" SERIAL PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "type" TEXT NOT NULL,
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "chapterId" INTEGER REFERENCES "Chapter"("id") ON DELETE CASCADE,
  "sectionId" INTEGER REFERENCES "Section"("id") ON DELETE CASCADE,
  "role" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "createdAt" DOUBLE PRECISION NOT NULL
);

CREATE OR REPLACE VIEW "book" AS
SELECT "id", "title", "file", "source", "libraryOrder" AS "library_order",
       "engine", EXTRACT(EPOCH FROM "createdAt") AS "created", "mode"
FROM "Book";

CREATE OR REPLACE VIEW "chapter" AS
SELECT "id", "bookId" AS "book_id", "position", "title"
FROM "Chapter";

CREATE OR REPLACE VIEW "section" AS
SELECT "id", "chapterId" AS "chapter_id", "position", "title",
       "startPage" AS "start_page", "startHeading" AS "start_heading",
       "endPage" AS "end_page", "endHeading" AS "end_heading",
       "part", "parts", "blocks", "summary"
FROM "Section";

CREATE OR REPLACE VIEW "sentence" AS
SELECT "sectionId" AS "section_id", "idx", "paragraph", "text"
FROM "Sentence";

CREATE OR REPLACE VIEW "figure" AS
SELECT "id", "sectionId" AS "section_id", "label", "imagePath" AS "image_path",
       "caption", "description"
FROM "Figure";

CREATE OR REPLACE VIEW "explanation" AS
SELECT "sectionId" AS "section_id", "depth", "text", "sentences",
       EXTRACT(EPOCH FROM "createdAt") AS "created"
FROM "Explanation";

CREATE OR REPLACE VIEW "audio_clip" AS
SELECT "hash", "text", "voice", "path", EXTRACT(EPOCH FROM "createdAt") AS "created"
FROM "AudioClip";

CREATE OR REPLACE VIEW "progress" AS
SELECT "bookId" AS "book_id", "chapterId" AS "chapter_id",
       "sectionId" AS "section_id", "sentence", "phase", "updatedAt" AS "updated"
FROM "ReadingProgress";

CREATE OR REPLACE VIEW "message" AS
SELECT "id", "type", "bookId" AS "book_id", "chapterId" AS "chapter_id",
       "sectionId" AS "section_id", "role", "text",
       "createdAt" AS "created"
FROM "StudyMessage";

CREATE OR REPLACE VIEW "struggle" AS
SELECT "id", "bookId" AS "book_id", "chapterId" AS "chapter_id",
       "sectionId" AS "section_id", "kind", "detail",
       "createdAt" AS "created", "pending"
FROM "Struggle";

CREATE OR REPLACE VIEW "chapter_summary" AS
SELECT "chapterId" AS "chapter_id", "text", "sentences",
       EXTRACT(EPOCH FROM "createdAt") AS "created"
FROM "ChapterSummary";

CREATE OR REPLACE VIEW "goal" AS
SELECT "bookId" AS "book_id", "chapters", "started", "firstChapter" AS "first_chapter"
FROM "ReadingGoal";

CREATE OR REPLACE VIEW "section_size" AS
SELECT "sectionId" AS "section_id", "words"
FROM "SectionSize";

CREATE OR REPLACE VIEW "pace" AS
SELECT "id", "kind", "seconds", "covered", "createdAt" AS "created"
FROM "Pace";

CREATE OR REPLACE VIEW "setting" AS
SELECT "key", "value"::TEXT
FROM "UserSetting";

ALTER TABLE "Chapter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Section" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Sentence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Figure" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Explanation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChapterSummary" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReadingProgress" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserSetting" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReadingGoal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Pace" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Struggle" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudyMessage" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members read shared sections"
ON "Chapter" FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "BookMember"
  WHERE "BookMember"."bookId" = "Chapter"."bookId"
    AND "BookMember"."userId" = auth.uid()
));

CREATE POLICY "Users read own progress"
ON "ReadingProgress" FOR SELECT TO authenticated
USING ("userId" = auth.uid());

CREATE POLICY "Users manage own settings"
ON "UserSetting" FOR ALL TO authenticated
USING ("userId" = auth.uid())
WITH CHECK ("userId" = auth.uid());

CREATE POLICY "Users manage own goals"
ON "ReadingGoal" FOR ALL TO authenticated
USING ("userId" = auth.uid())
WITH CHECK ("userId" = auth.uid());

CREATE POLICY "Users manage own pace"
ON "Pace" FOR ALL TO authenticated
USING ("userId" = auth.uid())
WITH CHECK ("userId" = auth.uid());

CREATE POLICY "Users manage own struggles"
ON "Struggle" FOR ALL TO authenticated
USING ("userId" = auth.uid())
WITH CHECK ("userId" = auth.uid());
