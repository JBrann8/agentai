// Tanpa dependensi: Node 20+ (fetch bawaan). Jalan di GitHub Actions, tanpa setup lokal.
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { renderVideo } from "./render.mjs";

const E = process.env;
const MODEL = E.LLM_MODEL || "gemini-3.5-flash-lite"; // model gratis Gemini; ganti lewat variable LLM_MODEL
const NICHE = E.BRAND_NICHE || "video animasi pendek edukasi dan hiburan";
const now = new Date();
const slot = E.SCHEDULE_MODE === "day" ? now.toISOString().slice(0, 10) : now.toISOString().slice(0, 13);
const log = (o) => console.log(JSON.stringify(o));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HISTORY = "docs/data.json"; // dibaca juga oleh dashboard (GitHub Pages)
mkdirSync("docs", { recursive: true });
const history = (() => { try { return JSON.parse(readFileSync(HISTORY, "utf8")); } catch { return []; } })();
const save = () => writeFileSync(HISTORY, JSON.stringify(history.slice(-100), null, 2));

// Email via Resend (HTTP API, tanpa dependensi). Video dilampirkan jika <= 25 MB.
async function mail(subject, text, file) {
  const body = { from: E.MAIL_FROM || "Agent Video <onboarding@resend.dev>", to: [E.MAIL_TO], subject, text };
  if (file && statSync(file).size <= 25 * 1024 * 1024)
    body.attachments = [{ filename: "video.mp4", content: readFileSync(file).toString("base64") }];
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${E.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Email ${res.status}: ${await res.text()}`);
}

// Panggil LLM -> JSON, validasi kunci wajib, retry + backoff (rate limit ikut tertangani).
async function ask(system, user, required, retries = 3) {
  let err;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": E.GEMINI_API_KEY, "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system + "\nBalas HANYA JSON valid tanpa markdown." }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: 3500 },
        }),
      });
      if (!res.ok) throw new Error(`LLM ${res.status}: ${await res.text()}`);
      const data = await res.json();
      const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").replace(/```json|```/g, "").trim();
      const obj = JSON.parse(text);
      for (const k of required) if (obj[k] === undefined) throw new Error(`Kunci "${k}" hilang`);
      return obj;
    } catch (e) { err = e; log({ level: "warn", retry: i + 1, err: String(e) }); await sleep(String(e).includes(" 429") ? 25000 : 2000 * (i + 1)); } // 429 = limit per menit gratis, tunggu
  }
  throw err;
}

const planner = (recent) => ask(
  `Kamu Planner video animasi pendek, niche: ${NICHE}. Buat SATU ide video baru yang unik dan punya hook kuat.
Skema: {"topic","format":"mis. 45 detik vertikal 9:16","style":"gaya animasi, mis. 2D flat / 3D / anime","logline":"1 kalimat","characters":[{"name","look"}],"outline":[3-5 beat cerita]}`,
  `Ide yang sudah dipakai (jangan ulangi/mirip):\n${recent.map((t) => "- " + t).join("\n") || "(belum ada)"}`,
  ["topic", "style", "characters", "outline"]);

const executor = (plan, issues = []) => ask(
  `Kamu Executor. Ubah rencana jadi paket produksi video animasi, bahasa Indonesia untuk narasi.
Skema: {"title","scenes":[{"n":1,"durationSec":5,"visualPrompt":"deskripsi visual detail, bahasa Inggris, sebut gaya + tampilan karakter yang konsisten","voiceover":"narasi/dialog"}],"musicMood","description","hashtags":[string tanpa #]}
Aturan: scene pertama = hook 3 detik; 5-10 scene; tampilan karakter di visualPrompt harus identik antar scene.`,
  `Rencana: ${JSON.stringify(plan)}${issues.length ? `\nPerbaiki catatan reviewer:\n- ${issues.join("\n- ")}` : ""}`,
  ["title", "scenes", "description", "hashtags"]);

const reviewer = (plan, draft) => ask(
  `Kamu Reviewer video animasi. Lolos jika: ada hook di scene 1, total durasi sesuai format, karakter & gaya konsisten di semua visualPrompt, tiap visualPrompt spesifik (aksi, latar, kamera), narasi jelas, aman untuk platform.
Rapikan di "final" (skema sama dengan draft). Skema: {"approved":bool,"issues":[string],"final":{"title","scenes":[...],"musicMood","description","hashtags"},"note":"catatan singkat 1 kalimat"}`,
  `Rencana: ${JSON.stringify(plan)}\nDraft: ${JSON.stringify(draft)}`,
  ["approved", "issues", "final", "note"]);

// --- main ---
const STAGES = ["planner", "executor", "reviewer", "render", "email"];
if (history.some((h) => h.slot === slot && h.ok)) { log({ skipped: slot }); process.exit(0); }
const rec = { slot, at: now.toISOString(), ok: false, stage: "planner", stages: Object.fromEntries(STAGES.map((k) => [k, "pending"])) };
history.push(rec);
const step = async (name, fn) => {
  rec.stage = name; save();
  try { const r = await fn(); rec.stages[name] = "ok"; return r; }
  catch (e) { rec.stages[name] = "failed"; throw e; }
};

try {
  const plan = await step("planner", () => planner(history.map((h) => h.topic).filter(Boolean).slice(-30)));
  rec.topic = plan.topic;
  let draft = await step("executor", () => executor(plan));
  let rv = await step("reviewer", () => reviewer(plan, draft));
  for (let i = 0; !rv.approved && i < 2; i++) { // batas revisi: cegah loop tanpa ujung
    draft = await step("executor", () => executor(plan, rv.issues));
    rv = await step("reviewer", () => reviewer(plan, draft));
  }
  const f = rv.final;
  Object.assign(rec, { title: f.title, approved: rv.approved, note: rv.note,
    pkg: { style: plan.style, musicMood: f.musicMood, description: f.description, hashtags: f.hashtags,
      scenes: f.scenes.map((c) => ({ n: c.n, durationSec: c.durationSec, voiceover: c.voiceover, visualPrompt: c.visualPrompt })) } });

  const mp4 = await step("render", async () => {
    const file = await renderVideo(f.scenes, plan.style);
    const tag = "v" + slot.replace(/\D/g, "");
    try { // simpan MP4 sebagai GitHub Release (bukan di repo)
      execFileSync("gh", ["release", "create", tag, file, "--title", f.title, "--notes", f.description], { stdio: "inherit" });
      rec.videoUrl = `https://github.com/${E.GITHUB_REPOSITORY}/releases/download/${tag}/video.mp4`;
    } catch (e) { log({ level: "warn", msg: "release_failed", err: String(e) }); }
    return file;
  });

  await step("email", async () => {
    const total = f.scenes.reduce((a, c) => a + (Number(c.durationSec) || 0), 0);
    await mail(`🎬 Video siap: ${f.title}`, [
      `Selesai: ${now.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB`,
      `Judul: ${f.title}`, `Gaya: ${plan.style} · ${f.scenes.length} scene · ±${total} detik`,
      `\n${f.description}\n${f.hashtags.map((h) => "#" + h).join(" ")}`,
      rec.videoUrl ? `\nUnduh MP4: ${rec.videoUrl}` : "\n(Tautan unduh tidak tersedia, cek lampiran.)",
      `\nReviewer: ${rv.note}${rv.approved ? "" : " (belum sepenuhnya lolos)"}`,
      `\nScene:\n` + f.scenes.map((c) => `${c.n}. (${c.durationSec}s) ${c.voiceover}`).join("\n"),
    ].join("\n"), mp4);
  });
  rec.ok = true; rec.stage = "done";
  log({ done: slot, topic: plan.topic });
} catch (e) {
  rec.error = String(e).slice(0, 300);
  log({ level: "error", slot, stage: rec.stage, err: rec.error });
  await mail(`❌ Agent gagal di tahap ${rec.stage}`, `Slot ${slot}
${rec.error}`).catch(() => {});
  save();
  process.exit(1);
}
save();
