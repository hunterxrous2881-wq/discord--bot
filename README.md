# Discord Economy Bot

## Deploy to Railway from GitHub

### Step 1 — Push to GitHub
Upload all these files to a new GitHub repo.

### Step 2 — Create Railway project
1. Go to [railway.app](https://railway.app)
2. Click **New Project** → **Deploy from GitHub repo** → pick your repo
3. Railway detects the `Dockerfile` and builds automatically

### Step 3 — Add PostgreSQL (required)
Inside your Railway project:
1. Click **+ New** (top right)
2. Select **Database** → **Add PostgreSQL**
3. Done — Railway wires `DATABASE_URL` into your bot automatically

### Step 4 — Add environment variables
Go to your **bot service** → **Variables** tab and add:

| Variable | Where to get it |
|---|---|
| `DISCORD_TOKEN` | discord.com/developers → App → Bot → Token |
| `BOT_OWNER_ID` | Discord: Settings → Advanced → Developer Mode ON → right-click your name → Copy User ID |

`DATABASE_URL` is set automatically from Step 3.

### Step 5 — Enable Message Content Intent
In [discord.com/developers](https://discord.com/developers/applications):
- Your App → **Bot** → scroll to **Privileged Gateway Intents**
- Turn on **Message Content Intent** ✅
- Save changes

Railway will redeploy and the bot will be online. Tables are created automatically on first boot.

---

## Commands (default prefix `!`)

| Command | Description |
|---|---|
| `!balance [@user]` | Check balance |
| `!coinflip <amount\|all>` | Flip a coin — win or lose your bet |
| `!slots <amount\|all>` | Spin the slot machine |
| `!blackjack <amount\|all>` | Play blackjack vs the dealer |
| `!shop` | Browse shop items |
| `!buy <id>` | Buy an item (auto-assigns role if set) |
| `!sell <id>` | Sell back for 50% |
| `!help` | List all commands |

**Owner-only (only your Discord ID):**

| Command | Description |
|---|---|
| `!addmoney @user <amount>` | Give or take coins |
| `!additem <price> <name> [desc] [--role @role] [--stock N]` | Add shop item |
| `!removeitem <id>` | Remove shop item |
| `!setprefix <p>` | Change prefix |
| `!seticon <emoji>` | Change embed icon |
| `!setfont <style>` | `normal` `bold` `italic` `mono` `bold-italic` |
| `!setbg <#hex>` | Change embed color |
