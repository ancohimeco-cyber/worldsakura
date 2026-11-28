// Links @worldhimico Instagram videos to country pages.
//
// The country is detected from the first flag emoji in the post caption (🇦🇿 -> "az"),
// so it works no matter how the caption text is written. The newest post per country wins.
//
// Source of truth: data/instagram_videos.json  { "<code>": { "url", "date" } }
// This script copies those URLs into data/countries.json (videoUrl). Re-run build_all.js afterwards.
//
// Usage:
//   node scripts/update_instagram.js                      just sync instagram_videos.json -> countries.json
//   node scripts/update_instagram.js --add <url> <code|caption> [YYYY-MM-DD]
//   node scripts/update_instagram.js --graph              fetch posts via Instagram API
//        (env IG_ACCESS_TOKEN = long-lived token of the worldhimico account, "Instagram API with Instagram Login")
//
// Prints "CHANGED <n>" on the last line so CI can decide whether to rebuild/commit.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const videosPath = path.join(root, "data/instagram_videos.json");
const countriesPath = path.join(root, "data/countries.json");

function flagToCode(text) {
  const m = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/u.exec(text || "");
  if (!m) return null;
  return [m[1], m[2]].map((c) => String.fromCharCode(c.codePointAt(0) - 0x1f1e6 + 97)).join("");
}

function canonicalUrl(url) {
  const m = /instagram\.com\/(?:[^/]+\/)?(reel|p)\/([A-Za-z0-9_-]+)/.exec(url || "");
  return m ? `https://www.instagram.com/${m[1]}/${m[2]}/` : null;
}

function loadJson(p, fallback) {
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : fallback;
}

function addVideo(videos, codes, url, code, date) {
  const u = canonicalUrl(url);
  if (!u || !codes.has(code)) return false;
  const cur = videos[code];
  if (cur && cur.url === u) return false;
  if (cur && cur.date && date && cur.date > date) return false; // keep the newer one
  videos[code] = { url: u, date: date || new Date().toISOString().slice(0, 10) };
  return true;
}

async function fetchGraph(token) {
  const posts = [];
  let next = `https://graph.instagram.com/me/media?fields=caption,permalink,timestamp,media_type&limit=100&access_token=${encodeURIComponent(token)}`;
  while (next && posts.length < 2000) {
    const res = await fetch(next);
    if (!res.ok) throw new Error(`Instagram API ${res.status}: ${await res.text()}`);
    const j = await res.json();
    posts.push(...(j.data || []));
    next = j.paging && j.paging.next;
  }
  return posts;
}

async function main() {
  const args = process.argv.slice(2);
  const countries = loadJson(countriesPath, []);
  const codes = new Set(countries.map((c) => c.code));
  const videos = loadJson(videosPath, {});
  let added = 0;

  if (args[0] === "--add") {
    const [, url, codeOrCaption, date] = args;
    const code = codes.has(codeOrCaption) ? codeOrCaption : flagToCode(codeOrCaption);
    if (!code) throw new Error("country not found: give a 2-letter code or a caption with a flag emoji");
    if (addVideo(videos, codes, url, code, date)) added++;
  } else if (args[0] === "--graph") {
    const token = process.env.IG_ACCESS_TOKEN;
    if (!token) {
      console.log("IG_ACCESS_TOKEN not set; nothing to fetch.\nCHANGED 0");
      return;
    }
    const posts = await fetchGraph(token);
    // oldest first, so newer posts overwrite older ones for the same country
    posts.sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1));
    for (const p of posts) {
      if (p.media_type && !["VIDEO", "REELS", "CAROUSEL_ALBUM"].includes(p.media_type)) continue;
      const code = flagToCode(p.caption);
      if (code && addVideo(videos, codes, p.permalink, code, (p.timestamp || "").slice(0, 10))) {
        added++;
        console.log(`+ ${code} ${p.permalink}`);
      }
    }
  }

  const sorted = Object.fromEntries(Object.keys(videos).sort().map((k) => [k, videos[k]]));
  fs.writeFileSync(videosPath, JSON.stringify(sorted, null, 2) + "\n");

  let changed = 0;
  for (const c of countries) {
    const want = videos[c.code] ? videos[c.code].url : c.videoUrl || "";
    if ((c.videoUrl || "") !== want) {
      c.videoUrl = want;
      changed++;
    }
  }
  if (changed) fs.writeFileSync(countriesPath, JSON.stringify(countries, null, 2) + "\n");
  console.log(`videos: ${Object.keys(videos).length} countries, new posts: ${added}`);
  console.log(`CHANGED ${changed}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
