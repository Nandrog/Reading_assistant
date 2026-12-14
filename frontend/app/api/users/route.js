import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(request) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  await ensureProfile(user);
  const search = (new URL(request.url).searchParams.get("search") || "").trim();
  const users = await prisma.user.findMany({
    where: {
      id: { not: user.id },
      ...(search ? {
        OR: [
          { displayName: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
        ],
      } : {}),
    },
    select: { id: true, displayName: true, email: true, avatarUrl: true },
    take: 24,
    orderBy: { displayName: "asc" },
  });
  return NextResponse.json({ users });
}
