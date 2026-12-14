import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function POST(request, { params }) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const { bookId } = await params;
  const access = await prisma.bookMember.findUnique({
    where: { bookId_userId: { bookId, userId: user.id } },
  });
  if (!access) return NextResponse.json({ detail: "You do not have access to this book." }, { status: 403 });
  const book = await prisma.book.findUnique({
    where: { id: bookId },
    include: {
      comments: { include: { author: true }, orderBy: { createdAt: "asc" } },
      messages: { include: { sender: true }, orderBy: { createdAt: "asc" } },
      tasks: { include: { assignee: true, summaries: { include: { author: true } } } },
    },
  });
  const body = await request.json().catch(() => ({}));
  const lines = [
    `# ${book.title} — Discussion Summary`,
    "",
    "## Summary tasks",
    ...book.tasks.map((task) => `- ${task.title}: ${task.status}${task.assignee ? ` (${task.assignee.displayName || task.assignee.email})` : ""}`),
    "",
    "## Discussion",
    ...book.comments.map((item) => `- ${item.author.displayName || item.author.email}: ${item.body}`),
    "",
    "## Chat",
    ...book.messages.map((item) => `- ${item.sender.displayName || item.sender.email}: ${item.body}`),
  ];
  const content = lines.join("\n");
  const summary = await prisma.summary.create({
    data: {
      bookId,
      authorId: user.id,
      title: body.title || `${book.title} discussion`,
      source: "discussion",
      content,
    },
  });
  return NextResponse.json({ summary });
}
