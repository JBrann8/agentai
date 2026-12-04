// Render MP4 vertikal 720x1280: gambar per scene + zoom pelan + suara (edge-tts) + subtitle.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";

const FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const VOICE = process.env.TTS_VOICE || "id-ID-ArdiNeural";
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"] }).toString();
const dur = (f) => parseFloat(sh("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Bersihkan karakter kontrol & simbol di luar jangkauan font DejaVu agar tidak muncul kotak □
function cleanSubtitle(t = "") {
  return String(t)
    .replace(/\r/g, " ")
    .replace(/\n+/g, " ")
    .replace(/[^\x20-\x7E\u00A0-\u024F\u2013-\u2014\u2018-\u2019\u201C-\u201D!?.,:;'"()\-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const wrap = (t, n = 26) => {
  const clean = cleanSubtitle(t);
  if (!clean) return "";
  return clean.split(" ").reduce((l, w) => {
    const last = l[l.length - 1];
    (last && (last + " " + w).length <= n) ? l[l.length - 1] = last + " " + w : l.push(w);
    return l;
  }, []).join("\n");
};

async function image(prompt, seed, file) {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=720&height=1280&nologo=true&seed=${seed}`;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90000) });
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      if (r.ok && ct.startsWith("image/")) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 2000) {
          writeFileSync(file, buf);
          return;
        }
      }
    } catch {}
    await sleep(3000 * (i + 1));
  }
  // Cadangan jika endpoint gambar sedang down/limit
  sh("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x1d4ed8:s=720x1280", "-frames:v", "1", file]);
}

export async function renderVideo(scenes, style, dir = "work") {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const clips = [];
  for (const [i, s] of scenes.entries()) {
    const img = `${dir}/s${i}.jpg`, mp3 = `${dir}/s${i}.mp3`, txt = `${dir}/s${i}.txt`, clip = `${dir}/c${i}.mp4`;
    await image(`${style}, ${s.visualPrompt}, vertical 9:16, no text, no watermark`, i + 100 + i * 17, img);
    sh("edge-tts", ["--voice", VOICE, "--text", s.voiceover, "--write-media", mp3]);
    const d = Math.max(Number(s.durationSec) || 4, dur(mp3) + 0.4);
    writeFileSync(txt, wrap(s.voiceover));
    const fr = Math.round(d * 25);
    sh("ffmpeg", ["-y", "-loglevel", "error", "-i", img, "-i", mp3, "-vf",
      `scale=1440:2560:force_original_aspect_ratio=increase,crop=1440:2560,zoompan=z='min(zoom+0.0006,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${fr}:s=720x1280:fps=25,drawtext=textfile=${txt}:fontfile=${FONT}:fontsize=38:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=14:x=(w-text_w)/2:y=h*0.70:line_spacing=8`,
      "-af", "apad", "-t", String(d), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "27", "-r", "25",
      "-c:a", "aac", "-ar", "44100", "-ac", "2", clip]);
    clips.push(clip);
  }
  writeFileSync(`${dir}/list.txt`, clips.map((c) => `file '${c.replace(dir + "/", "")}'`).join("\n"));
  const out = `${dir}/video.mp4`;
  sh("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${dir}/list.txt`, "-c", "copy", "-movflags", "+faststart", out]);
  return out;
}
