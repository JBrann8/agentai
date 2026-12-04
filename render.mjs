// Render MP4 vertikal 720x1280 gaya stick figure & poin animasi bertahap + suara Achird/edge-tts + subtitle bersih.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";

const FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const VOICE = process.env.TTS_VOICE || "Achird";
const FALLBACK_EDGE_VOICE = process.env.EDGE_TTS_VOICE || "id-ID-ArdiNeural";

const sh = (cmd, args) =>
  execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"] }).toString();
const dur = (f) =>
  parseFloat(
    sh("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      f,
    ])
  );
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanText(t = "") {
  return String(t)
    .replace(/[\r\n]+/g, " ")
    .replace(/[^A-Za-z0-9 .,!?'"()\-:;/]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapLines(t, maxChars = 26, maxLines = 3) {
  const clean = cleanText(t);
  if (!clean) return [];
  const lines = clean.split(" ").reduce((acc, word) => {
    const last = acc[acc.length - 1];
    if (last && (last + " " + word).length <= maxChars) {
      acc[acc.length - 1] = `${last} ${word}`;
    } else {
      acc.push(word);
    }
    return acc;
  }, []);
  return lines.slice(0, maxLines);
}

function escapeDrawtextFile(path) {
  return path.replace(/\\/g, "/").replace(/:/g, "\\:");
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
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      }),
    }
  );

  if (!res.ok) throw new Error(`TTS ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const part = data.candidates?.[0]?.content?.parts?.find(
    (p) => p.inlineData?.data
  );
  if (!part?.inlineData?.data) throw new Error("Audio tidak dikembalikan");

  const mime = part.inlineData.mimeType || "audio/L16;rate=24000";
  const rawBuf = Buffer.from(part.inlineData.data, "base64");

  if (mime.includes("L16") || mime.includes("pcm")) {
    const rateMatch = mime.match(/rate=(\d+)/i);
    const rate = rateMatch ? rateMatch[1] : "24000";
    const pcmTmp = `${outFile}.pcm`;
    writeFileSync(pcmTmp, rawBuf);
    sh("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "s16le",
      "-ar",
      rate,
      "-ac",
      "1",
      "-i",
      pcmTmp,
      "-c:a",
      "libmp3lame",
      "-b:a",
      "128k",
      outFile,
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
    sh("edge-tts", [
      "--voice",
      FALLBACK_EDGE_VOICE,
      "--text",
      cleanVo,
      "--write-media",
      outFile,
    ]);
  }
}

async function tryLoadPlaywright() {
  try {
    const mod = await import("playwright");
    return mod.chromium || null;
  } catch {
    return null;
  }
}

function buildCanvasHtml(payload) {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;width:720px;height:1280px;overflow:hidden;background:#e8cfa0;font-family:DejaVu Sans,Arial,sans-serif;}
  canvas{display:block;width:720px;height:1280px;}
</style></head>
<body>
<canvas id="c" width="720" height="1280"></canvas>
<script>
const DATA = ${JSON.stringify(payload)};
const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");

function easeOutBack(x) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function drawRoundedRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawPaperBg() {
  ctx.fillStyle = "#e8cfa0";
  ctx.fillRect(0, 0, 720, 1280);
  ctx.strokeStyle = "rgba(120, 86, 42, 0.14)";
  ctx.lineWidth = 2;
  for (let y = 40; y < 1280; y += 36) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(720, y);
    ctx.stroke();
  }
}

function drawStickFigure(cx, baseY, t, idx) {
  const bob = Math.sin(t * 5 + idx) * 6;
  const armWave = Math.sin(t * 6.5 + idx * 1.4) * 24;
  const headY = baseY - 190 + bob;
  const hipY = baseY - 75 + bob * 0.5;

  ctx.save();
  ctx.strokeStyle = "#18181b";
  ctx.fillStyle = "#18181b";
  ctx.lineWidth = 8;
  ctx.lineCap = "round";

  // Bayangan lantai
  ctx.fillStyle = "rgba(24,24,27,0.16)";
  ctx.beginPath();
  ctx.ellipse(cx, baseY + 6, 52, 12, 0, 0, Math.PI * 2);
  ctx.fill();

  // Kepala
  ctx.strokeStyle = "#18181b";
  ctx.fillStyle = "#fffbeb";
  ctx.beginPath();
  ctx.arc(cx, headY, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Mata & ekspresi
  ctx.fillStyle = "#18181b";
  ctx.beginPath();
  ctx.arc(cx - 11, headY - 4, 4, 0, Math.PI * 2);
  ctx.arc(cx + 11, headY - 4, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, headY + 8, 10, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  // Badan
  ctx.beginPath();
  ctx.moveTo(cx, headY + 34);
  ctx.lineTo(cx, hipY);
  ctx.stroke();

  // Tangan kiri & kanan bergerak
  const shoulderY = headY + 54;
  ctx.beginPath();
  ctx.moveTo(cx, shoulderY);
  ctx.lineTo(cx - 46, shoulderY + 26 - armWave * 0.5);
  ctx.moveTo(cx, shoulderY);
  ctx.lineTo(cx + 48, shoulderY + 18 + armWave);
  ctx.stroke();

  // Kaki
  const step = Math.sin(t * 4 + idx) * 14;
  ctx.beginPath();
  ctx.moveTo(cx, hipY);
  ctx.lineTo(cx - 28 + step, baseY);
  ctx.moveTo(cx, hipY);
  ctx.lineTo(cx + 28 - step, baseY);
  ctx.stroke();

  ctx.restore();
}

function drawSceneAt(t) {
  const dur = DATA.durationSec || 5;
  const p = clamp01(t / dur);
  drawPaperBg();

  // Progress bar atas
  ctx.fillStyle = "rgba(24,24,27,0.12)";
  ctx.fillRect(0, 0, 720, 10);
  ctx.fillStyle = "#ea580c";
  ctx.fillRect(0, 0, 720 * p, 10);

  // Kapsul judul di atas (muncul sejak 0.0s)
  const titlePop = easeOutBack(clamp01(t / 0.35));
  ctx.save();
  ctx.translate(360, 88);
  ctx.scale(0.9 + 0.1 * titlePop, 0.9 + 0.1 * titlePop);
  drawRoundedRect(-324, -46, 648, 92, 24);
  ctx.fillStyle = "#fffbeb";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#18181b";
  ctx.stroke();

  ctx.fillStyle = "#18181b";
  ctx.font = "bold 26px DejaVu Sans, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  (DATA.titleLines || []).slice(0, 2).forEach((line, idx, arr) => {
    const offsetY = arr.length === 1 ? 0 : idx === 0 ? -15 : 15;
    ctx.fillText(line, 0, offsetY);
  });
  ctx.restore();

  // Badge nomor poin muncul bertahap di 0.2s
  const badgeP = easeOutBack(clamp01((t - 0.2) / 0.35));
  if (badgeP > 0) {
    ctx.save();
    ctx.translate(92, 215);
    ctx.scale(badgeP, badgeP);
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, Math.PI * 2);
    ctx.fillStyle = "#f97316";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#18181b";
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 30px DejaVu Sans, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(DATA.sceneIndex + 1), 0, 2);
    ctx.restore();
  }

  // Kartu poin muncul bertahap di 0.35s
  const cardP = clamp01((t - 0.35) / 0.35);
  if (cardP > 0) {
    const slideX = (1 - cardP) * 90;
    ctx.save();
    ctx.globalAlpha = cardP;
    drawRoundedRect(156 + slideX, 162, 524, 108, 22);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#18181b";
    ctx.stroke();

    ctx.fillStyle = "#ea580c";
    ctx.font = "bold 20px DejaVu Sans, Arial, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(DATA.pointLabel || "POIN", 182 + slideX, 196);

    ctx.fillStyle = "#18181b";
    ctx.font = "bold 25px DejaVu Sans, Arial, sans-serif";
    (DATA.pointLines || []).slice(0, 2).forEach((line, idx) => {
      ctx.fillText(line, 182 + slideX, 228 + idx * 28);
    });
    ctx.restore();
  }

  // Karakter stick figure bergerak di tengah
  drawStickFigure(360, 745, t, DATA.sceneIndex);

  // Bubble highlight poin kedua muncul di paruh kedua durasi
  if (t > dur * 0.45) {
    const bP = easeOutBack(clamp01((t - dur * 0.45) / 0.3));
    ctx.save();
    ctx.translate(545, 455);
    ctx.scale(bP, bP);
    drawRoundedRect(-145, -48, 290, 96, 20);
    ctx.fillStyle = "#fef08a";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#18181b";
    ctx.stroke();
    ctx.fillStyle = "#18181b";
    ctx.font = "bold 21px DejaVu Sans, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(DATA.speaker || "FAKTA", 0, -12);
    ctx.font = "bold 19px DejaVu Sans, Arial, sans-serif";
    ctx.fillText((DATA.pointLines && DATA.pointLines[0]) || "", 0, 16);
    ctx.restore();
  }

  // Subtitle di bagian bawah
  const subLines = DATA.subLines || [];
  if (subLines.length) {
    const boxH = Math.max(76, subLines.length * 42 + 28);
    const boxY = 930;
    drawRoundedRect(36, boxY, 648, boxH, 18);
    ctx.fillStyle = "rgba(24, 24, 27, 0.86)";
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 32px DejaVu Sans, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    subLines.forEach((line, idx) => {
      const y = boxY + 34 + idx * 40;
      ctx.fillText(line, 360, y);
    });
  }
}

window.__renderFrame = function (t) {
  drawSceneAt(t);
};
drawSceneAt(0);
</script>
</body>
</html>`;
}

async function renderSceneWithCanvas(chromium, payload, mp3, outClip, workDir) {
  const fps = 25;
  const totalFrames = Math.max(25, Math.round(payload.durationSec * fps));
  const framesDir = `${workDir}/frames_${payload.sceneIndex}`;
  mkdirSync(framesDir, { recursive: true });

  const htmlFile = `${workDir}/scene_${payload.sceneIndex}.html`;
  writeFileSync(htmlFile, buildCanvasHtml(payload));

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const page = await browser.newPage({
      viewport: { width: 720, height: 1280 },
    });
    await page.goto(`file://${process.cwd()}/${htmlFile}`, {
      waitUntil: "load",
    });

    for (let f = 0; f < totalFrames; f++) {
      const t = f / fps;
      await page.evaluate((time) => window.__renderFrame(time), t);
      const framePath = `${framesDir}/f_${String(f).padStart(4, "0")}.png`;
      await page.screenshot({ path: framePath });
    }
  } finally {
    await browser.close();
  }

  sh("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-framerate",
    String(fps),
    "-i",
    `${framesDir}/f_%04d.png`,
    "-i",
    mp3,
    "-af",
    "apad",
    "-t",
    String(payload.durationSec),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "25",
    "-r",
    String(fps),
    "-c:a",
    "aac",
    "-ar",
    "44100",
    "-ac",
    "2",
    outClip,
  ]);
}

function renderSceneFallbackFfmpeg(payload, mp3, outClip, workDir) {
  const titleFile = `${workDir}/t_${payload.sceneIndex}.txt`;
  const cardFile = `${workDir}/k_${payload.sceneIndex}.txt`;
  const subFile = `${workDir}/s_${payload.sceneIndex}.txt`;

  writeFileSync(titleFile, (payload.titleLines || []).join("\n"));
  writeFileSync(
    cardFile,
    [payload.pointLabel || "", ...(payload.pointLines || [])]
      .filter(Boolean)
      .join("\n")
  );
  writeFileSync(subFile, (payload.subLines || []).join("\n"));

  const d = payload.durationSec;
  const vf = [
    "color=c=0xe8cfa0:s=720x1280:r=25",
    `drawbox=x=0:y=0:w='iw*min(t/${d},1)':h=10:color=0xea580c@1:t=fill`,
    "drawbox=x=36:y=42:w=648:h=92:color=0xfffbeb@1:t=fill",
    `drawtext=textfile='${escapeDrawtextFile(
      titleFile
    )}':fontfile=${FONT}:fontsize=26:fontcolor=0x18181b:x=(w-text_w)/2:y=62:line_spacing=6`,
    `drawbox=x=156:y=162:w=524:h=108:color=0xffffff@0.95:t=fill:enable='gte(t,0.35)'`,
    `drawtext=textfile='${escapeDrawtextFile(
      cardFile
    )}':fontfile=${FONT}:fontsize=24:fontcolor=0x18181b:x=176:y=176:line_spacing=6:enable='gte(t,0.35)'`,
    // Stick figure sederhana di ffmpeg
    "drawbox=x=356:y=560:w=8:h=130:color=0x18181b@1:t=fill",
    "drawbox=x=326:y=495:w=68:h=68:color=0xfffbeb@1:t=fill",
    `drawtext=textfile='${escapeDrawtextFile(
      subFile
    )}':fontfile=${FONT}:fontsize=32:fontcolor=white:box=1:boxcolor=0x18181b@0.86:boxborderw=14:x=(w-text_w)/2:y=930:line_spacing=8`,
  ].join(",");

  sh("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    vf,
    "-i",
    mp3,
    "-af",
    "apad",
    "-t",
    String(d),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "26",
    "-r",
    "25",
    "-c:a",
    "aac",
    "-ar",
    "44100",
    "-ac",
    "2",
    outClip,
  ]);
}

export async function renderVideo(scenes, title = "Fakta Random", dir = "work") {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);

  const chromium = await tryLoadPlaywright();
  const titleLines = wrapLines(title, 26, 2);
  const clips = [];

  for (const [i, s] of scenes.entries()) {
    const mp3 = `${dir}/s${i}.mp3`;
    const clip = `${dir}/c${i}.mp4`;

    await makeVoiceover(s.voiceover, mp3);
    if (i < scenes.length - 1) await sleep(1500);

    const d = Math.max(Number(s.durationSec) || 4.5, dur(mp3) + 0.35);
    const payload = {
      sceneIndex: i,
      durationSec: d,
      titleLines,
      speaker: cleanText(s.speaker || "FAKTA"),
      pointLabel: cleanText(s.pointLabel || `POIN ${i + 1}`),
      pointLines: wrapLines(s.pointText || "", 26, 2),
      subLines: wrapLines(s.voiceover || "", 24, 3),
    };

    if (chromium && existsSync("/usr/bin/google-chrome") || chromium) {
      try {
        await renderSceneWithCanvas(chromium, payload, mp3, clip, dir);
      } catch (e) {
        console.warn("Fallback ke ffmpeg scene:", e?.message || String(e));
        renderSceneFallbackFfmpeg(payload, mp3, clip, dir);
      }
    } else {
      renderSceneFallbackFfmpeg(payload, mp3, clip, dir);
    }

    clips.push(clip);
  }

  writeFileSync(
    `${dir}/list.txt`,
    clips.map((c) => `file '${c.replace(`${dir}/`, "")}'`).join("\n")
  );
  const out = `${dir}/video.mp4`;
  sh("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    `${dir}/list.txt`,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    out,
  ]);
  return out;
}
