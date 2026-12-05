import { GoogleGenAI } from "@google/genai";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import mammoth from "mammoth";

export const runtime = "nodejs";

const SYSTEM_INSTRUCTION = `
Kamu adalah Selina AI CV Intelligence,
ahli analisis CV dan pengembangan karier.

Tugas:
1. Menganalisis struktur dan isi CV.
2. Mengidentifikasi kemampuan teknis dan nonteknis.
3. Mengidentifikasi pendidikan dan pengalaman.
4. Menemukan kelebihan dan kekurangan CV.
5. Memberikan rekomendasi perbaikan.
6. Memberikan saran pengembangan karier.

Aturan:
- Gunakan bahasa Indonesia.
- Analisis berdasarkan informasi yang benar-benar tertulis.
- Jangan mengarang pengalaman atau keterampilan.
- Jangan menyimpulkan informasi yang tidak tersedia.
- Berikan evaluasi secara objektif dan profesional.
- Berikan rekomendasi yang konkret dan dapat dilakukan.
- Jangan mengubah dokumen asli pengguna.

Format hasil:
1. Ringkasan Profil
2. Pendidikan
3. Pengalaman
4. Hard Skills
5. Soft Skills
6. Kelebihan CV
7. Hal yang Perlu Diperbaiki
8. Rekomendasi Pengembangan Karier
9. Kesimpulan
`;

export async function POST() {
  try {
    const apiKey = process.env.GEMINI_API_KEY;

    const model =
      process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL;

    const supabaseKey =
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (!apiKey) {
      throw new Error("Gemini API Key belum dikonfigurasi.");
    }

    if (!supabaseUrl || !supabaseKey) {
      throw new Error("Konfigurasi Supabase tidak ditemukan.");
    }

    // 1. Verifikasi pengguna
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

    // 2. Ambil CV Master yang aktif
    const { data: document, error: documentError } =
      await supabase
        .from("cv_master_documents")
        .select(`
          id,
          original_filename,
          storage_path,
          mime_type,
          file_size,
          document_version
        `)
        .eq("user_id", user.id)
        .eq("is_active", true)
        .maybeSingle();

    if (documentError) throw documentError;

    if (!document) {
      return NextResponse.json(
        { error: "CV Master aktif tidak ditemukan." },
        { status: 404 }
      );
    }

    // 3. Validasi ukuran dokumen
    if (document.file_size > 10 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Ukuran CV melebihi batas 10 MB." },
        { status: 413 }
      );
    }

    // 4. Download dokumen dari Supabase Storage
    const { data: file, error: downloadError } =
      await supabase.storage
        .from("cv-master")
        .download(document.storage_path);

    if (downloadError) throw downloadError;

    if (!file) {
      throw new Error("File CV tidak ditemukan di Storage.");
    }

    const buffer = Buffer.from(
      await file.arrayBuffer()
    );

    // 5. Siapkan dokumen untuk Gemini
    const isPdf =
      document.mime_type === "application/pdf";

    const isDocx =
      document.mime_type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    let contents;

    if (isPdf) {
      contents = [
        {
          role: "user" as const,
          parts: [
            {
              text: `Analisis CV berikut secara menyeluruh.

Nama file: ${document.original_filename}
Versi: ${document.document_version}

Berikan hasil analisis sesuai format yang ditentukan.`,
            },
            {
              inlineData: {
                mimeType: "application/pdf",
                data: buffer.toString("base64"),
              },
            },
          ],
        },
      ];
    } else if (isDocx) {
      const extracted = await mammoth.extractRawText({
        buffer,
      });

      const cvText = extracted.value.trim();

      if (!cvText) {
        throw new Error(
          "Tidak ditemukan teks dalam dokumen CV."
        );
      }

      if (cvText.length > 100000) {
        throw new Error(
          "Isi CV terlalu panjang untuk diproses sekaligus."
        );
      }

      contents = [
        {
          role: "user" as const,
          parts: [
            {
              text: `
Analisis CV berikut secara menyeluruh.

Nama file: ${document.original_filename}
Versi: ${document.document_version}

ISI CV:

${cvText}

Berikan hasil analisis sesuai format yang ditentukan.
              `,
            },
          ],
        },
      ];
    } else {
      throw new Error(
        "Format dokumen tidak didukung. Gunakan PDF atau DOCX."
      );
    }

    // 6. Hubungkan dengan Gemini
    const ai = new GoogleGenAI({
      apiKey,
    });

    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.3,
        maxOutputTokens: 1800,
      },
    });

    const analysis = response.text;

    if (!analysis) {
      throw new Error(
        "Gemini tidak menghasilkan analisis CV."
      );
    }
    const { data: savedAnalysis, error: saveError } =
      await supabase
        .from("cv_analysis_results")
        .insert({
          user_id: user.id,
          cv_document_id: document.id,
          analysis: analysis,
          model: model,
        })
        .select("id, created_at")
        .single();

    if (saveError) {
      throw saveError;
    }

    // 7. Kirim hasil analisis ke frontend
    return NextResponse.json({
  success: true,
  analysis,
  analysisId: savedAnalysis.id,
  createdAt: savedAnalysis.created_at,
  filename: document.original_filename,
  documentVersion: document.document_version,
  model,
});

  } catch (error) {
    console.error("CV ANALYSIS ERROR:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Terjadi kesalahan saat menganalisis CV.",
      },
      { status: 500 }
    );
  }
}