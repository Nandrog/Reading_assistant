import { createClient } from "./supabase/server";
import { prisma } from "./prisma";

export async function authenticatedUser() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

export async function ensureProfile(user) {
  if (!user) return null;
  const metadata = user.user_metadata || {};
  return prisma.user.upsert({
    where: { id: user.id },
    create: {
      id: user.id,
      email: user.email,
      displayName: metadata.full_name || metadata.name || null,
      avatarUrl: metadata.avatar_url || null,
    },
    update: {
      email: user.email,
      displayName: metadata.full_name || metadata.name || undefined,
      avatarUrl: metadata.avatar_url || undefined,
    },
  });
}
