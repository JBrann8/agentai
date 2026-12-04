// Render MP4 vertikal 720x1280 gaya obrolan/fakta random 2D flat + suara Achird (Gemini TTS / edge-tts) + subtitle bersih.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";

const FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const VOICE = process.env.TTS_VOICE || "Achird";
const FALLBACK_EDGE_VOICE = process.env.EDGE_TTS_VOICE || "id-ID-ArdiNeural";
const ASSETS_DIR = "assets";
const BASE_IMG = `${ASSETS_DIR}/base.png`;

const sh = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"] }).toString();
const dur = (f) => parseFloat(sh("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Bersihkan karakter kontrol & simbol di luar font DejaVu agar tidak muncul kotak □
function cleanText(t = "") {
  return String(t)
    .replace(/\r/g, " ")
    .replace(/\n+/g, " ")
    .replace(/[^\x20-\x7E\u00A0-\u024F\u2013-\u2014\u2018-\u2019\u201C-\u201D!?.,:;'"()\-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapLines(t, maxChars = 26, maxLines = 4) {
  const clean = cleanText(t);
  if (!clean) return "";
  const lines = clean.split(" ").reduce((acc, word) => {
    const last = acc[acc.length - 1];
    if (last && (last + " " + word).length <= maxChars) {
      acc[acc.length - 1] = `${last} ${word}`;
    } else {
      acc.push(word);
    }
    return acc;
  }, []);
  return lines.slice(0, maxLines).join("\n");
}

function escapeDrawtextFile(path) {
  return path.replace(/\\/g, "/").replace(/:/g, "\\:");
}

function makeFallbackStage(outFile) {
  const fc = [
    "color=c=0x1e293b:s=720x1280:r=1[bg]",
    "[bg]drawbox=x=0:y=0:w=360:h=860:color=0x0f172a@1:t=fill[s1]",
    "[s1]drawbox=x=360:y=0:w=360:h=860:color=0x172554@1:t=fill[s2]",
    "[s2]drawbox=x=0:y=860:w=720:h=420:color=0x090d16@1:t=fill[s3]",
    "[s3]drawbox=x=115:y=470:w=130:h=210:color=0x38bdf8@1:t=fill[c1]",
    "[c1]drawbox=x=135:y=350:w=90:h=90:color=0xfdba74@1:t=fill[c2]",
    "[c2]drawbox=x=135:y=335:w=90:h=24:color=0x111827@1:t=fill[c3]",
    "[c3]drawbox=x=475:y=470:w=130:h=210:color=0xf472b6@1:t=fill[k1]",
    "[k1]drawbox=x=495:y=350:w=90:h=90:color=0xfed7aa@1:t=fill[k2]",
    "[k2]drawbox=x=492:y=335:w=96:h=36:color=0x4c1d95@1:t=fill[k3]",
    "[k3]drawbox=x=358:y=190:w=4:h=650:color=0xffffff@0.25:t=fill[out]"
  ].join(";");
  sh("ffmpeg", ["-y", "-loglevel", "error", "-filter_complex", fc, "-map", "[out]", "-frames:v", "1", outFile]);
}

async function ensureBaseStage() {
  mkdirSync(ASSETS_DIR, { recursive: true });
  if (existsSync(BASE_IMG)) return BASE_IMG;

  const prompt = [
    "2D flat vector illustration, vertical 9:16, two cute stylized characters sitting facing each other",
    "left character boy with short dark hair and blue hoodie, right character girl with dark hair and pink top",
    "cozy clean living room background, bold flat colors, crisp shapes, no text, no watermark"
  ].join(", ");

  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=720&height=1280&nologo=true&seed=20261204`;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      if (r.ok && ct.startsWith("image/")) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 5000) {
          writeFileSync(BASE_IMG, buf);
          return BASE_IMG;
        }
      }
    } catch {}
    await sleep(2500 * (i + 1));
  }

  makeFallbackStage(BASE_IMG);
  return BASE_IMG;
}

async function ttsAchird(text, outFile, voiceName = VOICE) {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.TTS_MODEL || "gemini-3.5-flash-lite";
  if (!apiKey) throw new Error("GEMINI_API_KEY kosong");

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName }
            }
          }
        }
      })
    }
  );

  if (!res.ok) throw new Error(`TTS ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) throw new Error("Audio tidak dikembalikan oleh Gemini");

  const mime = part.inlineData.mimeType || "audio/L16;rate=24000";
  const rawBuf = Buffer.from(part.inlineData.data, "base64");

  if (mime.includes("L16") || mime.includes("pcm")) {
    const rateMatch = mime.match(/rate=(\d+)/i);
    const rate = rateMatch ? rateMatch[1] : "24000";
    const pcmTmp = `${outFile}.pcm`;
    writeFileSync(pcmTmp, rawBuf);
    sh("ffmpeg", [
      "-y", "-loglevel", "error",
      "-f", "s16le", "-ar", rate, "-ac", "1",
      "-i", pcmTmp,
      "-c:a", "libmp3lame", "-b:a", "128k",
      outFile
    ]);
  } else {
    writeFileSync(outFile, rawBuf);
  }
}

async function makeVoiceover(text, outFile) {
  const cleanVo = cleanText(text) || "Lanjut ke poin berikutnya.";
  try {
    await ttsAchird(cleanVo, outFile, VOICE);
  } catch (e) {
    console.warn("Fallback ke edge-tts:", e?.message || String(e));
    sh("edge-tts", ["--voice", FALLBACK_EDGE_VOICE, "--text", cleanVo, "--write-media", outFile]);
  }
}

export async function renderVideo(scenes, title = "Fakta Random", dir = "work") {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);

  const baseImg = await ensureBaseStage();
  const titleFile = `${dir}/title.txt`;
  writeFileSync(titleFile, wrapLines(title, 28, 2));

  const clips = [];
  for (const [i, s] of scenes.entries()) {
    const mp3 = `${dir}/s${i}.mp3`;
    const cardFile = `${dir}/card${i}.txt`;
    const subFile = `${dir}/sub${i}.txt`;
    const clip = `${dir}/c${i}.mp4`;

    const label = cleanText(s.pointLabel || s.speaker || `POIN ${i + 1}`);
    const pointSummary = cleanText(s.pointText || "");
    const cardContent = pointSummary ? `${label}: ${pointSummary}` : label;

    writeFileSync(cardFile, wrapLines(cardContent, 30, 2));
    writeFileSync(subFile, wrapLines(s.voiceover, 26, 3));

    await makeVoiceover(s.voiceover, mp3);
    if (i < scenes.length - 1) await sleep(1500);

    const d = Math.max(Number(s.durationSec) || 4, dur(mp3) + 0.35);

    const vf = [
      "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:color=0x1e293b",
      "drawbox=x=24:y=42:w=672:h=108:color=0x0f172a@0.88:t=fill",
      `drawtext=textfile='${escapeDrawtextFile(titleFile)}':fontfile=${FONT}:fontsize=30:fontcolor=0xfacc15:x=(w-text_w)/2:y=62:line_spacing=6`,
      "drawbox=x=36:y=172:w=648:h=112:color=0x2563eb@0.92:t=fill",
      `drawtext=textfile='${escapeDrawtextFile(cardFile)}':fontfile=${FONT}:fontsize=26:fontcolor=white:x=(w-text_w)/2:y=190:line_spacing=6`,
      `drawtext=text='COWOK':fontfile=${FONT}:fontsize=24:fontcolor=0x93c5fd:box=1:boxcolor=0x0f172a@0.8:boxborderw=8:x=85:y=770`,
      `drawtext=text='CEWEK':fontfile=${FONT}:fontsize=24:fontcolor=0xf9a8d4:box=1:boxcolor=0x0f172a@0.8:boxborderw=8:x=525:y=770`,
      `drawtext=textfile='${escapeDrawtextFile(subFile)}':fontfile=${FONT}:fontsize=36:fontcolor=white:box=1:boxcolor=black@0.72:boxborderw=16:x=(w-text_w)/2:y=h*0.74:line_spacing=10`
    ].join(",");

    sh("ffmpeg", [
      "-y", "-loglevel", "error",
      "-loop", "1", "-i", baseImg,
      "-i", mp3,
      "-vf", vf,
      "-af", "apad",
      "-t", String(d),
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26", "-r", "25",
      "-c:a", "aac", "-ar", "44100", "-ac", "2",
      clip
    ]);
    clips.push(clip);
  }

  writeFileSync(`${dir}/list.txt`, clips.map((c) => `file '${c.replace(`${dir}/`, "")}'`).join("\n"));
  const out = `${dir}/video.mp4`;
  sh("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${dir}/list.txt`, "-c", "copy", "-movflags", "+faststart", out]);
  return out;
}
