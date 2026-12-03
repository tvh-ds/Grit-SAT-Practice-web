import { HttpError, requireApprovedStudent } from "../_shared/auth.ts";
import { corsHeaders, error, json } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/supabase.ts";
import { defineWord, type Dictionary } from "./merriamWebster.ts";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const singleWord = /^[\p{L}\p{M}]+(?:['-][\p{L}\p{M}]+)*$/u;
const unavailable = "Dictionary lookup is temporarily unavailable.";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return error("Method not allowed", 405);

  try {
    const { user } = await requireApprovedStudent(req);
    const body = await req.json().catch(() => null);
    const word = typeof body?.word === "string"
      ? body.word.trim().normalize("NFC").replace(/[’‘]/g, "'").toLowerCase()
      : "";
    if (typeof body?.attempt_id !== "string" || !uuid.test(body.attempt_id) || word.length > 64 || !singleWord.test(word)) {
      return error("Select a single word to define.", 400);
    }

    const svc = serviceClient();
    const { data: attempt, error: attemptError } = await svc
      .from("attempts")
      .select("id, tests!inner(kind)")
      .eq("id", body.attempt_id)
      .eq("student_id", user.id)
      .eq("status", "in_progress")
      .eq("tests.kind", "practice")
      .maybeSingle();
    if (attemptError) return error(unavailable, 500);
    if (!attempt) return error("Definitions are available during active practice tests.", 403);

    const keys = {
      learners: Deno.env.get("MERRIAM_WEBSTER_LEARNERS_API_KEY")?.trim() ?? "",
      collegiate: Deno.env.get("MERRIAM_WEBSTER_COLLEGIATE_API_KEY")?.trim() ?? "",
    };
    if (!keys.learners) return error(unavailable, 503);

    // Count requests across all Edge Function instances, including misses.
    const quotaDate = new Date().toISOString().slice(0, 10);
    const lookup = await defineWord(keys, word, async (exhausted?: Dictionary) => {
      const { data, error: quotaError } = await svc.rpc("reserve_practice_dictionary", {
        p_quota_date: quotaDate,
        p_exhausted: exhausted ?? null,
        p_allow_collegiate: Boolean(keys.collegiate),
      });
      if (quotaError) throw new HttpError(503, unavailable);
      return data === "learners" || data === "collegiate" ? data : null;
    });

    if (lookup.status === "quota") return error("The dictionary lookup limit is reached for today.", 429);
    if (lookup.status === "unavailable") return error(unavailable, 502);
    return json(lookup);
  } catch (err) {
    if (err instanceof HttpError) return error(err.status >= 500 ? unavailable : err.message, err.status);
    return error(unavailable, 500);
  }
});
