import { describe, expect, it } from "vitest";
import { buildRows, detectSheet, finishMapping, importCount, joinImport, kindFromHint, sheetLink, splitImport } from "./sheet-import";

function read(grid: string[][]) {
  const d = detectSheet(grid)!;
  const { mapping, error } = finishMapping(d, null, null);
  return { d, mapping, error, built: mapping ? buildRows(grid, mapping) : null };
}

describe("spreadsheet given to the assistant", () => {
  it("reads a student roster with English headings and splits the name", () => {
    const { mapping, built } = read([
      ["Name", "Father Name", "Class", "Section", "Mobile", "DOB"],
      ["Ali Raza Khan", "Raza Khan", "Grade 5", "A", "0300-1234567", "05/03/2015"],
      ["Sara", "Imran", "Grade 6", "B", "", ""],
    ]);
    expect(mapping?.kind).toBe("students");
    expect(built?.rows[0]?.d).toEqual({ first_name: "Ali", last_name: "Raza Khan", guardian_name: "Raza Khan", class_name: "Grade 5", section_name: "A", guardian_phone: "0300-1234567", date_of_birth: "2015-03-05" });
    expect(built?.rows[1]?.d).toMatchObject({ first_name: "Sara", last_name: "" });
  });
  it("reads Urdu headings and Urdu digits", () => {
    const { mapping, built } = read([["نام", "والد کا نام", "جماعت", "تاریخ پیدائش"], ["احمد علی", "علی حسن", "پنجم", "۰۱/۰۲/۲۰۱۴"]]);
    expect(mapping?.kind).toBe("students");
    expect(built?.rows[0]?.d).toMatchObject({ first_name: "احمد", last_name: "علی", guardian_name: "علی حسن", date_of_birth: "2014-02-01" });
  });
  it("tells staff, inquiries and fee structures apart from students", () => {
    expect(read([["Name", "Designation", "Department", "Phone"], ["Ayesha Malik", "Teacher", "Science", "03001234567"]]).mapping?.kind).toBe("staff");
    expect(read([["Student Name", "Father Name", "Applying For", "Source"], ["Bilal", "Tariq", "Grade 3", "Facebook"]]).mapping?.kind).toBe("inquiries");
    const fees = read([["Fee Name", "Amount", "Frequency", "Class"], ["Tuition Fee", "Rs 4,500", "Monthly", "Grade 5"], ["Total", "4500", "", ""]]);
    expect(fees.mapping?.kind).toBe("fee_structures");
    expect(fees.built?.rows.map((r) => r.d)).toEqual([{ name: "Tuition Fee", amount: 4500, frequency: "monthly", class_name: "Grade 5" }]);
  });
  it("leaves out a row with an unreadable value and names it", () => {
    const { built } = read([["Fee Name", "Amount"], ["Lab fee", "abc"], ["Exam fee", "1200"]]);
    expect(built?.rows).toHaveLength(1);
    expect(built?.problems[0]).toContain("Row 2");
  });
  it("uses what the person said, finds Google Sheets links, and saves in batches of 15", () => {
    expect(kindFromHint("these are teachers")).toBe("staff");
    expect(kindFromHint("add these")).toBeNull();
    expect(sheetLink("see https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#gid=7")).toEqual({ id: "1AbCdEfGhIjKlMnOpQrStUvWxYz012345", published: false, gid: "7" });
    expect(sheetLink("https://evil.example/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345")).toBeNull();
    const args = JSON.stringify({ kind: "students", source: "Roster", rows: Array.from({ length: 40 }, (_, i) => ({ n: i + 2, d: {} })) });
    const parts = splitImport(args);
    expect(parts.map(importCount)).toEqual([15, 15, 10]);
    expect(importCount(joinImport(parts.slice(1)))).toBe(25);
  });
});
