import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonBody, prismaError } from "@/lib/apiError";

export async function GET() {
  try {
    const user = await authenticatedUser();
    if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
    await ensureProfile(user);
    const summaries = await prisma.personalSummary.findMany({
      where: { authorId: user.id },
      orderBy: { updatedAt: "desc" },
    });
    return NextResponse.json({ summaries });
  } catch (error) {
    return NextResponse.json({ detail: prismaError(error) }, { status: 503 });
  }
}

export async function POST(request) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const body = await jsonBody(request);
  const title = (body.title || "").trim();
  const content = (body.content || "").trim();
  if (!title || !content) {
    return NextResponse.json({ detail: "Title and summary content are required." }, { status: 400 });
  }
  const summary = await prisma.personalSummary.create({
    data: {
      authorId: user.id,
      bookTitle: (body.bookTitle || "").trim() || "Untitled book",
      chapter: (body.chapter || "").trim() || null,
      section: (body.section || "").trim() || null,
      title,
      content,
      source: body.source || "manual",
    },
  });
  return NextResponse.json({ summary }, { status: 201 });
}
