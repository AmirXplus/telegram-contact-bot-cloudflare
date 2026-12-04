/**
 * Telegram Contact Bot — Cloudflare Worker
 * Runtime : Cloudflare Workers (ES2022)
 * Database: Cloudflare D1  (SQLite-compatible)  → binding: DB
 * State   : Cloudflare KV                       → binding: KV
 * Secrets : BOT_TOKEN · OWNER_ID · WEBHOOK_SECRET
 * Cron    : 30 20 * * *   (UTC) = هر شب ساعت 00:00 به وقت تهران
 */

// ─── TELEGRAM API ─────────────────────────────────────────────────────────────

function makeTg(token) {
  const base = `https://api.telegram.org/bot${token}`;

  async function call(method, body = {}) {
    const res = await fetch(`${base}/${method}`, {
      method : "POST",
      headers: { "Content-Type": "application/json" },
      body   : JSON.stringify(body),
    });
    return res.json();
  }

  // ارسال فایل باید multipart باشه، نه JSON
  async function sendDocument({ chat_id, filename, content, caption }) {
    const form = new FormData();
    form.append("chat_id", String(chat_id));
    form.append("document", new Blob([content], { type: "application/sql" }), filename);
    if (caption) {
      form.append("caption", caption);
      form.append("parse_mode", "HTML");
    }
    const res = await fetch(`${base}/sendDocument`, { method: "POST", body: form });
    return res.json();
  }

  return {
    sendMessage   : (p) => call("sendMessage", p),
    editMsgMarkup : (p) => call("editMessageReplyMarkup", p),
    answerCallback: (p) => call("answerCallbackQuery", p),
    getChat       : (p) => call("getChat", p),
    sendDocument,
  };
}

// تلگرام در صورت خطا exception نمی‌ده، فقط ok:false برمی‌گردونه
function mustOk(res) {
  if (!res?.ok) throw new Error(res?.description || "Telegram API error");
  return res;
}

// ─── KEYBOARD ─────────────────────────────────────────────────────────────────

function ownerKeyboard(userId, blocked) {
  return {
    inline_keyboard: [
      [
        { text: blocked ? "🟢 آنبلاک" : "🔴 بلاک",
          callback_data: `${blocked ? "unblock" : "block"}:${userId}` },
        { text: "🔵 پاسخ",    callback_data: `reply:${userId}`   },
        { text: "🟡 پروفایل", callback_data: `info:${userId}`    },
      ],
      [
        { text: "🏷 لیبل",    callback_data: `label:${userId}`   },
        { text: "📜 تاریخچه", callback_data: `history:${userId}` },
      ],
    ],
  };
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────

function fmtDt(iso) {
  if (!iso) return "—";
  try { return new Date(iso).toISOString().slice(0, 16).replace("T", "  "); }
  catch { return iso; }
}

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function userName(row) {
  return [row.first_name, row.last_name].filter(Boolean).map(escHtml).join(" ") || "—";
}

// تقسیم متن خام (قبل از escape) به تکه‌های کوچک‌تر از سقف تلگرام
function splitText(str, size = 3500) {
  const parts = [];
  for (let i = 0; i < str.length; i += size) parts.push(str.slice(i, i + size));
  return parts.length ? parts : [""];
}

function formatIncoming(row, msg) {
  const label = row.label ? `🏷 <b>لیبل:</b> ${escHtml(row.label)}\n` : "";
  return (
    `📩 <b>پیام جدید</b>\n\n` +
    `👤 <b>نام:</b> ${userName(row)}\n` +
    `🔖 <b>یوزرنیم:</b> ${row.username ? `@${escHtml(row.username)}` : "—"}\n` +
    `🆔 <b>آیدی عددی:</b> <code>${row.user_id}</code>\n` +
    `📝 <b>بیو:</b> ${escHtml(row.bio) || "—"}\n` +
    `${label}` +
    `📊 <b>تعداد پیام‌ها:</b> ${row.msg_count}\n` +
    `🕐 <b>اولین بازدید:</b> ${fmtDt(row.first_seen)}\n` +
    `🕑 <b>آخرین فعالیت:</b> ${fmtDt(row.last_seen)}\n\n` +
    `💬 <b>پیام:</b>\n${escHtml(msg)}`
  );
}

async function fetchBio(api, userId) {
  try {
    const res = await api.getChat({ chat_id: userId });
    return res.result?.bio || "";
  } catch { return ""; }
}

// ─── DB ───────────────────────────────────────────────────────────────────────

async function upsertUser(db, user, bio) {
  const now = new Date().toISOString();
  const exists = await db
    .prepare("SELECT user_id FROM users WHERE user_id=?")
    .bind(user.id).first();

  if (exists) {
    if (bio !== undefined) {
      await db.prepare(
        "UPDATE users SET first_name=?,last_name=?,username=?,bio=?,last_seen=? WHERE user_id=?"
      ).bind(user.first_name ?? null, user.last_name ?? null,
             user.username ?? null, bio, now, user.id).run();
    } else {
      await db.prepare(
        "UPDATE users SET first_name=?,last_name=?,username=?,last_seen=? WHERE user_id=?"
      ).bind(user.first_name ?? null, user.last_name ?? null,
             user.username ?? null, now, user.id).run();
    }
  } else {
    await db.prepare(
      `INSERT INTO users
         (user_id,first_name,last_name,username,bio,label,msg_count,is_blocked,first_seen,last_seen)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).bind(user.id, user.first_name ?? null, user.last_name ?? null,
           user.username ?? null, bio ?? "", "", 0, 0, now, now).run();
  }
}

async function getUser(db, userId) {
  return db.prepare("SELECT * FROM users WHERE user_id=?").bind(userId).first();
}

async function incMsg(db, userId) {
  await db.prepare("UPDATE users SET msg_count=msg_count+1 WHERE user_id=?")
    .bind(userId).run();
}

async function setBlocked(db, userId, state) {
  await db.prepare("UPDATE users SET is_blocked=? WHERE user_id=?")
    .bind(state, userId).run();
}

async function checkBlocked(db, userId) {
  const r = await db.prepare("SELECT is_blocked FROM users WHERE user_id=?")
    .bind(userId).first();
  return r?.is_blocked === 1;
}

async function saveMsg(db, userId, dir, content) {
  await db.prepare(
    "INSERT INTO messages (user_id,direction,content,timestamp) VALUES (?,?,?,?)"
  ).bind(userId, dir, content, new Date().toISOString()).run();
}

async function setLabel(db, userId, label) {
  await db.prepare("UPDATE users SET label=? WHERE user_id=?")
    .bind(label, userId).run();
}

async function getStats(db) {
  const [total, blocked, msgs, top] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM users").first(),
    db.prepare("SELECT COUNT(*) AS n FROM users WHERE is_blocked=1").first(),
    db.prepare("SELECT COUNT(*) AS n FROM messages WHERE direction='in'").first(),
    db.prepare(
      "SELECT user_id,first_name,username,msg_count FROM users ORDER BY msg_count DESC LIMIT 1"
    ).first(),
  ]);
  return { total: total.n, blocked: blocked.n, msgs: msgs.n, top };
}

async function getHistory(db, userId, limit = 20) {
  const { results } = await db.prepare(
    "SELECT direction,content,timestamp FROM messages WHERE user_id=? ORDER BY id DESC LIMIT ?"
  ).bind(userId, limit).all();
  return results.reverse();
}

async function findByUsername(db, username) {
  return db.prepare("SELECT * FROM users WHERE username=? COLLATE NOCASE")
    .bind(username.replace(/^@/, "")).first();
}

// ─── BACKUP ───────────────────────────────────────────────────────────────────

const PAGE_SIZE      = 1000;
const MAX_FILE_BYTES = 50 * 1024 * 1024; // سقف ارسال فایل توسط ربات

const quoteId = (name) => `"${String(name).replace(/"/g, '""')}"`;

function sqlValue(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (v instanceof ArrayBuffer || Array.isArray(v)) { // BLOB
    return `X'${[...new Uint8Array(v)].map((b) => b.toString(16).padStart(2, "0")).join("")}'`;
  }
  return `'${String(v).replace(/'/g, "''")}'`;
}

// کل دیتابیس رو به یک فایل SQL قابل بازیابی تبدیل می‌کنه
async function dumpDatabase(db) {
  const { results: schema } = await db.prepare(
    `SELECT type, name, sql FROM sqlite_master
      WHERE sql IS NOT NULL
        AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
        AND name NOT LIKE '\\_cf\\_%'  ESCAPE '\\'`
  ).all();

  const out    = ["PRAGMA defer_foreign_keys=TRUE;"];
  const counts = {};

  for (const table of schema.filter((s) => s.type === "table")) {
    out.push(`${table.sql};`);
    counts[table.name] = 0;
    let last = Number.MIN_SAFE_INTEGER;

    // صفحه‌بندی تا حافظه و محدودیت‌های D1 رعایت بشه
    while (true) {
      const { results } = await db.prepare(
        `SELECT rowid AS __rid, * FROM ${quoteId(table.name)} WHERE rowid > ? ORDER BY rowid LIMIT ?`
      ).bind(last, PAGE_SIZE).all();

      for (const row of results) {
        const { __rid, ...data } = row;
        const cols = Object.keys(data);
        out.push(
          `INSERT INTO ${quoteId(table.name)} (${cols.map(quoteId).join(",")}) ` +
          `VALUES (${cols.map((c) => sqlValue(data[c])).join(",")});`
        );
        last = __rid;
      }

      counts[table.name] += results.length;
      if (results.length < PAGE_SIZE) break;
    }
  }

  // ایندکس‌ها و تریگرها بعد از داده‌ها
  for (const item of schema.filter((s) => s.type !== "table")) out.push(`${item.sql};`);

  return { sql: out.join("\n") + "\n", counts };
}

// تاریخ و ساعت تهران، مثل 2026-12-05_00-00
function tehranStamp(date = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Tehran", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit",
    }).formatToParts(date).map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}`;
}

async function sendBackup(api, db, chatId, reason) {
  const { sql, counts } = await dumpDatabase(db);
  const bytes = new TextEncoder().encode(sql);

  if (bytes.length > MAX_FILE_BYTES) {
    throw new Error("حجم بکاپ از ۵۰ مگابایت بیشتر شده؛ از Export داشبورد استفاده کن.");
  }

  const stamp = tehranStamp();
  const rows  = Object.entries(counts)
    .map(([name, n]) => `• ${escHtml(name)}: ${n}`).join("\n");

  mustOk(await api.sendDocument({
    chat_id : chatId,
    filename: `bot-db_${stamp}.sql`,
    content : bytes,
    caption :
      `🗄 <b>بکاپ ${reason}</b>\n` +
      `🕐 ${stamp.replace("_", "  ").replace(/-(\d\d)$/, ":$1")} (تهران)\n` +
      `📦 ${(bytes.length / 1024).toFixed(1)} KB\n\n` +
      `<b>تعداد ردیف‌ها:</b>\n${rows}`,
  }));
}

// اگه بکاپ شکست خورد، به owner خبر بده
async function runBackup(api, db, chatId, reason) {
  try {
    await sendBackup(api, db, chatId, reason);
  } catch (e) {
    console.error("backup failed:", e);
    await api.sendMessage({ chat_id: chatId, text: `❌ بکاپ ${reason} ناموفق بود: ${e.message}` });
  }
}

// ─── KV STATE ─────────────────────────────────────────────────────────────────

const TTL = 3600; // 1 ساعت
const kSet = (kv, k, v) => kv.put(k, String(v), { expirationTtl: TTL });
const kGet = (kv, k)    => kv.get(k);
const kDel = (kv, k)    => kv.delete(k);

// کاربر بدون /start مجدد پیام بده، پس waiting منقضی نمی‌شه
const kSetWaiting = (kv, uid) => kv.put(`waiting:${uid}`, "1");

// ─── SEND HISTORY ─────────────────────────────────────────────────────────────

async function sendHistory(api, db, chatId, userId) {
  const rows = await getHistory(db, userId);
  if (!rows.length) {
    await api.sendMessage({ chat_id: chatId, text: "❌ هیچ پیامی یافت نشد." });
    return;
  }
  const row  = await getUser(db, userId);
  const name = row ? userName(row) : String(userId);

  let chunk = `📜 <b>تاریخچه مکالمه با ${name}</b>\n\n`;
  let size  = 100;

  for (const m of rows) {
    const arrow  = m.direction === "in" ? "📥" : "📤";
    const sender = m.direction === "in" ? "کاربر" : "امیر";

    // هر تکه جداگانه escape می‌شه تا تگ HTML وسط پیام نصف نشه
    for (const part of splitText(m.content || "[non-text]")) {
      const entry = `${arrow} <b>${sender}</b> [${fmtDt(m.timestamp)}]\n${escHtml(part)}\n\n`;
      if (size + part.length + 60 > 4000) {
        await api.sendMessage({ chat_id: chatId, text: chunk, parse_mode: "HTML" });
        chunk = "";
        size  = 0;
      }
      chunk += entry;
      size  += part.length + 60;
    }
  }

  if (chunk) await api.sendMessage({ chat_id: chatId, text: chunk, parse_mode: "HTML" });
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────

export default {

  // ── بکاپ خودکار (Cron Trigger) ──────────────────────────────────────────────
  async scheduled(controller, env, ctx) {
    const api = makeTg(env.BOT_TOKEN);
    ctx.waitUntil(runBackup(api, env.DB, Number(env.OWNER_ID), "خودکار"));
  },

  // ── Webhook تلگرام ──────────────────────────────────────────────────────────
  async fetch(request, env) {

    // فقط POST قبول می‌کنیم
    if (request.method !== "POST") return new Response("OK");

    // ── امنیت: Webhook Secret ────────────────────────────────────────────────
    // اگه WEBHOOK_SECRET تنظیم شده، هدر رو چک کن
    if (env.WEBHOOK_SECRET) {
      const incoming = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
      if (incoming !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
    }

    // پارس JSON
    let update;
    try { update = await request.json(); }
    catch { return new Response("Bad JSON", { status: 400 }); }

    const TOKEN    = env.BOT_TOKEN;
    const OWNER_ID = Number(env.OWNER_ID);
    const db       = env.DB;
    const kv       = env.KV;
    const api      = makeTg(TOKEN);

    // ── Callback queries ──────────────────────────────────────────────────────
    if (update.callback_query) {
      const call = update.callback_query;

      // فقط owner می‌تونه callback بزنه
      if (call.from.id !== OWNER_ID) {
        await api.answerCallback({ callback_query_id: call.id });
        return new Response("OK");
      }

      const [action, uidStr] = call.data.split(":");
      const uid = Number(uidStr);

      switch (action) {
        case "block": {
          await setBlocked(db, uid, 1);
          try { await api.sendMessage({ chat_id: uid, text: "⛔ توسط امیر بلاک شدید." }); } catch {}
          await api.editMsgMarkup({
            chat_id: call.message.chat.id, message_id: call.message.message_id,
            reply_markup: ownerKeyboard(uid, true),
          });
          await api.answerCallback({ callback_query_id: call.id, text: "✅ بلاک شد." });
          break;
        }
        case "unblock": {
          await setBlocked(db, uid, 0);
          try { await api.sendMessage({ chat_id: uid, text: "✅ بلاک شما برداشته شد." }); } catch {}
          await api.editMsgMarkup({
            chat_id: call.message.chat.id, message_id: call.message.message_id,
            reply_markup: ownerKeyboard(uid, false),
          });
          await api.answerCallback({ callback_query_id: call.id, text: "✅ آنبلاک شد." });
          break;
        }
        case "reply": {
          await kSet(kv, `reply:${OWNER_ID}`, uid);
          await api.sendMessage({ chat_id: OWNER_ID, text: `✏️ پیامت رو بنویس تا برای کاربر ${uid} ارسال بشه:` });
          await api.answerCallback({ callback_query_id: call.id });
          break;
        }
        case "info": {
          const row = await getUser(db, uid);
          if (row) {
            await api.sendMessage({
              chat_id: OWNER_ID, parse_mode: "HTML",
              text: (
                `👤 <b>پروفایل کاربر</b>\n\n` +
                `<b>نام:</b> ${userName(row)}\n` +
                `<b>یوزرنیم:</b> ${row.username ? `@${escHtml(row.username)}` : "—"}\n` +
                `<b>آیدی:</b> <code>${row.user_id}</code>\n` +
                `<b>بیو:</b> ${escHtml(row.bio) || "—"}\n` +
                `<b>لیبل:</b> ${escHtml(row.label) || "—"}\n` +
                `<b>تعداد پیام:</b> ${row.msg_count}\n` +
                `<b>وضعیت:</b> ${row.is_blocked ? "⛔ بلاک" : "✅ آزاد"}\n` +
                `<b>اولین بازدید:</b> ${fmtDt(row.first_seen)}\n` +
                `<b>آخرین بازدید:</b> ${fmtDt(row.last_seen)}`
              ),
            });
          }
          await api.answerCallback({ callback_query_id: call.id });
          break;
        }
        case "label": {
          await kSet(kv, `label:${OWNER_ID}`, uid);
          await api.sendMessage({ chat_id: OWNER_ID, text: `🏷 لیبل جدید برای کاربر ${uid} رو بنویس:` });
          await api.answerCallback({ callback_query_id: call.id });
          break;
        }
        case "history": {
          await sendHistory(api, db, call.message.chat.id, uid);
          await api.answerCallback({ callback_query_id: call.id });
          break;
        }
        default:
          await api.answerCallback({ callback_query_id: call.id });
      }

      return new Response("OK");
    }

    // ── پیام معمولی ──────────────────────────────────────────────────────────
    const message = update.message;
    if (!message) return new Response("OK");

    const from = message.from;
    if (!from) return new Response("OK");

    const uid  = from.id;
    // پشتیبانی از پیام متنی + caption (عکس/ویدئو)
    const text = message.text || message.caption || "";

    // ══ OWNER ════════════════════════════════════════════════════════════════

    if (uid === OWNER_ID) {

      // حالت label
      const labelTarget = await kGet(kv, `label:${OWNER_ID}`);
      if (labelTarget && text && !text.startsWith("/")) {
        await kDel(kv, `label:${OWNER_ID}`);
        await setLabel(db, Number(labelTarget), text.trim());
        await api.sendMessage({ chat_id: OWNER_ID, text: `✅ لیبل «${text.trim()}» ثبت شد.` });
        return new Response("OK");
      }

      // حالت reply
      const replyTarget = await kGet(kv, `reply:${OWNER_ID}`);
      if (replyTarget && !text.startsWith("/")) {
        if (!text) {
          await api.sendMessage({ chat_id: OWNER_ID, text: "⚠️ فعلاً فقط پاسخ متنی پشتیبانی می‌شه." });
          return new Response("OK");
        }
        await kDel(kv, `reply:${OWNER_ID}`);
        const target = Number(replyTarget);
        try {
          mustOk(await api.sendMessage({ chat_id: target, text: `📨 پیام از امیر:\n\n${text}` }));
          await saveMsg(db, target, "out", text);
          await api.sendMessage({ chat_id: OWNER_ID, text: "✅ پیام ارسال شد." });
        } catch (e) {
          await api.sendMessage({ chat_id: OWNER_ID, text: `❌ خطا در ارسال: ${e.message}` });
        }
        return new Response("OK");
      }

      // دستورات
      if (text === "/start") {
        await api.sendMessage({ chat_id: OWNER_ID, text: "👋 خوش اومدی امیر. ربات آماده‌ست.\n\nدستورات:\n/stats — آمار\n/find [id یا @user] — جستجو\n/history [id] — تاریخچه\n/msg [id] [متن] — ارسال پیام\n/block [id] — بلاک\n/unblock [id] — آنبلاک\n/label [id] [متن] — لیبل\n/backup — دریافت بکاپ همین الان" });

      } else if (text.startsWith("/block ")) {
        const target = Number(text.split(" ")[1]);
        if (!target) { await api.sendMessage({ chat_id: OWNER_ID, text: "استفاده: /block [user_id]" }); return new Response("OK"); }
        await setBlocked(db, target, 1);
        await api.sendMessage({ chat_id: OWNER_ID, text: `✅ کاربر ${target} بلاک شد.` });
        try { await api.sendMessage({ chat_id: target, text: "⛔ توسط امیر بلاک شدید." }); } catch {}

      } else if (text.startsWith("/unblock ")) {
        const target = Number(text.split(" ")[1]);
        if (!target) { await api.sendMessage({ chat_id: OWNER_ID, text: "استفاده: /unblock [user_id]" }); return new Response("OK"); }
        await setBlocked(db, target, 0);
        await api.sendMessage({ chat_id: OWNER_ID, text: `✅ کاربر ${target} آنبلاک شد.` });
        try { await api.sendMessage({ chat_id: target, text: "✅ بلاک شما برداشته شد. می‌تونی دوباره پیام بدی." }); } catch {}

      } else if (text.startsWith("/msg ")) {
        const parts  = text.split(" ");
        const target = Number(parts[1]);
        const msgTxt = parts.slice(2).join(" ");
        if (!target || !msgTxt) { await api.sendMessage({ chat_id: OWNER_ID, text: "استفاده: /msg [user_id] [متن]" }); return new Response("OK"); }
        try {
          mustOk(await api.sendMessage({ chat_id: target, text: `📨 پیام از امیر:\n\n${msgTxt}` }));
          await saveMsg(db, target, "out", msgTxt);
          await api.sendMessage({ chat_id: OWNER_ID, text: "✅ پیام ارسال شد." });
        } catch (e) {
          await api.sendMessage({ chat_id: OWNER_ID, text: `❌ خطا: ${e.message}` });
        }

      } else if (text === "/stats") {
        const { total, blocked, msgs, top } = await getStats(db);
        let topLine = "🏆 <b>فعال‌ترین کاربر:</b> —";
        if (top) {
          const tu = top.username ? `@${escHtml(top.username)}` : `ID: ${top.user_id}`;
          topLine = `🏆 <b>فعال‌ترین کاربر:</b> ${escHtml(top.first_name) || "—"} (${tu}) — ${top.msg_count} پیام`;
        }
        await api.sendMessage({
          chat_id: OWNER_ID, parse_mode: "HTML",
          text: `📊 <b>آمار ربات</b>\n\n👥 <b>کل کاربرها:</b> ${total}\n⛔ <b>بلاک‌شده‌ها:</b> ${blocked}\n📨 <b>کل پیام‌های دریافتی:</b> ${msgs}\n${topLine}`,
        });

      } else if (text.startsWith("/find")) {
        const query = text.split(" ").slice(1).join(" ").trim();
        if (!query) { await api.sendMessage({ chat_id: OWNER_ID, text: "استفاده: /find @username یا /find [user_id]" }); return new Response("OK"); }
        const row = /^\d+$/.test(query)
          ? await getUser(db, Number(query))
          : await findByUsername(db, query);
        if (!row) { await api.sendMessage({ chat_id: OWNER_ID, text: "❌ کاربری پیدا نشد." }); return new Response("OK"); }
        await api.sendMessage({
          chat_id: OWNER_ID, parse_mode: "HTML",
          reply_markup: ownerKeyboard(row.user_id, row.is_blocked === 1),
          text: (
            `🔍 <b>نتیجه جستجو</b>\n\n` +
            `👤 <b>نام:</b> ${userName(row)}\n` +
            `🔖 <b>یوزرنیم:</b> ${row.username ? `@${escHtml(row.username)}` : "—"}\n` +
            `🆔 <b>آیدی:</b> <code>${row.user_id}</code>\n` +
            `📝 <b>بیو:</b> ${escHtml(row.bio) || "—"}\n` +
            `🏷 <b>لیبل:</b> ${escHtml(row.label) || "—"}\n` +
            `📊 <b>تعداد پیام:</b> ${row.msg_count}\n` +
            `🚫 <b>وضعیت:</b> ${row.is_blocked ? "⛔ بلاک" : "✅ آزاد"}\n` +
            `🕐 <b>اولین بازدید:</b> ${fmtDt(row.first_seen)}\n` +
            `🕑 <b>آخرین فعالیت:</b> ${fmtDt(row.last_seen)}`
          ),
        });

      } else if (text.startsWith("/history ")) {
        const target = Number(text.split(" ")[1]);
        if (!target) { await api.sendMessage({ chat_id: OWNER_ID, text: "استفاده: /history [user_id]" }); return new Response("OK"); }
        await sendHistory(api, db, OWNER_ID, target);

      } else if (text.startsWith("/label ")) {
        const parts  = text.split(" ");
        const target = Number(parts[1]);
        const lbl    = parts.slice(2).join(" ").trim();
        if (!target || !lbl) { await api.sendMessage({ chat_id: OWNER_ID, text: "استفاده: /label [user_id] [متن لیبل]" }); return new Response("OK"); }
        await setLabel(db, target, lbl);
        await api.sendMessage({ chat_id: OWNER_ID, text: `✅ لیبل «${lbl}» برای کاربر ${target} ثبت شد.` });

      } else if (text === "/backup") {
        // فایل فقط به چت خصوصی owner ارسال می‌شه
        await runBackup(api, db, OWNER_ID, "دستی");
      }

      return new Response("OK");
    }

    // ══ USER ═════════════════════════════════════════════════════════════════

    if (text === "/start") {
      const bio = await fetchBio(api, uid);
      await upsertUser(db, from, bio);

      if (await checkBlocked(db, uid)) {
        await api.sendMessage({ chat_id: uid, text: "⛔ شما بلاک شده‌اید و امکان ارسال پیام ندارید." });
        return new Response("OK");
      }

      await kSetWaiting(kv, uid);
      await api.sendMessage({ chat_id: uid, text: "👋 سلام! پیامت رو بنویس تا برام ارسال بشه." });
      return new Response("OK");
    }

    // بررسی waiting
    const isWaiting = await kGet(kv, `waiting:${uid}`);
    if (!isWaiting) {
      await api.sendMessage({ chat_id: uid, text: "برای شروع /start رو بزن." });
      return new Response("OK");
    }

    if (await checkBlocked(db, uid)) {
      await api.sendMessage({ chat_id: uid, text: "⛔ شما بلاک شده‌اید و امکان ارسال پیام ندارید." });
      return new Response("OK");
    }

    // پیام غیرمتنی (عکس، ویس، ...) رو هم handle می‌کنیم
    const displayText = text || "[پیام غیرمتنی]";

    const bio = await fetchBio(api, uid);
    await upsertUser(db, from, bio);
    await incMsg(db, uid);
    await saveMsg(db, uid, "in", displayText);

    const row = await getUser(db, uid);

    // پیام خیلی بلند در چند بخش ارسال می‌شه
    const [first, ...rest] = splitText(displayText, 3000);
    try {
      mustOk(await api.sendMessage({
        chat_id: OWNER_ID, parse_mode: "HTML",
        text        : formatIncoming(row, first),
        reply_markup: ownerKeyboard(uid, row.is_blocked === 1),
      }));
      for (const part of rest) mustOk(await api.sendMessage({ chat_id: OWNER_ID, text: part }));
      await api.sendMessage({ chat_id: uid, text: "✅ پیامت فرستاده شد. منتظر پاسخ باش." });
    } catch (e) {
      console.error("forward failed:", e);
      await api.sendMessage({ chat_id: uid, text: "❌ ارسال پیام ناموفق بود، کمی بعد دوباره امتحان کن." });
    }

    return new Response("OK");
  },
};