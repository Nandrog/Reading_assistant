CREATE TYPE "BookRole" AS ENUM ('owner', 'editor', 'reader');
CREATE TYPE "TaskStatus" AS ENUM ('todo', 'in_progress', 'done');

CREATE TABLE "User" (
  "id" UUID PRIMARY KEY,
  "email" TEXT NOT NULL UNIQUE,
  "displayName" TEXT,
  "avatarUrl" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Book" (
  "id" TEXT PRIMARY KEY,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "pdfUrl" TEXT,
  "coverUrl" TEXT,
  "ownerId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "BookMember" (
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "role" "BookRole" NOT NULL DEFAULT 'reader',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("bookId", "userId")
);

CREATE TABLE "SummaryTask" (
  "id" TEXT PRIMARY KEY,
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "title" TEXT NOT NULL,
  "sectionLabel" TEXT,
  "status" "TaskStatus" NOT NULL DEFAULT 'todo',
  "assigneeId" UUID REFERENCES "User"("id") ON DELETE SET NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Summary" (
  "id" TEXT PRIMARY KEY,
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "taskId" TEXT UNIQUE REFERENCES "SummaryTask"("id") ON DELETE SET NULL,
  "authorId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Comment" (
  "id" TEXT PRIMARY KEY,
  "bookId" TEXT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "authorId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "sectionId" TEXT,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Message" (
  "id" TEXT PRIMARY KEY,
  "bookId" TEXT NOT NOT NULL REFERENCES "Book"("id") ON DELETE CASCADE,
  "senderId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Book" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BookMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SummaryTask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Summary" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Comment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Message" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read their own profile"
ON "User" FOR SELECT TO authenticated
USING ("id" = auth.uid());

CREATE POLICY "Members read shared books"
ON "Book" FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "BookMember"
  WHERE "BookMember"."bookId" = "Book"."id"
    AND "BookMember"."userId" = auth.uid()
));

CREATE POLICY "Members read book membership"
ON "BookMember" FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "BookMember" AS mine
  WHERE mine."bookId" = "BookMember"."bookId"
    AND mine."userId" = auth.uid()
));

CREATE POLICY "Members read collaboration content"
ON "Comment" FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "BookMember"
  WHERE "BookMember"."bookId" = "Comment"."bookId"
    AND "BookMember"."userId" = auth.uid()
));

CREATE POLICY "Members read chat"
ON "Message" FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "BookMember"
  WHERE "BookMember"."bookId" = "Message"."bookId"
    AND "BookMember"."userId" = auth.uid()
));

CREATE POLICY "Members read summary tasks"
ON "SummaryTask" FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "BookMember"
  WHERE "BookMember"."bookId" = "SummaryTask"."bookId"
    AND "BookMember"."userId" = auth.uid()
));

CREATE POLICY "Members read summaries"
ON "Summary" FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM "BookMember"
  WHERE "BookMember"."bookId" = "Summary"."bookId"
    AND "BookMember"."userId" = auth.uid()
));

ALTER PUBLICATION supabase_realtime ADD TABLE "Message", "Comment", "SummaryTask", "Summary";
