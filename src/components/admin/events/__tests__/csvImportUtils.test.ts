import { describe, expect, it } from "vitest";
import { parseAttendeesCsv, parseDelimitedRows } from "../csvImportUtils";

describe("parseDelimitedRows", () => {
  it("handles RFC 4180 quoted commas, escaped quotes, CRLF, and UTF-8 BOM", () => {
    const csv =
      '\uFEFFTimestamp,Full Name,Email,Country/City\r\n' +
      '12/8/2026 17:43:19,"Qamar ""Q"" Uz Zaman",qamer133r@gmail.com,"Pakistan, Karachi"\r\n';
    const rows = parseDelimitedRows(csv);
    expect(rows).toEqual([
      ["Timestamp", "Full Name", "Email", "Country/City"],
      ["12/8/2026 17:43:19", 'Qamar "Q" Uz Zaman', "qamer133r@gmail.com", "Pakistan, Karachi"],
    ]);
  });

  it("handles tab-separated values pasted directly from Google Sheets", () => {
    const tsv = "Timestamp\tFull Name\tEmail\n12/8/2026 17:32:29\tMuhammad Faizan\tfaizan@example.com\n";
    const rows = parseDelimitedRows(tsv);
    expect(rows).toEqual([
      ["Timestamp", "Full Name", "Email"],
      ["12/8/2026 17:32:29", "Muhammad Faizan", "faizan@example.com"],
    ]);
  });
});

describe("parseAttendeesCsv", () => {
  it("auto-detects Full Name and Email columns from a Google Forms export and ignores extra columns", () => {
    const googleFormsCsv = [
      "Timestamp,Full Name,Email,Country/City,Experience level with AI Agents,How did you hear about this event?,Code with Ahsan could use your email to send updates",
      '12/8/2026 17:32:29,Muhammad Faizan,AppDev735@gmail.com,Karachi,Intermediate,Facebook,Yes',
      '12/8/2026 17:43:19,Qamar Uz Zaman,qamer133r@gmail.com,"Pakistan, Karachi",Intermediate,CWA Discord Community,Yes',
      '12/8/2026 17:50:00,Muhammad Faizan Duplicate,appdev735@gmail.com,Karachi,Intermediate,Discord,Yes',
      '12/8/2026 17:51:00,Invalid Row,not-an-email,Karachi,Beginner,LinkedIn,No',
      '12/8/2026 17:52:00,,missingname@example.com,Karachi,Beginner,LinkedIn,Yes',
    ].join("\n");

    const result = parseAttendeesCsv(googleFormsCsv);

    expect(result.detectedColumns).toEqual({
      hasHeader: true,
      nameColumn: "Full Name",
      emailColumn: "Email",
    });
    expect(result.attendees).toEqual([
      { name: "Muhammad Faizan", email: "appdev735@gmail.com" },
      { name: "Qamar Uz Zaman", email: "qamer133r@gmail.com" },
    ]);
    expect(result.duplicateCount).toBe(1);
    expect(result.invalidRows).toHaveLength(2);
    expect(result.invalidRows[0]).toMatchObject({ rowNumber: 5 });
    expect(result.invalidRows[1]).toMatchObject({ rowNumber: 6 });
  });

  it("supports headerless Name, Email and Email, Name pasted lines", () => {
    const nameFirst = parseAttendeesCsv("Jane Doe, jane@example.com\nJohn Smith, JOHN@example.com");
    expect(nameFirst.detectedColumns.hasHeader).toBe(false);
    expect(nameFirst.attendees).toEqual([
      { name: "Jane Doe", email: "jane@example.com" },
      { name: "John Smith", email: "john@example.com" },
    ]);

    const emailFirst = parseAttendeesCsv("jane@example.com, Jane Doe\njohn@example.com, John Smith");
    expect(emailFirst.detectedColumns.hasHeader).toBe(false);
    expect(emailFirst.attendees).toEqual([
      { name: "Jane Doe", email: "jane@example.com" },
      { name: "John Smith", email: "john@example.com" },
    ]);
  });

  it("returns empty results for blank input", () => {
    const result = parseAttendeesCsv("   \n  \r\n");
    expect(result.attendees).toEqual([]);
    expect(result.duplicateCount).toBe(0);
    expect(result.invalidRows).toEqual([]);
  });
});
