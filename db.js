import pg from "pg";

const { Pool } = pg;

// Resilient pool — keeps connections alive across Railway's idle-connection pruning.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  // Railway Postgres uses SSL in production.
  ssl: process.env.DATABASE_URL?.includes("railway") ? { rejectUnauthorized: false } : false,
});

pool.on("error", err => {
  console.error("[pool] Unexpected client error:", err.message);
  // Do NOT exit — pool auto-removes bad clients and creates fresh ones.
});

// ── Schema ────────────────────────────────────────────────────────────────────
export async function ensureTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS channel_disabled_commands (
      id SERIAL PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      command_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (guild_id, channel_id, command_name)
    );
    CREATE TABLE IF NOT EXISTS balances (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      balance BIGINT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, guild_id)
    );
    CREATE TABLE IF NOT EXISTS guild_settings (
      id SERIAL PRIMARY KEY,
      guild_id TEXT NOT NULL UNIQUE,
      prefix TEXT NOT NULL DEFAULT '!',
      command_icon TEXT NOT NULL DEFAULT '💰',
      font_style TEXT NOT NULL DEFAULT 'normal',
      bg_color TEXT NOT NULL DEFAULT '#2f3136',
      currency_name TEXT NOT NULL DEFAULT 'coins',
      currency_symbol TEXT NOT NULL DEFAULT '🪙'
    );
    CREATE TABLE IF NOT EXISTS shop_items (
      id SERIAL PRIMARY KEY,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price BIGINT NOT NULL,
      role_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS inventory (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      item_name TEXT NOT NULL,
      quantity INT NOT NULL DEFAULT 1,
      acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, guild_id, item_name)
    );
  `);
}

// ── Balance ───────────────────────────────────────────────────────────────────
export async function getBalance(userId, guildId) {
  const { rows } = await pool.query(
    `INSERT INTO balances (user_id, guild_id, balance)
     VALUES ($1, $2, 0)
     ON CONFLICT (user_id, guild_id) DO UPDATE SET updated_at = NOW()
     RETURNING balance`,
    [userId, guildId]
  );
  return rows[0].balance;
}

export async function addBalance(userId, guildId, amount) {
  const { rows } = await pool.query(
    `INSERT INTO balances (user_id, guild_id, balance)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, guild_id)
     DO UPDATE SET balance = GREATEST(0, balances.balance + $3), updated_at = NOW()
     RETURNING balance`,
    [userId, guildId, amount]
  );
  return rows[0].balance;
}

// ── Guild settings ────────────────────────────────────────────────────────────
export async function getGuildSettings(guildId) {
  const { rows } = await pool.query(
    `INSERT INTO guild_settings (guild_id) VALUES ($1)
     ON CONFLICT (guild_id) DO UPDATE SET guild_id = EXCLUDED.guild_id
     RETURNING *`,
    [guildId]
  );
  return rows[0];
}

export async function updateGuildSettings(guildId, field, value) {
  const allowed = ["prefix","command_icon","font_style","bg_color","currency_name","currency_symbol"];
  if (!allowed.includes(field)) throw new Error(`Invalid field: ${field}`);
  await pool.query(
    `UPDATE guild_settings SET ${field} = $1 WHERE guild_id = $2`,
    [value, guildId]
  );
}

// ── Shop ──────────────────────────────────────────────────────────────────────
export async function getShopItems(guildId) {
  const { rows } = await pool.query(
    "SELECT * FROM shop_items WHERE guild_id = $1 ORDER BY price ASC",
    [guildId]
  );
  return rows;
}

export async function getShopItem(guildId, name) {
  const { rows } = await pool.query(
    "SELECT * FROM shop_items WHERE guild_id = $1 AND LOWER(name) = LOWER($2)",
    [guildId, name]
  );
  return rows[0] ?? null;
}

export async function addShopItem(guildId, name, description, price, roleId = null) {
  await pool.query(
    "INSERT INTO shop_items (guild_id, name, description, price, role_id) VALUES ($1,$2,$3,$4,$5)",
    [guildId, name, description, price, roleId]
  );
}

export async function removeShopItem(guildId, name) {
  const { rowCount } = await pool.query(
    "DELETE FROM shop_items WHERE guild_id = $1 AND LOWER(name) = LOWER($2)",
    [guildId, name]
  );
  return rowCount > 0;
}

// ── Inventory ─────────────────────────────────────────────────────────────────
export async function addInventoryItem(userId, guildId, itemName, qty = 1) {
  await pool.query(
    `INSERT INTO inventory (user_id, guild_id, item_name, quantity)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id, guild_id, item_name)
     DO UPDATE SET quantity = inventory.quantity + $4`,
    [userId, guildId, itemName, qty]
  );
}

export async function getInventoryItem(userId, guildId, itemName) {
  const { rows } = await pool.query(
    "SELECT * FROM inventory WHERE user_id=$1 AND guild_id=$2 AND LOWER(item_name)=LOWER($3)",
    [userId, guildId, itemName]
  );
  return rows[0] ?? null;
}

export async function removeInventoryItem(userId, guildId, itemName) {
  const { rowCount } = await pool.query(
    "DELETE FROM inventory WHERE user_id=$1 AND guild_id=$2 AND LOWER(item_name)=LOWER($3)",
    [userId, guildId, itemName]
  );
  return rowCount > 0;
}

// ── Disabled commands ─────────────────────────────────────────────────────────
export async function disableCommand(guildId, channelId, commandName) {
  await pool.query(
    `INSERT INTO channel_disabled_commands (guild_id, channel_id, command_name)
     VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
    [guildId, channelId, commandName]
  );
}

export async function enableCommand(guildId, channelId, commandName) {
  const { rowCount } = await pool.query(
    "DELETE FROM channel_disabled_commands WHERE guild_id=$1 AND channel_id=$2 AND command_name=$3",
    [guildId, channelId, commandName]
  );
  return rowCount > 0;
}

export async function listDisabledCommands(guildId, channelId = null) {
  if (channelId) {
    const { rows } = await pool.query(
      "SELECT * FROM channel_disabled_commands WHERE guild_id=$1 AND channel_id=$2",
      [guildId, channelId]
    );
    return rows;
  }
  const { rows } = await pool.query(
    "SELECT * FROM channel_disabled_commands WHERE guild_id=$1",
    [guildId]
  );
  return rows;
}

export async function isCommandDisabled(guildId, channelId, commandName) {
  const { rows } = await pool.query(
    "SELECT 1 FROM channel_disabled_commands WHERE guild_id=$1 AND channel_id=$2 AND command_name=$3",
    [guildId, channelId, commandName]
  );
  return rows.length > 0;
}
