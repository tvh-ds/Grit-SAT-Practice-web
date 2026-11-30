import { describe, expect, it } from "vitest";
import PDFDocument from "pdfkit";
import { extractText } from "../src/extractor";
import { missingUnderline, restoreUnderlines } from "../src/underlines";
import { tableHtmlToText } from "../src/ocr";
import { draftRisks } from "../src/aiReviewPolicy";
import { pdfUnderlineText } from "../src/pdfUnderlines";

describe("source underlines", () => {
  it("recovers a passage underline on the page before its question", async () => {
    const doc = new PDFDocument(); const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(chunk));
    const ready = new Promise<Buffer>(resolve => doc.on("end", () => resolve(Buffer.concat(chunks))));
    doc.text("A source passage marked across a page boundary.", { underline: true });
    doc.addPage(); doc.text("Which choice describes the underlined portion?"); doc.end();
    const pages = await extractText(new Uint8Array(await ready));
    expect(pages[0]!.text).toBe("<u>A source passage marked across a page boundary.</u>");
  });
  it("recovers drawn underlines from PDF glyphs without underlining other prose", async () => {
    const doc = new PDFDocument(); const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(chunk));
    const ready = new Promise<Buffer>(resolve => doc.on("end", () => resolve(Buffer.concat(chunks))));
    doc.text("Normal passage.");
    doc.text("The marked portion.", { underline: true });
    doc.text("Which choice describes the underlined portion?");
    doc.end();
    const pages = await extractText(new Uint8Array(await ready));
    expect(pages[0]!.text).toContain("<u>The marked portion.</u>");
    expect(pages[0]!.text).not.toContain("<u>Normal");
  });
  it("transfers source formatting over whitespace differences without editing OCR", () => {
    expect(restoreUnderlines("Before. Marked\nwords. After.", "Before. <u>Marked words.</u> After.")).toBe("Before. <u>Marked\nwords.</u> After.");
    expect(restoreUnderlines("Same. Same.", "<u>Same.</u>")).toBe("Same. Same.");
    expect(restoreUnderlines("Already <u>marked</u>", "<u>Already</u>")).toBe("Already <u>marked</u>");
    expect(restoreUnderlines("Allan's *study* relied on data.", "<u>Allan’s study relied on data.</u>")).toBe("<u>Allan's *study* relied on data.</u>");
    expect(restoreUnderlines("The 2001 study.", "<u>The 200I study.</u>")).toBe("The 2001 study.");
  });
  it("recovers filled underlines in scaled PDF coordinates", async () => {
    const doc = new PDFDocument(); const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(chunk));
    const ready = new Promise<Buffer>(resolve => doc.on("end", () => resolve(Buffer.concat(chunks))));
    doc.scale(0.1); doc.fontSize(120).text("Marked scaled text", 720, 720);
    doc.rect(720, 835, doc.widthOfString("Marked scaled text"), 8).fill();
    doc.end();
    const source = pdfUnderlineText(new Uint8Array(await ready));
    expect(source.get(1)).toContain("<u>Marked scaled text</u>");
  });
  it("keeps only safe underline tags when flattening OCR tables", () => {
    expect(tableHtmlToText('<table><tr><td>Before <U>marked</U> <img src=x onerror=bad> after</td></tr></table>')).toBe("Before <u>marked</u> after");
  });
  it("flags missing, partial and malformed passage formatting, including plural portions", () => {
    expect(missingUnderline("The underlined portion?", null)).toBe(true);
    expect(missingUnderline("The underlined portion?", "<u>marked</u>")).toBe(false);
    expect(missingUnderline("The two underlined portions?", "<u>one</u>")).toBe(true);
    expect(missingUnderline("The underlined portion?", "<u>one</u><u>two")).toBe(true);
    expect(missingUnderline("Main idea?", "Plain text.")).toBe(false);
    expect(draftRisks({ id: "x", page_number: 1, prompt: "The underlined portion?", passage_text: "Missing formatting.", question_type: "grid_in", suggested_answer: "1" })).toContainEqual(expect.objectContaining({ code: "missing_underline" }));
  });
});
