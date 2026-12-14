import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(_request, { params }) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const { bookId } = await params;
  const membership = await prisma.bookMember.findUnique({
    where: { bookId_userId: { bookId, userId: user.id } },
  });
  if (!membership) return NextResponse.json({ detail: "You do not have access to this book." }, { status: 403 });
  const book = await prisma.book.findUnique({
    where: { id: bookId },
    include: {
      owner: true,
      members: { include: { user: true }, orderBy: { createdAt: "asc" } },
      tasks: { include: { assignee: true, summaries: { include: { author: true } } }, orderBy: { createdAt: "asc" } },
      comments: { include: { author: true }, orderBy: { createdAt: "asc" } },
      messages: { include: { sender: true }, orderBy: { createdAt: "asc" } },
    },
  });
  return NextResponse.json({ book: { ...book, role: membership.role } });
}
