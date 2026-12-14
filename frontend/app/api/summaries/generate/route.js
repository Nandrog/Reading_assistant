import { NextResponse } from "next/server";
import { authenticatedUser } from "@/lib/auth";

export async function POST(request) {
  const user = await authenticatedUser();
  if (!user) return NextResponse.json({ detail: "Sign in required." }, { status: 401 });
  const body = await request.json();
  const text = (body.text || "").trim();
  if (!text) return NextResponse.json({ detail: "Paste a chapter or section to summarize." }, { status: 400 });
  if (text.length > 20000) return NextResponse.json({ detail: "The text is too long. Keep it under 20,000 characters." }, { status: 400 });

  const response = await fetch(`${process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1"}/chat/completions`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.LLM_MODEL || "openai/gpt-oss-120b",
      messages: [
        { role: "system", content: "Create a clear, accurate study summary. Preserve key terms, headings and important examples. Use short sections and end with 3-5 study questions." },
        { role: "user", content: text },
      ],
      temperature: 0.2,
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    return NextResponse.json({ detail: data?.error?.message || "The summary service is unavailable." }, { status: 502 });
  }
  return NextResponse.json({ content: data.choices?.[0]?.message?.content || "" });
}
