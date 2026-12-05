import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export const runtime = "nodejs";

type StudioExportDocument = {
  id: string;
  title: string;
  revised_content: string | null;
  status: string;
  version: number;
};

function parseInlineMarkdown(value: string) {
  const tokens = value
    .split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g)
    .filter(Boolean);

  return tokens.map((token) => {
    if (token.startsWith("**") && token.endsWith("**")) {
      return new TextRun({ text: token.slice(2, -2), bold: true });
    }
    if (token.startsWith("*") && token.endsWith("*")) {
      return new TextRun({ text: token.slice(1, -1), italics: true });
    }
    if (token.startsWith("`") && token.endsWith("`")) {
      return new TextRun({ text: token.slice(1, -1), font: "Consolas" });
    }
    return new TextRun({ text: token });
  });
}

function markdownToDocxParagraphs(content: string) {
  const paragraphs: Paragraph[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line) {
      paragraphs.push(new Paragraph({ text: "" }));
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const heading =
        level === 1
          ? HeadingLevel.HEADING_1
          : level === 2
            ? HeadingLevel.HEADING_2
            : HeadingLevel.HEADING_3;

      paragraphs.push(
        new Paragraph({
          children: parseInlineMarkdown(headingMatch[2]),
          heading,
          spacing: { before: 220, after: 100 },
        })
      );
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      paragraphs.push(
        new Paragraph({
          children: [
            new TextRun({ text: "• " }),
            ...parseInlineMarkdown(line.replace(/^[-*]\s+/, "")),
          ],
          indent: { left: 360 },
          spacing: { after: 80 },
        })
      );
      continue;
    }

    if (/^\d+[.)]\s+/.test(line)) {
      paragraphs.push(
        new Paragraph({
          children: parseInlineMarkdown(line),
          indent: { left: 240 },
          spacing: { after: 80 },
        })
      );
      continue;
    }

    if (/^---+$/.test(line)) continue;

    paragraphs.push(
      new Paragraph({
        children: parseInlineMarkdown(line),
        alignment: AlignmentType.LEFT,
        spacing: { after: 110 },
      })
    );
  }

  return paragraphs;
}

function cleanMarkdownLine(line: string) {
  return line
    .replace(/^#{1,3}\s+/, "")
    .replace(/^[-*]\s+/, "• ")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/`(.*?)`/g, "$1")
    .trim();
}

function normalizePdfText(value: string) {
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00A0/g, " ")
    .replace(/[^\u0000-\u00FF]/g, "?");
}

async function makePdf(content: string): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Selina Career Hub - Approved CV");
  pdf.setAuthor("Selina Career Hub");
  pdf.setSubject("Approved CV revision");

  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginLeft = 56;
  const marginRight = 56;
  const marginTop = 54;
  const marginBottom = 54;
  const usableWidth = pageWidth - marginLeft - marginRight;

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - marginTop;

  const addPageIfNeeded = (height: number) => {
    if (y - height < marginBottom) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - marginTop;
    }
  };

  const wrapText = (value: string, font: typeof regular, size: number) => {
    const words = normalizePdfText(value).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= usableWidth) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      let remaining = word;
      while (remaining && font.widthOfTextAtSize(remaining, size) > usableWidth) {
        let cut = 1;
        while (
          cut < remaining.length &&
          font.widthOfTextAtSize(remaining.slice(0, cut + 1), size) <= usableWidth
        ) cut += 1;
        lines.push(remaining.slice(0, cut));
        remaining = remaining.slice(cut);
      }
      current = remaining;
    }
    if (current) lines.push(current);
    return lines;
  };

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^---+$/.test(line)) {
      y -= line ? 8 : 10;
      addPageIfNeeded(18);
      continue;
    }

    const isMainHeading = /^#\s+/.test(line);
    const isSubHeading = /^#{2,3}\s+/.test(line);
    const isBullet = /^[-*]\s+/.test(line);
    const cleaned = cleanMarkdownLine(line);
    const font = isMainHeading || isSubHeading ? bold : regular;
    const size = isMainHeading ? 16 : isSubHeading ? 11.5 : 9.5;
    const lineHeight = size + (isMainHeading || isSubHeading ? 5 : 4);
    const before = isMainHeading ? 10 : isSubHeading ? 7 : 0;
    const after = isMainHeading ? 5 : isSubHeading ? 4 : 3;
    const text = isBullet ? `- ${cleaned.replace(/^•\s*/, "")}` : cleaned;
    const lines = wrapText(text, font, size);

    y -= before;
    addPageIfNeeded(lineHeight + after);
    for (const wrappedLine of lines) {
      addPageIfNeeded(lineHeight + after);
      page.drawText(wrappedLine, {
        x: marginLeft,
        y: y - size,
        size,
        font,
        color: isMainHeading
          ? rgb(0.19, 0.28, 0.40)
          : isSubHeading
            ? rgb(0.27, 0.41, 0.72)
            : rgb(0.15, 0.21, 0.31),
      });
      y -= lineHeight;
    }
    y -= after;
  }

  return Buffer.from(await pdf.save());
}

export async function POST(request: Request) {
  try {
    let body: { documentId?: unknown; format?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Body request harus berupa JSON yang valid." }, { status: 400 });
    }
    const documentId = typeof body.documentId === "string" ? body.documentId.trim() : "";
    const format = body.format === "docx" || body.format === "pdf" ? body.format : null;

    if (!documentId || !format) {
      return NextResponse.json(
        { error: "ID dokumen dan format ekspor wajib diisi." },
        { status: 400 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (!supabaseUrl || !supabaseKey) {
      throw new Error("Konfigurasi Supabase tidak ditemukan.");
    }

    const cookieStore = await cookies();
    const supabase = createServerClient(supabaseUrl, supabaseKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Cookie updates are unavailable in some server-rendering contexts.
          }
        },
      },
    });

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

    const { data, error: documentError } = await supabase
      .from("cv_studio_documents")
      .select("id, title, revised_content, status, version")
      .eq("id", documentId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (documentError) throw documentError;

    const document = data as StudioExportDocument | null;
    if (!document) {
      return NextResponse.json(
        { error: "Dokumen tidak ditemukan atau tidak dapat diakses." },
        { status: 404 }
      );
    }

    if (document.status !== "approved") {
      return NextResponse.json(
        { error: "Dokumen hanya dapat diekspor setelah disetujui Selina." },
        { status: 409 }
      );
    }

    if (!document.revised_content?.trim()) {
      return NextResponse.json(
        { error: "Isi CV revisi masih kosong." },
        { status: 400 }
      );
    }

    let fileBuffer: Buffer;
    let contentType: string;
    let extension: string;
    let pathColumn: "docx_file_path" | "pdf_file_path";

    if (format === "docx") {
      const doc = new Document({
        sections: [
          {
            properties: {
              page: {
                margin: {
                  top: 900,
                  right: 900,
                  bottom: 900,
                  left: 900,
                },
              },
            },
            children: markdownToDocxParagraphs(document.revised_content),
          },
        ],
      });

      fileBuffer = await Packer.toBuffer(doc);
      contentType =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      extension = "docx";
      pathColumn = "docx_file_path";
    } else {
      fileBuffer = await makePdf(document.revised_content);
      contentType = "application/pdf";
      extension = "pdf";
      pathColumn = "pdf_file_path";
    }

    const safeTitle = document.title
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9-_]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 70) || "Selina_CV";

    const storagePath = `${user.id}/${document.id}/v${document.version}-${safeTitle}-${crypto.randomUUID()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from("cv-studio-documents")
      .upload(storagePath, fileBuffer, {
        contentType,
        upsert: false,
      });

    if (uploadError) throw uploadError;

    const { error: updateError } = await supabase
      .from("cv_studio_documents")
      .update({
        [pathColumn]: storagePath,
        updated_at: new Date().toISOString(),
      })
      .eq("id", document.id)
      .eq("user_id", user.id);

    if (updateError) {
      // Avoid leaving an unreferenced object behind if the DB metadata update fails.
      await supabase.storage.from("cv-studio-documents").remove([storagePath]);
      throw updateError;
    }

    const { data: signed, error: signedError } = await supabase.storage
      .from("cv-studio-documents")
      .createSignedUrl(storagePath, 300, {
        download: `${safeTitle}_v${document.version}.${extension}`,
      });

    if (signedError) {
      await supabase.storage.from("cv-studio-documents").remove([storagePath]);
      await supabase
        .from("cv_studio_documents")
        .update({ [pathColumn]: null, updated_at: new Date().toISOString() })
        .eq("id", document.id)
        .eq("user_id", user.id);
      throw signedError;
    }

    return NextResponse.json({
      success: true,
      url: signed.signedUrl,
      path: storagePath,
      format,
    });
  } catch (error) {
    console.error("CV STUDIO EXPORT ERROR:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Terjadi kesalahan saat mengekspor dokumen.",
      },
      { status: 500 }
    );
  }
}
