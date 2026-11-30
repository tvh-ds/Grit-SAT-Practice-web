#!/usr/bin/env tsx
/** Offline audit of read-only DB snapshots. Produces reviewable formatting-only
 * patches; never connects to a database or writes production data.
 * npx tsx scripts/audit-underlines.ts <snapshot-dir> <local-pdf-root>
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { resolve, basename, join } from "node:path";
import { createHash } from "node:crypto";
import { pdfUnderlineText } from "../src/pdfUnderlines";
import { missingUnderline, restoreUnderlines, underlineSpans } from "../src/underlines";

const directory = resolve(process.argv[2] ?? "../../tmp/underline-repair");
const pdfRoot = resolve(process.argv[3] ?? "../../Tests Unparsed");
const read = (table: string): any[] => JSON.parse(readFileSync(join(directory, `production-${table}.json`), "utf8"));
const imports = new Map(read("pdf_imports").map(row => [row.id, row]));
const passages = new Map(read("passages").map(row => [row.id, row]));
const drafts = read("draft_questions"); const questions = read("questions");
const files = readdirSync(pdfRoot, { recursive: true }).map(name => join(pdfRoot, String(name))).filter(name => /\.pdf$/i.test(name));
const rows = [
  ...drafts.map(d => ({ table: "draft_questions", id: d.id, questionId: d.id, status: d.status, importId: d.pdf_import_id, page: d.source_page_number ?? d.page_number, prompt: d.prompt, field: "passage_text", before: d.passage_text, sourceQuestionId: d.source_question_id })),
  ...questions.map(q => ({ table: "passages", id: q.passage_id, questionId: q.id, status: q.status, importId: q.source_pdf_id, page: q.source_page, prompt: q.prompt, field: "content", before: passages.get(q.passage_id)?.content, sourceQuestionId: q.source_question_id })),
];
const evidence = new Map<string, Map<number, string>>();
const hashes = new Map<string, string>();
const errors = new Map<string, string>();
const visualEvidence = JSON.parse(readFileSync(new URL("./underline-source-evidence.json", import.meta.url), "utf8")).sources as Array<{ file: string; sha256: string; page: number; quotes: string[] }>;
for (const importId of new Set(rows.map(row => row.importId))) {
  const name = imports.get(importId)?.original_filename;
  const candidates = files.filter(file => basename(file).toLowerCase() === name?.toLowerCase());
  if (candidates.length !== 1) { errors.set(importId, `Local source matches: ${candidates.length}`); continue; }
  const bytes = readFileSync(candidates[0]!);
  const pages = [...new Set(rows.filter(row => row.importId === importId && Number.isInteger(row.page) && row.page > 0).map(row => row.page as number))];
  try {
    evidence.set(importId, pdfUnderlineText(bytes, pages));
    hashes.set(importId, createHash("sha256").update(bytes).digest("hex"));
  } catch (error) { errors.set(importId, String(error)); }
}
const audit = rows.map(row => {
  const visual = visualEvidence.filter(item => item.file === imports.get(row.importId)?.original_filename && item.sha256 === hashes.get(row.importId) && item.page === row.page);
  const source = (evidence.get(row.importId)?.get(row.page) ?? "") + "\n" + visual.flatMap(item => item.quotes.map(quote => `<u>${quote}</u>`)).join("\n");
  const missing = missingUnderline(row.prompt, row.before);
  const after = missing && typeof row.before === "string" ? restoreUnderlines(row.before, source) : row.before;
  const repaired = after !== row.before && !missingUnderline(row.prompt, after);
  return { ...row, file: imports.get(row.importId)?.original_filename, missing, repaired, after: repaired ? after : null,
    sourceSha256: hashes.get(row.importId), sourceSpans: underlineSpans(source), evidenceMethod: visual.length ? "source_image_verified" : "pdf_glyphs_and_rules",
    error: errors.get(row.importId) ?? (missing && !repaired ? "No complete, uniquely matched source underline; original-page visual review required" : null) };
});
const summary = {
  generated: audit.filter(row => row.table === "passages").length,
  activeGeneratedMissing: audit.filter(row => row.table === "passages" && row.status === "active" && row.missing).length,
  generatedMissing: audit.filter(row => row.table === "passages" && row.missing).length,
  drafts: drafts.length, draftsMissing: audit.filter(row => row.table === "draft_questions" && row.missing).length,
  sourceVerifiedRepairs: audit.filter(row => row.repaired).length,
  unresolved: audit.filter(row => row.missing && !row.repaired).length,
};
writeFileSync(join(directory, "audit.json"), JSON.stringify({ capturedAt: new Date().toISOString(), projectRef: "ygqndcgpbtmewzkruyuq", summary, rows: audit }, null, 2));
writeFileSync(join(directory, "proposed-repairs.json"), JSON.stringify(audit.filter(row => row.repaired), null, 2));
const repairs = [...new Map(audit.filter(row => row.repaired).map(row => [`${row.table}:${row.id}`, row])).values()];
for (const row of repairs) {
  if (row.after!.replace(/<\/?u>/g, "") !== row.before.replace(/<\/?u>/g, "")) throw new Error(`Repair changed source text: ${row.id}`);
  if (audit.some(other => other.table === row.table && other.id === row.id && other.repaired && other.after !== row.after)) throw new Error(`Conflicting shared passage repair: ${row.id}`);
}
const literal = (value: string) => "'" + value.replace(/'/g, "''") + "'";
// An immutable, reviewable transaction. Every original value must still match;
// one stale or missing record rolls back the entire set. This script never runs it.
writeFileSync(join(directory, "proposed-repairs.sql"), [
  "-- REVIEW ONLY. Target: sat-practice (ygqndcgpbtmewzkruyuq). Requires explicit production authorization.",
  "BEGIN;", "DO $underline_repair$", "DECLARE affected integer;", "BEGIN",
  ...repairs.flatMap(row => [
    `  UPDATE public.${row.table} SET ${row.field} = ${literal(row.after!)} WHERE id = ${literal(row.id)}::uuid AND ${row.field} = ${literal(row.before)};`,
    "  GET DIAGNOSTICS affected = ROW_COUNT;",
    `  IF affected <> 1 THEN RAISE EXCEPTION 'Stale underline repair: ${row.id}'; END IF;`,
  ]), "END;", "$underline_repair$;", "COMMIT;", "",
].join("\n"));
console.log(JSON.stringify(summary, null, 2));
