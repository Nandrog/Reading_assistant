import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const memberships = await prisma.bookMember.findMany({
    where: { userId: user.id },
    include: {
      book: {
        include: {
          owner: true,
          members: { include: { user: true } },
          _count: { select: { comments: true, messages: true, tasks: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ books: memberships.map((membership) => ({
    ...membership.book,
    role: membership.role,
  })) });
}

export async function POST(request) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  const profile = await ensureProfile(user);
  const body = await request.json();
  const title = (body.title || "").trim();
  if (!title) return NextResponse.json({ detail: "A book title is required." }, { status: 400 });

  const book = await prisma.book.create({
    data: {
      title,
      description: (body.description || "").trim() || null,
      pdfUrl: (body.pdfUrl || "").trim() || null,
      ownerId: profile.id,
      members: {
        create: { userId: profile.id, role: "owner" },
      },
    },
  });
  return NextResponse.json({ book }, { status: 201 });
}
