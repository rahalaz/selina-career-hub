"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

type Job = {
  id: string;
  company: string;
  position: string;
  application_url: string | null;
  source_reference: string | null;
  address: string | null;
  description: string | null;
  requirements: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type JobForm = Omit<Job, "id" | "created_at" | "updated_at">;

const JOB_TABLE = "job_opportunities";

const EMPTY_FORM: JobForm = {
  company: "",
  position: "",
  application_url: "",
  source_reference: "",
  address: "",
  description: "",
  requirements: "",
};

const SELECT_FIELDS =
  "id, company, position, application_url, source_reference, address, description, requirements, created_at, updated_at";

export default function JobManagement() {
  const supabase = useMemo(() => createClient(), []);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<JobForm>(EMPTY_FORM);
  const [feedback, setFeedback] = useState("");
  const [isError, setIsError] = useState(false);
  const [search, setSearch] = useState("");

  const loadJobs = useCallback(async () => {
    setLoading(true);

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw authError;
      if (!user) {
        setUserId(null);
        setJobs([]);
        setFeedback("Sesi login tidak ditemukan. Silakan login kembali.");
        setIsError(true);
        return;
      }

      setUserId(user.id);

      const { data, error } = await supabase
        .from(JOB_TABLE)
        .select(SELECT_FIELDS)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (error) throw error;

      setJobs((data ?? []) as Job[]);
    } catch (error) {
      setFeedback(
        `Gagal memuat lowongan: ${
          error instanceof Error ? error.message : "Terjadi kesalahan yang tidak diketahui."
        }`
      );
      setIsError(true);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`job-opportunities-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: JOB_TABLE,
          filter: `user_id=eq.${userId}`,
        },
        () => void loadJobs()
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadJobs, supabase, userId]);

  const filteredJobs = jobs.filter((job) =>
    `${job.company} ${job.position} ${job.address ?? ""}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditingId(null);
  }

  function startEdit(job: Job) {
    setEditingId(job.id);
    setForm({
      company: job.company ?? "",
      position: job.position ?? "",
      application_url: job.application_url ?? "",
      source_reference: job.source_reference ?? "",
      address: job.address ?? "",
      description: job.description ?? "",
      requirements: job.requirements ?? "",
    });
    setFeedback("");
    setIsError(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function getAuthenticatedUser() {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error) throw error;
    if (!user) {
      throw new Error("Sesi login tidak ditemukan. Silakan login kembali sebelum menyimpan lowongan.");
    }

    return user;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const company = form.company.trim();
    const position = form.position.trim();

    if (!company || !position) {
      setFeedback("Nama perusahaan dan posisi wajib diisi.");
      setIsError(true);
      return;
    }

    const applicationUrl = form.application_url?.trim() ?? "";
    if (applicationUrl) {
      try {
        const parsed = new URL(applicationUrl);
        if (!["http:", "https:"].includes(parsed.protocol)) throw new Error();
      } catch {
        setFeedback("Link lamaran harus berupa URL http:// atau https:// yang valid.");
        setIsError(true);
        return;
      }
    }

    setSaving(true);
    setFeedback("");
    setIsError(false);

    const payload = {
      company,
      position,
      application_url: applicationUrl || null,
      source_reference: form.source_reference?.trim() || null,
      address: form.address?.trim() || null,
      description: form.description?.trim() || null,
      requirements: form.requirements?.trim() || null,
      updated_at: new Date().toISOString(),
    };

    try {
      const user = await getAuthenticatedUser();

      if (editingId) {
        const { data, error } = await supabase
          .from(JOB_TABLE)
          .update(payload)
          .eq("id", editingId)
          .eq("user_id", user.id)
          .select("id")
          .maybeSingle();

        if (error) throw error;
        if (!data) {
          throw new Error("Lowongan tidak ditemukan atau akun ini tidak memiliki izin untuk mengubahnya.");
        }

        setFeedback("Lowongan berhasil diperbarui.");
      } else {
        const { data, error } = await supabase
          .from(JOB_TABLE)
          .insert({
            ...payload,
            user_id: user.id,
          })
          .select("id")
          .single();

        if (error) throw error;
        if (!data) throw new Error("Lowongan belum berhasil disimpan.");

        setFeedback(
          "Lowongan berhasil ditambahkan dan tersimpan di katalog Selina Career Hub."
        );
      }

      resetForm();
      await loadJobs();
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : "Lowongan gagal disimpan."
      );
      setIsError(true);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(job: Job) {
    const confirmed = window.confirm(
      `Hapus lowongan "${job.position}" di ${job.company}? Tindakan ini tidak bisa dibatalkan.`
    );
    if (!confirmed || deletingId) return;

    setDeletingId(job.id);
    setFeedback("");
    setIsError(false);

    try {
      const user = await getAuthenticatedUser();
      const { data, error } = await supabase
        .from(JOB_TABLE)
        .delete()
        .eq("id", job.id)
        .eq("user_id", user.id)
        .select("id")
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        throw new Error("Lowongan tidak ditemukan atau akun ini tidak memiliki izin untuk menghapusnya.");
      }

      if (editingId === job.id) resetForm();
      setJobs((current) => current.filter((item) => item.id !== job.id));
      setFeedback("Lowongan berhasil dihapus dari katalog.");
    } catch (error) {
      setFeedback(
        `Lowongan gagal dihapus: ${
          error instanceof Error ? error.message : "Terjadi kesalahan yang tidak diketahui."
        }`
      );
      setIsError(true);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="history-section job-management">
      <div className="history-heading">
        <div>
          <span className="section-eyebrow">JOB CATALOG</span>
          <h2>Manage Job Opportunities</h2>
          <p>Tambahkan dan kelola lowongan yang tersedia di Selina Career Hub.</p>
        </div>
        <span className="history-count">{jobs.length} Jobs</span>
      </div>

      {feedback && (
        <div className={`upload-feedback ${isError ? "error" : ""}`} role="status">
          {feedback}
        </div>
      )}

      <form className="job-editor-form" onSubmit={handleSubmit}>
        <div className="job-editor-title">
          <div>
            <strong>{editingId ? "Edit Job Opportunity" : "Add New Job"}</strong>
            <p>Data yang disimpan akan digunakan di Job Matches dan AI Document Studio.</p>
          </div>
          {editingId && (
            <button type="button" className="job-secondary-button" onClick={resetForm}>
              Cancel edit
            </button>
          )}
        </div>

        <div className="job-form-grid">
          <label>
            Company <span>*</span>
            <input
              required
              value={form.company}
              onChange={(event) => setForm({ ...form, company: event.target.value })}
              placeholder="Contoh: PT Example Indonesia"
            />
          </label>
          <label>
            Position <span>*</span>
            <input
              required
              value={form.position}
              onChange={(event) => setForm({ ...form, position: event.target.value })}
              placeholder="Contoh: Marketing Intern"
            />
          </label>
          <label>
            Location
            <input
              value={form.address ?? ""}
              onChange={(event) => setForm({ ...form, address: event.target.value })}
              placeholder="Contoh: Jakarta / Remote"
            />
          </label>
          <label>
            Application URL
            <input
              type="url"
              value={form.application_url ?? ""}
              onChange={(event) => setForm({ ...form, application_url: event.target.value })}
              placeholder="https://..."
            />
          </label>
          <label>
            Source / Reference
            <input
              value={form.source_reference ?? ""}
              onChange={(event) => setForm({ ...form, source_reference: event.target.value })}
              placeholder="Contoh: LinkedIn, website perusahaan"
            />
          </label>
        </div>

        <label className="job-form-wide">
          Job Description
          <textarea
            rows={4}
            value={form.description ?? ""}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
            placeholder="Tuliskan tanggung jawab dan gambaran pekerjaan..."
          />
        </label>
        <label className="job-form-wide">
          Requirements / Qualifications
          <textarea
            rows={4}
            value={form.requirements ?? ""}
            onChange={(event) => setForm({ ...form, requirements: event.target.value })}
            placeholder="Tuliskan kualifikasi, skill, dan persyaratan..."
          />
        </label>

        <div className="job-form-actions">
          <button className="primary-button" type="submit" disabled={saving || loading}>
            {saving ? "Saving..." : editingId ? "Save Changes" : "+ Add Job"}
          </button>
        </div>
      </form>

      <div className="job-catalog-toolbar">
        <div>
          <h3>Current Job Listings</h3>
          <p>Kelola lowongan yang sudah tersimpan di katalog.</p>
        </div>
        <input
          aria-label="Search job listings"
          placeholder="Search company or position..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {loading ? (
        <div className="history-empty">Loading job listings...</div>
      ) : filteredJobs.length ? (
        <div className="history-list">
          {filteredJobs.map((job) => (
            <article className="history-card" key={job.id}>
              <div className="history-file-icon">{job.company.charAt(0).toUpperCase()}</div>
              <div className="history-info">
                <strong>{job.position}</strong>
                <span>
                  {job.company}{job.address ? ` · ${job.address}` : ""}
                </span>
                {job.description && <p>{job.description}</p>}
                {job.requirements && <small>Requirements: {job.requirements}</small>}
              </div>
              <div className="job-row-actions">
                <button
                  type="button"
                  className="job-secondary-button"
                  onClick={() => startEdit(job)}
                  disabled={saving || deletingId !== null}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="job-danger-button"
                  onClick={() => void handleDelete(job)}
                  disabled={deletingId !== null || saving}
                >
                  {deletingId === job.id ? "Deleting..." : "Delete"}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="history-empty">
          <strong>{jobs.length ? "No matching jobs" : "No jobs added yet"}</strong>
          <p>
            {jobs.length
              ? "Coba kata kunci lain."
              : "Tambahkan lowongan pertama melalui form di atas."}
          </p>
        </div>
      )}
    </section>
  );
}
