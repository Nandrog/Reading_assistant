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
  const body = await request.json();
  const text = (body.body || "").trim();
  if (!text) return NextResponse.json({ detail: "Comment text is required." }, { status: 400 });
  const comment = await prisma.comment.create({
    data: { bookId, authorId: user.id, sectionId: body.sectionId || null, body: text },
    include: { author: true },
  });
  return NextResponse.json({ comment }, { status: 201 });
}
