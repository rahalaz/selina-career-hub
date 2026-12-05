"use client";

import {
  useRef,
  useState,
  useEffect,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import CVDocumentStudio from "@/components/cv-document-studio";
import JobManagement from "@/components/job-management";
const menuItems = [
  { name: "Overview", icon: "⌂" },
  { name: "My CV", icon: "▤" },
  { name: "Job Matches", icon: "⌕" },
  { name: "Manage Jobs", icon: "+" },
  { name: "My Applications", icon: "✓" },
  { name: "AI Assistant", icon: "✧" },
  { name: "Documents", icon: "▣" },
];


type JobListing = {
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

type JobApplication = {
  id: string;
  user_id: string;
  job_id: string;
  status: string;
  notes: string | null;
  applied_at: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type CVDocument = {
  id: string;
  original_filename: string;
  storage_path: string;
  document_version: number;
  is_active: boolean;
  extraction_status: string;
  approval_status: string;
  created_at: string;
};
type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};
type ChatConversation = {
  id: string;
  title: string;
  updated_at: string;
};
export default function Home() {
  const router = useRouter();
const supabase = createClient();

  const [jobs, setJobs] = useState<JobListing[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState("");

  const [applications, setApplications] = useState<JobApplication[]>([]);
  const [applicationsLoading, setApplicationsLoading] = useState(true);
  const [applicationsError, setApplicationsError] = useState("");
  const [applicationActionId, setApplicationActionId] = useState<string | null>(null);
  const [applicationFeedback, setApplicationFeedback] = useState("");
  const [applicationFeedbackError, setApplicationFeedbackError] = useState(false);

async function handleLogout() {
  const { error } = await supabase.auth.signOut();

  if (error) {
    alert("Logout gagal. Silakan coba lagi.");
    return;
  }

  router.replace("/login");
  router.refresh();
}

async function handleTrackJob(job: JobListing) {
  setApplicationFeedback("");
  setApplicationFeedbackError(false);

  try {
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError) throw authError;
    if (!user) {
      throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
    }

    const { data: existing, error: existingError } = await supabase
      .from("job_applications")
      .select("id")
      .eq("user_id", user.id)
      .eq("job_id", job.id)
      .maybeSingle();

    if (existingError) throw existingError;

    if (existing) {
      setApplicationFeedback(
        "Lowongan ini sudah tersimpan di My Applications. Statusnya tidak diubah."
      );
      return;
    }

    const { data, error } = await supabase
      .from("job_applications")
      .insert({
        user_id: user.id,
        job_id: job.id,
      })
      .select(`
        id,
        user_id,
        job_id,
        status,
        notes,
        applied_at,
        created_at,
        updated_at
      `)
      .single();

    if (error) {
      if (error.code === "23505") {
        setApplicationFeedback(
          "Lowongan ini sudah tersimpan di My Applications."
        );
        return;
      }
      throw error;
    }

    setApplications((current) => [
      data as JobApplication,
      ...current,
    ]);
    setApplicationFeedback(
      "Lowongan berhasil ditambahkan ke My Applications dengan status Not Applied Yet."
    );
  } catch (error) {
    console.error("Gagal menyimpan lowongan:", error);
    setApplicationFeedback(
      error instanceof Error
        ? error.message
        : "Lowongan gagal ditambahkan ke My Applications."
    );
    setApplicationFeedbackError(true);
  }
}

async function handleUpdateApplicationStatus(
  applicationId: string,
  nextStatus: string
) {
  setApplicationActionId(applicationId);
  setApplicationFeedback("");
  setApplicationFeedbackError(false);

  try {
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError) throw authError;
    if (!user) {
      throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
    }

    const { data, error } = await supabase
      .from("job_applications")
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .select(`
        id,
        user_id,
        job_id,
        status,
        notes,
        applied_at,
        created_at,
        updated_at
      `)
      .single();

    if (error) throw error;

    setApplications((current) =>
      current.map((application) =>
        application.id === applicationId
          ? (data as JobApplication)
          : application
      )
    );

    setApplicationFeedback("Status lamaran berhasil diperbarui.");
  } catch (error) {
    console.error("Gagal memperbarui status lamaran:", error);
    setApplicationFeedback(
      error instanceof Error
        ? error.message
        : "Status lamaran gagal diperbarui."
    );
    setApplicationFeedbackError(true);
  } finally {
    setApplicationActionId(null);
  }
}

  const [activeMenu, setActiveMenu] = useState("Overview");
  const [fileName, setFileName] = useState("");
  const [uploading, setUploading] = useState(false);
const [uploadMessage, setUploadMessage] = useState("");
const [uploadError, setUploadError] = useState(false);

const [uploadedCV, setUploadedCV] = useState<{
  original_filename: string;
  document_version: number;
  created_at: string;
} | null>(null);
  const [search, setSearch] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
  {
    role: "assistant",
    content:
      "Halo Selina! Aku Selina AI Career Companion. Aku siap membantu kamu berdiskusi tentang CV, pekerjaan, internship, persiapan wawancara, dan pengembangan karier. Ada yang ingin kamu diskusikan hari ini?",
  },
]);

const [chatInput, setChatInput] = useState("");
const [chatLoading, setChatLoading] = useState(false);
const [cvAnalysis, setCvAnalysis] = useState("");
const [analysisLoading, setAnalysisLoading] = useState(false);
const [analysisError, setAnalysisError] = useState("");
const [activeConversationId, setActiveConversationId] =
  useState<string | null>(null);

const [chatConversations, setChatConversations] =
  useState<ChatConversation[]>([]);

const [chatHistoryLoading, setChatHistoryLoading] =
  useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const filteredJobs = jobs.filter((job) =>
  `${job.company} ${job.position} ${job.address ?? ""}`
    .toLowerCase()
    .includes(search.toLowerCase())
);

  const awaitingApplicationsCount = applications.filter(
    (application) => application.status === "Awaiting response"
  ).length;

const [cvVersionCount, setCvVersionCount] = useState(0);
const [cvCountLoading, setCvCountLoading] = useState(true);
const [cvVersions, setCvVersions] = useState<CVDocument[]>([]);

async function loadApplications() {
  setApplicationsLoading(true);
  setApplicationsError("");

  try {
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError) throw authError;

    if (!user) {
      setApplications([]);
      return;
    }

    const { data, error } = await supabase
      .from("job_applications")
      .select(`
        id,
        user_id,
        job_id,
        status,
        notes,
        applied_at,
        created_at,
        updated_at
      `)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) throw error;

    setApplications((data ?? []) as JobApplication[]);
  } catch (error) {
    console.error("Gagal memuat lamaran:", error);
    setApplicationsError(
      error instanceof Error
        ? error.message
        : "Gagal memuat data lamaran."
    );
  } finally {
    setApplicationsLoading(false);
  }
}

useEffect(() => {
  loadApplications();
}, []);

useEffect(() => {
  let isMounted = true;

  async function loadJobListings() {
    setJobsLoading(true);
    setJobsError("");

    try {
      const { data, error } = await supabase
        .from("job_listings")
        .select(`
          id,
          company,
          position,
          application_url,
          source_reference,
          address,
          description,
          requirements,
          created_at,
          updated_at
        `)
        .order("created_at", {
          ascending: false,
        });

      if (error) throw error;

      if (isMounted) {
        setJobs((data ?? []) as JobListing[]);
      }
    } catch (error) {
      console.error("Gagal memuat lowongan:", error);

      if (isMounted) {
        setJobsError(
          error instanceof Error
            ? error.message
            : "Gagal memuat data lowongan."
        );
      }
    } finally {
      if (isMounted) {
        setJobsLoading(false);
      }
    }
  }

  loadJobListings();

  const channel = supabase
    .channel("job-listings-live-sync")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "job_opportunities" },
      () => void loadJobListings()
    )
    .subscribe();

  return () => {
    isMounted = false;
    void supabase.removeChannel(channel);
  };
}, []);
useEffect(() => {
  let active = true;

  async function loadCVHistory() {
    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw authError;

      if (!user) return;

      const { data, error } = await supabase
        .from("cv_master_documents")
        .select(`
          id,
          original_filename,
          storage_path,
          document_version,
          is_active,
          extraction_status,
          approval_status,
          created_at
        `)
        .eq("user_id", user.id)
        .order("document_version", {
          ascending: false,
        });

      if (error) throw error;

      if (active) {
        const documents = (data ?? []) as CVDocument[];

        setCvVersions(documents);
setCvVersionCount(documents.length);

const activeCV = documents.find((doc) => doc.is_active);

if (activeCV) {
  setFileName(activeCV.original_filename);

  setUploadedCV({
    original_filename: activeCV.original_filename,
    document_version: activeCV.document_version,
    created_at: activeCV.created_at,
  });
} else {
  setFileName("");
  setUploadedCV(null);
}
      }
    } catch (error) {
      console.error("Gagal membaca riwayat CV:", error);
    } finally {
      if (active) {
        setCvCountLoading(false);
      }
    }
  }

  loadCVHistory();

  return () => {
    active = false;
  };
}, []);
useEffect(() => {
  loadChatConversations();
}, []);
async function loadChatConversations() {
  try {
    const { data, error } = await supabase
      .from("ai_conversations")
      .select("id, title, updated_at")
      .order("updated_at", {
        ascending: false,
      });

    if (error) throw error;

    setChatConversations(data ?? []);
  } catch (error) {
    console.error("Gagal memuat riwayat chat:", error);
  }
}

async function handleOpenConversation(id: string) {
  setChatHistoryLoading(true);

  try {
    const { data, error } = await supabase
      .from("ai_messages")
      .select("role, content")
      .eq("conversation_id", id)
      .order("created_at", {
        ascending: true,
      });

    if (error) throw error;

    setActiveConversationId(id);
    setChatMessages((data ?? []) as ChatMessage[]);
    setChatInput("");
  } catch (error) {
    console.error("Gagal membuka percakapan:", error);
    alert("Riwayat percakapan gagal dibuka.");
  } finally {
    setChatHistoryLoading(false);
  }
}

function handleNewChat() {
  setActiveConversationId(null);

  setChatMessages([
    {
      role: "assistant",
      content:
        "Halo Selina! Aku Selina AI Career Companion. Ada yang ingin kamu diskusikan hari ini?",
    },
  ]);

  setChatInput("");
}
async function handleDownloadCV(document: CVDocument) {
  try {
    const { data, error } = await supabase.storage
      .from("cv-master")
      .createSignedUrl(
        document.storage_path,
        60,
        { download: document.original_filename }
      );

    if (error) throw error;

    window.location.assign(data.signedUrl);
  } catch (error) {
    console.error("Download CV gagal:", error);
    alert("Dokumen gagal diunduh. Silakan coba lagi.");
  }
}
async function handleSendMessage(
  event: FormEvent<HTMLFormElement>
) {
  event.preventDefault();

  const message = chatInput.trim();

  if (!message || chatLoading) return;

  const userMessage: ChatMessage = {
    role: "user",
    content: message,
  };

  const nextMessages = [
    ...chatMessages,
    userMessage,
  ];

  setChatMessages(nextMessages);
  setChatInput("");
  setChatLoading(true);

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message,
        conversationId: activeConversationId
      }),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.error || "AI gagal memberikan jawaban."
      );
    }

    setActiveConversationId(result.conversationId);

setChatMessages([
  ...nextMessages,
  {
    role: "assistant",
    content: result.reply,
  },
]);

await loadChatConversations();
  } catch (error) {
    console.error("CHAT ERROR:", error);

    setChatMessages([
      ...nextMessages,
      {
        role: "assistant",
        content:
          error instanceof Error
            ? `Maaf, terjadi kesalahan: ${error.message}`
            : "Maaf, AI sedang mengalami gangguan.",
      },
    ]);
  } finally {
    setChatLoading(false);
  }
}
async function handleAnalyzeCV() {
  if (analysisLoading) return;

  setAnalysisLoading(true);
  setAnalysisError("");
  setCvAnalysis("");

  try {
    const response = await fetch("/api/analyze-cv", {
      method: "POST",
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.error || "Analisis CV gagal."
      );
    }

    setCvAnalysis(result.analysis);

  } catch (error) {
    console.error("CV ANALYSIS ERROR:", error);

    setAnalysisError(
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan saat menganalisis CV."
    );

  } finally {
    setAnalysisLoading(false);
  }
}
async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
  const input = event.currentTarget;
  const file = input.files?.[0];

  if (!file) return;

  setUploadMessage("");
  setUploadError(false);

  const lowerName = file.name.toLowerCase();
  const isPdf = lowerName.endsWith(".pdf");
  const isDocx = lowerName.endsWith(".docx");

  if (!isPdf && !isDocx) {
    setUploadMessage("Format file harus PDF atau DOCX.");
    setUploadError(true);
    input.value = "";
    return;
  }

  if (file.size > 10 * 1024 * 1024) {
    setUploadMessage("Ukuran file maksimal 10 MB.");
    setUploadError(true);
    input.value = "";
    return;
  }

  const mimeType = isPdf
    ? "application/pdf"
    : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  setUploading(true);

  try {
    const { data: userData, error: userError } =
      await supabase.auth.getUser();

    if (userError || !userData.user) {
      throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
    }

    const userId = userData.user.id;

    // Ambil versi CV terakhir
    const { data: latest, error: versionError } = await supabase
      .from("cv_master_documents")
      .select("document_version")
      .eq("user_id", userId)
      .order("document_version", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (versionError) throw versionError;

    const nextVersion = (latest?.document_version ?? 0) + 1;

    // Buat lokasi file unik
    const safeName = file.name
      .normalize("NFKD")
      .replace(/[^\w.-]+/g, "_");

    const path = `${userId}/${crypto.randomUUID()}-${safeName}`;

    // Upload ke private storage
    const { error: storageError } = await supabase.storage
      .from("cv-master")
      .upload(path, file, {
        contentType: mimeType,
        upsert: false,
      });

    if (storageError) throw storageError;

    // Catat CV aktif sebelumnya
    const { data: previous, error: previousError } = await supabase
      .from("cv_master_documents")
      .select("id")
      .eq("user_id", userId)
      .eq("is_active", true);

    if (previousError) throw previousError;

    const previousIds = (previous ?? []).map((item) => item.id);

    // Nonaktifkan CV lama
    if (previousIds.length > 0) {
      const { error: deactivateError } = await supabase
        .from("cv_master_documents")
        .update({ is_active: false })
        .eq("user_id", userId)
        .eq("is_active", true);

      if (deactivateError) throw deactivateError;
    }

    // Simpan metadata CV baru
    const { data: savedCV, error: insertError } = await supabase
      .from("cv_master_documents")
      .insert({
        user_id: userId,
        original_filename: file.name,
        storage_path: path,
        mime_type: mimeType,
        file_size: file.size,
        document_version: nextVersion,
        is_active: true,
        extraction_status: "pending",
        approval_status: "approved",
      })
      .select(`
  id,
  original_filename,
  storage_path,
  document_version,
  is_active,
  extraction_status,
  approval_status,
  created_at
`)
      .single();

    if (insertError) {
      // Pulihkan CV lama jika penyimpanan metadata gagal
      if (previousIds.length > 0) {
        await supabase
          .from("cv_master_documents")
          .update({ is_active: true })
          .in("id", previousIds);
      }

      throw insertError;
    }

    setUploadedCV(savedCV);

setCvVersions((current) => [
  savedCV as CVDocument,
  ...current.filter((item) => item.id !== savedCV.id),
]);


setCvVersionCount((count) => count + 1);
    setFileName(file.name);
    setUploadMessage(
      `CV berhasil disimpan sebagai versi ${savedCV.document_version}.`
    );
    setUploadError(false);

  
} catch (error: unknown) {
  console.error("CV UPLOAD ERROR:", error);

  let message = "Terjadi kesalahan upload.";

  if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === "object" && error !== null) {
    const detail = error as Record<string, unknown>;

    message = String(
      detail.message ??
      detail.error ??
      detail.details ??
      detail.hint ??
      JSON.stringify(error)
    );
  }

  setUploadMessage(message);
  setUploadError(true);

} finally {
  setUploading(false);
  input.value = "";
}



}

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">S</div>
          <div>
            <h2>selina<span>.</span></h2>
            <p>CAREER HUB</p>
          </div>
        </div>

        <div className="workspace-label">WORKSPACE</div>

        <nav className="navigation">
          {menuItems.map((item) => (
            <button
              key={item.name}
              className={`nav-item ${
                activeMenu === item.name ? "active" : ""
              }`}
              onClick={() => setActiveMenu(item.name)}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.name}
              {item.name === "AI Assistant" && (
                <span className="new-tag">AI</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon">?</div>
            <h4>Need some help?</h4>
            <p>Your career journey, one step at a time.</p>
            <button onClick={() => setActiveMenu("AI Assistant")}>
              Explore assistant →
            </button>
          </div>

          <div className="profile-mini">
            <div className="avatar">SH</div>
            <div className="profile-info">
              <strong>Selina Harista</strong>
              <span>Career workspace</span>
            </div>
            <span className="profile-dots">···</span>
          </div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div>
            <span className="breadcrumb">Workspace</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{activeMenu}</strong>
          </div>

          <div className="topbar-right">
            <div className="search-box">
              <span>⌕</span>
              <input
                placeholder="Search your workspace..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button className="notification-button" aria-label="Notifications">
              ♧
              <span />
            </button>
            <div className="topbar-right">
  <button
    className="logout-button"
    onClick={handleLogout}
  >
    Logout
  </button>

  <div className="avatar top-avatar">SH</div>
</div>
          </div>
        </header>

        <div className="content">
          {activeMenu === "Documents" && <CVDocumentStudio />}
{activeMenu === "Manage Jobs" && <JobManagement />}
{activeMenu === "Job Matches" && (
  <section className="history-section">

    <div className="history-heading">
      <div>
        <span className="section-eyebrow">
          CAREER OPPORTUNITIES
        </span>

        <h2>Find Your Next Opportunity</h2>

        <p>
          Explore internship and career opportunities
          available in Selina Career Hub.
        </p>
      </div>

      <span className="history-count">
        {jobsLoading
          ? "Loading..."
          : `${filteredJobs.length} of ${jobs.length} Jobs`}
      </span>
    </div>

    {applicationFeedback && (
      <div className={`upload-feedback ${applicationFeedbackError ? "error" : ""}`}>
        {applicationFeedback}
      </div>
    )}

    {jobsLoading ? (
      <div className="history-empty">
        Loading job opportunities...
      </div>
    ) : jobsError ? (
      <div className="upload-feedback error">
        Failed to load jobs: {jobsError}
      </div>
    ) : filteredJobs.length > 0 ? (

      <div className="history-list">

        {filteredJobs.map((job) => (
          <div className="history-card" key={job.id}>

            <div className="history-file-icon">
              {job.company.charAt(0).toUpperCase()}
            </div>

            <div className="history-info">

              <strong>{job.position}</strong>

              <span>
                {job.company}
                {job.address
                  ? ` · ${job.address}`
                  : ""}
              </span>

              {job.description && (
                <p>{job.description}</p>
              )}

              {job.requirements && (
                <small>
                  Requirements: {job.requirements}
                </small>
              )}

              {job.source_reference && (
                <small>
                  Source: {job.source_reference}
                </small>
              )}

            </div>

            {job.application_url ? (
              <a
                className="history-download"
                href={job.application_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  void handleTrackJob(job);
                }}
              >
                Apply ↗
              </a>
            ) : (
              <button
                type="button"
                className="history-download"
                onClick={() => {
                  void handleTrackJob(job);
                }}
              >
                Add to tracker
              </button>
            )}

          </div>
        ))}

      </div>

    ) : (
      <div className="history-empty">
        <strong>No opportunities found</strong>
        <p>
          {jobs.length === 0
            ? "No job opportunities are available."
            : "Try another search keyword."}
        </p>
      </div>
    )}

  </section>
)}
{activeMenu === "My Applications" && (
  <section className="history-section">
    <div className="history-heading">
      <div>
        <span className="section-eyebrow">APPLICATION TRACKER</span>
        <h2>My Applications</h2>
        <p>
          Track the opportunities you have saved and update each application status.
        </p>
      </div>

      <span className="history-count">
        {applicationsLoading
          ? "Loading..."
          : `${applications.length} Applications`}
      </span>
    </div>

    {applicationFeedback && (
      <div className={`upload-feedback ${applicationFeedbackError ? "error" : ""}`}>
        {applicationFeedback}
      </div>
    )}

    {applicationsLoading ? (
      <div className="history-empty">Loading your applications...</div>
    ) : applicationsError ? (
      <div className="upload-feedback error">
        Failed to load applications: {applicationsError}
      </div>
    ) : applications.length > 0 ? (
      <div className="history-list">
        {applications.map((application) => {
          const relatedJob = jobs.find((job) => job.id === application.job_id);

          return (
            <div className="history-card" key={application.id}>
              <div className="history-file-icon">
                {(relatedJob?.company || "J").charAt(0).toUpperCase()}
              </div>

              <div className="history-info">
                <strong>
                  {relatedJob?.position || "Opportunity details unavailable"}
                </strong>
                <span>
                  {relatedJob?.company || `Job ID: ${application.job_id}`}
                  {relatedJob?.address ? ` · ${relatedJob.address}` : ""}
                </span>
                <small>
                  Added:{" "}
                  {application.created_at
                    ? new Date(application.created_at).toLocaleDateString("id-ID")
                    : "—"}
                </small>
              </div>

              <div>
                <label
                  htmlFor={`application-status-${application.id}`}
                  style={{ display: "block", marginBottom: 6, fontSize: 12 }}
                >
                  Application status
                </label>
                <select
                  id={`application-status-${application.id}`}
                  className="history-download"
                  value={application.status}
                  disabled={applicationActionId === application.id}
                  onChange={(event) => {
                    void handleUpdateApplicationStatus(
                      application.id,
                      event.target.value
                    );
                  }}
                >
                  <option value="Not Applied Yet">Not Applied Yet</option>
                  <option value="Awaiting response">Awaiting response</option>
                  <option value="Closed">Closed</option>
                </select>
              </div>

              {relatedJob?.application_url && (
                <a
                  className="history-download"
                  href={relatedJob.application_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open link ↗
                </a>
              )}
            </div>
          );
        })}
      </div>
    ) : (
      <div className="history-empty">
        <strong>No applications tracked yet</strong>
        <p>
          Open Job Matches and select Apply to add an opportunity to this tracker.
        </p>
      </div>
    )}
  </section>
)}
{activeMenu === "AI Assistant" && (
  <section className="chat-panel">

    <div className="chat-header">
      <div className="chat-avatar">✧</div>
      <div>
        <h2>Selina AI Career Companion</h2>
        <p>Your personal career assistant</p>
      </div>
      <span className="chat-online">AI READY</span>
    </div>

    <div className="chat-workspace">

      {/* SIDEBAR RIWAYAT */}
      <aside className="chat-history-sidebar">

        <div className="chat-history-top">
          <div>
            <strong>Chat History</strong>
            <span>Your conversations</span>
          </div>

          <button
            type="button"
            className="new-chat-button"
            onClick={handleNewChat}
            disabled={chatLoading}
          >
            + New Chat
          </button>
        </div>

        <div className="chat-history-list">

          {chatHistoryLoading ? (
            <p className="history-loading">
              Loading conversations...
            </p>
          ) : chatConversations.length > 0 ? (

            chatConversations.map((conversation) => (
              <button
                type="button"
                key={conversation.id}
                className={`chat-history-item ${
                  activeConversationId === conversation.id
                    ? "active"
                    : ""
                }`}
                onClick={() =>
                  handleOpenConversation(conversation.id)
                }
                disabled={chatLoading}
              >
                <span className="history-chat-icon">▤</span>

                <span className="history-chat-text">
                  <strong>{conversation.title}</strong>
                  <small>
                    {new Date(
                      conversation.updated_at
                    ).toLocaleDateString("id-ID", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </small>
                </span>
              </button>
            ))

          ) : (
            <div className="history-no-chat">
              <span>▤</span>
              <p>No conversations yet.</p>
              <small>Start a new discussion.</small>
            </div>
          )}

        </div>
      </aside>

      {/* AREA PERCAKAPAN */}
      <div className="chat-main">

        <div className="chat-messages">

          {chatMessages.map((message, index) => (
            <div
              key={index}
              className={`chat-message ${
                message.role === "user"
                  ? "user-message"
                  : "ai-message"
              }`}
            >
              {message.role === "assistant" && (
                <div className="message-avatar">✧</div>
              )}

              <div className="message-bubble">
                {message.role === "assistant" ? (
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                  >
                    {message.content}
                  </ReactMarkdown>
                ) : (
                  message.content
                )}
              </div>
            </div>
          ))}

          {chatLoading && (
            <div className="chat-loading">
              Selina AI sedang berpikir...
            </div>
          )}

        </div>

        <form
          className="chat-form"
          onSubmit={handleSendMessage}
        >
          <input
            type="text"
            placeholder="Tanyakan sesuatu tentang kariermu..."
            value={chatInput}
            onChange={(event) =>
              setChatInput(event.target.value)
            }
            disabled={chatLoading}
          />

          <button
            type="submit"
            disabled={chatLoading || !chatInput.trim()}
          >
            ↑
          </button>
        </form>

        <p className="chat-disclaimer">
          Selina AI dapat membuat kesalahan.
          Periksa kembali informasi penting.
        </p>

      </div>
    </div>
  </section>
)}
{activeMenu === "My CV" && (
  <section className="history-section">
    <div className="history-heading">
      <div>
        <span className="section-eyebrow">
          CV INTELLIGENCE
        </span>
        <h2>Analyze Your CV</h2>
        <p>
          Understand your professional profile
          with AI-powered CV analysis.
        </p>
      </div>
    </div>

    {uploadedCV ? (
      <>
        <div className="file-selected">
          <span>✓</span>
          CV Master:
          <strong>{uploadedCV.original_filename}</strong>
          <small>
            Version {uploadedCV.document_version}
          </small>
        </div>

        <button
          className="primary-button"
          onClick={handleAnalyzeCV}
          disabled={analysisLoading}
        >
          {analysisLoading
            ? "Analyzing CV..."
            : "✧ Analyze My CV"}
        </button>
      </>
    ) : (
      <p>
        Belum ada CV Master. Silakan upload CV terlebih dahulu.
      </p>
    )}

    {analysisError && (
      <div className="upload-feedback error">
        {analysisError}
      </div>
    )}

    {analysisLoading && (
      <div className="upload-feedback">
        Selina AI sedang membaca dan menganalisis CV kamu...
      </div>
    )}

    {cvAnalysis && (
      <div className="history-section">
        <h2>CV Analysis Results</h2>

        <div className="message-bubble">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {cvAnalysis}
          </ReactMarkdown>
        </div>
      </div>
    )}
  </section>
)}

{activeMenu === "Overview" && (
  <>
          <section className="welcome-banner">
            <div className="hero-content">
              <div className="hero-label">
                <span className="sparkle">✧</span>
                YOUR PERSONAL CAREER SPACE
              </div>

              <h1>
                Your next chapter
                <br />
                starts <span>here.</span>
              </h1>

              <p>
                Organize your CV, discover opportunities, and let AI
                help you prepare for your next career move.
              </p>

              <button
                className="primary-button"
                onClick={() => fileRef.current?.click()}
              >
                <span>↑</span> Upload your CV
              </button>

              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx"
                hidden
                disabled={uploading}
                onChange={handleUpload}
              />

              <span className="hero-note">
                PDF or Word document · Maximum 10 MB
              </span>
            </div>

            <div className="hero-decoration">
              <div className="hero-circle circle-one" />
              <div className="hero-circle circle-two" />
              <div className="hero-card">
                <div className="hero-card-icon">✧</div>
                <span>YOUR CAREER JOURNEY</span>
                <strong>One step at a time.</strong>
                <div className="mini-progress">
                  <div />
                </div>
                <small>Let's build your future together.</small>
              </div>
            </div>
          </section>

          <section className="stats-grid">
            <div className="stat-card">
              <div className="stat-icon icon-blue">▤</div>
              <div>
                <span>CV PROFILE</span>
                <h3>{fileName ? "Selected" : "Not uploaded"}</h3>
                <p>{fileName ? "File selected" : "Upload your master CV"}</p>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-icon icon-purple">✓</div>
              <div>
                <span>APPLICATIONS</span>
                <h3>
                  {applicationsLoading ? "Loading..." : applications.length}
                </h3>
                <p>
                  {applicationsLoading
                    ? "Loading your tracker"
                    : `${awaitingApplicationsCount} awaiting response`}
                </p>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-icon icon-cyan">▣</div>
              <div>
                <span>CV DOCUMENTS</span>
                <h3>{cvCountLoading
    ? "Loading..."
    : `${cvVersionCount} ${
        cvVersionCount === 1 ? "version" : "versions"
      }`}
</h3>
                <p>Your document library</p>
              </div>
            </div>
          </section>

          {uploadMessage && (
  <div className={`upload-feedback ${uploadError ? "error" : ""}`}>
    {uploadMessage}
  </div>
)}

{uploadedCV && (
  <div className="file-selected">
    <span>✓</span>
    CV Master: <strong>{uploadedCV.original_filename}</strong>
    <small>
      Tersimpan di Supabase · Versi {uploadedCV.document_version}
    </small>
  </div>
)}
<section className="history-section">
  <div className="history-heading">
    <div>
      <span className="section-eyebrow">DOCUMENT LIBRARY</span>
      <h2>CV Version History</h2>
      <p>Manage and track all your CV documents.</p>
    </div>

    <span className="history-count">
      {cvVersions.length} Documents
    </span>
  </div>

  <div className="history-list">
    {cvVersions.length > 0 ? (
      cvVersions.map((doc) => (
        <div className="history-card" key={doc.id}>
          <div className="history-file-icon">
            ▤
          </div>

          <div className="history-info">
            <strong>{doc.original_filename}</strong>

            <span>
              Version {doc.document_version} ·{" "}
              {new Date(doc.created_at).toLocaleDateString("id-ID", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </span>

            <div className="history-badges">
              {doc.is_active && (
                <span className="history-active">
                  Active CV
                </span>
              )}

              <span className="history-status">
                {doc.approval_status === "approved"
                  ? "Approved"
                  : doc.approval_status || "Pending"}
              </span>
            </div>
          </div>

          <button
            className="history-download"
            onClick={() => handleDownloadCV(doc)}
          >
            ↓ Download
          </button>
        </div>
      ))
    ) : (
      <div className="history-empty">
        <span>▤</span>
        <strong>No CV history yet</strong>
        <p>Upload your first CV to start building your library.</p>
      </div>
    )}
  </div>
</section>
          <div className="section-heading">
            <div>
              <span className="section-eyebrow">YOUR WORKSPACE</span>
              <h2>Let's get things started.</h2>
              <p>Everything you need to manage your career journey.</p>
            </div>
          </div>

          <section className="workspace-grid">
            <div className="feature-card cv-card">
              <div className="feature-top">
                <div className="feature-icon icon-blue">▤</div>
                <span className="status-pill">GET STARTED</span>
              </div>
              <h3>Your CV Master</h3>
              <p>
                Keep your professional profile organized in one
                place. Your CV is the foundation of every recommendation.
              </p>
              <button
                className="secondary-button"
                onClick={() => fileRef.current?.click()}
              >
                Upload master CV →
              </button>
            </div>

            <div className="feature-card ai-card">
              <div className="feature-top">
                <div className="feature-icon icon-purple">✧</div>
                <span className="status-pill purple-pill">COMING NEXT</span>
              </div>
              <h3>AI Career Assistant</h3>
              <p>
                Get career guidance, analyze job requirements, and
                receive suggestions to improve your CV.
              </p>
              <button
                className="secondary-button"
                onClick={() => setActiveMenu("AI Assistant")}
              >
                Explore AI assistant →
              </button>
            </div>

            <div className="feature-card document-card">
              <div className="feature-top">
                <div className="feature-icon icon-cyan">▣</div>
                <span className="status-pill">COMING NEXT</span>
              </div>
              <h3>CV Document Studio</h3>
              <p>
                Prepare tailored CV versions in Word and PDF,
                with your approval before final export.
              </p>
              <button
                className="secondary-button"
                onClick={() => setActiveMenu("Documents")}
              >
                Explore documents →
              </button>
            </div>
          </section>

          <section className="jobs-section">
            <div className="jobs-heading">
              <div>
                <span className="section-eyebrow">OPPORTUNITIES</span>
                <h2>Saved job opportunities</h2>
                <p>Latest opportunities from your job library.</p>
              </div>
              <button
                className="text-button"
                onClick={() => setActiveMenu("Job Matches")}
              >
                View all →
              </button>
            </div>

            <div className="jobs-list">
              {jobsLoading ? (
                <div className="empty-search">
                  Loading opportunities...
                </div>
              ) : jobsError ? (
                <div className="empty-search">
                  {jobsError}
                </div>
              ) : filteredJobs.length > 0 ? (
                filteredJobs.slice(0, 3).map((job) => (
                  <div className="job-row" key={job.id}>
                    <div className="company-logo blue">
                      {(job.company || "C").charAt(0).toUpperCase()}
                    </div>

                    <div className="job-info">
                      <strong>{job.position}</strong>
                      <span>
                        {job.company}
                        {job.address ? ` · ${job.address}` : ""}
                      </span>
                    </div>

                    <div className="job-deadline">
                      <span>POSTED</span>
                      <strong>
                        {job.created_at
                          ? new Date(job.created_at).toLocaleDateString("id-ID")
                          : "—"}
                      </strong>
                    </div>

                    <span className="job-status">
                      Opportunity
                    </span>
                  </div>
                ))
              ) : (
                <div className="empty-search">
                  {jobs.length === 0
                    ? "No job opportunities are available."
                    : "No matching opportunities found."}
                </div>
              )}
            </div>

            <p className="data-note">
              Opportunities are loaded from Selina Career Hub. Please verify
              application details on the employer's official page.
            </p>
          </section>

          <footer className="footer">
            <span>SELINA CAREER HUB</span>
            <span>Designed for a brighter career journey.</span>
          </footer>
          </>
)}
        </div>
      </section>
    </main>
  );
}
