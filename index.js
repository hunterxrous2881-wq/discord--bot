import "dotenv/config";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { ensureTables, getGuildSettings, isCommandDisabled } from "./db.js";
import { initMusic } from "./music.js";
import {
  // Economy
  balanceCommand, coinflipCommand, slotsCommand, blackjackCommand,
  shopCommand, buyCommand, sellCommand,
  addMoneyCommand, addItemCommand, removeItemCommand,
  setPrefixCommand, setIconCommand, setFontCommand, setBgCommand,
  disableCmdCommand, enableCmdCommand, listDisabledCommand,
  helpCommand,
  // Music
  playCommand, skipCommand, pauseCommand, resumeCommand,
  stopCommand, leaveCommand, queueCommand, nowPlayingCommand,
  clearQueueCommand,
} from "./commands.js";

// ── env check ─────────────────────────────────────────────────────────────────
const missing = ["DISCORD_TOKEN", "BOT_OWNER_ID", "DATABASE_URL"].filter(k => !process.env[k]);
if (missing.length) {
  console.error(`❌ Missing env vars: ${missing.join(", ")}`);
  process.exit(1);
}

// ── Crash protection ──────────────────────────────────────────────────────────
// These keep the process alive if any promise or sync code throws unexpectedly.
process.on("unhandledRejection", (reason, promise) => {
  console.error("[unhandledRejection]", reason);
});
process.on("uncaughtException", err => {
  console.error("[uncaughtException]", err);
  // Don't exit — Railway will restart if something is truly unrecoverable.
});

// ── Routing tables ────────────────────────────────────────────────────────────
const ALIASES  = { bal:"balance", cf:"coinflip", bj:"blackjack", addbal:"addmoney", delitem:"removeitem", p:"play", s:"skip", r:"resume", q:"queue", np:"nowplaying" };
const OWNER_ONLY = new Set(["addmoney","addbal","additem","removeitem","setprefix","seticon","setfont","setbg","disablecmd","enablecmd","listdisabled"]);
const MUSIC_CMDS = new Set(["play","p","skip","s","pause","resume","r","stop","leave","queue","q","nowplaying","np","clearqueue"]);

// ── Discord client ────────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
  ],
  // discord.js v14 auto-reconnects on gateway disconnects by default.
  // Setting a longer rest timeout prevents false "offline" moments.
  rest: { timeout: 20_000 },
});

// ── Ready ─────────────────────────────────────────────────────────────────────
client.once(Events.ClientReady, c => {
  console.log(`✅ Bot online — ${c.user.tag}`);
  console.log(`📡 Serving ${c.guilds.cache.size} guild(s)`);

  // Heartbeat log every 5 minutes so Railway logs confirm the bot is alive.
  setInterval(() => {
    const ping = client.ws.ping;
    console.log(`💓 Heartbeat — ping ${ping}ms | ${new Date().toISOString()}`);
  }, 5 * 60 * 1000);
});

// Reconnect events (discord.js fires these automatically, we just log them)
client.on(Events.ShardReady,        id  => console.log(`🔌 Shard ${id} ready`));
client.on(Events.ShardReconnecting, id  => console.log(`🔄 Shard ${id} reconnecting...`));
client.on(Events.ShardResume,       id  => console.log(`✅ Shard ${id} resumed`));
client.on(Events.ShardDisconnect,   (e, id) => console.warn(`⚠️  Shard ${id} disconnected — code ${e.code}`));
client.on(Events.Error,             err => console.error("Client error:", err.message));
client.on(Events.Warn,              msg => console.warn("Client warn:", msg));

// ── Message handler ───────────────────────────────────────────────────────────
client.on(Events.MessageCreate, async message => {
  if (message.author.bot || !message.guildId) return;

  // Fetch guild settings — catch DB hiccups gracefully, don't crash.
  let settings;
  try {
    settings = await getGuildSettings(message.guildId);
  } catch (err) {
    console.error("DB error (getGuildSettings):", err.message);
    return; // Silently skip — DB might be momentarily unavailable.
  }

  const prefix = settings?.prefix ?? "!";
  if (!message.content.startsWith(prefix)) return;

  const [raw, ...args] = message.content.slice(prefix.length).trim().split(/\s+/);
  if (!raw) return;
  const cmd       = raw.toLowerCase();
  const canonical = ALIASES[cmd] ?? cmd;

  // Disabled-command check (economy only — music + owner cmds bypass it).
  if (!OWNER_ONLY.has(cmd) && !MUSIC_CMDS.has(cmd)) {
    try {
      const blocked = await isCommandDisabled(message.guildId, message.channelId, canonical);
      if (blocked) {
        await message.reply(`🚫 \`${cmd}\` is disabled in this channel.`).catch(() => {});
        return;
      }
    } catch (err) {
      console.error("Disable-check error:", err.message);
      // Allow the command through if the check itself fails.
    }
  }

  // Run the command — any throw here is caught and replied to, never crashes the bot.
  try {
    switch (cmd) {
      // ── Economy ──────────────────────────────────────────────────────────────
      case "balance": case "bal":        await balanceCommand(message, args);      break;
      case "coinflip": case "cf":        await coinflipCommand(message, args);     break;
      case "slots":                      await slotsCommand(message, args);        break;
      case "blackjack": case "bj":       await blackjackCommand(message, args);    break;
      case "shop":                       await shopCommand(message, args);         break;
      case "buy":                        await buyCommand(message, args);          break;
      case "sell":                       await sellCommand(message, args);         break;
      case "addmoney": case "addbal":    await addMoneyCommand(message, args);     break;
      case "additem":                    await addItemCommand(message, args);      break;
      case "removeitem": case "delitem": await removeItemCommand(message, args);   break;
      case "setprefix":                  await setPrefixCommand(message, args);    break;
      case "seticon":                    await setIconCommand(message, args);      break;
      case "setfont":                    await setFontCommand(message, args);      break;
      case "setbg":                      await setBgCommand(message, args);        break;
      case "disablecmd":                 await disableCmdCommand(message, args);   break;
      case "enablecmd":                  await enableCmdCommand(message, args);    break;
      case "listdisabled":               await listDisabledCommand(message, args); break;
      case "help":                       await helpCommand(message, args);         break;
      // ── Music ─────────────────────────────────────────────────────────────────
      case "play": case "p":             await playCommand(message, args);         break;
      case "skip": case "s":             await skipCommand(message);               break;
      case "pause":                      await pauseCommand(message);              break;
      case "resume": case "r":           await resumeCommand(message);             break;
      case "stop":                       await stopCommand(message);               break;
      case "leave":                      await leaveCommand(message);              break;
      case "queue": case "q":            await queueCommand(message);              break;
      case "nowplaying": case "np":      await nowPlayingCommand(message);         break;
      case "clearqueue":                 await clearQueueCommand(message);         break;
    }
  } catch (err) {
    console.error(`[cmd:${cmd}]`, err.message);
    await message.reply("⚠️ Something went wrong. Please try again.").catch(() => {});
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
console.log("⏳ Connecting to database...");
await ensureTables();
console.log("✅ Database ready.");
await initMusic();
await client.login(process.env.DISCORD_TOKEN);
