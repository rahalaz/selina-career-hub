import { GoogleGenAI } from "@google/genai";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

export const runtime = "nodejs";

type JobRecord = {
  id: string;
  company: string;
  position: string;
  description: string | null;
  requirements: string | null;
  source_table: "job_opportunities" | "job_listings";
};

type AIReview = {
  analysis_summary: string;
  strengths: string[];
  gaps: string[];
  recommendations: Array<{
    area: string;
    current: string;
    proposed: string;
    reason: string;
  }>;
  revised_cv: string;
};

function firstString(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function normalizeJob(row: Record<string, unknown>, source: JobRecord["source_table"]): JobRecord {
  return {
    id: String(row.id ?? ""),
    company: firstString(row, ["company", "company_name", "employer", "organization", "companyName"]) || "Company not specified",
    position: firstString(row, ["position", "title", "job_title", "role", "job_position"]) || "Position not specified",
    description: firstString(row, ["description", "job_description", "summary", "overview"]) || null,
    requirements: firstString(row, ["requirements", "qualifications", "qualification", "required_skills", "job_requirements"]) || null,
    source_table: source,
  };
}

function extractContactHeader(text: string) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const firstLine = lines[0] ?? "";
  const looksLikeName = firstLine.length > 1 && firstLine.length <= 90 && !/@|https?:\/\//i.test(firstLine) && !/^(curriculum vitae|resume|cv|professional summary|profile)$/i.test(firstLine);
  const nameLine = looksLikeName ? firstLine : "";
  const contactPattern = /@|linkedin\.com|github\.com|https?:\/\/|(?:\+?\d[\d\s().-]{7,}\d)/i;
  const contactLines = lines.filter((line) => {
    if (!contactPattern.test(line)) return false;
    const digits = line.replace(/\D/g, "").length;
    return /@|linkedin\.com|github\.com|https?:\/\//i.test(line) || digits >= 9;
  });
  const header = [nameLine, ...contactLines].filter((line, index, all) => line && all.indexOf(line) === index).join("\n");
  const body = lines.filter((line) => {
    if (line === nameLine) return false;
    if (!contactPattern.test(line)) return true;
    const digits = line.replace(/\D/g, "").length;
    return !(/@|linkedin\.com|github\.com|https?:\/\//i.test(line) || digits >= 9);
  });
  return { header, body: body.join("\n") };
}

function redactContactDetails(text: string) {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL REDACTED]")
    .replace(/https?:\/\/(?:www\.)?(?:linkedin\.com|github\.com)\/[^\s)]+/gi, "[PROFILE LINK REDACTED]")
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, (match) => match.replace(/\D/g, "").length >= 9 ? "[PHONE NUMBER REDACTED]" : match)
    .replace(/^(?:address|alamat|home address)\s*:.+$/gim, "[ADDRESS REDACTED]")
    .replace(/^.*\b(?:Jl\.?|Jalan|Street|St\.?|Road|Rd\.?|Apartment|Apt\.?)\b.*$/gim, "[ADDRESS REDACTED]");
}

async function extractCVText(buffer: Buffer, mimeType: string) {
  if (mimeType === "application/pdf") {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: true });
    const text = Array.isArray(result.text) ? result.text.join("\n") : result.text;
    if (!text?.trim()) throw new Error("Teks PDF tidak dapat dibaca. Gunakan PDF berbasis teks atau unggah DOCX.");
    return text.trim();
  }
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const result = await mammoth.extractRawText({ buffer });
    if (!result.value.trim()) throw new Error("Tidak ditemukan teks dalam dokumen CV.");
    return result.value.trim();
  }
  throw new Error("Format CV tidak didukung. Gunakan PDF atau DOCX.");
}

function parseAIReview(raw: string): AIReview {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned) as Partial<AIReview>;
  if (typeof parsed.revised_cv !== "string" || !parsed.revised_cv.trim()) throw new Error("Respons AI tidak memuat revised_cv yang valid.");
  return {
    analysis_summary: typeof parsed.analysis_summary === "string" ? parsed.analysis_summary : "Analisis selesai.",
    strengths: Array.isArray(parsed.strengths) ? parsed.strengths.filter((x): x is string => typeof x === "string") : [],
    gaps: Array.isArray(parsed.gaps) ? parsed.gaps.filter((x): x is string => typeof x === "string") : [],
    recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations.filter((x): x is AIReview["recommendations"][number] => !!x && typeof x === "object" && typeof x.area === "string" && typeof x.proposed === "string") : [],
    revised_cv: parsed.revised_cv.trim(),
  };
}

async function findJob(supabase: any, jobId: string): Promise<JobRecord | null> {
  // Job Opportunities is the primary website source. Fall back to legacy Job Listings.
  for (const table of ["job_opportunities", "job_listings"] as const) {
    const { data, error } = await supabase.from(table).select("*").eq("id", jobId).maybeSingle();
    if (!error && data) return normalizeJob(data as Record<string, unknown>, table);
  }
  return null;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const jobId = typeof body.jobId === "string" && body.jobId ? body.jobId : null;
    const documentId = typeof body.documentId === "string" && body.documentId ? body.documentId : null;
    const customJobDescription = typeof body.jobDescription === "string" ? body.jobDescription.trim() : "";
    const reviewerNotes = typeof body.reviewerNotes === "string" ? body.reviewerNotes.trim() : "";
    const consent = body.consent === true;

    if (!consent) return NextResponse.json({ error: "Persetujuan pemrosesan AI wajib diberikan." }, { status: 400 });
    if (!documentId && !jobId && !customJobDescription) return NextResponse.json({ error: "Pilih lowongan terlebih dahulu." }, { status: 400 });
    if (documentId && !reviewerNotes) return NextResponse.json({ error: "Tuliskan bagian yang perlu diperbaiki agar AI dapat merevisi dengan tepat." }, { status: 400 });

    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY belum dikonfigurasi.");
    if (!supabaseUrl || !supabaseKey) throw new Error("Konfigurasi Supabase tidak ditemukan.");

    const cookieStore = await cookies();
    const supabase = createServerClient(supabaseUrl, supabaseKey, {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (items) => { try { items.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { /* Server Component context may not allow cookie writes. */ } },
      },
    });

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Silakan login terlebih dahulu." }, { status: 401 });

    let originalText = "";
    let sourceFileName = "";
    let sourceFilePath = "";
    let sourceMimeType = "";
    let sourceCVVersion: number | null = null;
    let job: JobRecord | null = null;
    let existingSnapshot: Record<string, unknown> = {};
    let title = "Tailored CV";
    let existingTargetJobId: string | null = null;

    if (documentId) {
      const { data: existing, error } = await supabase.from("cv_studio_documents").select("*").eq("id", documentId).eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      if (!existing) return NextResponse.json({ error: "Dokumen sumber revisi tidak ditemukan." }, { status: 404 });
      originalText = String(existing.original_text ?? "");
      sourceFileName = String(existing.original_file_name ?? "CV Master");
      sourceFilePath = String(existing.original_file_path ?? "");
      sourceMimeType = String(existing.original_file_type ?? "");
      existingSnapshot = (existing.job_snapshot ?? {}) as Record<string, unknown>;

      // Older studio rows may not have original_text saved. Recover it from the
      // private CV Master object rather than failing with an empty-source error.
      if (!originalText.trim() && sourceFilePath && sourceMimeType) {
        const { data: sourceFile, error: downloadError } = await supabase.storage
          .from("cv-master")
          .download(sourceFilePath);
        if (downloadError) throw downloadError;
        if (!sourceFile) {
          throw new Error("File CV sumber tidak ditemukan di Storage bucket cv-master.");
        }
        originalText = await extractCVText(
          Buffer.from(await sourceFile.arrayBuffer()),
          sourceMimeType
        );
      }
      title = String(existing.title ?? title);
      existingTargetJobId = typeof existing.target_job_id === "string" ? existing.target_job_id : null;
      const savedJobId = existingTargetJobId;
      if (savedJobId) job = await findJob(supabase, savedJobId);
    } else {
      // Multiple rows may be marked active during upload/version transitions.
      // Always choose the newest active master CV instead of using maybeSingle on all rows.
      const { data: masterCV, error: cvError } = await supabase
        .from("cv_master_documents")
        .select("id, original_filename, storage_path, mime_type, file_size, document_version, created_at")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .order("document_version", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cvError) throw cvError;
      if (!masterCV) return NextResponse.json({ error: "CV Master aktif tidak ditemukan. Upload CV Master terlebih dahulu." }, { status: 404 });
      if (Number(masterCV.file_size ?? 0) > 10 * 1024 * 1024) return NextResponse.json({ error: "Ukuran CV melebihi batas 10 MB." }, { status: 413 });
      sourceFileName = masterCV.original_filename;
      sourceFilePath = masterCV.storage_path;
      sourceMimeType = masterCV.mime_type;
      sourceCVVersion = masterCV.document_version;
      const { data: sourceFile, error: downloadError } = await supabase.storage.from("cv-master").download(masterCV.storage_path);
      if (downloadError) throw downloadError;
      if (!sourceFile) throw new Error("File CV Master tidak ditemukan di Storage bucket cv-master.");
      originalText = await extractCVText(Buffer.from(await sourceFile.arrayBuffer()), masterCV.mime_type);
    }

    if (!originalText.trim()) throw new Error("Teks CV sumber kosong atau belum tersimpan.");
    if (originalText.length > 100000) throw new Error("Isi CV terlalu panjang untuk diproses sekaligus.");

    if (jobId) {
      job = await findJob(supabase, jobId);
      if (!job) return NextResponse.json({ error: "Lowongan tidak ditemukan pada Job Opportunities maupun Job Listings." }, { status: 404 });
    }

    const snapshotDescription = typeof existingSnapshot.description === "string" ? existingSnapshot.description : "";
    const snapshotRequirements = typeof existingSnapshot.requirements === "string" ? existingSnapshot.requirements : "";
    const jobContext = [
      job?.position ? `Position: ${job.position}` : typeof existingSnapshot.position === "string" ? `Position: ${existingSnapshot.position}` : "",
      job?.company ? `Company: ${job.company}` : typeof existingSnapshot.company === "string" ? `Company: ${existingSnapshot.company}` : "",
      job?.description ?? snapshotDescription,
      job?.requirements ? `Requirements:\n${job.requirements}` : snapshotRequirements ? `Requirements:\n${snapshotRequirements}` : "",
      customJobDescription ? `Additional job details from Selina:\n${customJobDescription}` : typeof existingSnapshot.additional_description === "string" && existingSnapshot.additional_description ? `Additional job details from Selina:\n${existingSnapshot.additional_description}` : "",
    ].filter(Boolean).join("\n\n");
    const jobDescription = jobContext;
    if (!jobDescription.trim()) return NextResponse.json({ error: "Deskripsi dan persyaratan lowongan tidak tersedia." }, { status: 400 });
    if (jobDescription.length > 30000) return NextResponse.json({ error: "Deskripsi pekerjaan terlalu panjang (maksimal 30.000 karakter)." }, { status: 413 });

    const { header, body: cvBody } = extractContactHeader(originalText);
    const safeCVText = redactContactDetails(cvBody);
    const ai = new GoogleGenAI({ apiKey });
    const prompt = `You are an expert ATS CV analyst and professional CV editor.
Analyze the source CV against the target job, then recommend specific improvements and produce a complete tailored CV.
Rules: use only facts in the source CV; never invent experience, skills, tools, achievements, metrics, employers, dates, education, or certifications. Preserve factual details. Keep the CV language consistent with the source unless the target role clearly requires otherwise. Do not include contact details; they will be restored locally. Keep recommendations actionable and evidence-based.
Return ONLY valid JSON with this exact shape:
{
 "analysis_summary": "short assessment",
 "strengths": ["..."],
 "gaps": ["..."],
 "recommendations": [{"area":"...","current":"...","proposed":"...","reason":"..."}],
 "revised_cv": "complete revised CV in Markdown"
}

SOURCE CV (contact details redacted):
${safeCVText}

TARGET JOB:
${jobDescription}

${reviewerNotes ? `SELINA'S REVISION FEEDBACK (must address without inventing facts):\n${reviewerNotes}\n` : ""}`;

    const response = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 7000 },
    });
    const raw = response.text?.trim();
    if (!raw) throw new Error("Gemini tidak menghasilkan analisis dan revisi.");
    const review = parseAIReview(raw);
    const revisedContent = [header, review.revised_cv].filter(Boolean).join("\n\n");

    const { data: latest, error: versionError } = await supabase.from("cv_studio_documents").select("version").eq("user_id", user.id).order("version", { ascending: false }).limit(1).maybeSingle();
    if (versionError) throw versionError;
    const nextVersion = (latest?.version ?? 0) + 1;
    const resolvedCompany = job?.company || (typeof existingSnapshot.company === "string" ? existingSnapshot.company : null);
    const resolvedPosition = job?.position || (typeof existingSnapshot.position === "string" ? existingSnapshot.position : null);
    const resolvedJobId = job?.id || existingTargetJobId;
    const resolvedTitle = resolvedPosition ? `${resolvedPosition}${resolvedCompany ? ` — ${resolvedCompany}` : ""}` : title;
    const nextSnapshot = {
      ...existingSnapshot,
      company: resolvedCompany,
      position: resolvedPosition,
      description: job?.description || snapshotDescription || customJobDescription || null,
      additional_description: customJobDescription || (typeof existingSnapshot.additional_description === "string" ? existingSnapshot.additional_description : null),
      requirements: job?.requirements || snapshotRequirements || null,
      source_table: job?.source_table || existingSnapshot.source_table || null,
      ai_analysis: {
        analysis_summary: review.analysis_summary,
        strengths: review.strengths,
        gaps: review.gaps,
        recommendations: review.recommendations,
        generated_at: new Date().toISOString(),
      },
      captured_at: new Date().toISOString(),
    };

    const { data: savedDocument, error: saveError } = await supabase.from("cv_studio_documents").insert({
      user_id: user.id,
      title: resolvedTitle,
      original_file_name: sourceFileName,
      original_file_path: sourceFilePath,
      original_file_type: sourceMimeType,
      original_text: originalText,
      target_job_id: resolvedJobId,
      target_company: resolvedCompany,
      target_position: resolvedPosition,
      job_snapshot: nextSnapshot,
      revised_content: revisedContent,
      reviewer_notes: reviewerNotes || null,
      status: "ai_revised",
      version: nextVersion,
      approved_by: null,
      approved_at: null,
    }).select("id, title, original_file_name, revised_content, status, version, created_at, job_snapshot").single();
    if (saveError) throw saveError;

    return NextResponse.json({ success: true, document: savedDocument, sourceCVVersion, model });
  } catch (error) {
    console.error("CV STUDIO REWRITE ERROR:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Terjadi kesalahan saat menganalisis dan merevisi CV." }, { status: 500 });
  }
}
