import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { jsonBody, prismaError } from "@/lib/apiError";

export async function GET() {
  try {
    const user = await authenticatedUser();
    if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
    return NextResponse.json({ profile: await ensureProfile(user) });
  } catch (error) {
    return NextResponse.json({ detail: prismaError(error) }, { status: 503 });
  }
}

export async function PUT(request) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const body = await jsonBody(request);
  const profile = await prisma.user.update({
    where: { id: user.id },
    data: {
      displayName: typeof body.displayName === "string" ? body.displayName.trim() || null : undefined,
      avatarUrl: typeof body.avatarUrl === "string" ? body.avatarUrl.trim() || null : undefined,
    },
  });
  return NextResponse.json({ profile });
}
