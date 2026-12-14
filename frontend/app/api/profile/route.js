import { NextResponse } from "next/server";
import { authenticatedUser, ensureProfile } from "@/lib/auth";

export async function GET() {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  return NextResponse.json({ profile: await ensureProfile(user) });
}
