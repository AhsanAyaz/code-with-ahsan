import {
  AdminImportAttendeeSchema,
  normalizeEmail,
  type AdminImportAttendeeInput,
} from "@/types/communityEvents";

export interface CsvImportInvalidRow {
  rowNumber: number;
  raw: string;
  reason: string;
}

export interface CsvImportParseResult {
  attendees: AdminImportAttendeeInput[];
  duplicateCount: number;
  invalidRows: CsvImportInvalidRow[];
  detectedColumns: {
    hasHeader: boolean;
    nameColumn: string | null;
    emailColumn: string | null;
  };
}

const SIMPLE_EMAIL_HINT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const EXACT_EMAIL_HEADERS = new Set([
  "email",
  "email address",
  "e-mail",
  "e-mail address",
  "attendee email",
  "your email",
]);

const EXACT_NAME_HEADERS = new Set([
  "full name",
  "name",
  "attendee name",
  "your name",
  "participant name",
  "first name",
]);

function detectDelimiter(text: string): "," | "\t" {
  const firstNonEmptyLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
  let inQuotes = false;
  let commaCount = 0;
  let tabCount = 0;

  for (let i = 0; i < firstNonEmptyLine.length; i += 1) {
    const ch = firstNonEmptyLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ",") commaCount += 1;
      else if (ch === "\t") tabCount += 1;
    }
  }

  return tabCount > 0 && commaCount === 0 ? "\t" : ",";
}

/**
 * RFC 4180 compliant delimiter-separated parser supporting quoted commas/tabs,
 * escaped quotes (`""`), embedded newlines, CRLF/LF, and UTF-8 BOM.
 */
export function parseDelimitedRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, "");
  if (!text.trim()) return [];

  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((value) => value.trim().length > 0));
}

function findHeaderColumnIndices(headerRow: string[]): {
  nameIndex: number;
  emailIndex: number;
} | null {
  const normalized = headerRow.map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));

  let emailIndex = normalized.findIndex((h) => EXACT_EMAIL_HEADERS.has(h));
  if (emailIndex === -1) {
    emailIndex = normalized.findIndex((h) => h.includes("email") || h.includes("e-mail"));
  }

  let nameIndex = normalized.findIndex((h) => EXACT_NAME_HEADERS.has(h));
  if (nameIndex === -1) {
    nameIndex = normalized.findIndex(
      (h, idx) => idx !== emailIndex && h.includes("name") && !h.includes("username")
    );
  }
  if (nameIndex === -1) {
    nameIndex = normalized.findIndex((h, idx) => idx !== emailIndex && h.includes("name"));
  }

  if (emailIndex === -1) return null;
  return { nameIndex, emailIndex };
}

function inferHeaderlessColumns(firstRow: string[]): {
  nameIndex: number;
  emailIndex: number;
} {
  const emailIndex = firstRow.findIndex((cell) => SIMPLE_EMAIL_HINT.test(cell.trim()));
  if (emailIndex !== -1) {
    const nameIndex = firstRow.findIndex((cell, idx) => idx !== emailIndex && cell.trim().length > 0);
    return {
      nameIndex: nameIndex !== -1 ? nameIndex : emailIndex === 0 ? 1 : 0,
      emailIndex,
    };
  }
  return { nameIndex: 0, emailIndex: 1 };
}

/**
 * Parses CSV or tab-separated attendee input (such as a Google Forms export or pasted
 * `Name, Email` lines) into validated, deduplicated attendees ready for import.
 */
export function parseAttendeesCsv(rawText: string): CsvImportParseResult {
  const rows = parseDelimitedRows(rawText);
  if (rows.length === 0) {
    return {
      attendees: [],
      duplicateCount: 0,
      invalidRows: [],
      detectedColumns: { hasHeader: false, nameColumn: null, emailColumn: null },
    };
  }

  const firstRow = rows[0];
  const firstRowHasEmailValue = firstRow.some((cell) => SIMPLE_EMAIL_HINT.test(cell.trim()));
  const headerMatch = firstRowHasEmailValue ? null : findHeaderColumnIndices(firstRow);

  let hasHeader = false;
  let nameIndex = 0;
  let emailIndex = 1;
  let dataStartIndex = 0;

  if (headerMatch) {
    hasHeader = true;
    nameIndex = headerMatch.nameIndex;
    emailIndex = headerMatch.emailIndex;
    dataStartIndex = 1;
  } else {
    const inferred = inferHeaderlessColumns(firstRow);
    nameIndex = inferred.nameIndex;
    emailIndex = inferred.emailIndex;
  }

  const detectedColumns = {
    hasHeader,
    nameColumn: hasHeader && nameIndex >= 0 ? (firstRow[nameIndex]?.trim() ?? null) : null,
    emailColumn: hasHeader && emailIndex >= 0 ? (firstRow[emailIndex]?.trim() ?? null) : null,
  };

  const attendees: AdminImportAttendeeInput[] = [];
  const seenEmails = new Set<string>();
  const invalidRows: CsvImportInvalidRow[] = [];
  let duplicateCount = 0;

  for (let i = dataStartIndex; i < rows.length; i += 1) {
    const row = rows[i];
    const rowNumber = i + 1;
    const rawPreview = row.map((c) => c.trim()).filter(Boolean).join(", ").slice(0, 120);

    const rawName = nameIndex >= 0 ? (row[nameIndex] ?? "").trim() : "";
    const rawEmail = emailIndex >= 0 ? (row[emailIndex] ?? "").trim() : "";

    if (!rawName && !rawEmail) {
      continue;
    }

    const parsed = AdminImportAttendeeSchema.safeParse({
      name: rawName,
      email: rawEmail,
    });

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? "Invalid row";
      invalidRows.push({
        rowNumber,
        raw: rawPreview,
        reason: firstIssue,
      });
      continue;
    }

    const normalized = normalizeEmail(parsed.data.email);
    if (seenEmails.has(normalized)) {
      duplicateCount += 1;
      continue;
    }

    seenEmails.add(normalized);
    attendees.push({
      name: parsed.data.name,
      email: normalized,
    });
  }

  return {
    attendees,
    duplicateCount,
    invalidRows,
    detectedColumns,
  };
}
