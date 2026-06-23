import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } from "discord.js";
import {
  getBalance, addBalance,
  getGuildSettings, updateGuildSettings,
  getShopItems, getShopItem, addShopItem, removeShopItem,
  addInventoryItem, getInventoryItem, removeInventoryItem,
  disableCommand, enableCommand, listDisabledCommands,
  pool,
} from "./db.js";
import { buildEmbed, formatMoney, applyFont } from "./embed.js";
import {
  addToQueue, skipCurrent, pauseMusic, resumeMusic, stopMusic,
  clearQueueSongs, leaveChannel, getNowPlaying, getQueueSongs, formatDuration,
} from "./music.js";

const OWNER_ID = process.env.BOT_OWNER_ID ?? "";

// ── BALANCE ───────────────────────────────────────────────────────────────────
export async function balanceCommand(message, args) {
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const target = message.mentions.users.first() ?? message.author;
  const balance = await getBalance(target.id, guildId);
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Balance", settings.font_style),
      `${target.username}'s balance: ${formatMoney(balance, settings)}`, 0x5865f2)],
  });
}

// ── COINFLIP ──────────────────────────────────────────────────────────────────
export async function coinflipCommand(message, args) {
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const betStr = args[0];
  if (!betStr) {
    await message.reply({ embeds: [buildEmbed(settings, "Coinflip", "Usage: `coinflip <amount|all>`", 0xff0000)] });
    return;
  }
  const balance = await getBalance(message.author.id, guildId);
  const bet = betStr.toLowerCase() === "all" ? balance : parseInt(betStr, 10);
  if (isNaN(bet) || bet <= 0) {
    await message.reply({ embeds: [buildEmbed(settings, "Coinflip", "❌ Invalid bet amount.", 0xff0000)] });
    return;
  }
  if (bet > balance) {
    await message.reply({ embeds: [buildEmbed(settings, "Coinflip", `❌ Not enough ${settings.currency_name}! Balance: ${formatMoney(balance, settings)}`, 0xff0000)] });
    return;
  }
  const win = Math.random() < 0.5;
  const newBalance = await addBalance(message.author.id, guildId, win ? bet : -bet);
  const desc = win
    ? `🟡 **Heads!** You won ${formatMoney(bet, settings)}!\nNew balance: ${formatMoney(newBalance, settings)}`
    : `⚫ **Tails!** You lost ${formatMoney(bet, settings)}.\nNew balance: ${formatMoney(newBalance, settings)}`;
  await message.reply({ embeds: [buildEmbed(settings, applyFont("Coinflip", settings.font_style), desc, win ? 0xffd700 : 0xff4444)] });
}

// ── SLOTS ─────────────────────────────────────────────────────────────────────
const SYMBOLS  = ["🍒", "🍋", "🍊", "🍇", "⭐", "💎", "7️⃣"];
const PAYOUTS  = { "💎": 10, "7️⃣": 7, "⭐": 5, "🍇": 3, "🍊": 2, "🍋": 1.5, "🍒": 1.2 };

export async function slotsCommand(message, args) {
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const betStr = args[0];
  if (!betStr) {
    await message.reply({ embeds: [buildEmbed(settings, "Slots", "Usage: `slots <amount|all>`", 0xff0000)] });
    return;
  }
  const balance = await getBalance(message.author.id, guildId);
  const bet = betStr.toLowerCase() === "all" ? balance : parseInt(betStr, 10);
  if (isNaN(bet) || bet <= 0) {
    await message.reply({ embeds: [buildEmbed(settings, "Slots", "❌ Invalid bet amount.", 0xff0000)] });
    return;
  }
  if (bet > balance) {
    await message.reply({ embeds: [buildEmbed(settings, "Slots", `❌ Not enough ${settings.currency_name}!`, 0xff0000)] });
    return;
  }
  const reels = Array.from({ length: 3 }, () => SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)]);
  const [a, b, c] = reels;
  let multiplier = 0, outcome = "";
  if (a === b && b === c) { multiplier = PAYOUTS[a] ?? 2; outcome = `🎰 **JACKPOT!** All three match! ${multiplier}x!`; }
  else if (a === b || b === c || a === c) { multiplier = 0.5; outcome = `✨ Two matching! 0.5x multiplier.`; }
  else { outcome = `😔 No match. Better luck next time!`; }
  const winAmount = Math.floor(bet * multiplier);
  const newBalance = await addBalance(message.author.id, guildId, multiplier > 0 ? winAmount : -bet);
  const desc = [
    `**[ ${a} | ${b} | ${c} ]**`, ``,
    outcome,
    multiplier > 0 ? `You won ${formatMoney(winAmount, settings)}!` : `You lost ${formatMoney(bet, settings)}.`,
    `New balance: ${formatMoney(newBalance, settings)}`,
  ].join("\n");
  await message.reply({ embeds: [buildEmbed(settings, applyFont("Slots", settings.font_style), desc, multiplier > 0 ? 0xffd700 : 0xff4444)] });
}

// ── BLACKJACK ─────────────────────────────────────────────────────────────────
function makeDeck() {
  const suits = ["♠️","♥️","♦️","♣️"], vals = ["A","2","3","4","5","6","7","8","9","10","J","Q","K"];
  return suits.flatMap(s => vals.map(v => ({ s, v }))).sort(() => Math.random() - 0.5);
}
function cval(c) { return ["J","Q","K"].includes(c.v) ? 10 : c.v === "A" ? 11 : +c.v; }
function hval(hand) {
  let t = hand.reduce((s, c) => s + cval(c), 0), a = hand.filter(c => c.v === "A").length;
  while (t > 21 && a--) t -= 10;
  return t;
}
function show(hand, hide) {
  return hide ? `${hand[0].v}${hand[0].s} | ❓` : hand.map(c => `${c.v}${c.s}`).join(" | ");
}

export async function blackjackCommand(message, args) {
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const betStr = args[0];
  if (!betStr) {
    await message.reply({ embeds: [buildEmbed(settings, "Blackjack", "Usage: `blackjack <amount|all>`", 0xff0000)] });
    return;
  }
  const balance = await getBalance(message.author.id, guildId);
  let bet = betStr.toLowerCase() === "all" ? balance : parseInt(betStr, 10);
  if (isNaN(bet) || bet <= 0) { await message.reply({ embeds: [buildEmbed(settings, "Blackjack", "❌ Invalid bet.", 0xff0000)] }); return; }
  if (bet > balance)          { await message.reply({ embeds: [buildEmbed(settings, "Blackjack", `❌ Not enough ${settings.currency_name}!`, 0xff0000)] }); return; }

  const deck = makeDeck();
  const ph = [deck.pop(), deck.pop()];
  const dh = [deck.pop(), deck.pop()];
  const title = applyFont("Blackjack", settings.font_style);
  const mkDesc = (hide, status) => [
    `**Your hand:** ${show(ph)} (${hval(ph)})`,
    `**Dealer hand:** ${show(dh, hide)}${hide ? "" : ` (${hval(dh)})`}`,
    status ? `\n${status}` : "",
  ].join("\n");

  if (hval(ph) === 21) {
    const win = Math.floor(bet * 1.5);
    const nb  = await addBalance(message.author.id, guildId, win);
    await message.reply({ embeds: [buildEmbed(settings, title, mkDesc(false, `🃏 **Blackjack!** +${formatMoney(win, settings)}!\nBalance: ${formatMoney(nb, settings)}`), 0xffd700)] });
    return;
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("bj_hit").setLabel("Hit").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("bj_stand").setLabel("Stand").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("bj_double").setLabel("Double Down").setStyle(ButtonStyle.Danger).setDisabled(balance < bet * 2),
  );

  const reply = await message.reply({ embeds: [buildEmbed(settings, title, mkDesc(true), 0x5865f2)], components: [row] });
  const collector = reply.createMessageComponentCollector({
    componentType: ComponentType.Button, filter: i => i.user.id === message.author.id, time: 60000,
  });

  let done = false;
  const end = async (text, color) => {
    if (done) return; done = true; collector.stop();
    await reply.edit({ embeds: [buildEmbed(settings, title, mkDesc(false, text), color)], components: [] });
  };

  collector.on("collect", async i => {
    await i.deferUpdate();
    if (i.customId === "bj_hit" || i.customId === "bj_double") {
      if (i.customId === "bj_double") bet *= 2;
      ph.push(deck.pop());
      const pv = hval(ph);
      if (pv > 21) { const nb = await addBalance(message.author.id, guildId, -bet); return end(`💥 **Bust!** Lost ${formatMoney(bet, settings)}.\nBalance: ${formatMoney(nb, settings)}`, 0xff4444); }
      if (pv === 21 || i.customId === "bj_double") i.customId = "bj_stand";
      else { await reply.edit({ embeds: [buildEmbed(settings, title, mkDesc(true), 0x5865f2)], components: [row] }); return; }
    }
    if (i.customId === "bj_stand") {
      while (hval(dh) < 17) dh.push(deck.pop());
      const pv = hval(ph), dv = hval(dh);
      if      (dv > 21 || pv > dv) { const nb = await addBalance(message.author.id, guildId,  bet); end(`🏆 **You win!** You: ${pv} | Dealer: ${dv}.\n+${formatMoney(bet, settings)}!\nBalance: ${formatMoney(nb, settings)}`, 0x00ff88); }
      else if (pv === dv)           { end(`🤝 **Push!** Tie at ${pv}. Bet returned.\nBalance: ${formatMoney(balance, settings)}`, 0xffaa00); }
      else                          { const nb = await addBalance(message.author.id, guildId, -bet); end(`😞 **Dealer wins!** You: ${pv} | Dealer: ${dv}.\nLost ${formatMoney(bet, settings)}.\nBalance: ${formatMoney(nb, settings)}`, 0xff4444); }
    }
  });
  collector.on("end", async (_, r) => { if (r === "time" && !done) { done = true; await reply.edit({ components: [] }); } });
}

// ── SHOP ──────────────────────────────────────────────────────────────────────
export async function shopCommand(message) {
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const items = await getShopItems(guildId);
  const title = applyFont("Shop", settings.font_style);
  if (!items.length) {
    await message.reply({ embeds: [buildEmbed(settings, title, "🛒 The shop is empty. Owner can add items with `additem`.", 0x5865f2)] });
    return;
  }
  const desc = items.map(item => [
    `**[${item.id}] ${item.name}** — ${formatMoney(item.price, settings)}`,
    item.description ? `> ${item.description}` : null,
    `> Stock: ${item.stock === -1 || item.stock === null ? "∞" : item.stock}${item.role_id ? " | 🎭 Grants role" : ""}`,
  ].filter(Boolean).join("\n")).join("\n\n");
  await message.reply({ embeds: [buildEmbed(settings, title, desc, 0x5865f2)] });
}

// ── BUY ───────────────────────────────────────────────────────────────────────
export async function buyCommand(message, args) {
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const itemId = parseInt(args[0], 10);
  if (isNaN(itemId)) { await message.reply({ embeds: [buildEmbed(settings, "Buy", "Usage: `buy <item_id>`", 0xff0000)] }); return; }
  const item = await getShopItem(guildId, itemId);
  if (!item) { await message.reply({ embeds: [buildEmbed(settings, "Buy", "❌ Item not found.", 0xff0000)] }); return; }
  if (item.stock === 0) { await message.reply({ embeds: [buildEmbed(settings, "Buy", "❌ Out of stock!", 0xff0000)] }); return; }
  const balance = await getBalance(message.author.id, guildId);
  if (balance < item.price) {
    await message.reply({ embeds: [buildEmbed(settings, "Buy", `❌ Not enough ${settings.currency_name}!\nCost: ${formatMoney(item.price, settings)}\nBalance: ${formatMoney(balance, settings)}`, 0xff0000)] });
    return;
  }
  await addBalance(message.author.id, guildId, -item.price);
  if (item.stock !== null && item.stock !== -1) {
    await pool.query("UPDATE shop_items SET stock=stock-1 WHERE id=$1", [itemId]);
  }
  await addInventoryItem(message.author.id, guildId, itemId);
  if (item.role_id && message.guild) {
    try { await message.member.roles.add(item.role_id); } catch {}
  }
  const nb = await getBalance(message.author.id, guildId);
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Purchase Successful", settings.font_style),
      `✅ Bought **${item.name}** for ${formatMoney(item.price, settings)}!${item.role_id ? "\n🎭 Role assigned!" : ""}\nNew balance: ${formatMoney(nb, settings)}`, 0x00ff88)],
  });
}

// ── SELL ──────────────────────────────────────────────────────────────────────
export async function sellCommand(message, args) {
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const itemId = parseInt(args[0], 10);
  if (isNaN(itemId)) { await message.reply({ embeds: [buildEmbed(settings, "Sell", "Usage: `sell <item_id>`", 0xff0000)] }); return; }
  const inv = await getInventoryItem(message.author.id, guildId, itemId);
  if (!inv || inv.quantity < 1) { await message.reply({ embeds: [buildEmbed(settings, "Sell", "❌ You don't own this item.", 0xff0000)] }); return; }
  const item = await getShopItem(guildId, itemId);
  if (!item) { await message.reply({ embeds: [buildEmbed(settings, "Sell", "❌ Item not found.", 0xff0000)] }); return; }
  const sellPrice = Math.floor(item.price * 0.5);
  await removeInventoryItem(inv.id, inv.quantity);
  const nb = await addBalance(message.author.id, guildId, sellPrice);
  if (item.role_id && inv.quantity <= 1 && message.guild) {
    try { await message.member.roles.remove(item.role_id); } catch {}
  }
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Sold!", settings.font_style),
      `✅ Sold **${item.name}** for ${formatMoney(sellPrice, settings)} (50%).\nNew balance: ${formatMoney(nb, settings)}`, 0x00ff88)],
  });
}

// ── ADD MONEY (owner) ─────────────────────────────────────────────────────────
export async function addMoneyCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const target = message.mentions.users.first();
  if (!target) { await message.reply({ embeds: [buildEmbed(settings, "Add Money", "Usage: `addmoney @user <amount>`", 0xff0000)] }); return; }
  const amount = parseInt(args.find(a => !a.startsWith("<")), 10);
  if (isNaN(amount)) { await message.reply({ embeds: [buildEmbed(settings, "Add Money", "❌ Invalid amount.", 0xff0000)] }); return; }
  const nb = await addBalance(target.id, guildId, amount);
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Money Updated", settings.font_style),
      `${amount >= 0 ? "✅ Added" : "✅ Removed"} ${formatMoney(Math.abs(amount), settings)} ${amount >= 0 ? "to" : "from"} **${target.username}**.\nNew balance: ${formatMoney(nb, settings)}`, 0x00ff88)],
  });
}

// ── ADD ITEM (owner) ──────────────────────────────────────────────────────────
export async function addItemCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  if (args.length < 2) {
    await message.reply({ embeds: [buildEmbed(settings, "Add Item", "Usage: `additem <price> <name> [desc] [--role @role] [--stock N]`", 0xff0000)] });
    return;
  }
  const price = parseInt(args[0], 10);
  if (isNaN(price) || price < 0) { await message.reply({ embeds: [buildEmbed(settings, "Add Item", "❌ Invalid price.", 0xff0000)] }); return; }
  const rest = [...args.slice(1)];
  let roleId, stock = -1;
  const ri = rest.indexOf("--role");
  if (ri !== -1) { roleId = message.mentions.roles.first()?.id; rest.splice(ri, 2); }
  const si = rest.indexOf("--stock");
  if (si !== -1) { const sv = parseInt(rest[si + 1], 10); if (!isNaN(sv)) stock = sv; rest.splice(si, 2); }
  const name = rest[0], description = rest.slice(1).join(" ");
  if (!name) { await message.reply({ embeds: [buildEmbed(settings, "Add Item", "❌ Item name required.", 0xff0000)] }); return; }
  const item = await addShopItem(guildId, name, description, price, roleId, stock);
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Item Added", settings.font_style),
      `✅ **${item.name}** added to shop!\nID: \`${item.id}\` | Price: ${formatMoney(price, settings)}\n${description ? `Desc: ${description}\n` : ""}${roleId ? `Role: <@&${roleId}>\n` : ""}Stock: ${stock === -1 ? "Unlimited" : stock}`, 0x00ff88)],
  });
}

// ── REMOVE ITEM (owner) ───────────────────────────────────────────────────────
export async function removeItemCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const itemId = parseInt(args[0], 10);
  if (isNaN(itemId)) { await message.reply({ embeds: [buildEmbed(settings, "Remove Item", "Usage: `removeitem <id>`", 0xff0000)] }); return; }
  const ok = await removeShopItem(guildId, itemId);
  await message.reply({ embeds: [buildEmbed(settings, applyFont("Remove Item", settings.font_style), ok ? `✅ Item \`${itemId}\` removed.` : `❌ Item \`${itemId}\` not found.`, ok ? 0x00ff88 : 0xff0000)] });
}

// ── SET PREFIX (owner) ────────────────────────────────────────────────────────
export async function setPrefixCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const p = args[0];
  if (!p || p.length > 5) { await message.reply({ embeds: [buildEmbed(settings, "Set Prefix", "Usage: `setprefix <prefix>` (max 5 chars)", 0xff0000)] }); return; }
  await updateGuildSettings(guildId, { prefix: p });
  await message.reply({ embeds: [buildEmbed(settings, "✅ Prefix Updated", `New prefix: \`${p}\``, 0x00ff88)] });
}

// ── SET ICON (owner) ──────────────────────────────────────────────────────────
export async function setIconCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const icon = args[0];
  if (!icon) { await message.reply({ embeds: [buildEmbed(settings, "Set Icon", "Usage: `seticon <emoji>`", 0xff0000)] }); return; }
  await updateGuildSettings(guildId, { commandIcon: icon });
  await message.reply({ embeds: [buildEmbed({ ...settings, command_icon: icon }, "✅ Icon Updated", `Command icon is now ${icon}`, 0x00ff88)] });
}

// ── SET FONT (owner) ──────────────────────────────────────────────────────────
const FONTS = ["normal", "bold", "italic", "mono", "bold-italic"];
export async function setFontCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const font = args[0]?.toLowerCase();
  if (!font || !FONTS.includes(font)) {
    await message.reply({ embeds: [buildEmbed(settings, "Set Font", `Usage: \`setfont <style>\`\nStyles: \`${FONTS.join("` `")}\``, 0xff0000)] });
    return;
  }
  await updateGuildSettings(guildId, { fontStyle: font });
  await message.reply({ embeds: [buildEmbed(settings, applyFont("✅ Font Updated", font), `Style is now \`${font}\`\nPreview: ${applyFont("This is how text looks!", font)}`, 0x00ff88)] });
}

// ── SET BG (owner) ────────────────────────────────────────────────────────────
export async function setBgCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const color = args[0];
  if (!color || !/^#?([0-9a-fA-F]{6})$/.test(color)) {
    await message.reply({ embeds: [buildEmbed(settings, "Set Background", "Usage: `setbg <#hex>`\nExample: `setbg #ff6600`", 0xff0000)] });
    return;
  }
  const hex = color.startsWith("#") ? color : `#${color}`;
  await updateGuildSettings(guildId, { bgColor: hex });
  await message.reply({ embeds: [buildEmbed({ ...settings, bg_color: hex }, "✅ Color Updated", `Embed color is now \`${hex}\``, 0x00ff88)] });
}

// ── DISABLE CMD (owner) ───────────────────────────────────────────────────────
const DISABLEABLE = ["balance","coinflip","slots","blackjack","shop","buy","sell","help"];
const ALIASES     = { bal:"balance", cf:"coinflip", bj:"blackjack" };

export async function disableCmdCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId  = message.guildId;
  const settings = await getGuildSettings(guildId);
  const raw      = args[0]?.toLowerCase();
  const cmdName  = ALIASES[raw] ?? raw;
  const channel  = message.mentions.channels.first() ?? message.channel;

  if (!cmdName || !DISABLEABLE.includes(cmdName)) {
    await message.reply({
      embeds: [buildEmbed(settings, "Disable Command",
        `Usage: \`disablecmd <command> [#channel]\`\nDisableable: \`${DISABLEABLE.join("` `")}\``, 0xff0000)],
    });
    return;
  }
  await disableCommand(guildId, channel.id, cmdName);
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Command Disabled", settings.font_style),
      `🚫 \`${cmdName}\` is now **disabled** in <#${channel.id}>.`, 0xff4444)],
  });
}

// ── ENABLE CMD (owner) ────────────────────────────────────────────────────────
export async function enableCmdCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId  = message.guildId;
  const settings = await getGuildSettings(guildId);
  const raw      = args[0]?.toLowerCase();
  const cmdName  = ALIASES[raw] ?? raw;
  const channel  = message.mentions.channels.first() ?? message.channel;

  if (!cmdName) {
    await message.reply({
      embeds: [buildEmbed(settings, "Enable Command", "Usage: `enablecmd <command> [#channel]`", 0xff0000)],
    });
    return;
  }
  const removed = await enableCommand(guildId, channel.id, cmdName);
  const desc = removed
    ? `✅ \`${cmdName}\` is now **enabled** again in <#${channel.id}>.`
    : `ℹ️ \`${cmdName}\` was not disabled in <#${channel.id}>.`;
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Command Enabled", settings.font_style), desc, removed ? 0x00ff88 : 0xffaa00)],
  });
}

// ── LIST DISABLED (owner) ─────────────────────────────────────────────────────
export async function listDisabledCommand(message, args) {
  if (message.author.id !== OWNER_ID) { await message.reply("❌ Owner-only command."); return; }
  const guildId  = message.guildId;
  const settings = await getGuildSettings(guildId);
  const channel  = message.mentions.channels.first() ?? message.channel;
  const cmds     = await listDisabledCommands(guildId, channel.id);
  const desc = cmds.length
    ? `Disabled commands in <#${channel.id}>:\n${cmds.map(c => `• \`${c}\``).join("\n")}`
    : `No commands are disabled in <#${channel.id}>.`;
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Disabled Commands", settings.font_style), desc, 0x5865f2)],
  });
}

// ── HELP ──────────────────────────────────────────────────────────────────────
export async function helpCommand(message) {
  const guildId = message.guildId;
  const settings = await getGuildSettings(guildId);
  const p = settings.prefix;
  const isOwner = message.author.id === OWNER_ID;
  const economy = [
    `\`${p}balance [@user]\` — Check balance`,
    `\`${p}coinflip <amount|all>\` — Flip a coin`,
    `\`${p}slots <amount|all>\` — Spin the slots`,
    `\`${p}blackjack <amount|all>\` — Play blackjack`,
    `\`${p}shop\` — Browse the shop`,
    `\`${p}buy <id>\` — Buy an item`,
    `\`${p}sell <id>\` — Sell an item (50% back)`,
  ].join("\n");
  const ownerCmds = isOwner ? [
    ``, `**⚙️ Owner Commands**`,
    `\`${p}addmoney @user <amount>\` — Add/remove coins`,
    `\`${p}additem <price> <name> [--role @r] [--stock N]\` — Add shop item`,
    `\`${p}removeitem <id>\` — Remove shop item`,
    `\`${p}setprefix <prefix>\` — Change prefix`,
    `\`${p}seticon <emoji>\` — Change embed icon`,
    `\`${p}setfont <style>\` — Font style`,
    `\`${p}setbg <#hex>\` — Embed color`,
    `\`${p}disablecmd <cmd> [#channel]\` — Disable a command in a channel`,
    `\`${p}enablecmd <cmd> [#channel]\` — Re-enable a command`,
    `\`${p}listdisabled [#channel]\` — Show disabled commands`,
  ].join("\n") : "";
  const music = [
    `\`${p}play <song|URL>\` — Play from YouTube (alias: \`${p}p\`)`,
    `\`${p}skip\` — Skip current song`,
    `\`${p}pause\` — Pause playback`,
    `\`${p}resume\` — Resume playback`,
    `\`${p}queue\` — Show the queue`,
    `\`${p}nowplaying\` — Show current song`,
    `\`${p}stop\` — Stop and disconnect`,
    `\`${p}leave\` — Leave voice channel`,
    `\`${p}clearqueue\` — Clear the queue`,
  ].join("\n");
  await message.reply({
    embeds: [buildEmbed(settings, applyFont("Economy Bot — Help", settings.font_style),
      `**🎮 Economy**\n${economy}${ownerCmds}\n\n**🎵 Music**\n${music}`, 0x5865f2)],
  });
}

// ════════════════════════════════════════════════════════
//  MUSIC COMMANDS
// ════════════════════════════════════════════════════════

function notInVc(message) {
  return message.reply({ content: "❌ You need to be in a voice channel first!" });
}

// ── PLAY ──────────────────────────────────────────────────────────────────────
export async function playCommand(message, args) {
  if (!message.member?.voice?.channel) { await notInVc(message); return; }
  if (!args.length) {
    await message.reply(
      "**Usage:**\n" +
      "`!play <song name>` — search YouTube\n" +
      "`!play <YouTube URL>` — play a video\n" +
      "`!play <YouTube playlist URL>` — queue a whole playlist\n" +
      "`!play <Spotify track URL>` — play via Spotify\n" +
      "`!play <Spotify playlist/album URL>` — queue Spotify playlist"
    );
    return;
  }

  const query = args.join(" ");

  // Pick the right status message based on what the user passed in
  const isSpotify  = query.includes("spotify.com");
  const isYTList   = query.includes("list=");
  const statusText = isSpotify  ? "🎧 Loading from Spotify..." :
                     isYTList   ? "📋 Loading playlist..."     :
                                  "🔍 Searching YouTube...";
  const searching = await message.reply(statusText);

  let result;
  try {
    result = await addToQueue(
      message.guildId,
      message.member.voice.channel,
      message.channel,
      query,
      message.author.username
    );
  } catch (err) {
    if (err.message === "SPOTIFY_NOT_CONFIGURED") {
      await searching.edit(
        "❌ Spotify isn't set up yet.\n" +
        "Add these two variables in Railway → your service → **Variables**:\n" +
        "`SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`\n" +
        "Get them free at <https://developer.spotify.com/dashboard>"
      );
    } else {
      console.error("Play error:", err.message);
      await searching.edit("❌ Failed to load that track. Try a different query or URL.");
    }
    return;
  }

  if (!result) {
    await searching.edit("❌ No results found. Try a different search.");
    return;
  }

  // ── Playlist result ───────────────────────────────────────────────────────
  if (result.type === "playlist") {
    const sourceIcon = result.source === "spotify" ? "🎧 Spotify" : "▶️ YouTube";
    await searching.edit({
      content: null,
      embeds: [{
        color: result.source === "spotify" ? 0x1db954 : 0xff0000,
        title: `📋 ${sourceIcon} Playlist Queued`,
        description: `**${result.name}**`,
        fields: [
          { name: "Songs added", value: `${result.count}`, inline: true },
          { name: result.nowPlaying ? "Now playing" : "Starting at", value: result.firstSong?.title ?? "—", inline: true },
        ],
        ...(result.firstSong?.thumbnail ? { thumbnail: { url: result.firstSong.thumbnail } } : {}),
      }],
    });
    return;
  }

  // ── Single track result ───────────────────────────────────────────────────
  if (result.nowPlaying) {
    // playNext already sent the "Now Playing" embed — delete the searching message
    await searching.delete().catch(() => {});
  } else {
    const sourceIcon = result.song.source === "spotify" ? "🎧 " : "";
    await searching.edit({
      content: null,
      embeds: [{
        color: 0x5865f2,
        title: "✅ Added to Queue",
        description: `${sourceIcon}**[${result.song.title}](${result.song.url})**`,
        fields: [
          { name: "Duration", value: formatDuration(result.song.duration), inline: true },
          { name: "Position", value: `#${result.position}`,               inline: true },
        ],
        ...(result.song.thumbnail ? { thumbnail: { url: result.song.thumbnail } } : {}),
      }],
    });
  }
}

// ── SKIP ──────────────────────────────────────────────────────────────────────
export async function skipCommand(message) {
  if (!message.member?.voice?.channel) { await notInVc(message); return; }
  const current = getNowPlaying(message.guildId);
  if (!current) { await message.reply("❌ Nothing is playing right now."); return; }
  skipCurrent(message.guildId);
  await message.reply(`⏭️ Skipped **${current.title}**.`);
}

// ── PAUSE ─────────────────────────────────────────────────────────────────────
export async function pauseCommand(message) {
  if (!message.member?.voice?.channel) { await notInVc(message); return; }
  const ok = pauseMusic(message.guildId);
  await message.reply(ok ? "⏸️ Paused." : "❌ Nothing is playing.");
}

// ── RESUME ────────────────────────────────────────────────────────────────────
export async function resumeCommand(message) {
  if (!message.member?.voice?.channel) { await notInVc(message); return; }
  const ok = resumeMusic(message.guildId);
  await message.reply(ok ? "▶️ Resumed." : "❌ Nothing to resume.");
}

// ── STOP ──────────────────────────────────────────────────────────────────────
export async function stopCommand(message) {
  if (!message.member?.voice?.channel) { await notInVc(message); return; }
  stopMusic(message.guildId);
  await message.reply("⏹️ Stopped playback and left the voice channel.");
}

// ── LEAVE ─────────────────────────────────────────────────────────────────────
export async function leaveCommand(message) {
  const ok = leaveChannel(message.guildId);
  await message.reply(ok ? "👋 Left the voice channel." : "❌ I'm not in a voice channel.");
}

// ── QUEUE ─────────────────────────────────────────────────────────────────────
export async function queueCommand(message) {
  const current = getNowPlaying(message.guildId);
  const songs   = getQueueSongs(message.guildId);

  if (!current && !songs.length) {
    await message.reply("📭 The queue is empty.");
    return;
  }

  const nowLine  = current ? `🎵 **Now:** [${current.title}](${current.url}) \`${formatDuration(current.duration)}\`` : "";
  const upcoming = songs.slice(0, 10).map((s, i) =>
    `\`${i + 1}.\` [${s.title}](${s.url}) \`${formatDuration(s.duration)}\``
  ).join("\n");
  const more = songs.length > 10 ? `\n*...and ${songs.length - 10} more*` : "";

  await message.reply({
    embeds: [{
      color: 0x1db954,
      title: "🎵 Queue",
      description: [nowLine, upcoming ? `\n**Up next:**\n${upcoming}` : "", more].filter(Boolean).join("\n"),
      footer: { text: `${songs.length} song${songs.length !== 1 ? "s" : ""} in queue` },
    }],
  });
}

// ── NOW PLAYING ───────────────────────────────────────────────────────────────
export async function nowPlayingCommand(message) {
  const current = getNowPlaying(message.guildId);
  if (!current) { await message.reply("❌ Nothing is playing right now."); return; }
  await message.reply({
    embeds: [{
      color: 0x1db954,
      title: "🎵 Now Playing",
      description: `**[${current.title}](${current.url})**`,
      fields: [
        { name: "Duration",     value: formatDuration(current.duration), inline: true },
        { name: "Requested by", value: current.requestedBy ?? "Unknown",  inline: true },
      ],
      ...(current.thumbnail ? { thumbnail: { url: current.thumbnail } } : {}),
    }],
  });
}

// ── CLEAR QUEUE ───────────────────────────────────────────────────────────────
export async function clearQueueCommand(message) {
  const ok = clearQueueSongs(message.guildId);
  await message.reply(ok ? "🗑️ Queue cleared." : "❌ Queue is already empty.");
}
