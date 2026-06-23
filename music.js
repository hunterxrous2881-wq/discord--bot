import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  getVoiceConnection,
  NoSubscriberBehavior,
} from "@discordjs/voice";
import play from "play-dl";

// ── Per-guild state ────────────────────────────────────────────────────────────
const queues = new Map();

function getOrCreate(guildId) {
  if (!queues.has(guildId)) {
    queues.set(guildId, { songs: [], player: null, connection: null, currentSong: null, textChannel: null });
  }
  return queues.get(guildId);
}

export function getGuildQueue(guildId)    { return queues.get(guildId) ?? null; }
export function deleteGuildQueue(guildId) { queues.delete(guildId); }
export function getNowPlaying(guildId)    { return queues.get(guildId)?.currentSong ?? null; }
export function getQueueSongs(guildId)    { return queues.get(guildId)?.songs ?? []; }

export function formatDuration(secs) {
  if (!secs) return "Live";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return [h || null, h ? String(m).padStart(2, "0") : m, String(s).padStart(2, "0")]
    .filter(x => x !== null).join(":");
}

// ── Spotify init ───────────────────────────────────────────────────────────────
// Call once at startup. Safe to call even without credentials — just logs a warning.
export async function initMusic() {
  if (process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET) {
    try {
      await play.setToken({
        spotify: {
          client_id:     process.env.SPOTIFY_CLIENT_ID,
          client_secret: process.env.SPOTIFY_CLIENT_SECRET,
          market:        process.env.SPOTIFY_MARKET ?? "US",
        },
      });
      console.log("✅ Spotify credentials loaded — Spotify links enabled");
    } catch (err) {
      console.warn("⚠️  Spotify init failed:", err.message);
    }
  } else {
    console.log("ℹ️  No Spotify credentials — Spotify links disabled (set SPOTIFY_CLIENT_ID & SPOTIFY_CLIENT_SECRET in Railway)");
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function nowPlayingEmbed(song) {
  return {
    color: 0x1db954,
    title: "🎵 Now Playing",
    description: `**[${song.title}](${song.url})**`,
    fields: [
      { name: "Duration",     value: formatDuration(song.duration), inline: true },
      { name: "Requested by", value: song.requestedBy ?? "Unknown",  inline: true },
      ...(song.source !== "youtube" ? [{ name: "Source", value: song.source === "spotify" ? "🎧 Spotify → YouTube" : song.source, inline: true }] : []),
    ],
    ...(song.thumbnail ? { thumbnail: { url: song.thumbnail } } : {}),
  };
}

async function searchYouTube(searchQuery) {
  const results = await play.search(searchQuery, { limit: 1, source: { youtube: "video" } });
  if (!results.length) return null;
  const v = results[0];
  return { title: v.title ?? "Unknown", url: v.url, duration: v.durationInSec ?? 0, thumbnail: v.thumbnails?.[0]?.url };
}

async function resolveYouTubeURL(url) {
  const info = await play.video_info(url);
  const d = info.video_details;
  return { title: d.title ?? "Unknown", url, duration: d.durationInSec ?? 0, thumbnail: d.thumbnails?.[0]?.url };
}

// ── Player core ────────────────────────────────────────────────────────────────
async function playNext(guildId) {
  const q = queues.get(guildId);
  if (!q || !q.songs.length) { if (q) q.currentSong = null; return; }

  const song = q.songs.shift();
  q.currentSong = song;

  try {
    const streamed = await play.stream(song.url, { quality: 2 });
    const resource = createAudioResource(streamed.stream, { inputType: streamed.type });
    q.player.play(resource);
    q.textChannel?.send({ embeds: [nowPlayingEmbed(song)] }).catch(() => {});
  } catch (err) {
    console.error("Stream error:", err.message);
    q.textChannel?.send(`❌ Could not play **${song.title}**, skipping...`).catch(() => {});
    await playNext(guildId);
  }
}

async function joinChannel(voiceChannel, guildId, textChannel) {
  const q = getOrCreate(guildId);
  q.textChannel = textChannel;

  const existing = getVoiceConnection(guildId);
  if (existing && q.player) { q.connection = existing; return; }

  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
  player.on(AudioPlayerStatus.Idle, () => playNext(guildId));
  player.on("error", err => { console.error("Player error:", err.message); playNext(guildId); });
  q.player = player;

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id, guildId,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: true,
  });
  connection.subscribe(player);
  q.connection = connection;

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5000),
      ]);
    } catch {
      connection.destroy();
      deleteGuildQueue(guildId);
    }
  });
}

// ── addToQueue (main entry point) ──────────────────────────────────────────────
//
// Returns one of:
//   { type: "track",    song, nowPlaying: bool, position?: number }
//   { type: "playlist", name: string, count: number, firstSong, nowPlaying: bool, source: string }
//   null  → nothing found
//
export async function addToQueue(guildId, voiceChannel, textChannel, query, requestedBy) {
  await joinChannel(voiceChannel, guildId, textChannel);
  const q = getOrCreate(guildId);

  const ytType = play.yt_validate(query);
  const spType = play.sp_validate(query);   // "track" | "playlist" | "album" | false

  // ── YouTube playlist ────────────────────────────────────────────────────────
  if (ytType === "playlist") {
    return await handleYTPlaylist(q, guildId, query, requestedBy);
  }

  // ── Spotify track ────────────────────────────────────────────────────────────
  if (spType === "track") {
    return await handleSpotifyTrack(q, guildId, query, requestedBy);
  }

  // ── Spotify playlist / album ─────────────────────────────────────────────────
  if (spType === "playlist" || spType === "album") {
    return await handleSpotifyPlaylist(q, guildId, query, requestedBy, spType);
  }

  // ── YouTube video URL or search query ────────────────────────────────────────
  return await handleSingleTrack(q, guildId, query, ytType === "video", requestedBy);
}

// ── Single YT video or search ──────────────────────────────────────────────────
async function handleSingleTrack(q, guildId, query, isUrl, requestedBy) {
  let info;
  try {
    info = isUrl ? await resolveYouTubeURL(query) : await searchYouTube(query);
  } catch (err) {
    console.error("YouTube resolve error:", err.message);
    return null;
  }
  if (!info) return null;

  const song = { ...info, requestedBy, source: "youtube" };
  const wasIdle = !q.currentSong;
  q.songs.push(song);
  const position = q.songs.length;

  if (wasIdle) { await playNext(guildId); return { type: "track", song, nowPlaying: true }; }
  return { type: "track", song, nowPlaying: false, position };
}

// ── YouTube playlist ────────────────────────────────────────────────────────────
async function handleYTPlaylist(q, guildId, query, requestedBy) {
  let pl, videos;
  try {
    pl     = await play.playlist_info(query, { incomplete: true });
    videos = await pl.all_videos();
  } catch (err) {
    console.error("YT playlist error:", err.message);
    return null;
  }
  if (!videos.length) return null;

  const songs = videos.map(v => ({
    title:       v.title ?? "Unknown",
    url:         v.url,
    duration:    v.durationInSec ?? 0,
    thumbnail:   v.thumbnails?.[0]?.url,
    requestedBy,
    source:      "youtube",
  }));

  const wasIdle = !q.currentSong;
  q.songs.push(...songs);

  if (wasIdle) await playNext(guildId);
  return { type: "playlist", name: pl.title ?? "YouTube Playlist", count: songs.length, firstSong: songs[0], nowPlaying: wasIdle, source: "youtube" };
}

// ── Spotify single track ────────────────────────────────────────────────────────
async function handleSpotifyTrack(q, guildId, query, requestedBy) {
  let sp;
  try { sp = await play.spotify(query); }
  catch (err) {
    if (err.message?.includes("token")) throw new Error("SPOTIFY_NOT_CONFIGURED");
    throw err;
  }

  const searchQ = `${sp.name} ${sp.artists.map(a => a.name).join(" ")}`;
  const ytInfo  = await searchYouTube(searchQ);
  if (!ytInfo) return null;

  const song = { ...ytInfo, title: `${sp.name} — ${sp.artists[0].name}`, requestedBy, source: "spotify", thumbnail: sp.thumbnail?.url ?? ytInfo.thumbnail };
  const wasIdle = !q.currentSong;
  q.songs.push(song);
  const position = q.songs.length;

  if (wasIdle) { await playNext(guildId); return { type: "track", song, nowPlaying: true }; }
  return { type: "track", song, nowPlaying: false, position };
}

// ── Spotify playlist / album ────────────────────────────────────────────────────
const SP_PLAYLIST_LIMIT = 25; // max tracks to add from Spotify playlist (avoids long wait)

async function handleSpotifyPlaylist(q, guildId, query, requestedBy, spType) {
  let sp;
  try {
    sp = await play.spotify(query);
    await sp.fetch();
  } catch (err) {
    if (err.message?.includes("token")) throw new Error("SPOTIFY_NOT_CONFIGURED");
    throw err;
  }

  const tracks = sp.tracks.slice(0, SP_PLAYLIST_LIMIT);
  if (!tracks.length) return null;

  // Search YouTube for each track concurrently (batches of 5 to avoid rate limits)
  const songs = [];
  for (let i = 0; i < tracks.length; i += 5) {
    const batch = tracks.slice(i, i + 5);
    const results = await Promise.all(
      batch.map(async t => {
        try {
          const name   = t.name ?? "Unknown";
          const artist = t.artists?.[0]?.name ?? "";
          const yt     = await searchYouTube(`${name} ${artist}`);
          if (!yt) return null;
          return { ...yt, title: `${name}${artist ? ` — ${artist}` : ""}`, requestedBy, source: "spotify", thumbnail: t.thumbnail?.url ?? yt.thumbnail };
        } catch { return null; }
      })
    );
    songs.push(...results.filter(Boolean));
  }

  if (!songs.length) return null;

  const wasIdle = !q.currentSong;
  q.songs.push(...songs);

  if (wasIdle) await playNext(guildId);
  return { type: "playlist", name: sp.name ?? `Spotify ${spType}`, count: songs.length, firstSong: songs[0], nowPlaying: wasIdle, source: "spotify" };
}

// ── Controls ────────────────────────────────────────────────────────────────────
export function skipCurrent(guildId)    { const q = queues.get(guildId); if (!q?.player) return false; q.player.stop(); return true; }
export function pauseMusic(guildId)     { const q = queues.get(guildId); if (!q?.player) return false; return q.player.pause(); }
export function resumeMusic(guildId)    { const q = queues.get(guildId); if (!q?.player) return false; return q.player.unpause(); }
export function clearQueueSongs(guildId){ const q = queues.get(guildId); if (!q) return false; q.songs = []; return true; }

export function stopMusic(guildId) {
  const q = queues.get(guildId);
  if (!q) return false;
  q.songs = [];
  q.currentSong = null;
  q.player?.stop(true);
  q.connection?.destroy();
  deleteGuildQueue(guildId);
  return true;
}

export function leaveChannel(guildId) {
  const conn = getVoiceConnection(guildId);
  if (!conn) return false;
  conn.destroy();
  deleteGuildQueue(guildId);
  return true;
}
