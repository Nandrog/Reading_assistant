import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

async function member(bookId, userId) {
  return prisma.bookMember.findUnique({
    where: { bookId_userId: { bookId, userId } },
  });
}

export async function POST(request, { params }) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const { bookId } = await params;
  const access = await member(bookId, user.id);
  if (!access || access.role === "reader") {
    return NextResponse.json({ detail: "You cannot assign summary work." }, { status: 403 });
  }
  const body = await request.json();
  const title = (body.title || "").trim();
  if (!title) return NextResponse.json({ detail: "Task title is required." }, { status: 400 });
  const assigneeId = body.assigneeId || null;
  if (assigneeId) {
    const assignee = await member(bookId, assigneeId);
    if (!assignee) return NextResponse.json({ detail: "Assignee is not a book member." }, { status: 400 });
  }
  const task = await prisma.summaryTask.create({
    data: {
      bookId,
      title,
      sectionLabel: (body.sectionLabel || "").trim() || null,
      assigneeId,
    },
    include: { assignee: true },
  });
  return NextResponse.json({ task }, { status: 201 });
}
