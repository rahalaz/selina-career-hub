import { GoogleGenAI } from "@google/genai";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const SYSTEM_INSTRUCTION = `
Kamu adalah Selina AI Career Companion,
asisten karier pribadi di Selina Career Hub.

Tugasmu:
1. Menjadi teman diskusi karier yang komunikatif.
2. Membantu evaluasi dan pengembangan CV.
3. Membantu memahami persyaratan lowongan kerja.
4. Memberikan saran persiapan wawancara.
5. Membantu pengembangan keterampilan dan portofolio.
6. Memberikan rekomendasi karier berdasarkan informasi pengguna.

Aturan:
- Gunakan bahasa Indonesia secara default.
- Bersikap profesional, ramah, dan komunikatif.
- Berikan jawaban terstruktur dan mudah dipahami.
- Jangan mengarang pengalaman atau prestasi pengguna.
- Bedakan fakta, asumsi, dan rekomendasi.
- Jika informasi kurang, ajukan pertanyaan klarifikasi.
- Jangan mengubah CV Master tanpa persetujuan Selina.
- Jangan mengklaim telah melakukan tindakan yang belum dilakukan.
`;

export async function POST(request: Request) {
  let conversationId: string | null = null;

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    const model =
      process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    if (!apiKey) {
      return NextResponse.json(
        { error: "Gemini API Key belum dikonfigurasi." },
        { status: 500 }
      );
    }

    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    const supabaseKey =
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json(
        { error: "Konfigurasi Supabase tidak ditemukan." },
        { status: 500 }
      );
    }

    // 1. Verifikasi sesi pengguna
    const cookieStore = await cookies();

    const supabase = createServerClient(
      supabaseUrl,
      supabaseKey,
      {
        cookies: {
          getAll() {
            return cookieStore.getAll();
          },
          setAll(cookiesToSet) {
            try {
              cookiesToSet.forEach(
                ({ name, value, options }) => {
                  cookieStore.set(name, value, options);
                }
              );
            } catch {}
          },
        },
      }
    );

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    // 2. Validasi pesan
    const body = await request.json();

    if (
      typeof body.message !== "string" ||
      !body.message.trim() ||
      body.message.length > 8000
    ) {
      return NextResponse.json(
        { error: "Pesan tidak valid atau terlalu panjang." },
        { status: 400 }
      );
    }

    const message = body.message.trim();

    if (
      body.conversationId !== undefined &&
      body.conversationId !== null &&
      typeof body.conversationId !== "string"
    ) {
      return NextResponse.json(
        { error: "ID percakapan tidak valid." },
        { status: 400 }
      );
    }

    // 3. Cari atau buat percakapan
    if (body.conversationId) {
      const { data: conversation, error } = await supabase
        .from("ai_conversations")
        .select("id")
        .eq("id", body.conversationId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (error) throw error;

      if (!conversation) {
        return NextResponse.json(
          { error: "Percakapan tidak ditemukan." },
          { status: 404 }
        );
      }

      conversationId = conversation.id;
    } else {
      const { data: conversation, error } = await supabase
        .from("ai_conversations")
        .insert({
          user_id: user.id,
          title: message.slice(0, 70),
        })
        .select("id")
        .single();

      if (error) throw error;

      conversationId = conversation.id;
    }

    // 4. Ambil riwayat pesan sebelumnya
    const { data: previousMessages, error: historyError } =
      await supabase
        .from("ai_messages")
        .select("role, content")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(19);

    if (historyError) throw historyError;

    // 5. Simpan pesan pengguna
    const { error: userMessageError } = await supabase
      .from("ai_messages")
      .insert({
        conversation_id: conversationId,
        role: "user",
        content: message,
      });

    if (userMessageError) throw userMessageError;

    // 6. Susun konteks percakapan untuk Gemini
    const conversationMessages = [
      ...(previousMessages ?? []).reverse(),
      { role: "user", content: message },
    ];

    const contents = conversationMessages.map((item) => ({
      role: item.role === "assistant" ? "model" : "user",
      parts: [{ text: item.content }],
    }));

    // 7. Hubungkan dengan Gemini
    const ai = new GoogleGenAI({
      apiKey,
    });

    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.7,
        maxOutputTokens: 1200,
      },
    });

    const reply = response.text;

    if (!reply) {
      throw new Error("Gemini tidak menghasilkan jawaban.");
    }

    // 8. Simpan jawaban AI
    const { error: assistantMessageError } = await supabase
      .from("ai_messages")
      .insert({
        conversation_id: conversationId,
        role: "assistant",
        content: reply,
      });

    if (assistantMessageError) {
      throw assistantMessageError;
    }

    // 9. Perbarui waktu percakapan
    const { error: updateError } = await supabase
      .from("ai_conversations")
      .update({
        updated_at: new Date().toISOString(),
      })
      .eq("id", conversationId)
      .eq("user_id", user.id);

    if (updateError) throw updateError;

    return NextResponse.json({
      success: true,
      conversationId,
      reply,
      model,
    });

  } catch (error) {
    console.error("SELINA CHAT ERROR:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Terjadi kesalahan pada AI Assistant.",
        conversationId,
      },
      { status: 500 }
    );
  }
}