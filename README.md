# Telegram Contact Bot — Cloudflare Worker

A serverless private Telegram inbox powered by Cloudflare Workers, D1 and KV.

[🇺🇸 English](#-english) | [🇮🇷 فارسی](#-فارسی)

---

## 🇺🇸 English

### 📌 Overview

Telegram Contact Bot is a private messaging inbox implemented as a Cloudflare Worker.

Users start the Telegram bot and send a message. The owner receives the message with the sender's available profile information and can reply through Telegram. Cloudflare D1 stores users and message history, while Cloudflare KV stores temporary conversation states.

### ✨ Features

- Private Contact Inbox — Forward user messages to the owner.
- User Profiles — Store Telegram ID, names, username, bio and activity timestamps.
- Message History — Persist incoming and outgoing text-message records in D1.
- Owner Replies — Reply through inline buttons or owner commands.
- User Blocking — Block and unblock users.
- Labels — Assign custom labels to users.
- User Search — Find users by numeric ID or username.
- Statistics — View user totals, blocked users, incoming-message totals and the most active user.
- Conversation History — Review the latest 20 stored messages.
- Manual Backup — Export the D1 database to an SQL file and send it to the owner.
- Scheduled Backup — Run a daily backup using a Cloudflare Cron Trigger.
- Webhook Protection — Validate Telegram's webhook secret header when configured.
- Serverless Runtime — Run without maintaining a traditional application server.

### 🛠️ Tech Stack

| Technology | Purpose |
| --- | --- |
| JavaScript (ES2022) | Application logic |
| Cloudflare Workers | Serverless runtime |
| Cloudflare D1 | Persistent SQLite-compatible database |
| Cloudflare KV | Temporary conversation state |
| Wrangler | Local development and deployment |
| Telegram Bot API | Telegram messaging and webhook integration |

### 📁 Project Structure

```text
telegram-contact-bot-cloudflare/
├── worker.js
├── schema.sql
├── wrangler.toml
├── .gitignore
└── README.md
```

### 🚀 Getting Started

#### 1. Clone the repository

```bash
git clone https://github.com/AmirXplus/telegram-contact-bot-cloudflare.git
cd telegram-contact-bot-cloudflare
```

#### 2. Install Wrangler

Make sure Node.js and npm are installed.

```bash
npm install -D wrangler
```

You can also use Wrangler through `npx` as shown below.

#### 3. Create the D1 database

```bash
npx wrangler d1 create bot-db
```

Copy the database ID returned by Wrangler into your `wrangler.toml` configuration.

Initialize the database:

```bash
npx wrangler d1 execute bot-db --remote --file=schema.sql
```

If the tables already exist and contain data, review the schema before running migrations. Do not drop or recreate an existing production database.

#### 4. Create the KV namespace

```bash
npx wrangler kv namespace create KV
```

Copy the returned namespace ID into `wrangler.toml`.

#### 5. Configure Wrangler

Create `wrangler.toml` using the following template and replace the placeholder IDs:

```toml
name = "telegram-contact-bot-cloudflare"
main = "worker.js"
compatibility_date = "2026-12-04"

[vars]
# Keep non-secret configuration here only.

[[d1_databases]]
binding = "DB"
database_name = "bot-db"
database_id = "YOUR_D1_DATABASE_ID"

[[kv_namespaces]]
binding = "KV"
id = "YOUR_KV_NAMESPACE_ID"

[triggers]
crons = ["30 20 * * *"]
```

The cron expression is UTC. The supplied project documentation identifies this schedule as 00:00 Tehran time.

#### 6. Add secrets

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put OWNER_ID
npx wrangler secret put WEBHOOK_SECRET
```

- `BOT_TOKEN`: Telegram bot token from BotFather.
- `OWNER_ID`: Numeric Telegram user ID of the owner.
- `WEBHOOK_SECRET`: Random string using letters, numbers, `_` and `-`.

#### 7. Deploy

```bash
npx wrangler deploy
```

Copy the deployed Worker URL. Set the Telegram webhook to that URL and use the same secret value configured as `WEBHOOK_SECRET`:

```text
https://api.telegram.org/bot< BOT_TOKEN >/setWebhook?url=< WORKER_URL >&secret_token=< WEBHOOK_SECRET >
```

Replace all placeholders before opening the URL. Keep the token private.

### 🤖 Owner Commands

| Command | Description |
| --- | --- |
| `/start` | Show the owner welcome message and command list |
| `/stats` | Display bot statistics |
| `/find <id or @username>` | Find a registered user |
| `/history <user_id>` | Show the latest 20 messages |
| `/msg <user_id> <text>` | Send a text message to a user |
| `/block <user_id>` | Block a user |
| `/unblock <user_id>` | Unblock a user |
| `/label <user_id> <text>` | Set a user label |
| `/backup` | Create and send a database backup |

The inline keyboard attached to incoming-message notifications provides block/unblock, reply, profile, label and history actions. Callback actions are restricted to the configured owner ID.

### 🗄️ Database and State

- D1 binding: `DB`
- KV binding: `KV`
- D1 tables: `users` and `messages`
- KV state keys: `waiting:<userId>`, `reply:<OWNER_ID>` and `label:<OWNER_ID>`
- Temporary owner reply and label states use a one-hour TTL in the supplied implementation.
- The waiting state is retained without a configured expiration.

### 💾 Backup

The Worker can export the D1 schema and records to an SQL dump and send it to the owner.

- Manual backup: `/backup`
- Scheduled backup: Cloudflare Cron Trigger
- The supplied implementation uses paginated reads and enforces a 50 MB file-size ceiling for Telegram document delivery.
- Restore a backup to an empty or intentionally prepared database after reviewing the SQL file:

```bash
npx wrangler d1 execute bot-db --remote --file=BACKUP_FILE.sql
```

### 🔒 Security

- Store `BOT_TOKEN`, `OWNER_ID` and `WEBHOOK_SECRET` as Cloudflare secrets.
- Never commit real tokens, database identifiers that should remain private, or exported user data.
- Keep the D1 and KV bindings aligned with the names used by the Worker (`DB` and `KV`).
- Configure the Telegram webhook with the same secret stored in `WEBHOOK_SECRET`.
- Restrict administrative callbacks to the owner account.
- Treat message history and SQL backups as private user data.

### 🤝 Contributing

Contributions, suggestions and improvements are welcome.

1. Fork the repository.
2. Create a feature branch.
3. Commit your changes.
4. Open a Pull Request.

### 📄 License

Choose and add a license file before publishing. No license is implied by this README.

---

## 🇮🇷 فارسی

### 📌 درباره پروژه

Telegram Contact Bot نسخه‌ای Serverless از صندوق پیام خصوصی تلگرام است که با Cloudflare Workers اجرا می‌شود.

کاربر پس از اجرای `/start` پیام خود را ارسال می‌کند. پیام همراه با اطلاعات پروفایل در دسترس برای مالک فرستاده می‌شود و مالک می‌تواند از طریق تلگرام پاسخ دهد. اطلاعات دائمی کاربران و پیام‌ها در D1 ذخیره می‌شوند و KV وضعیت‌های موقت مانند انتظار برای پاسخ یا ثبت لیبل را نگهداری می‌کند.

### ✨ امکانات

- صندوق پیام خصوصی — انتقال پیام کاربران به مالک ربات.
- پروفایل کاربران — ذخیره آیدی، نام، یوزرنیم، بیو و زمان فعالیت.
- تاریخچه پیام‌ها — ذخیره پیام‌های ورودی و خروجی در D1.
- پاسخ مالک — پاسخ از طریق دکمه‌های اینلاین یا دستورهای مدیریتی.
- مدیریت بلاک — بلاک و آنبلاک کاربران.
- لیبل — اختصاص برچسب دلخواه به کاربران.
- جست‌وجو — پیدا کردن کاربر با آیدی یا یوزرنیم.
- آمار — نمایش تعداد کاربران، بلاک‌شده‌ها، پیام‌های دریافتی و فعال‌ترین کاربر.
- تاریخچه گفتگو — مشاهده ۲۰ پیام آخر.
- بکاپ دستی — خروجی SQL از دیتابیس و ارسال آن برای مالک.
- بکاپ زمان‌بندی‌شده — اجرای بکاپ روزانه با Cron Trigger.
- امنیت وبهوک — بررسی هدر Secret تلگرام در صورت تنظیم آن.
- معماری Serverless — اجرا روی Cloudflare Workers بدون نیاز به سرور اختصاصی.

### 🛠️ تکنولوژی‌ها

| تکنولوژی | کاربرد |
| --- | --- |
| JavaScript (ES2022) | منطق اصلی برنامه |
| Cloudflare Workers | اجرای Serverless |
| Cloudflare D1 | دیتابیس دائمی سازگار با SQLite |
| Cloudflare KV | ذخیره وضعیت‌های موقت |
| Wrangler | توسعه و استقرار |
| Telegram Bot API | ارتباط با تلگرام |

### 🚀 راه‌اندازی

ابتدا مخزن را دریافت و Wrangler را نصب کنید:

```bash
git clone https://github.com/AmirXplus/telegram-contact-bot-cloudflare.git
cd telegram-contact-bot-cloudflare
npm install -D wrangler
```

ساخت دیتابیس و اجرای Schema:

```bash
npx wrangler d1 create bot-db
npx wrangler d1 execute bot-db --remote --file=schema.sql
```

سپس KV را بسازید:

```bash
npx wrangler kv namespace create KV
```

شناسه‌های D1 و KV را در `wrangler.toml` قرار دهید و سه Secret زیر را ثبت کنید:

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put OWNER_ID
npx wrangler secret put WEBHOOK_SECRET
```

در پایان Worker را منتشر کنید:

```bash
npx wrangler deploy
```

بعد از استقرار، وبهوک تلگرام را با آدرس Worker و همان `WEBHOOK_SECRET` تنظیم کنید.

**نکته:** اگر دیتابیس از قبل جدول یا داده دارد، قبل از اجرای Schema وضعیت آن را بررسی کنید. اطلاعات کاربران و فایل بکاپ SQL محرمانه هستند.

### 💾 بکاپ و بازیابی

با دستور `/backup` بکاپ دستی بگیرید. بکاپ خودکار نیز با Cron Trigger تنظیم‌شده اجرا می‌شود. برای بازیابی، فایل SQL را پس از بررسی روی دیتابیس خالی یا دیتابیس آماده‌شده اجرا کنید.

### 📄 مجوز

پیش از انتشار عمومی، فایل License مناسب را اضافه کنید. این README به‌تنهایی مجوزی برای استفاده یا بازتوزیع کد ایجاد نمی‌کند.

---

Developed with care by [AmirXplus](https://github.com/AmirXplus)

[GitHub](https://github.com/AmirXplus)
