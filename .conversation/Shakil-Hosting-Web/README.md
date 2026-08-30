# 🤖 Shakil-Bot-V3 — Bot Hosting Platform

> Facebook Messenger ও Telegram bot deploy করার জন্য সম্পূর্ণ web-based hosting platform।
> Token বা GitHub PAT লাগবে না — শুধু GitHub repo URL দিয়েই deploy করো।

---

## 🌐 Live Website

তোমার deployed website-এ গিয়ে bot deploy করো। GitHub account বা token-এর দরকার নেই।

---

## ✨ Features

| Feature | Description |
|---------|-------------|
| 💬 **Messenger Bot** | Amar_Bot বা যেকোনো public GitHub repo থেকে deploy |
| 📱 **Telegram Bot** | BotFather token দিয়ে instant host |
| 🔒 **Session Isolation** | প্রতিটা user শুধু নিজের bot দেখতে পায় |
| 👑 **Owner Panel** | Admin secret key দিয়ে সব user-এর সব bot দেখো ও control করো |
| 🖥️ **Real-time Logs** | Deploy-এর সময় live terminal logs (Socket.io) |
| 🔄 **Bot Controls** | Start / Stop / Restart / Delete — সব থেকে |
| 🗄️ **PostgreSQL DB** | সব bot data permanently store হয় |

---

## 🚀 Messenger Bot Deploy করার নিয়ম

### ধাপ ১ — Website-এ যাও
তোমার Shakil-Bot-V3 website open করো।

### ধাপ ২ — Deploy Tab
উপরের navigation থেকে **Deploy** tab-এ click করো।

### ধাপ ৩ — GitHub (Messenger Bot) বেছে নাও
দুটো option আসবে: **GitHub** (Messenger) এবং **Telegram**।
GitHub-এ click করো।

### ধাপ ৪ — Repo URL দাও
```
https://github.com/CYBER-SHAKIL/Amar_Bot
```
Default এটাই থাকবে। নিজে fork করলে নিজের repo URL দাও।

**Check** button চাপো → Repo verified হলে সবুজ tick দেখাবে।

### ধাপ ৫ — Bot Config পূরণ করো

| Field | Example | Description |
|-------|---------|-------------|
| Bot Name | `🌟SHAKIL-BOT🌟` | Messenger-এ bot-এর নাম |
| Prefix | `!` | Command-এর আগের চিহ্ন (যেমন: `!help`) |
| Owner Name | `Shakil` | Bot owner-এর নাম |
| Admin UID | `100012345678` | তোমার Facebook Numeric ID |
| appstate.json | `[{"key":"..."}]` | Facebook login session (নিচে দেখো কীভাবে নেবে) |

### ধাপ ৬ — Appstate.json কোথায় পাবে?

1. Chrome-এ **c3c-fbstate** extension install করো
2. Facebook-এ login করো
3. Extension open করো → **Copy State** click করো
4. Copied JSON টা **appstate.json** field-এ paste করো

> ⚠️ **Appstate শেয়ার করো না** — এটা তোমার Facebook-এর session।

### ধাপ ৭ — Deploy করো
**🚀 Configure & Deploy** button চাপো।

Real-time terminal log দেখাবে:
```
[INFO] Starting deployment for "MyBot"...
[INFO] Validating GitHub repository URL...
[BUILD] ✔ Repo found: CYBER-SHAKIL/Amar_Bot
[BUILD] ✔ BOT_NAME  = "MyBot"
[BUILD] ✔ PREFIX    = "!"
[BUILD] ✔ Appstate detected — auto-login enabled
🟢 READY TO DEPLOY
```

### ধাপ ৮ — Render-এ Deploy করো (শেষ ধাপ)

Deploy complete হলে **🚀 Deploy to Render →** button আসবে।

Click করলে Render-এর page খুলবে। সেখানে:

1. Render account-এ login করো (GitHub দিয়ে)
2. **Environment Variables** section-এ এই values দাও:

```
APPSTATE    = তোমার appstate.json এর পুরো content
BOT_NAME    = তোমার bot-এর নাম
PREFIX      = ! (বা তোমার chosen prefix)
```

3. **Deploy** button চাপো → Bot 24/7 live হয়ে যাবে ✅

---

## 📱 Telegram Bot Deploy করার নিয়ম

### ধাপ ১ — BotFather থেকে Token নাও
1. Telegram-এ [@BotFather](https://t.me/BotFather) open করো
2. `/newbot` command দাও
3. Bot-এর নাম দাও
4. Token copy করো (format: `1234567890:ABCDefGhIJKlmNoPQRsTUVwxyZ`)

### ধাপ ২ — Deploy করো
- Website-এ **Deploy** → **Telegram** বেছে নাও
- Bot Name ও Telegram Token দাও
- **Deploy Telegram Bot** button চাপো
- কয়েক সেকেন্ডে bot verify হয়ে live হবে ✅

---

## 👑 Owner/Admin Panel

শুধু তুমি (owner) সব user-এর সব bot দেখতে ও control করতে পারবে।

### কীভাবে Owner Mode চালু করবে

1. **My Bots** tab-এ যাও
2. নিচে `👑 Owner? Enter secret key` button চাপো
3. Secret key দাও:
   ```
   shakil-owner-2024
   ```
4. 👑 **Owner Mode** চালু হবে

### Owner Mode-এ কী দেখতে পাবে

- ✅ সব user-এর সব bot (total count সহ)
- ✅ প্রতিটা bot-এর owner session ID (প্রথম 8 character)
- ✅ নিজের bot-এ `👑 MINE` badge
- ✅ অন্যদের bot-এ `USER` badge

### Owner Controls

| Button | কাজ |
|--------|-----|
| Start | Bot online করে |
| Off | Bot offline করে |
| Restart | Bot restart করে (2-3 sec) |
| Delete | **চিরতরে** delete করে (আর ফিরবে না) |
| Delete All | সব user-এর সব bot delete করে |

> ⚠️ Delete করলে database থেকে permanently মুছে যায়।

---

## 🔒 Session Isolation — User Privacy

প্রতিটা user একটা unique **Session ID** পায় (browser-এ store হয়)।

- Regular users: শুধু নিজের bot দেখে
- অন্যরা কে কী deploy করেছে — কেউ দেখতে পায় না
- শুধু Owner সব দেখতে পায় (secret key দিয়ে)

---

## 🗂️ My Bots Panel

**My Bots** tab-এ তোমার সব deployed bot দেখাবে:

```
┌─────────────────────────────────────────┐
│  ● Online    🌟SHAKIL-BOT🌟             │
│  💬 Messenger  prefix: !                 │
│                                          │
│  [Start] [Off] [Restart] [Delete]       │
└─────────────────────────────────────────┘
```

Bot-এর status real-time update হয়:
- 🟢 **Online** — Bot চলছে
- 🔴 **Offline** — Bot বন্ধ
- 🟡 **Restarting** — Restart হচ্ছে (2-3 sec)
- ⚙️ **Deploying** — Deploy হচ্ছে

---

## 🛠️ Technical Stack

| Component | Technology |
|-----------|------------|
| Frontend | React 18 + Vite (Neumorphic UI) |
| Backend | Express 5 + Socket.io |
| Database | PostgreSQL + Drizzle ORM |
| Validation | Zod |
| Real-time | Socket.io (WebSocket) |
| Build | esbuild |
| Package Manager | pnpm workspaces |
| Language | TypeScript |

---

## 📁 Project Structure

```
shakil-bot-v3/
├── artifacts/
│   ├── api-server/          # Express API + Socket.io backend
│   │   └── src/
│   │       ├── routes/
│   │       │   ├── bots.ts      # Bot CRUD (session-isolated)
│   │       │   ├── deploy.ts    # Deploy routes (repo URL + telegram)
│   │       │   ├── github.ts    # GitHub repo validation
│   │       │   └── admin.ts     # Owner/admin routes
│   │       └── lib/
│   │           ├── github.ts    # GitHub API helpers
│   │           └── socket.ts    # Socket.io emit helpers
│   └── shakil-bot/          # React frontend (Vite)
│       └── src/
│           ├── App.tsx          # Main app + all panels
│           └── index.css        # Neumorphic theme CSS
└── lib/
    └── db/                  # Drizzle ORM schema + connection
        └── src/schema/      # bots, deployments, deployment_logs tables
```

---

## 🔑 Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | ✅ | PostgreSQL connection string |
| `SESSION_SECRET` | ✅ | Express session secret |
| `OWNER_SECRET` | ⚠️ Optional | Admin secret key (default: `shakil-owner-2024`) |
| `PORT` | Auto | Set by Replit workflow |

---

## 🚦 Running Locally (Development)

```bash
# Install dependencies
pnpm install

# Push DB schema
pnpm --filter @workspace/db run push

# Start API server (port 8080)
pnpm --filter @workspace/api-server run dev

# Start frontend (Vite)
pnpm --filter @workspace/shakil-bot run dev
```

---

## ❓ FAQ

**Q: GitHub token লাগবে?**
না। Public repo-র জন্য কোনো token বা authentication লাগবে না।

**Q: Private repo deploy করতে পারব?**
না, এই platform শুধু public GitHub repo support করে।

**Q: Bot offline হয়ে গেলে কী করব?**
My Bots-এ গিয়ে **Restart** চাপো। Bot নিজে appstate দিয়ে reconnect করবে।

**Q: Appstate expire হয়?**
হ্যাঁ, Facebook কখনো কখনো session invalidate করে। তখন নতুন appstate নিয়ে আবার deploy করতে হবে।

**Q: কতটা bot deploy করতে পারব?**
Render-এর free plan-এ প্রতি account-এ কিছু limitation আছে। Paid plan-এ unlimited।

**Q: Owner secret key পাল্টাতে চাই?**
`OWNER_SECRET` environment variable set করো নতুন key দিয়ে।

---

## 👨‍💻 Created by

**CYBER-SHAKIL** · [github.com/CYBER-SHAKIL/Amar_Bot](https://github.com/CYBER-SHAKIL/Amar_Bot)

---

*Shakil-Bot-V3 — Powered by React + Express + PostgreSQL*
