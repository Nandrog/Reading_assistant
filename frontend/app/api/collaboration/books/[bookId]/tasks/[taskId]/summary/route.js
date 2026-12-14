import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function PUT(request, { params }) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const { bookId, taskId } = await params;
  const task = await prisma.summaryTask.findFirst({
    where: { id: taskId, bookId },
  });
  if (!task) return NextResponse.json({ detail: "Task not found." }, { status: 404 });
  if (task.assigneeId !== user.id) {
    return NextResponse.json({ detail: "This summary task is assigned to another member." }, { status: 403 });
  }
  const body = await request.json();
  const content = (body.content || "").trim();
  if (!content) return NextResponse.json({ detail: "Summary text is required." }, { status: 400 });
  const summary = await prisma.summary.upsert({
    where: { taskId },
    create: { bookId, taskId, authorId: user.id, content },
    update: { content },
  });
  await prisma.summaryTask.update({
    where: { id: taskId },
    data: { status: body.status || "in_progress" },
  });
  return NextResponse.json({ summary });
}
