// supabase/functions/provision-drive/index.ts
// ============================================================
// Processes the Drive job queue (student Colab copies + teacher
// exit tickets) by calling the AAIC Apps Script web app.
//
// Callers:
//   1. pg_cron every minute      header x-worker-secret      -> all jobs
//   2. Teacher dashboard         Bearer <teacher session>    -> that teacher's jobs
//        body { action: "kick" | "retry" | "set_share_email", email? }
//   3. Student module page       Bearer <student session>    -> that student's jobs
//        body { action: "kick" }
//
// Deploy with:  supabase functions deploy provision-drive --no-verify-jwt
// (we verify the caller ourselves below)
// ============================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const APPS_SCRIPT_URL = Deno.env.get("APPS_SCRIPT_URL") ?? "";
const APPS_SCRIPT_SECRET = Deno.env.get("APPS_SCRIPT_SECRET") ?? "";
const WORKER_SECRET = Deno.env.get("WORKER_SECRET") ?? "";
const USERNAME_QUESTION = Deno.env.get("FORM_USERNAME_QUESTION") ?? "Username";
const TEACHER_DRIVE_ROLE = Deno.env.get("TEACHER_DRIVE_ROLE") ?? "reader"; // "reader" or "commenter"

const BATCH_SIZE = 3;   // jobs claimed per table per loop
const CONCURRENCY = 3;  // Apps Script calls in flight at once

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

type Job = {
  job_type: "notebook" | "exit_ticket";
  job_id: number;
  job_teacher: string;
  job_student: string | null;
  job_lesson: number;
};

type Ctx = {
  lessons: Map<number, Record<string, any>>;
  folders: Map<string, Promise<string>>;
  names: Map<string, string | null>;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errText(e: unknown) {
  return String((e as Error)?.message ?? e).slice(0, 500);
}

// ── Apps Script call ─────────────────────────────────────────

async function callAppsScript(action: string, payload: Record<string, unknown>) {
  if (!APPS_SCRIPT_URL || !APPS_SCRIPT_SECRET) {
    throw new Error("APPS_SCRIPT_URL / APPS_SCRIPT_SECRET secrets are not set.");
  }
  // Apps Script answers POSTs with a redirect; fetch follows it automatically.
  const res = await fetch(APPS_SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ secret: APPS_SCRIPT_SECRET, action, ...payload }),
    redirect: "follow",
  });
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      `Apps Script returned non-JSON (HTTP ${res.status}). Check the /exec URL and that ` +
        `"Who has access" is "Anyone". Response began: ${text.slice(0, 120)}`,
    );
  }
  if (!data.ok) throw new Error(data.error || "Apps Script error");
  return data;
}

// ── Lookups (cached per request) ─────────────────────────────

async function newCtx(): Promise<Ctx> {
  const { data, error } = await admin.from("lesson_templates").select("*");
  if (error) throw error;
  return {
    lessons: new Map((data ?? []).map((l) => [l.lesson, l])),
    folders: new Map(),
    names: new Map(),
  };
}

async function getUsername(ctx: Ctx, id: string) {
  if (ctx.names.has(id)) return ctx.names.get(id)!;
  const { data } = await admin.from("profiles").select("username").eq("id", id).maybeSingle();
  const name = data?.username ?? null;
  ctx.names.set(id, name);
  return name;
}

/**
 * Returns the teacher's Drive folder ID, creating/sharing it if needed.
 * Re-shares only when the target Google email changed (or force = true).
 */
function getTeacherFolder(ctx: Ctx, teacherId: string, force = false): Promise<string> {
  if (!force && ctx.folders.has(teacherId)) return ctx.folders.get(teacherId)!;

  const p = (async () => {
    const { data: td } = await admin
      .from("teacher_drive").select("*").eq("teacher_id", teacherId).maybeSingle();

    let desired: string | null = td?.share_email ?? null;
    if (!desired) {
      const { data } = await admin.auth.admin.getUserById(teacherId);
      desired = data?.user?.email ?? null;
    }

    if (!force && td?.folder_id && (td.shared_with ?? null) === desired) {
      return td.folder_id as string;
    }

    const teacherName = await getUsername(ctx, teacherId);
    if (!teacherName) throw new Error("Teacher profile not found.");

    const r = await callAppsScript("ensureTeacherFolder", {
      teacherKey: teacherId,
      teacherName,
      shareEmail: desired,
      previousEmail: td?.shared_with ?? null,
      teacherRole: TEACHER_DRIVE_ROLE,
    });

    const { error } = await admin.from("teacher_drive").upsert({
      teacher_id: teacherId,
      folder_id: r.folderId,
      folder_url: r.folderUrl,
      share_email: td?.share_email ?? null,
      shared_with: desired,
      share_error: r.shareError ?? null,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    return r.folderId as string;
  })();

  ctx.folders.set(teacherId, p);
  p.catch(() => ctx.folders.delete(teacherId));
  return p;
}

// ── Job processing ───────────────────────────────────────────

async function processJob(ctx: Ctx, job: Job): Promise<boolean> {
  const table = job.job_type === "notebook" ? "student_notebooks" : "teacher_forms";
  try {
    const lesson = ctx.lessons.get(job.job_lesson);
    if (!lesson) throw new Error(`Lesson ${job.job_lesson} is missing from lesson_templates.`);

    const folderId = await getTeacherFolder(ctx, job.job_teacher);
    const now = new Date().toISOString();

    if (job.job_type === "notebook") {
      if (!lesson.notebook_template_id) throw new Error(`Lesson ${job.job_lesson} has no notebook_template_id.`);
      const studentName = await getUsername(ctx, job.job_student!);
      if (!studentName) throw new Error("Student profile no longer exists.");

      const r = await callAppsScript("copyNotebook", {
        teacherFolderId: folderId,
        studentKey: job.job_student,
        studentName,
        lesson: job.job_lesson,
        templateId: lesson.notebook_template_id,
      });

      const { error } = await admin.from(table).update({
        status: "ready",
        drive_file_id: r.fileId,
        url: `https://colab.research.google.com/drive/${r.fileId}`,
        last_error: null,
        updated_at: now,
      }).eq("id", job.job_id);
      if (error) throw error;
    } else {
      if (!lesson.form_template_id) throw new Error(`Lesson ${job.job_lesson} has no form_template_id.`);
      const teacherName = await getUsername(ctx, job.job_teacher);
      if (!teacherName) throw new Error("Teacher profile not found.");

      const r = await callAppsScript("copyExitTicket", {
        teacherFolderId: folderId,
        teacherKey: job.job_teacher,
        teacherName,
        lesson: job.job_lesson,
        templateId: lesson.form_template_id,
        usernameQuestion: USERNAME_QUESTION,
      });

      const { error } = await admin.from(table).update({
        status: "ready",
        form_id: r.formId,
        responder_url: r.responderUrl,
        prefill_template: r.prefillTemplate ?? null,
        sheet_id: r.sheetId,
        sheet_url: r.sheetUrl,
        last_error: r.warning ?? null, // e.g. "Username question not found"
        updated_at: now,
      }).eq("id", job.job_id);
      if (error) throw error;
    }
    return true;
  } catch (e) {
    console.error(`[provision-drive] ${job.job_type} #${job.job_id} failed:`, errText(e));
    await admin.from(table).update({
      status: "error",
      last_error: errText(e),
      updated_at: new Date().toISOString(),
    }).eq("id", job.job_id);
    return false;
  }
}

async function runPool<T>(items: T[], limit: number, fn: (item: T) => Promise<boolean>) {
  let next = 0, ok = 0, failed = 0;
  async function worker() {
    while (next < items.length) {
      const item = items[next++];
      (await fn(item)) ? ok++ : failed++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return { ok, failed };
}

async function runQueue(filter: { teacher?: string; student?: string }, budgetMs: number) {
  const start = Date.now();
  const ctx = await newCtx();
  let done = 0, failed = 0;

  while (Date.now() - start < budgetMs) {
    const { data: jobs, error } = await admin.rpc("claim_drive_jobs", {
      p_limit: BATCH_SIZE,
      p_teacher: filter.teacher ?? null,
      p_student: filter.student ?? null,
    });
    if (error) throw error;
    if (!jobs || jobs.length === 0) break;

    const r = await runPool(jobs as Job[], CONCURRENCY, (j) => processJob(ctx, j));
    done += r.ok;
    failed += r.failed;
  }
  return { done, failed, seconds: Math.round((Date.now() - start) / 1000) };
}

// ── Cleanup of deleted accounts ──────────────────────────────

async function runCleanup(budgetMs: number) {
  const start = Date.now();
  let done = 0, failed = 0;
  while (Date.now() - start < budgetMs) {
    const { data: rows, error } = await admin.rpc("claim_drive_cleanup", { p_limit: 10 });
    if (error) throw error;
    if (!rows || rows.length === 0) break;

    const r = await runPool(rows as any[], CONCURRENCY, async (row) => {
      try {
        await callAppsScript("trashFolder", { kind: row.kind, key: row.key });
        await admin.from("drive_cleanup").update({
          status: "done", last_error: null, updated_at: new Date().toISOString(),
        }).eq("id", row.id);
        return true;
      } catch (e) {
        console.error(`[provision-drive] cleanup #${row.id} failed:`, errText(e));
        await admin.from("drive_cleanup").update({
          status: "error", last_error: errText(e), updated_at: new Date().toISOString(),
        }).eq("id", row.id);
        return false;
      }
    });
    done += r.ok;
    failed += r.failed;
  }
  return { cleaned: done, cleanupFailed: failed };
}

// ── HTTP handler ─────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    // 1. Background worker (pg_cron)
    const workerHeader = req.headers.get("x-worker-secret");
    if (workerHeader !== null) {
      if (!WORKER_SECRET || workerHeader !== WORKER_SECRET) return json({ error: "Bad worker secret" }, 401);
      const cleanup = await runCleanup(30_000);
      return json({ mode: "worker", ...cleanup, ...(await runQueue({}, 60_000)) });
    }

    // 2/3. Logged-in teacher or student
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: userData, error: authError } = await admin.auth.getUser(token);
    if (authError || !userData?.user) return json({ error: "Unauthorized" }, 401);
    const user = userData.user;

    const { data: profile } = await admin
      .from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (!profile) return json({ error: "Profile not found" }, 403);

    let body: Record<string, any> = {};
    try { body = await req.json(); } catch { /* empty body is fine */ }
    const action = body.action ?? "kick";

    if (profile.role === "student") {
      if (action !== "kick") return json({ error: "Not allowed" }, 403);
      return json({ mode: "student", ...(await runQueue({ student: user.id }, 25_000)) });
    }

    if (profile.role !== "teacher") return json({ error: "Not allowed" }, 403);

    if (action === "kick") {
      return json({ mode: "teacher", ...(await runQueue({ teacher: user.id }, 40_000)) });
    }

    if (action === "retry") {
      const reset = { status: "pending", attempts: 0, last_error: null, updated_at: new Date().toISOString() };
      await admin.from("student_notebooks").update(reset).eq("teacher_id", user.id).eq("status", "error");
      await admin.from("teacher_forms").update(reset).eq("teacher_id", user.id).eq("status", "error");
      return json({ mode: "teacher", ...(await runQueue({ teacher: user.id }, 40_000)) });
    }

    if (action === "set_share_email") {
      const email = String(body.email ?? "").trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return json({ error: "That does not look like a valid email address." }, 400);
      }
      const { error } = await admin.from("teacher_drive").upsert({
        teacher_id: user.id,
        share_email: email || null, // empty = use the signup email
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;

      await getTeacherFolder(await newCtx(), user.id, true);
      const { data: td } = await admin
        .from("teacher_drive")
        .select("folder_url, share_email, shared_with, share_error")
        .eq("teacher_id", user.id).single();
      return json({ mode: "teacher", drive: td });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (e) {
    console.error("[provision-drive] fatal:", errText(e));
    return json({ error: errText(e) }, 500);
  }
});
