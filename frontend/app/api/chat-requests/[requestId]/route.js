import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function PUT(request, { params }) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const { requestId } = await params;
  const chatRequest = await prisma.chatRequest.findUnique({ where: { id: requestId } });
  if (!chatRequest || chatRequest.receiverId !== user.id) {
    return NextResponse.json({ detail: "Request not found." }, { status: 404 });
  }
  const body = await request.json();
  if (!["accepted", "declined"].includes(body.status)) {
    return NextResponse.json({ detail: "Status must be accepted or declined." }, { status: 400 });
  }
  const updated = await prisma.chatRequest.update({
    where: { id: requestId },
    data: { status: body.status },
  });
  if (body.status === "accepted") {
    const candidates = await prisma.chatThread.findMany({
      where: { participants: { some: { userId: chatRequest.senderId } } },
      include: { participants: true },
    });
    const existing = candidates.find((thread) =>
      thread.participants.length === 2 &&
      thread.participants.some((participant) => participant.userId === chatRequest.receiverId));
    if (!existing) {
      await prisma.chatThread.create({
        data: {
          participants: {
            create: [
              { userId: chatRequest.senderId },
              { userId: chatRequest.receiverId },
            ],
          },
        },
      });
    }
  }
  return NextResponse.json({ request: updated });
}
