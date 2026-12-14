import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function POST(request, { params }) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const { bookId } = await params;
  const membership = await prisma.bookMember.findUnique({
    where: { bookId_userId: { bookId, userId: user.id } },
  });
  if (!membership || membership.role !== "owner") {
    return NextResponse.json({ detail: "Only the owner can share this book." }, { status: 403 });
  }
  const body = await request.json();
  const email = (body.email || "").trim().toLowerCase();
  const role = body.role === "editor" ? "editor" : body.role === "reader" ? "reader" : null;
  if (!email || !role) return NextResponse.json({ detail: "Email and a valid role are required." }, { status: 400 });

  const target = await prisma.user.findUnique({ where: { email } });
  if (!target) return NextResponse.json({ detail: "The user must create an account first." }, { status: 404 });
  const shared = await prisma.bookMember.upsert({
    where: { bookId_userId: { bookId, userId: target.id } },
    create: { bookId, userId: target.id, role },
    update: { role },
  });
  return NextResponse.json({ member: shared });
}
