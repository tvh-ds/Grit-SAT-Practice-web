/** Restore bank poem formatting from the original PDF. Dry-run unless --apply.
 * Run from backend/worker with production credentials in .env.production.
 * Optional --source-pages <JSON> reuses extractText output from the same PDF.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { parse } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { extractText, type PageText } from "../src/extractor";
import { isPoetryExcerpt, parseQuestionBank } from "../src/questionBankParser";

const project = "ygqndcgpbtmewzkruyuq";
const bankId = "5a255e65-742d-41e1-ba7c-ca0379257ebc";
const env = parse(readFileSync(".env.production"));
if (new URL(env.SUPABASE_URL).hostname !== `${project}.supabase.co`) throw Error("Wrong production project");
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const apply = process.argv.includes("--apply");
const sourceArg = process.argv.indexOf("--source-pages");
const pages: PageText[] = sourceArg >= 0
  ? JSON.parse(readFileSync(process.argv[sourceArg + 1]!, "utf8"))
  : await extractText(new Uint8Array(readFileSync("../../Tests Unparsed/Full RW Question Bank With Key.pdf")));
const parsed = parseQuestionBank(pages);
const poems = new Map(parsed.questions.filter(q => isPoetryExcerpt(q.passageText ?? "")).map(q => [q.sourceQuestionId, q.passageText!]));
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
type Change = { table: "passages" | "draft_questions"; column: "content" | "passage_text"; id: string; before: string; after: string; sourceId: string };
const changes = new Map<string, Change>();
const blocked: string[] = [];
function consider(table: Change["table"], column: Change["column"], id: string, sourceId: string, before: string | null) {
  const source = poems.get(sourceId)?.replace(/<\/?u>/g, "");
  if (!source || !before || before.includes("\n")) return;
  // Retain existing underline markers and all non-whitespace characters.
  const parts = before.split(/(\s+)/);
  const sourceParts = source.split(/(\s+)/);
  if (parts.length !== sourceParts.length || flat(before.replace(/<\/?u>/g, "")) !== flat(source)) {
    blocked.push(`${table}/${id}: source text differs`); return;
  }
  const after = parts.map((part, index) => index % 2 ? sourceParts[index] : part).join("");
  if (before === after) return;
  changes.set(`${table}/${id}`, { table, column, id, sourceId, before, after });
}
for (const table of ["questions", "draft_questions"] as const) {
  for (let offset = 0; ; offset += 1000) {
    const fields = table === "questions" ? "id,source_question_id,passage:passages(id,content)" : "id,source_question_id,passage_text";
    const { data, error } = await sb.from(table).select(fields).eq(table === "questions" ? "source_pdf_id" : "pdf_import_id", bankId).order("id").range(offset, offset + 999);
    if (error) throw error;
    for (const row of data as unknown as Array<{ id: string; source_question_id: string; passage_text: string | null; passage: { id: string; content: string } | null }>) {
      if (table === "questions" && row.passage) consider("passages", "content", row.passage.id, row.source_question_id, row.passage.content);
      if (table === "draft_questions") consider(table, "passage_text", row.id, row.source_question_id, row.passage_text);
    }
    if (data.length < 1000) break;
  }
}
mkdirSync("tmp/poem-line-breaks", { recursive: true });
const report = `tmp/poem-line-breaks/${apply ? "apply" : "dry-run"}-${Date.now()}.json`;
// Write original content before the first mutation; this also permits rollback.
writeFileSync(report, JSON.stringify({ project, apply, sourcePoems: poems.size, blocked, changes: [...changes.values()] }, null, 2));
if (apply) {
  for (const c of changes.values()) {
    const { data, error } = await sb.from(c.table).update({ [c.column]: c.after }).eq("id", c.id).eq(c.column, c.before).select("id");
    if (error || data?.length !== 1) throw Error(`Concurrent edit or write failure: ${c.table}/${c.id}: ${error?.message ?? "no match"}`);
    const { data: verified, error: verifyError } = await sb.from(c.table).select(c.column).eq("id", c.id).single();
    if (verifyError || (verified as unknown as Record<string, string>)[c.column] !== c.after) throw Error(`Verification failed: ${c.id}`);
  }
}
console.log(JSON.stringify({ project, apply, sourcePoems: poems.size, changed: changes.size, blocked, report }));
