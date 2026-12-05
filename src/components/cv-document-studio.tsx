"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type MasterCV = {
  id: string;
  original_filename: string;
  storage_path: string;
  mime_type: string;
  file_size: number;
  document_version: number;
};

type JobOption = {
  id: string;
  company: string;
  position: string;
  description: string | null;
  requirements: string | null;
};

type StudioDocument = {
  id: string;
  title: string;
  original_file_name: string | null;
  original_file_path: string | null;
  original_file_type: string | null;
  target_job_id: string | null;
  target_company: string | null;
  target_position: string | null;
  job_snapshot: {
    description?: string | null;
    requirements?: string | null;
    ai_analysis?: {
      analysis_summary?: string;
      strengths?: string[];
      gaps?: string[];
      recommendations?: Array<{ area: string; current?: string; proposed: string; reason?: string }>;
    };
  } | null;
  revised_content: string | null;
  docx_file_path: string | null;
  pdf_file_path: string | null;
  status: "draft" | "ai_revised" | "waiting_approval" | "approved" | "needs_revision";
  reviewer_notes: string | null;
  approved_by: string | null;
  approved_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

const STATUS_LABELS: Record<StudioDocument["status"], string> = {
  draft: "Draft",
  ai_revised: "AI revised — ready to review",
  waiting_approval: "Waiting for approval",
  approved: "Approved",
  needs_revision: "Needs revision",
};

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default function CVDocumentStudio() {
  const supabase = useMemo(() => createClient(), []);
  const [masterCV, setMasterCV] = useState<MasterCV | null>(null);
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [documents, setDocuments] = useState<StudioDocument[]>([]);
  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const [editedContent, setEditedContent] = useState("");
  const [selectedJobId, setSelectedJobId] = useState("");
  const [customJobDescription, setCustomJobDescription] = useState("");
  const [reviewerNotes, setReviewerNotes] = useState("");
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  const selectedDocument =
    documents.find((document) => document.id === selectedDocumentId) ?? null;

  useEffect(() => {
    let cancelled = false;

    async function loadStudio() {
      setLoading(true);
      setMessage("");
      setIsError(false);

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) throw authError;
        if (!user) throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");

        const [masterResult, documentsResult] = await Promise.all([
          supabase
            .from("cv_master_documents")
            .select("id, original_filename, storage_path, mime_type, file_size, document_version, created_at")
            .eq("user_id", user.id)
            .eq("is_active", true)
            .order("document_version", { ascending: false })
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("cv_studio_documents")
            .select(`
              id, title, original_file_name, original_file_path, original_file_type,
              target_job_id, target_company, target_position, job_snapshot,
              revised_content, docx_file_path, pdf_file_path, status, reviewer_notes,
              approved_by, approved_at, version, created_at, updated_at
            `)
            .eq("user_id", user.id)
            .order("created_at", { ascending: false }),
        ]);

        if (masterResult.error) throw masterResult.error;
        if (documentsResult.error) throw documentsResult.error;

        // One canonical catalog is shared by Job Matches and AI Document Studio.
        const { data: jobRows, error: jobsError } = await supabase
          .from("job_listings")
          .select("id, company, position, description, requirements");
        if (jobsError) throw jobsError;

        const normalize = (row: Record<string, unknown>): JobOption | null => {
          const pick = (keys: string[]) => {
            for (const key of keys) if (typeof row[key] === "string" && String(row[key]).trim()) return String(row[key]).trim();
            return "";
          };
          const id = String(row.id ?? "");
          const position = pick(["position", "title", "job_title", "role", "job_position"]);
          const company = pick(["company", "company_name", "employer", "organization"]);
          if (!id || !position) return null;
          return {
            id,
            position,
            company: company || "Company not specified",
            description: pick(["description", "job_description", "summary", "overview"]) || null,
            requirements: pick(["requirements", "qualifications", "qualification", "required_skills", "job_requirements"]) || null,
          };
        };

        if (cancelled) return;
        setMasterCV(masterResult.data as MasterCV | null);
        setJobs((jobRows ?? []).map((row) => normalize(row as Record<string, unknown>)).filter((job): job is JobOption => job !== null));

        const loadedDocuments = (documentsResult.data ?? []) as StudioDocument[];
        setDocuments(loadedDocuments);

        if (loadedDocuments.length > 0) {
          setSelectedDocumentId(loadedDocuments[0].id);
          setEditedContent(loadedDocuments[0].revised_content ?? "");
        } else {
          setSelectedDocumentId("");
          setEditedContent("");
        }
      } catch (error) {
        const dbError = error as {
          message?: string;
          code?: string;
          details?: string;
          hint?: string;
        };

        console.warn("CV STUDIO LOAD ERROR DETAIL:", {
          message:
            dbError.message ??
            (error instanceof Error ? error.message : String(error)),
          code: dbError.code,
          details: dbError.details,
          hint: dbError.hint,
        });

        const detail = [
          dbError.message ??
            (error instanceof Error ? error.message : String(error)),
          dbError.code ? `Kode: ${dbError.code}` : "",
          dbError.details,
          dbError.hint,
        ]
          .filter(Boolean)
          .join(" | ");

        if (!cancelled) {
          setMessage(
            `Gagal memuat CV Document Studio: ${
              detail || "Periksa koneksi database."
            }`
          );
          setIsError(true);
          setMasterCV(null);
          setJobs([]);
          setDocuments([]);
          setSelectedDocumentId("");
          setEditedContent("");
        }
      } finally {
        // Always leave the loading screen, including on Supabase errors.
        if (!cancelled) setLoading(false);
      }
    }

    void loadStudio();

    const channel = supabase
      .channel("cv-studio-job-listings-sync")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "job_opportunities" },
        () => void loadStudio()
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [supabase]);

  function selectDocument(id: string) {
    setSelectedDocumentId(id);
    const document = documents.find((item) => item.id === id);
    setEditedContent(document?.revised_content ?? "");
    setMessage("");
    setIsError(false);
  }

  async function reloadDocuments(preferredId?: string) {
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError) throw authError;
    if (!user) throw new Error("Sesi login tidak ditemukan.");

    const { data, error } = await supabase
      .from("cv_studio_documents")
      .select(`
        id, title, original_file_name, original_file_path, original_file_type,
        target_job_id, target_company, target_position, job_snapshot,
        revised_content, docx_file_path, pdf_file_path, status, reviewer_notes,
        approved_by, approved_at, version, created_at, updated_at
      `)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) throw error;

    const nextDocuments = (data ?? []) as StudioDocument[];
    setDocuments(nextDocuments);

    const nextId =
      preferredId && nextDocuments.some((item) => item.id === preferredId)
        ? preferredId
        : nextDocuments[0]?.id ?? "";

    setSelectedDocumentId(nextId);
    setEditedContent(
      nextDocuments.find((item) => item.id === nextId)?.revised_content ?? ""
    );
  }

  async function handleGenerate() {
    if (!masterCV) {
      setMessage("CV Master aktif belum tersedia. Upload CV Master terlebih dahulu.");
      setIsError(true);
      return;
    }

    if (!consent) {
      setMessage("Centang persetujuan pemrosesan AI sebelum mengirim CV ke Gemini.");
      setIsError(true);
      return;
    }

    if (!selectedJobId && !customJobDescription.trim()) {
      setMessage("Pilih lowongan atau tempel deskripsi pekerjaan terlebih dahulu.");
      setIsError(true);
      return;
    }

    setBusy(true);
    setMessage("Gemini sedang menyusun CV yang disesuaikan dengan pekerjaan...");
    setIsError(false);

    try {
      const response = await fetch("/api/cv-studio/rewrite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: selectedJobId || null,
          jobDescription: customJobDescription.trim(),
          consent,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Pembuatan CV revisi gagal.");
      }

      await reloadDocuments(result.document?.id);
      setMessage("CV revisi berhasil dibuat. Periksa seluruh isi sebelum mengirim untuk approval.");
      setIsError(false);
      setConsent(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Terjadi kesalahan saat membuat CV.");
      setIsError(true);
    } finally {
      setBusy(false);
    }
  }

  async function updateDocument(
    updates: Partial<StudioDocument>,
    successMessage: string,
    selectedId = selectedDocumentId
  ) {
    if (!selectedDocument) return;

    setBusy(true);
    setMessage("");
    setIsError(false);

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw authError;
      if (!user) throw new Error("Sesi login tidak ditemukan.");

      const { error } = await supabase
        .from("cv_studio_documents")
        .update({
          ...updates,
          updated_at: new Date().toISOString(),
        })
        .eq("id", selectedDocument.id)
        .eq("user_id", user.id);

      if (error) throw error;

      await reloadDocuments(selectedId);
      setMessage(successMessage);
      setIsError(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Perubahan gagal disimpan.");
      setIsError(true);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRevision() {
    if (!editedContent.trim()) {
      setMessage("Isi CV revisi tidak boleh kosong.");
      setIsError(true);
      return;
    }

    await updateDocument(
      {
        revised_content: editedContent,
        status: "ai_revised",
        approved_by: null,
        approved_at: null,
      },
      "Perubahan CV berhasil disimpan. Dokumen masih menunggu pemeriksaan Selina."
    );
  }

  async function handleSubmitForApproval() {
    if (!selectedDocument || !editedContent.trim()) return;

    await updateDocument(
      {
        revised_content: editedContent,
        status: "waiting_approval",
        approved_by: null,
        approved_at: null,
      },
      "CV berhasil ditandai untuk tahap approval."
    );
  }

  async function handleApprove() {
    if (!selectedDocument || selectedDocument.status !== "waiting_approval") return;

    setBusy(true);
    setMessage("");
    setIsError(false);

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw authError;
      if (!user) throw new Error("Sesi login tidak ditemukan.");

      const { error } = await supabase
        .from("cv_studio_documents")
        .update({
          revised_content: editedContent,
          status: "approved",
          approved_by: user.id,
          approved_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", selectedDocument.id)
        .eq("user_id", user.id);

      if (error) throw error;

      await reloadDocuments(selectedDocument.id);
      setMessage("Approval tersimpan. Ekspor Word dan PDF sekarang tersedia.");
      setIsError(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Approval gagal disimpan.");
      setIsError(true);
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestAIRevision() {
    if (!selectedDocument) return;
    if (!consent) {
      setMessage("Centang persetujuan pemrosesan AI sebelum meminta revisi.");
      setIsError(true);
      return;
    }
    if (!reviewerNotes.trim()) {
      setMessage("Tuliskan alasan penolakan atau bagian yang perlu diperbaiki.");
      setIsError(true);
      return;
    }

    setBusy(true);
    setMessage("Gemini sedang menganalisis masukan Selina dan membuat versi revisi baru...");
    setIsError(false);
    try {
      const response = await fetch("/api/cv-studio/rewrite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: selectedDocument.id,
          reviewerNotes: reviewerNotes.trim(),
          consent,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "AI gagal membuat revisi baru.");
      await reloadDocuments(result.document?.id);
      setReviewerNotes("");
      setConsent(false);
      setMessage("Revisi AI berhasil dibuat sebagai versi baru. Periksa analisis dan isi CV sebelum approval.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "AI gagal merevisi dokumen.");
      setIsError(true);
    } finally {
      setBusy(false);
    }
  }

  async function handleExport(format: "docx" | "pdf") {
    if (!selectedDocument || selectedDocument.status !== "approved") return;

    setBusy(true);
    setMessage("");
    setIsError(false);

    try {
      const response = await fetch("/api/cv-studio/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: selectedDocument.id,
          format,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || `Ekspor ${format.toUpperCase()} gagal.`);
      }

      if (!result.url) throw new Error("Tautan unduhan tidak tersedia.");

      window.location.assign(result.url);
      setMessage(`File ${format.toUpperCase()} berhasil disiapkan.`);
      await reloadDocuments(selectedDocument.id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Dokumen gagal diekspor.");
      setIsError(true);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <section className="history-section">
        <div className="history-empty">Memuat CV Document Studio...</div>
      </section>
    );
  }

  return (
    <section className="cv-studio">
      <div className="cv-studio-heading">
        <div>
          <span className="section-eyebrow">AI-POWERED DOCUMENT WORKSPACE</span>
          <h2>CV Document Studio</h2>
          <p>
            Buat CV yang disesuaikan dengan lowongan, tinjau hasilnya, lalu setujui
            sebelum mengekspor dokumen final.
          </p>
        </div>
        <span className="history-count">{documents.length} dokumen</span>
      </div>

      {message && (
        <div className={`upload-feedback ${isError ? "error" : ""}`} role="status">
          {message}
        </div>
      )}

      <div className="cv-studio-grid">
        <div className="cv-studio-card">
          <div className="cv-studio-card-heading">
            <span className="feature-icon icon-blue">▤</span>
            <div>
              <h3>1. Sumber CV dan pekerjaan</h3>
              <p>Gunakan CV Master aktif sebagai sumber informasi utama.</p>
            </div>
          </div>

          {masterCV ? (
            <div className="cv-studio-master">
              <strong>{masterCV.original_filename}</strong>
              <span>
                CV Master · Versi {masterCV.document_version} ·{" "}
                {(masterCV.file_size / (1024 * 1024)).toFixed(2)} MB
              </span>
            </div>
          ) : (
            <div className="history-empty">
              <strong>CV Master belum tersedia</strong>
              <p>
                Upload CV Master melalui menu My CV. Jika baru mengunggah versi
                baru, muat ulang halaman ini untuk membaca versi aktif terbaru.
              </p>
            </div>
          )}

          <label className="cv-studio-label" htmlFor="studio-job">
            Pilih lowongan dari Job Matches
          </label>
          <select
            id="studio-job"
            className="cv-studio-input"
            value={selectedJobId}
            onChange={(event) => setSelectedJobId(event.target.value)}
            disabled={busy || jobs.length === 0}
          >
            <option value="">
              {jobs.length
                ? "Pilih lowongan (opsional jika memakai deskripsi manual)"
                : "Belum ada lowongan — gunakan deskripsi manual"}
            </option>
            {jobs.map((job) => (
              <option key={job.id} value={job.id}>
                {job.position} — {job.company}
              </option>
            ))}
          </select>
          {jobs.length === 0 && (
            <p className="cv-studio-help" role="status">
              Katalog lowongan belum mengembalikan data yang dapat dipilih.
              Kamu tetap bisa menempel deskripsi pekerjaan secara manual.
            </p>
          )}

          <label className="cv-studio-label" htmlFor="studio-job-description">
            Deskripsi pekerjaan / persyaratan
          </label>
          <textarea
            id="studio-job-description"
            className="cv-studio-textarea"
            rows={6}
            value={customJobDescription}
            onChange={(event) => setCustomJobDescription(event.target.value)}
            placeholder="Tempel job description atau persyaratan pekerjaan di sini. Jika dikosongkan, sistem menggunakan detail lowongan yang dipilih."
          />

          <label className="cv-studio-consent">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />
            <span>
              Saya menyetujui teks CV dan persyaratan pekerjaan diproses oleh Google
              Gemini untuk membuat rekomendasi CV. Informasi kontak seperti email,
              nomor telepon, dan tautan profil akan disaring sebelum dikirim.
            </span>
          </label>

          <button
            type="button"
            className="primary-button cv-studio-generate"
            onClick={handleGenerate}
            disabled={busy || !masterCV || !consent}
          >
            {busy ? "Memproses..." : "✧ Generate tailored CV"}
          </button>
        </div>

        <div className="cv-studio-card">
          <div className="cv-studio-card-heading">
            <span className="feature-icon icon-purple">✎</span>
            <div>
              <h3>2. Review dan approval</h3>
              <p>Selina tetap memegang kendali atas isi dan keputusan akhir.</p>
            </div>
          </div>

          {documents.length > 0 && (
            <>
              <label className="cv-studio-label" htmlFor="studio-document">
                Pilih dokumen revisi
              </label>
              <select
                id="studio-document"
                className="cv-studio-input"
                value={selectedDocumentId}
                onChange={(event) => selectDocument(event.target.value)}
              >
                {documents.map((document) => (
                  <option key={document.id} value={document.id}>
                    V{document.version} · {document.title}
                  </option>
                ))}
              </select>
            </>
          )}

          {selectedDocument ? (
            <>
              <div className="cv-studio-document-meta">
                <div>
                  <strong>{selectedDocument.title}</strong>
                  <span>
                    {selectedDocument.target_position || "Target role belum dicatat"}
                    {selectedDocument.target_company
                      ? ` · ${selectedDocument.target_company}`
                      : ""}
                    {" · "}Dibuat {formatDate(selectedDocument.created_at)}
                  </span>
                </div>
                <span className={`cv-studio-status status-${selectedDocument.status}`}>
                  {STATUS_LABELS[selectedDocument.status]}
                </span>
              </div>

              {selectedDocument.job_snapshot?.ai_analysis && (
                <div className="cv-studio-ai-analysis">
                  <h4>AI Analysis & Recommendations</h4>
                  <p>{selectedDocument.job_snapshot.ai_analysis.analysis_summary}</p>
                  {!!selectedDocument.job_snapshot.ai_analysis.strengths?.length && (
                    <>
                      <strong>Strengths</strong>
                      <ul>{selectedDocument.job_snapshot.ai_analysis.strengths.map((item, index) => <li key={`strength-${index}`}>{item}</li>)}</ul>
                    </>
                  )}
                  {!!selectedDocument.job_snapshot.ai_analysis.gaps?.length && (
                    <>
                      <strong>Gaps to address</strong>
                      <ul>{selectedDocument.job_snapshot.ai_analysis.gaps.map((item, index) => <li key={`gap-${index}`}>{item}</li>)}</ul>
                    </>
                  )}
                  {!!selectedDocument.job_snapshot.ai_analysis.recommendations?.length && (
                    <div className="cv-studio-recommendations">
                      <strong>Recommended changes</strong>
                      {selectedDocument.job_snapshot.ai_analysis.recommendations.map((item, index) => (
                        <div className="cv-studio-recommendation" key={`recommendation-${index}`}>
                          <b>{item.area}</b>
                          {item.current && <p><b>Current:</b> {item.current}</p>}
                          <p><b>Proposed:</b> {item.proposed}</p>
                          {item.reason && <p><b>Reason:</b> {item.reason}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <label className="cv-studio-label" htmlFor="studio-revised-content">
                Isi CV revisi
              </label>
              <textarea
                id="studio-revised-content"
                className="cv-studio-editor"
                value={editedContent}
                onChange={(event) => setEditedContent(event.target.value)}
                readOnly={selectedDocument.status === "approved"}
                spellCheck
              />

              {selectedDocument.status !== "approved" ? (
                <div className="cv-studio-actions">
                  <button
                    type="button"
                    className="history-download"
                    onClick={handleSaveRevision}
                    disabled={busy}
                  >
                    Save changes
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={handleSubmitForApproval}
                    disabled={busy || !editedContent.trim()}
                  >
                    Send for approval
                  </button>
                </div>
              ) : (
                <div className="cv-studio-approved-note">
                  Approved{" "}
                  {selectedDocument.approved_at
                    ? `on ${formatDate(selectedDocument.approved_at)}`
                    : ""}
                </div>
              )}

              {selectedDocument.status === "waiting_approval" && (
                <button
                  type="button"
                  className="primary-button cv-studio-approve"
                  onClick={handleApprove}
                  disabled={busy}
                >
                  ✓ Approve CV and unlock export
                </button>
              )}

              {selectedDocument.status !== "approved" && (
                <div className="cv-studio-ai-revision-request">
                  <label className="cv-studio-label" htmlFor="studio-reviewer-notes">
                    Tidak setuju? Minta AI memperbaiki
                  </label>
                  <textarea
                    id="studio-reviewer-notes"
                    className="cv-studio-textarea"
                    rows={3}
                    value={reviewerNotes}
                    onChange={(event) => setReviewerNotes(event.target.value)}
                    placeholder="Contoh: pengalaman organisasi terlalu panjang, tonjolkan pengalaman administrasi, jangan mengubah data asli..."
                  />
                  <label className="cv-studio-consent">
                    <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                    <span>Saya menyetujui dokumen diproses kembali oleh Google Gemini untuk revisi.</span>
                  </label>
                  <button type="button" className="history-download" onClick={handleRequestAIRevision} disabled={busy || !reviewerNotes.trim() || !consent}>
                    Minta revisi AI (buat versi baru)
                  </button>
                </div>
              )}

              {selectedDocument.status === "approved" && (
                <div className="cv-studio-actions cv-studio-export">
                  <button
                    type="button"
                    className="history-download"
                    onClick={() => handleExport("docx")}
                    disabled={busy}
                  >
                    ↓ Download Word
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => handleExport("pdf")}
                    disabled={busy}
                  >
                    ↓ Download PDF
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="history-empty">
              <span>▤</span>
              <strong>Belum ada CV revisi</strong>
              <p>
                Pilih lowongan, berikan persetujuan pemrosesan AI, lalu generate CV
                untuk memulai.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="cv-studio-card cv-studio-history">
        <div className="history-heading">
          <div>
            <span className="section-eyebrow">DOCUMENT LIBRARY</span>
            <h2>CV Studio History</h2>
            <p>Setiap hasil AI disimpan sebagai versi terpisah.</p>
          </div>
        </div>

        {documents.length > 0 ? (
          <div className="history-list">
            {documents.map((document) => (
              <button
                type="button"
                key={document.id}
                className={`cv-studio-history-row ${
                  document.id === selectedDocumentId ? "selected" : ""
                }`}
                onClick={() => selectDocument(document.id)}
              >
                <span className="history-file-icon">▤</span>
                <span className="cv-studio-history-info">
                  <strong>{document.title}</strong>
                  <small>
                    Version {document.version} · {formatDate(document.created_at)}
                  </small>
                </span>
                <span className={`cv-studio-status status-${document.status}`}>
                  {STATUS_LABELS[document.status]}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="history-empty">
            <strong>Belum ada dokumen</strong>
            <p>Hasil CV yang dibuat akan muncul di bagian ini.</p>
          </div>
        )}
      </div>
    </section>
  );
}
