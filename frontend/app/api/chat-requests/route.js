import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const requests = await prisma.chatRequest.findMany({
    where: { OR: [{ senderId: user.id }, { receiverId: user.id }] },
    include: { sender: true, receiver: true },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ requests });
}

export async function POST(request) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const body = await request.json();
  if (!body.receiverId) return NextResponse.json({ detail: "Choose a user." }, { status: 400 });
  if (body.receiverId === user.id) return NextResponse.json({ detail: "You cannot chat with yourself." }, { status: 400 });
  const chatRequest = await prisma.chatRequest.upsert({
    where: { senderId_receiverId: { senderId: user.id, receiverId: body.receiverId } },
    create: { senderId: user.id, receiverId: body.receiverId },
    update: { status: "pending" },
  });
  return NextResponse.json({ request: chatRequest }, { status: 201 });
}
