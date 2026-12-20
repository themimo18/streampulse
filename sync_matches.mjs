const SB_URL = "https://uwyljkxcfcqmteltjzxu.supabase.co";
const SB_KEY = "sb_publishable_5E_ajIPbGSP0Kx9a_LJJXQ_xiG4Jahx";
const HEADERS = {
  apikey: SB_KEY,
  Authorization: "Bearer " + SB_KEY,
  "Content-Type": "application/json",
  Prefer: "return=minimal"
};

const FEEDS = [
  { sport: "basketball", league: "NBA", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard" },
  { sport: "american-football", league: "NFL", url: "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard" },
  { sport: "hockey", league: "NHL", url: "https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard" },
  { sport: "football", league: "Champions League", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard" },
  { sport: "football", league: "Premier League", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard" },
  { sport: "football", league: "EFL Cup", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.league_cup/scoreboard" },
  { sport: "football", league: "FA Cup", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.fa/scoreboard" },
  { sport: "football", league: "La Liga", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard" },
  { sport: "fight", league: "UFC", url: "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard" },
  { sport: "baseball", league: "MLB", url: "https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard" }
];

const KEEP_LEAGUES = new Set(FEEDS.map(f => f.league.toLowerCase()));
const now = new Date();
const todayUtc0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
const fmtD = ms => {
  const d = new Date(ms);
  return d.getUTCFullYear() + String(d.getUTCMonth()+1).padStart(2,"0") + String(d.getUTCDate()).padStart(2,"0");
};
const days = [fmtD(todayUtc0 - 86400000), fmtD(todayUtc0), fmtD(todayUtc0 + 86400000)];

function parseMt(mt) {
  const m = String(mt || "").match(/(\d{2})\/(\d{2})\/(\d{2,4})/);
  if (!m) return null;
  const yy = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return Date.UTC(yy, Number(m[2]) - 1, Number(m[1]));
}

const existingRes = await fetch(`${SB_URL}/rest/v1/us_matches?select=*`, { headers: HEADERS });
const existing = await existingRes.json();
const existingRows = Array.isArray(existing) ? existing : [];

const toDeleteIds = [];
const keepMap = new Map();
for (const r of existingRows) {
  const dtMs = parseMt(r.match_time);
  const old = dtMs !== null && (dtMs < todayUtc0 - 86400000);
  const badLeague = !KEEP_LEAGUES.has(String(r.league || "").toLowerCase());
  const badTitle = String(r.title || "").includes("@") && !r.stream_url;
  if (old || badLeague || badTitle) {
    toDeleteIds.push(r.id);
  } else {
    keepMap.set(String(r.title || "").toLowerCase(), r);
  }
}

let deleted = 0;
if (toDeleteIds.length) {
  for (let i = 0; i < toDeleteIds.length; i += 40) {
    const chunk = toDeleteIds.slice(i, i + 40);
    const dr = await fetch(`${SB_URL}/rest/v1/us_matches?id=in.(${chunk.join(",")})`, { method: "DELETE", headers: HEADERS });
    if (dr.ok) deleted += chunk.length;
    else console.log("Delete warning:", dr.status, await dr.text());
  }
}

const seen = new Set();
const counts = {};
let added = 0, updated = 0;

for (const f of FEEDS) {
  for (const day of days) {
    try {
      const res = await fetch(`${f.url}?dates=${day}`);
      if (!res.ok) continue;
      const data = await res.json();
      for (const ev of (data.events || [])) {
        const comp = ev.competitions && ev.competitions[0];
        const comps = (comp && comp.competitors) || [];
        const home = comps.find(c => c.homeAway === "home") || comps[0];
        const away = comps.find(c => c.homeAway === "away") || comps[1];
        const homeName = (home && ((home.team && home.team.displayName) || (home.athlete && home.athlete.displayName))) || "";
        const awayName = (away && ((away.team && away.team.displayName) || (away.athlete && away.athlete.displayName))) || "";
        const title = (homeName && awayName)
          ? `${homeName} vs ${awayName}`
          : String(ev.name || "").replace(/\s+at\s+|\s+@\s+/gi, " vs ").trim();
        if (!title) continue;

        const d = new Date(ev.date);
        if (Number.isNaN(d.getTime())) continue;
        const dd = String(d.getUTCDate()).padStart(2, "0");
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const yy = String(d.getUTCFullYear());
        const hh = String(d.getUTCHours()).padStart(2, "0");
        const mi = String(d.getUTCMinutes()).padStart(2, "0");
        const match_time = `${dd}/${mm}/${yy} ${hh}:${mi} GMT`;

        const key = `${f.league}|${title}|${dd}/${mm}/${yy}`.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        const is_live = ev.status?.type?.state === "in";
        counts[f.league] = (counts[f.league] || 0) + 1;

        const prev = keepMap.get(title.toLowerCase());
        if (prev) {
          const ur = await fetch(`${SB_URL}/rest/v1/us_matches?id=eq.${prev.id}`, {
            method: "PATCH",
            headers: HEADERS,
            body: JSON.stringify({ match_time, is_live, sport: f.sport, league: f.league })
          });
          if (ur.ok) updated++;
        } else {
          const ir = await fetch(`${SB_URL}/rest/v1/us_matches`, {
            method: "POST",
            headers: HEADERS,
            body: JSON.stringify([{ title, sport: f.sport, league: f.league, match_time, is_live, stream_url: "", server2_url: "" }])
          });
          if (ir.ok) added++;
        }
      }
    } catch (e) {}
  }
}

console.log(`Supabase Sync -> Deleted old/unwanted: ${deleted} | Added: ${added} | Updated: ${updated}`);
console.log("Synced by league:", counts);
