// Tanpa dependensi: Node 20+ (fetch bawaan). Jalan di GitHub Actions, tanpa setup lokal.
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { renderVideo } from "./render.mjs";

const E = process.env;
const MODEL = E.LLM_MODEL || "gemini-3.5-flash-lite";
const NICHE =
  E.BRAND_NICHE ||
  "fakta random, kebiasaan sehari-hari, dan obrolan ringan dua karakter (cowok vs cewek), gaya 2D flat cerah";
const now = new Date();
const slot =
  E.SCHEDULE_MODE === "day"
    ? now.toISOString().slice(0, 10)
    : now.toISOString().slice(0, 13);
const log = (o) => console.log(JSON.stringify(o));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HISTORY = "docs/data.json"; // dibaca juga oleh dashboard (GitHub Pages)
mkdirSync("docs", { recursive: true });
const history = (() => {
  try {
    return JSON.parse(readFileSync(HISTORY, "utf8"));
  } catch {
    return [];
  }
})();
const save = () =>
  writeFileSync(HISTORY, JSON.stringify(history.slice(-100), null, 2));

// Bersihkan karakter aneh/emoji agar teks narasi & metadata lebih aman untuk TTS dan font
function sanitizeText(t = "") {
  return String(t)
    .replace(/\r/g, " ")
    .replace(/\n+/g, " ")
    .replace(
      /[^\x20-\x7E\u00A0-\u024F\u2013-\u2014\u2018-\u2019\u201C-\u201D!?.,:;'"()\-]/g,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();
}

// Email via Resend (HTTP API, tanpa dependensi). Video dilampirkan jika <= 25 MB.
async function mail(subject, text, file) {
  const body = {
    from: E.MAIL_FROM || "Agent Video <onboarding@resend.dev>",
    to: [E.MAIL_TO],
    subject: sanitizeText(subject),
    text,
  };
  if (file && statSync(file).size <= 25 * 1024 * 1024) {
    body.attachments = [
      { filename: "video.mp4", content: readFileSync(file).toString("base64") },
    ];
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${E.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Email ${res.status}: ${await res.text()}`);
}

// Panggil LLM -> JSON, validasi kunci wajib, retry + backoff (rate limit ikut tertangani).
async function ask(system, user, required, retries = 3) {
  let err;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
        {
          method: "POST",
          headers: {
            "x-goog-api-key": E.GEMINI_API_KEY,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [
                {
                  text:
                    system +
                    "\nBalas HANYA JSON valid tanpa markdown dan tanpa emoji.",
                },
              ],
            },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: {
              responseMimeType: "application/json",
              maxOutputTokens: 3500,
            },
          }),
        }
      );
      if (!res.ok) throw new Error(`LLM ${res.status}: ${await res.text()}`);
      const data = await res.json();
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .replace(/```json|```/g, "")
        .trim();
      const obj = JSON.parse(text);
      for (const k of required) {
        if (obj[k] === undefined) throw new Error(`Kunci "${k}" hilang`);
      }
      return obj;
    } catch (e) {
      err = e;
      log({ level: "warn", retry: i + 1, err: String(e) });
      await sleep(
        String(e).includes(" 429") ? 25000 : 2000 * (i + 1)
      );
    }
  }
  throw err;
}

const planner = (recent) =>
  ask(
    `Kamu Planner konten video pendek random, niche: ${NICHE}.
Buat SATU ide topik acak yang relatable, lucu, atau bikin mikir (boleh perbandingan cowok vs cewek, kebiasaan aneh sehari-hari, atau fakta random). Jangan pakai emoji.
Skema: {"topic","format":"45-60 detik vertikal 9:16","style":"2D flat berwarna cerah","logline":"1 kalimat","outline":["poin 1","poin 2","poin 3","poin 4","poin 5"]}`,
    `Topik yang sudah dipakai (jangan ulangi/mirip):\n${
      recent.map((t) => "- " + t).join("\n") || "(belum ada)"
    }`,
    ["topic", "style", "outline"]
  );

const executor = (plan, issues = []) =>
  ask(
    `Kamu Executor naskah video pendek random gaya obrolan/fakta santai, bahasa Indonesia natural tanpa emoji.
Skema: {"title","scenes":[{"n":1,"durationSec":6,"speaker":"Cowok / Cewek / Narator","pointLabel":"Poin 1","pointText":"ringkasan singkat 3-6 kata","voiceover":"kalimat narasi singkat 1-2 kalimat"}],"musicMood","description","hashtags":[string tanpa #]}
Aturan: scene 1 = hook 3-5 detik; total 5-7 scene; setiap voiceover mudah diucapkan TTS bahasa Indonesia (suara Achird) dan bebas emoji.`,
    `Rencana: ${JSON.stringify(plan)}${
      issues.length
        ? `\nPerbaiki catatan reviewer:\n- ${issues.join("\n- ")}`
        : ""
    }`,
    ["title", "scenes", "description", "hashtags"]
  );

const reviewer = (plan, draft) =>
  ask(
    `Kamu Reviewer naskah video pendek random. Lolos jika: hook di scene 1 menarik, topik random & relatable, tidak ada emoji, tiap scene punya pointLabel, pointText singkat, dan voiceover jelas untuk TTS.
Rapikan di "final" (skema sama dengan draft). Skema: {"approved":bool,"issues":[string],"final":{"title","scenes":[...],"musicMood","description","hashtags"},"note":"catatan singkat 1 kalimat"}`,
    `Rencana: ${JSON.stringify(plan)}\nDraft: ${JSON.stringify(draft)}`,
    ["approved", "issues", "final", "note"]
  );

// --- main ---
const STAGES = ["planner", "executor", "reviewer", "render", "email"];
if (history.some((h) => h.slot === slot && h.ok)) {
  log({ skipped: slot });
  process.exit(0);
}

const rec = {
  slot,
  at: now.toISOString(),
  ok: false,
  stage: "planner",
  stages: Object.fromEntries(STAGES.map((k) => [k, "pending"])),
};
history.push(rec);

const step = async (name, fn) => {
  rec.stage = name;
  save();
  try {
    const r = await fn();
    rec.stages[name] = "ok";
    return r;
  } catch (e) {
    rec.stages[name] = "failed";
    throw e;
  }
};

try {
  const plan = await step("planner", () =>
    planner(history.map((h) => h.topic).filter(Boolean).slice(-30))
  );
  rec.topic = sanitizeText(plan.topic);

  let draft = await step("executor", () => executor(plan));
  let rv = await step("reviewer", () => reviewer(plan, draft));
  for (let i = 0; !rv.approved && i < 2; i++) {
    draft = await step("executor", () => executor(plan, rv.issues));
    rv = await step("reviewer", () => reviewer(plan, draft));
  }

  const f = rv.final;
  const cleanTitle = sanitizeText(f.title) || rec.topic || "Fakta Random";
  const cleanScenes = (f.scenes || []).map((c, idx) => ({
    n: c.n ?? idx + 1,
    durationSec: Number(c.durationSec) || 6,
    speaker: sanitizeText(c.speaker || ""),
    pointLabel: sanitizeText(c.pointLabel || `POIN ${idx + 1}`),
    pointText: sanitizeText(c.pointText || ""),
    voiceover: sanitizeText(c.voiceover || ""),
  }));

  Object.assign(rec, {
    title: cleanTitle,
    approved: rv.approved,
    note: sanitizeText(rv.note),
    pkg: {
      style: sanitizeText(plan.style || "2D flat berwarna cerah"),
      musicMood: sanitizeText(f.musicMood || "Santai dan ceria"),
      description: sanitizeText(f.description || ""),
      hashtags: (f.hashtags || []).map((h) => sanitizeText(h).replace(/^#+/, "")).filter(Boolean),
      scenes: cleanScenes,
    },
  });

  const mp4 = await step("render", async () => {
    const file = await renderVideo(cleanScenes, cleanTitle);
    const tag = "v" + slot.replace(/\D/g, "");
    try {
      execFileSync(
        "gh",
        [
          "release",
          "create",
          tag,
          file,
          "--title",
          cleanTitle,
          "--notes",
          rec.pkg.description || cleanTitle,
        ],
        { stdio: "inherit" }
      );
      rec.videoUrl = `https://github.com/${E.GITHUB_REPOSITORY}/releases/download/${tag}/video.mp4`;
    } catch (e) {
      log({ level: "warn", msg: "release_failed", err: String(e) });
    }
    return file;
  });

  await step("email", async () => {
    const total = cleanScenes.reduce(
      (a, c) => a + (Number(c.durationSec) || 0),
      0
    );
    await mail(
      `Video siap: ${cleanTitle}`,
      [
        `Selesai: ${now.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB`,
        `Judul: ${cleanTitle}`,
        `Gaya: ${rec.pkg.style} · ${cleanScenes.length} scene · ±${total} detik`,
        `\n${rec.pkg.description}\n${rec.pkg.hashtags.map((h) => "#" + h).join(" ")}`,
        rec.videoUrl
          ? `\nUnduh MP4: ${rec.videoUrl}`
          : "\n(Tautan unduh tidak tersedia, cek lampiran.)",
        `\nReviewer: ${rec.note}${rv.approved ? "" : " (belum sepenuhnya lolos)"}`,
        `\nScene:\n` +
          cleanScenes
            .map((c) => `${c.n}. (${c.durationSec}s) ${c.voiceover}`)
            .join("\n"),
      ].join("\n"),
      mp4
    );
  });

  rec.ok = true;
  rec.stage = "done";
  log({ done: slot, topic: rec.topic });
} catch (e) {
  rec.error = String(e).slice(0, 300);
  log({ level: "error", slot, stage: rec.stage, err: rec.error });
  await mail(`Agent gagal di tahap ${rec.stage}`, `Slot ${slot}\n${rec.error}`).catch(
    () => {}
  );
  save();
  process.exit(1);
}

save();
