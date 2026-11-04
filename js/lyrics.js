// Time-synced lyrics from LRCLIB, a free community lyrics database.

const API = 'https://lrclib.net/api';
const HEADERS = { 'Lrclib-Client': 'music-visualizer/1.0' };
// Community entries can be junk, real lyrics have more than a line or two.
const MIN_LINES = 5;

export function parseSynced(text) {
  const lines = [];
  for (const raw of text.split('\n')) {
    const match = raw.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/);
    if (match) lines.push({ time: Number(match[1]) * 60 + Number(match[2]), text: match[3].trim() });
  }
  return lines;
}

// Exact lookup when the track details are known.
export async function findLyrics({ title, artist, album, duration }) {
  const params = new URLSearchParams({
    track_name: title,
    artist_name: artist,
    album_name: album,
    duration: String(Math.round(duration)),
  });
  const response = await fetch(`${API}/get?${params}`, { headers: HEADERS });
  if (response.ok) {
    const data = await response.json();
    if (data.syncedLyrics) {
      const lines = parseSynced(data.syncedLyrics);
      if (lines.length >= MIN_LINES) return lines;
    }
  }
  return searchLyrics(`${title} ${artist}`, duration);
}

// Fuzzy search, which is all a bare file name allows.
export async function searchLyrics(query, duration) {
  const response = await fetch(`${API}/search?${new URLSearchParams({ q: query })}`, { headers: HEADERS });
  if (!response.ok) return null;
  const results = (await response.json())
    .filter((item) => item.syncedLyrics)
    // A long way off in length means it is a different song.
    .filter((item) => Math.abs(item.duration - duration) <= 5)
    .map((item) => ({ gap: Math.abs(item.duration - duration), lines: parseSynced(item.syncedLyrics) }))
    .filter((item) => item.lines.length >= MIN_LINES)
    .sort((a, b) => a.gap - b.gap);
  return results[0]?.lines ?? null;
}

export function lineIndexAt(lines, time) {
  let index = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time > time) break;
    index = i;
  }
  return index;
}
