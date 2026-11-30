/** Combine deterministic recovery with Terra's source-page review. Offline only. */
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, join, basename } from "node:path";
import { createHash } from "node:crypto";
import { restoreUnderlines, missingUnderline } from "../src/underlines";
const root = resolve(process.argv[2] ?? "../../tmp/underline-repair");
const audit = JSON.parse(readFileSync(join(root, "audit.json"), "utf8"));
const decisions = [0, 1, 2].flatMap(i => {
  const file = join(root, `terra-${i}`, "decisions.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
});
const overridesFile = join(root, "review-overrides.json");
const overrides = existsSync(overridesFile) ? JSON.parse(readFileSync(overridesFile, "utf8")) : [];
const transcripts = [0, 1, 2].flatMap(i => {
  const file = join(root, `terra-${i}`, "passage-repairs.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
});
const reconstructions = [0, 1, 2].flatMap(i => {
  const file = join(root, `terra-${i}`, "reconstruction-proposals.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
});
const files = readdirSync(resolve("../../Tests Unparsed"), { recursive: true }).map(name => resolve("../../Tests Unparsed", String(name))).filter(name => /\.pdf$/i.test(name));
const hashes = new Map<string, string>();
function verifySource(record: any) {
  const matches = files.filter(file => basename(file).toLowerCase() === basename(record.file ?? "").toLowerCase());
  if (matches.length !== 1) throw new Error(`Ambiguous or missing source: ${record.file}`);
  const file = matches[0]!;
  if (!hashes.has(file)) hashes.set(file, createHash("sha256").update(readFileSync(file)).digest("hex"));
  if (hashes.get(file) !== record.sourceSha256 || !Number.isInteger(record.page) || record.page < 1) throw new Error(`Invalid source proof: ${record.id}`);
}
const rows = audit.rows.map((row: any) => {
  if (row.repaired || !row.missing) return row;
  const override = overrides.find((d: any) => d.table === row.table && d.id === row.id);
  const reviews = override ? [override] : decisions.filter((d: any) => d.table === row.table && d.id === row.id);
  const transcript = transcripts.find((t: any) => t.table === row.table && t.id === row.id && t.status === "verified");
  if (transcript) {
    verifySource(transcript);
    if (transcript.importId !== row.importId || transcript.before !== row.before || typeof transcript.after !== "string" || missingUnderline(row.prompt, transcript.after)) throw new Error(`Invalid source transcription: ${row.id}`);
    const additionalChanges: Record<string, { before: unknown; after: unknown }> = {};
    if (transcript.proposedPrompt !== undefined || transcript.proposedPageNumber !== undefined) {
      if (row.table !== "draft_questions") throw new Error(`Unsupported metadata repair: ${row.id}`);
      const draft = JSON.parse(readFileSync(join(root, "production-draft_questions.json"), "utf8")).find((d: any) => d.id === row.id);
      if (transcript.proposedPrompt !== undefined) {
        if (typeof transcript.proposedPrompt !== "string" || transcript.proposedPrompt.length < 8 || !draft.prompt.endsWith(transcript.proposedPrompt)) throw new Error(`Invalid prompt split: ${row.id}`);
        additionalChanges.prompt = { before: draft.prompt, after: transcript.proposedPrompt };
      }
      if (transcript.proposedPageNumber !== undefined) {
        if (transcript.proposedPageNumber !== transcript.page) throw new Error(`Invalid source page repair: ${row.id}`);
        additionalChanges.page_number = { before: draft.page_number, after: transcript.proposedPageNumber };
        additionalChanges.source_page_number = { before: draft.source_page_number, after: transcript.proposedPageNumber };
      }
    }
    return { ...row, after: transcript.after, repaired: true, additionalChanges, sourceSha256: transcript.sourceSha256, reviewedSourcePage: transcript.page, evidenceMethod: "terra_medium_source_transcription", note: transcript.note, error: null };
  }
  const verified = reviews.filter((d: any) => d.status === "verified");
  const proposals = verified.map((decision: any) => {
    if (decision.importId !== row.importId || decision.file !== row.file) throw new Error(`Mismatched source identity: ${row.id}`);
    verifySource(decision);
    if (decision.evidenceFile) verifySource({ ...decision, file: decision.evidenceFile, page: decision.evidencePage, sourceSha256: decision.evidenceSha256 });
    if (!Array.isArray(decision.quotes) || !decision.quotes.length || decision.quotes.some((quote: unknown) => typeof quote !== "string" || !quote.trim() || /<\/?u>/.test(quote))) throw new Error(`Invalid quotes: ${row.id}`);
    let before = row.before;
    if (typeof before !== "string") return null;
    // Some imports recorded the source formatting as a duplicate trailing note.
    const note = before.match(/\n+Underlined (?:part|portion|sentence):\s*([\s\S]+)$/i);
    if (note) {
      const passage = before.slice(0, note.index).trimEnd();
      const marked = restoreUnderlines(passage, decision.quotes.map((quote: string) => `<u>${quote}</u>`).join("\n"));
      if (marked !== passage && !missingUnderline(row.prompt, marked)) before = passage;
    }
    const after = restoreUnderlines(before, decision.quotes.map((quote: string) => `<u>${quote}</u>`).join("\n"));
    if (after === before || missingUnderline(row.prompt, after)) return null;
    if (after.replace(/<\/?u>/g, "") !== before.replace(/<\/?u>/g, "")) throw new Error(`Unexpected text edit: ${row.id}`);
    return { after, sourceSha256: decision.sourceSha256, reviewedSourcePage: decision.page, evidenceFile: decision.evidenceFile, evidencePage: decision.evidencePage, evidenceSha256: decision.evidenceSha256, evidenceMethod: "terra_medium_source_image", note: decision.note };
  }).filter(Boolean);
  if (new Set(proposals.map((p: any) => p.after)).size > 1) return { ...row, reviewDecisions: reviews, error: "Conflicting visual review proposals" };
  if (proposals.length) return { ...row, ...proposals[0], repaired: true, error: null };
  const reconstruction = reconstructions.find((r: any) => r.id === row.id && r.status === "inferred" && /^high\b/i.test(r.confidence));
  if (reconstruction && typeof row.before === "string" && typeof reconstruction.quote === "string") {
    const after = restoreUnderlines(row.before, `<u>${reconstruction.quote}</u>`);
    if (after !== row.before && !missingUnderline(row.prompt, after)) return { ...row, after, repaired: false, proposed: true, evidenceMethod: "terra_medium_reconstruction", confidence: reconstruction.confidence, requiresSourceReview: true, note: reconstruction.rationale, error: "Inferred repair awaiting explicit approval" };
  }
  return { ...row, reviewDecisions: reviews, error: reviews.length ? reviews.map((d: any) => `${d.status}: ${d.note}`).join("; ") : "Pending Terra review" };
});
const repairs = [...new Map(rows.filter((r: any) => r.repaired).map((r: any) => [`${r.table}:${r.id}`, r])).values()] as any[];
for (const row of repairs) {
  if (rows.some((other: any) => other.table === row.table && other.id === row.id && other.repaired && other.after !== row.after)) throw new Error(`Conflicting shared passage: ${row.id}`);
}
const unresolved = rows.filter((r: any) => r.missing && !r.repaired);
const inferred = rows.filter((r: any) => r.proposed && r.requiresSourceReview);
const summary = { affected: rows.filter((r: any) => r.missing).length, repairs: repairs.length, terraRepairs: repairs.filter(r => r.evidenceMethod?.startsWith("terra_")).length, inferredAwaitingApproval: inferred.length, unresolved: unresolved.length, activeQuestionsRepaired: rows.filter((r: any) => r.table === "passages" && r.status === "active" && r.repaired).length };
writeFileSync(join(root, "combined-audit.json"), JSON.stringify({ projectRef: "ygqndcgpbtmewzkruyuq", summary, rows }, null, 2));
writeFileSync(join(root, "verified-repairs.json"), JSON.stringify(repairs, null, 2));
writeFileSync(join(root, "inferred-repairs-awaiting-approval.json"), JSON.stringify(inferred, null, 2));
writeFileSync(join(root, "unresolved-after-terra.json"), JSON.stringify(unresolved, null, 2));
console.log(JSON.stringify(summary, null, 2));
