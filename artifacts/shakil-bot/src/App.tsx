import { useState, useEffect, useRef, useCallback } from "react";
import { io, Socket } from "socket.io-client";

const LOGO = "https://files.catbox.moe/dslsa0.jpg";
const BOT_NAME = "𝗦𝗵𝗮𝗸𝗶𝗹-𝗕𝗼𝘁-𝗩𝟯";
const BOT_DISPLAY = "🔱🔰⚜️𝗦𝗛𝗔𝗞𝗜𝗟-𝗕𝗢𝗧⚜️🔰🔱";
const OWNER_NAME = "𝗠𝗗 𝗦𝗛𝗔𝗞𝗜𝗟 𝗛𝗢𝗦𝗦𝗘𝗡";
const VERSION = "V3.0.0";
const API = "/api";

function getSessionId(): string {
  let id = localStorage.getItem("shakil_session");
  if (!id) { id = crypto.randomUUID(); localStorage.setItem("shakil_session", id); }
  return id;
}

const SESSION_ID = getSessionId();

async function apiFetch(path: string, opts: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", "x-session-id": SESSION_ID, ...(opts.headers || {}) },
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error((e as { error?: string }).error || "API error"); }
  return res.json();
}

async function adminFetch(path: string, opts: RequestInit = {}) {
  const token = localStorage.getItem("shakil_admin_token") ?? "";
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", "x-admin-token": token, ...(opts.headers || {}) },
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error((e as { error?: string }).error || "Admin error"); }
  return res.json();
}

type LogLevel = "info" | "msg" | "warn" | "err" | "success";
type BotStatus = "online" | "offline" | "restarting" | "deploying";

interface LogEntry { id: number; level: LogLevel; text: string; }
interface Message { id: number; type: "received" | "sent"; text: string; time: string; }
interface BotItem { id: number; botName: string; prefix: string | null; status: string; botType: string; forkedRepoUrl?: string | null; railwayUrl?: string | null; ownerName?: string | null; }
interface DeployLog { deploymentId: number; level: LogLevel; message: string; ts: string; }
interface PromoItem { id: number; code: string; maxUses: number; maxUsesPerUser: number; usedCount: number; disabled: boolean; }

const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function formatUptime(sec: number) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function getAutoReply(text: string): string {
  const t = text.toLowerCase();
  if (/হ্যালো|হেলো|hello|hi\b|হাই|আসসালামু|salaam|salam|hy\b/.test(t))
    return "হ্যালো! আমি Shakil 👋 আপনাকে স্বাগতম। Bot hosting বা deploy সংক্রান্ত যেকোনো প্রশ্ন করুন — আমি সাহায্য করব! 😊";
  if (/তুমি কে|তুই কে|who are you|আপনি কে|কে তুমি/.test(t))
    return "আমি Shakil — SHAKIL BOT-এর অ্যাডমিন। 🤖 Facebook Messenger bot deploy ও hosting করি। যেকোনো সাহায্যে আছি!";
  if (/কিভাবে use|কিভাবে ব্যবহার|how to use|গাইড|guide|tutorial|শিখব|শিখাও/.test(t))
    return "📖 ব্যবহার গাইড:\n\n1️⃣ Deploy ট্যাবে যাও\n2️⃣ GitHub বা Telegram বেছে নাও\n3️⃣ GitHub হলে PAT token দিয়ে connect করো\n4️⃣ Bot config দিয়ে Deploy করো\n5️⃣ My Bots এ দেখো!\n\nBot কয়েক মিনিটে Live হয়ে যাবে! ⚡";
  if (/কিভাবে deploy|deploy করব|deploy korbo|how to deploy|ডেপ্লয়/.test(t))
    return "🚀 Deploy করার ধাপ:\n\n① Deploy ট্যাবে যাও\n② GitHub select করো → GitHub PAT token দিয়ে connect\n③ Bot Name, Prefix, Admin UID দাও\n④ Appstate.json paste করো\n⑤ Deploy Bot চাপো\n\nBot auto-reconnect করে — logout হলেও আবার login করে নেয়! 💪";
  if (/appstate|অ্যাপস্টেট|app state/.test(t))
    return "🔑 Appstate কী?\n\nFacebook-এর session token। এটা দিয়ে bot আপনার account-এ login করে কাজ করে।\n\n📱 বের করার উপায়:\n• Chrome এ 'c3c-v3' extension install করো\n• Facebook.com এ login করো\n• Extension এ গিয়ে Copy করো ✅";
  if (/github|গিটহাব|pat|token/.test(t))
    return "🔗 GitHub PAT Token:\n\n• GitHub → Settings → Developer settings → Personal access tokens\n• 'repo' scope দিয়ে token তৈরি করো\n• Deploy ট্যাবে GitHub select করে paste করো ✅";
  if (/telegram|টেলিগ্রাম/.test(t))
    return "📱 Telegram Bot Hosting:\n\n• BotFather থেকে bot তৈরি করো\n• Token টা copy করো\n• Deploy ট্যাবে Telegram select করে paste করো ✅";
  if (/free|ফ্রি|বিনামূল্যে/.test(t))
    return "হ্যাঁ! 🎉 SHAKIL BOT hosting সম্পূর্ণ ফ্রি। GitHub connect করে যেকেউ hosting নিতে পারবে। কোনো hidden charge নেই! 💙";
  if (/thanks|thank you|ধন্যবাদ|thx|tnx/.test(t))
    return "আপনাকেও ধন্যবাদ! 🙏 যেকোনো সময় সাহায্য লাগলে জানাবেন। SHAKIL BOT সবসময় আপনার পাশে আছে! 💙";
  if (/কেমন আছো|কেমন আছেন|how are you/.test(t))
    return "আলহামদুলিল্লাহ, ভালো আছি! 😄 আপনি কেমন আছেন? Bot সংক্রান্ত কোনো কাজ থাকলে বলুন! 🤝";
  if (/contact|যোগাযোগ|number|নম্বর/.test(t))
    return "📞 যোগাযোগ:\n• Telegram: @education_of_purpose\n• Messenger: নিচের link-এ click করো\n\nসবসময় available আছি! 🕐";
  return "বুঝতে পারলাম! 😊 আরো বিস্তারিত জানতে চাইলে নিচের যেকোনো বিষয় নিয়ে জিজ্ঞেস করো:\n\n• 📖 কিভাবে use করব?\n• 🚀 কিভাবে deploy করব?\n• 🔑 GitHub token কোথায় পাব?\n• 📱 Telegram bot কিভাবে করব?";
}

let logId = 100;
let msgId = 100;

function Toast({ msg, type, show }: { msg: string; type: string; show: boolean }) {
  return <div className={`toast ${show ? "show" : ""} ${type}`}>{msg}</div>;
}

function Sidebar({ open, onClose, activeTab, onNavigate }: { open: boolean; onClose: () => void; activeTab: string; onNavigate: (t: string) => void; }) {
  const items = [
    { id: "dashboard", icon: "fas fa-gauge-high", label: "Dashboard" },
    { id: "logs", icon: "fas fa-terminal", label: "Logs" },
    { id: "deploy", icon: "fas fa-rocket", label: "Deploy Bots" },
    { id: "mybots", icon: "fas fa-robot", label: "My Bots" },
    { id: "profile", icon: "fas fa-circle-info", label: "Profile" },
    { id: "admin", icon: "fas fa-user-tie", label: "Admin" },
    { id: "adminpanel", icon: "fas fa-user-shield", label: "Admin Panel" },
  ];
  return (
    <>
      <div className={`sidebar-overlay ${open ? "show" : ""}`} onClick={onClose} />
      <aside className={`sidebar ${open ? "open" : ""}`}>
        <div className="sidebar-brand">
          <div className="s-logo"><img src={LOGO} alt={BOT_NAME} /></div>
          <div className="s-brand-text">
            <h3>{BOT_NAME}</h3>
            <span>🫠ꜱʜᴀᴋɪʟ ʙᴏᴛ ʜᴏꜱᴛɪɴɢ ᴄᴇɴᴛᴇʀ😏👉🥲👈</span>
          </div>
        </div>
        <nav className="sidebar-nav">
          {items.map((item) => (
            <button key={item.id} className={activeTab === item.id ? "active" : ""} onClick={() => { onNavigate(item.id); onClose(); }}>
              <i className={item.icon} /> {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-status">
            <div className="pulse-dot" />
            <span>System Online ({VERSION})</span>
          </div>
        </div>
      </aside>
    </>
  );
}

function Console({ logs, onClear, tall, title }: { logs: LogEntry[]; onClear: () => void; tall?: boolean; title: string; }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTo({ top: ref.current.scrollHeight, behavior: "smooth" });
  }, [logs]);
  return (
    <div className="inner-box">
      <div className="console-dots">
        <span className="dot-red" /><span className="dot-orange" /><span className="dot-green" />
      </div>
      <div className="console-header">
        <h3><i className="fas fa-terminal" style={{ marginRight: 8 }} />{title}</h3>
        <button className="log-clear-btn" onClick={onClear}>↺ Clear</button>
      </div>
      <div ref={ref} className={`log-container ${tall ? "tall" : ""}`}>
        {logs.map((l) => (
          <div key={l.id} className="log-line">
            <span className={`log-${l.level}`}>{l.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Dashboard Panel ───────────────────────────────────────────────────────────
function DashboardPanel({ showToast, socket }: { showToast: (msg: string, type?: string) => void; socket: Socket | null; }) {
  const [promoCode, setPromoCode] = useState("");
  const [promoStatus, setPromoStatus] = useState("");
  const [botName, setBotName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [adminUid, setAdminUid] = useState("");
  const [appstate, setAppstate] = useState("");
  const [submitState, setSubmitState] = useState<"idle" | "loading" | "success">("idle");
  const [promoVerified, setPromoVerified] = useState(false);
  const [currentDeployId, setCurrentDeployId] = useState<number | null>(null);
  const [liveLog, setLiveLog] = useState<LogEntry[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [msgInput, setMsgInput] = useState("");
  const [typing, setTyping] = useState(false);
  const [sendDisabled, setSendDisabled] = useState(false);
  const inboxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (inboxRef.current) inboxRef.current.scrollTo({ top: inboxRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, typing]);

  useEffect(() => {
    void apiFetch("/bots/logs").then((result: Array<{ id: number; level: string; text: string }>) => {
      setLiveLog(result.map((item) => ({
        id: item.id,
        level: (["info", "msg", "warn", "err", "success"].includes(item.level) ? item.level : "info") as LogLevel,
        text: item.text,
      })));
    }).catch(() => undefined);
    if (!socket) return;
    const botLogHandler = (data: { botId: number; level: LogLevel; text: string }) => {
      setLiveLog((previous) => [...previous.slice(-99), { id: ++logId, level: data.level, text: data.text }]);
    };
    const deployLogHandler = (data: DeployLog) => {
      if (currentDeployId !== null && data.deploymentId !== currentDeployId) return;
      if (data.message === "__DEPLOY_DONE__") {
        setSubmitState("success");
        showToast("✅ Railway deployment is live!", "success");
      } else if (data.message.startsWith("__DEPLOY_FAILED__:")) {
        setSubmitState("idle");
        showToast(`❌ ${data.message.replace("__DEPLOY_FAILED__:", "")}`, "error");
      } else {
        setLiveLog((previous) => [...previous.slice(-99), { id: ++logId, level: data.level, text: data.message }]);
      }
    };
    socket.on("bot:log", botLogHandler);
    socket.on("deploy:log", deployLogHandler);
    return () => {
      socket.off("bot:log", botLogHandler);
      socket.off("deploy:log", deployLogHandler);
    };
  }, [socket, currentDeployId, showToast]);

  const verifyPromo = async () => {
    if (!promoCode.trim()) { setPromoStatus("⚠️ Please enter a promo code."); return; }
    try {
      const result = await apiFetch("/promos/verify", { method: "POST", body: JSON.stringify({ code: promoCode }) });
      setPromoVerified(Boolean(result.valid));
      setPromoStatus(result.valid ? `✅ Promo code valid! ${result.remaining} uses remaining.` : `❌ ${result.error || "Invalid promo code."}`);
    } catch (error: unknown) {
      setPromoVerified(false);
      setPromoStatus(`❌ ${(error as Error).message}`);
    }
  };

  const handleSubmit = async () => {
    if (!promoCode.trim()) { showToast("❌ আগে promo code verify করতে হবে।", "error"); return; }
    if (!promoVerified) { showToast("❌ Valid promo code verify করো।", "error"); return; }
    if (!appstate.trim()) { showToast("❌ Appstate অবশ্যই দিতে হবে।", "error"); return; }
    setSubmitState("loading");
    try {
      const result = await apiFetch("/deploy/repo", {
        method: "POST",
        body: JSON.stringify({
          botName: botName || BOT_DISPLAY,
          prefix: prefix || "!",
          adminUid,
          appstate,
          promoCode,
        }),
      });
      setCurrentDeployId(result.deploymentId);
      setPromoVerified(false);
      setPromoStatus("⏳ Promo reserved for this deployment.");
    } catch (error: unknown) {
      setSubmitState("idle");
      showToast(`❌ ${(error as Error).message}`, "error");
    }
  };

  const sendMessage = useCallback(async () => {
    const text = msgInput.trim();
    if (!text || sendDisabled) return;
    setSendDisabled(true);
    setMsgInput("");
    setMessages((p) => [...p, { id: ++msgId, type: "sent", text, time: now() }]);
    setTyping(true);
    await new Promise((r) => setTimeout(r, 800 + Math.random() * 700));
    setTyping(false);
    setMessages((p) => [...p, { id: ++msgId, type: "received", text: getAutoReply(text), time: now() }]);
    setSendDisabled(false);
  }, [msgInput, sendDisabled]);

  return (
    <div>
      <div className="inner-box">
        <div className="input-group">
          <label>Promo Code</label>
          <div className="promo-row">
            <input type="text" placeholder="Your code...." value={promoCode} onChange={(e) => setPromoCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && verifyPromo()} />
            <button className="verify-btn" onClick={verifyPromo}>Verify</button>
          </div>
        </div>
        <div className="promo-status">{promoStatus}</div>
        <div className="input-group"><label>Bot Name</label><input type="text" placeholder={BOT_DISPLAY} value={botName} onChange={(e) => setBotName(e.target.value)} /></div>
        <div className="input-group"><label>Prefix</label><input type="text" placeholder="!" value={prefix} onChange={(e) => setPrefix(e.target.value)} /></div>
        <div className="input-group"><label>Admin UID</label><input type="text" placeholder="1000xxxxxx" value={adminUid} onChange={(e) => setAdminUid(e.target.value)} /></div>
        <div className="input-group"><label>appstate.json</label><textarea placeholder="Paste appstate.json........" value={appstate} onChange={(e) => setAppstate(e.target.value)} /></div>
        <button className={`btn-submit ${submitState === "loading" ? "loading" : ""} ${submitState === "success" ? "success" : ""}`} onClick={handleSubmit}>
          <i className="fas fa-paper-plane" />
          <span>{submitState === "loading" ? "Deploying..." : submitState === "success" ? "✓ Deployed!" : "Submit & Deploy"}</span>
        </button>
      </div>

      <Console logs={liveLog} onClear={() => setLiveLog([{ id: ++logId, level: "info", text: "[INFO] Console cleared." }])} title="Live Console" />

      <div className="links">
        <div className="link-card">
          <a href="https://t.me/education_of_purpose" target="_blank" rel="noreferrer" className="link-inner">
            <div className="icon-box icon-tg">
              <svg viewBox="0 0 24 24" fill="white"><path d="M11.944 0A12 12 0 1 0 24 12 12 12 0 0 0 11.944 0zm5.977 7.586-2.023 9.533c-.148.658-.537.818-1.088.508l-3-2.21-1.448 1.394c-.16.16-.295.295-.605.295l.214-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12L7.27 14.46l-2.95-.923c-.642-.2-.654-.642.134-.95l11.533-4.448c.535-.194 1.003.13.934.447z" /></svg>
            </div>
            <div className="link-text"><div className="link-name">Telegram Channel</div><div className="link-desc">Join the official channel</div></div>
            <div className="arrow"><svg viewBox="0 0 24 24" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg></div>
          </a>
          <div className="spark" /><div className="spark" /><div className="spark" />
        </div>
        <div className="link-card">
          <a href="https://m.me/61582708907708" target="_blank" rel="noreferrer" className="link-inner">
            <div className="icon-box icon-ms">
              <svg viewBox="0 0 24 24" fill="white"><path d="M12 0C5.373 0 0 4.973 0 11.111c0 3.496 1.744 6.614 4.47 8.651V24l3.978-2.185c1.06.294 2.18.452 3.552.452 6.627 0 12-4.973 12-11.111S18.627 0 12 0zm1.193 14.962l-3.058-3.263-5.963 3.263 6.56-6.963 3.125 3.263 5.897-3.263-6.56 6.963z" /></svg>
            </div>
            <div className="link-text"><div className="link-name">💙 Promo Code 💙</div><div className="link-desc">মেসেজ দাও সব Free</div></div>
            <div className="arrow"><svg viewBox="0 0 24 24" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg></div>
          </a>
          <div className="spark" /><div className="spark" /><div className="spark" />
        </div>
      </div>

      <div className="contact-section">
        <div className="contact-card">
          <div className="contact-header">
            <div className="contact-header-avatar-wrap">
              <img src={LOGO} className="contact-header-avatar" alt={OWNER_NAME} loading="lazy" />
              <span className="contact-online-ring" />
            </div>
            <div className="contact-header-info">
              <h2>{OWNER_NAME}</h2>
              <p><span className="contact-status-dot" /> Active — replies soon</p>
            </div>
          </div>
          <div ref={inboxRef} className="contact-inbox" id="contact-inbox-container">
            {messages.length === 0 && !typing && (
              <div className="inbox-empty"><i className="fas fa-comment-dots" /><span>কোনো প্রশ্ন থাকলে message করুন</span></div>
            )}
            {messages.map((m) => (
              <div key={m.id} className={`msg-bubble ${m.type}`}>
                {m.text.split("\n").map((line, i) => (<span key={i}>{line}{i < m.text.split("\n").length - 1 && <br />}</span>))}
                <div className="msg-time">{m.time}</div>
              </div>
            ))}
            {typing && (<div className="contact-typing"><div className="typing-dot" /><div className="typing-dot" /><div className="typing-dot" /></div>)}
          </div>
          <div className="contact-reply-container">
            <input id="contact-message" placeholder="Type your message..." value={msgInput}
              onChange={(e) => setMsgInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
              autoComplete="off" />
            <button id="contact-sendBtn" onClick={sendMessage} disabled={sendDisabled || !msgInput.trim()}>Send</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Logs Panel ────────────────────────────────────────────────────────────────
function LogsPanel({ socket }: { socket: Socket | null }) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const loadLogs = useCallback(async () => {
    try {
      const adminMode = Boolean(localStorage.getItem("shakil_admin_token"));
      const result = adminMode
        ? await adminFetch("/admin/logs") as Array<{ id: number; level: string; text: string }>
        : await apiFetch("/bots/logs") as Array<{ id: number; level: string; text: string }>;
      setLogs(result.map((item) => ({
        id: item.id,
        level: (["info", "msg", "warn", "err", "success"].includes(item.level) ? item.level : "info") as LogLevel,
        text: item.text,
      })));
    } catch {
      // Keep the last known logs while the API is unavailable.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
    const poll = setInterval(() => void loadLogs(), 5000);
    const handler = (data: { botId: number; level: LogLevel; text: string }) => {
      setLogs((previous) => [...previous.slice(-199), { id: ++logId, level: data.level, text: data.text }]);
    };
    socket?.on("bot:log", handler);
    return () => {
      clearInterval(poll);
      socket?.off("bot:log", handler);
    };
  }, [loadLogs, socket]);

  return (
    <>
      {loading && logs.length === 0 && (
        <div className="inner-box" style={{ marginBottom: 14, color: "var(--text-light)", fontSize: 13 }}>
          <i className="fas fa-spinner fa-spin" style={{ marginRight: 6 }} />Loading real runner logs...
        </div>
      )}
      <Console logs={logs} onClear={() => setLogs([])} tall title="Full Log Console" />
    </>
  );
}

// ── Profile Panel ─────────────────────────────────────────────────────────────
function ProfilePanel() {
  const [uptime, setUptime] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const iv = setInterval(() => setUptime(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(iv);
  }, []);

  return (
    <div className="inner-box profile-card">
      <div className="profile-avatar"><img src={LOGO} alt={BOT_NAME} /></div>
      <h2>{BOT_NAME}</h2>
      <div style={{ color: "var(--text-light)", fontSize: 13, marginBottom: 4 }}>({VERSION}) • 🫠ꜱʜᴀᴋɪʟ ʙᴏᴛ ʜᴏꜱᴛɪɴɢ ᴄᴇɴᴛᴇʀ😏👉🥲👈</div>
      <div className="stat-grid">
        <div className="stat-item"><div className="stat-value">{formatUptime(uptime)}</div><div className="stat-label">Uptime</div></div>
        <div className="stat-item"><div className="stat-value">245</div><div className="stat-label">Commands</div></div>
        <div className="stat-item">
          <div className="stat-value" style={{ color: "var(--accent)", fontSize: 14 }}>Repo URL</div>
          <div className="stat-label">Deploy Mode</div>
        </div>
        <div className="stat-item">
          <div className="stat-value" style={{ color: "var(--accent)" }}>24/7</div>
          <div className="stat-label">Uptime</div>
        </div>
      </div>
      <div style={{ marginTop: 16, fontSize: 12, color: "var(--text-light)", textAlign: "center" }}>
        Developed by <strong style={{ color: "var(--accent)" }}>{OWNER_NAME}</strong>
      </div>
    </div>
  );
}

// ── Deploy Panel (Real — Repo URL based) ─────────────────────────────────────
interface RepoInfo { fullName: string; htmlUrl: string; description: string | null; stars: number; defaultBranch: string; isPublic: boolean; }

function DeployPanel({ showToast, socket }: { showToast: (msg: string, type?: string) => void; socket: Socket | null; }) {
  const [category, setCategory] = useState<"select" | "github" | "telegram">("select");

  // Railway template flow (the backend is authoritative for the active repo)
  const DEFAULT_REPO = "https://github.com/CYBER-SHAKIL/Latest_update_V3_model.git";
  const [repoUrl, setRepoUrl] = useState(DEFAULT_REPO);
  const [repoInfo, setRepoInfo] = useState<RepoInfo | null>(null);
  const [validating, setValidating] = useState(false);
  const [botName, setBotName] = useState("");
  const [prefix, setPrefix] = useState("!");
  const [ownerName, setOwnerName] = useState("");
  const [adminUid, setAdminUid] = useState("");
  const [appstate, setAppstate] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [promoVerified, setPromoVerified] = useState(false);

  // Telegram form
  const [tgBotName, setTgBotName] = useState("");
  const [tgToken, setTgToken] = useState("");

  // Deploy state (shared)
  const [deployState, setDeployState] = useState<"idle" | "deploying" | "done" | "error">("idle");
  const [deployLogs, setDeployLogs] = useState<DeployLog[]>([]);
  const [railwayUrl, setRailwayUrl] = useState("");
  const [currentDeployId, setCurrentDeployId] = useState<number | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [deployLogs]);

  useEffect(() => {
    if (!socket) return;
    const handler = (data: DeployLog) => {
      if (currentDeployId !== null && data.deploymentId !== currentDeployId) return;
      if (data.message.startsWith("__DEPLOY_URL__:")) {
        setRailwayUrl(data.message.replace("__DEPLOY_URL__:", ""));
        setDeployState("done");
        return;
      }
      if (data.message === "__DEPLOY_DONE__") {
        setDeployState("done");
        return;
      }
      if (data.message.startsWith("__DEPLOY_FAILED__:")) {
        setDeployState("error");
        return;
      }
      setDeployLogs((p) => [...p, data]);
    };
    socket.on("deploy:log", handler);
    return () => { socket.off("deploy:log", handler); };
  }, [socket, currentDeployId]);

  useEffect(() => {
    void apiFetch("/settings").then((result: { defaultRepoUrl?: string }) => {
      if (result.defaultRepoUrl) setRepoUrl(result.defaultRepoUrl);
    }).catch(() => undefined);
  }, []);

  const validateRepo = async () => {
    if (!repoUrl.trim()) return;
    setValidating(true);
    setRepoInfo(null);
    try {
      const result = await apiFetch("/github/validate-repo", {
        method: "POST",
        body: JSON.stringify({ repoUrl }),
      });
      if (!result.valid) throw new Error(result.error || "Invalid repo");
      setRepoInfo(result as RepoInfo);
      showToast(`✅ Repo found: ${result.fullName}`, "success");
    } catch (e: unknown) {
      showToast((e as Error).message, "error");
    } finally {
      setValidating(false);
    }
  };

  const deployGithub = async () => {
    if (!botName.trim()) { showToast("❌ Bot name দিতে হবে।", "error"); return; }
    if (!adminUid.trim()) { showToast("❌ Admin UID দিতে হবে।", "error"); return; }
    if (!appstate.trim()) { showToast("❌ Appstate দিতে হবে।", "error"); return; }
    if (!promoCode.trim() || !promoVerified) { showToast("❌ Valid promo code verify করতে হবে।", "error"); return; }
    setDeployState("deploying");
    setDeployLogs([]);
    setRailwayUrl("");
    try {
      const result = await apiFetch("/deploy/repo", {
        method: "POST",
        body: JSON.stringify({ botName, prefix, ownerName, adminUid, appstate, promoCode }),
      });
      setCurrentDeployId(result.deploymentId);
    } catch (e: unknown) {
      showToast((e as Error).message, "error");
      setDeployState("error");
    }
  };

  const verifyDeployPromo = async () => {
    if (!promoCode.trim()) { showToast("❌ Promo code দিতে হবে।", "error"); return; }
    try {
      const result = await apiFetch("/promos/verify", { method: "POST", body: JSON.stringify({ code: promoCode }) });
      setPromoVerified(Boolean(result.valid));
      showToast(result.valid ? "✅ Promo code verified." : `❌ ${result.error || "Invalid promo code."}`, result.valid ? "success" : "error");
    } catch (error: unknown) {
      setPromoVerified(false);
      showToast(`❌ ${(error as Error).message}`, "error");
    }
  };

  const deployTelegram = async () => {
    if (!tgBotName.trim()) { showToast("❌ Bot name দিতে হবে।", "error"); return; }
    if (!tgToken.trim()) { showToast("❌ Telegram token দিতে হবে।", "error"); return; }
    if (!promoCode.trim() || !promoVerified) { showToast("❌ Valid promo code verify করতে হবে।", "error"); return; }
    setDeployState("deploying");
    setDeployLogs([]);
    try {
      const result = await apiFetch("/deploy/telegram", {
        method: "POST",
        body: JSON.stringify({ botName: tgBotName, telegramToken: tgToken, promoCode }),
      });
      setCurrentDeployId(result.deploymentId);
    } catch (e: unknown) {
      showToast((e as Error).message, "error");
      setDeployState("error");
    }
  };

  const reset = () => { setDeployState("idle"); setDeployLogs([]); setRailwayUrl(""); setCurrentDeployId(null); };

  if (category === "select") {
    return (
      <div>
        <div className="inner-box">
          <div className="deploy-header">
            <div className="deploy-icon-wrap">🚀</div>
            <div>
              <div className="deploy-title">Deploy Your Bot</div>
              <div className="deploy-sub">Choose your platform to get started</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
            <button onClick={() => setCategory("github")} style={{
              flex: 1, padding: "20px 12px", border: "none", borderRadius: 16, cursor: "pointer",
              background: "var(--card-bg)", boxShadow: "8px 8px 18px var(--shadow-dark), -8px -8px 18px var(--shadow-light)",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 10,
              transition: "transform 0.2s", color: "var(--text)",
            }}>
              <div style={{ width: 48, height: 48, borderRadius: 14, background: "#1a1a2e", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <svg viewBox="0 0 24 24" fill="white" width="26" height="26"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" /></svg>
              </div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>GitHub</div>
               <div style={{ fontSize: 11, color: "var(--text-light)", textAlign: "center" }}>Connect GitHub → Deploy Messenger Bot to Railway</div>
              <span style={{ fontSize: 10, background: "rgba(91,127,255,0.15)", color: "var(--accent)", padding: "3px 10px", borderRadius: 20, fontWeight: 700 }}>MESSENGER BOT</span>
            </button>
            <button onClick={() => setCategory("telegram")} style={{
              flex: 1, padding: "20px 12px", border: "none", borderRadius: 16, cursor: "pointer",
              background: "var(--card-bg)", boxShadow: "8px 8px 18px var(--shadow-dark), -8px -8px 18px var(--shadow-light)",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 10,
              transition: "transform 0.2s", color: "var(--text)",
            }}>
              <div style={{ width: 48, height: 48, borderRadius: 14, background: "linear-gradient(135deg,#2aabee,#229ED9)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <svg viewBox="0 0 24 24" fill="white" width="26" height="26"><path d="M11.944 0A12 12 0 1 0 24 12 12 12 0 0 0 11.944 0zm5.977 7.586-2.023 9.533c-.148.658-.537.818-1.088.508l-3-2.21-1.448 1.394c-.16.16-.295.295-.605.295l.214-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12L7.27 14.46l-2.95-.923c-.642-.2-.654-.642.134-.95l11.533-4.448c.535-.194 1.003.13.934.447z" /></svg>
              </div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Telegram</div>
              <div style={{ fontSize: 11, color: "var(--text-light)", textAlign: "center" }}>Host your Telegram Bot — 24/7 uptime</div>
              <span style={{ fontSize: 10, background: "rgba(42,171,238,0.15)", color: "#2aabee", padding: "3px 10px", borderRadius: 20, fontWeight: 700 }}>TELEGRAM BOT</span>
            </button>
          </div>
        </div>
        <div className="inner-box" style={{ marginBottom: 0 }}>
          <div style={{ fontSize: 12, color: "var(--text-light)", textAlign: "center", lineHeight: 1.8 }}>
            <div style={{ marginBottom: 8, fontWeight: 700, color: "var(--text)" }}>🔗 Source Repo</div>
             <a href={repoUrl || DEFAULT_REPO} target="_blank" rel="noreferrer" style={{ color: "var(--accent)", fontWeight: 700, textDecoration: "none", fontSize: 13 }}>
               {repoUrl || DEFAULT_REPO}
            </a>
            <div style={{ marginTop: 8 }}>Default template → bot config করো → Railway-এ real deploy করো</div>
          </div>
        </div>
      </div>
    );
  }

  if (category === "telegram") {
    return (
      <div>
        <button onClick={() => { setCategory("select"); reset(); }} className="log-clear-btn" style={{ marginBottom: 14, display: "flex", alignItems: "center", gap: 6, fontSize: 13, padding: "8px 14px", borderRadius: 10, background: "var(--card-bg)", border: "none", cursor: "pointer", boxShadow: "4px 4px 10px var(--shadow-dark), -4px -4px 10px var(--shadow-light)", color: "var(--text)", fontWeight: 600 }}>
          ← Back
        </button>

        <div className="inner-box">
          <div className="deploy-header">
            <div className="deploy-icon-wrap" style={{ background: "linear-gradient(135deg,#2aabee,#229ED9)" }}>
              <svg viewBox="0 0 24 24" fill="white" width="22" height="22"><path d="M11.944 0A12 12 0 1 0 24 12 12 12 0 0 0 11.944 0zm5.977 7.586-2.023 9.533c-.148.658-.537.818-1.088.508l-3-2.21-1.448 1.394c-.16.16-.295.295-.605.295l.214-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12L7.27 14.46l-2.95-.923c-.642-.2-.654-.642.134-.95l11.533-4.448c.535-.194 1.003.13.934.447z" /></svg>
            </div>
            <div>
              <div className="deploy-title">Telegram Bot Hosting</div>
              <div className="deploy-sub">24/7 uptime · auto-reconnect</div>
            </div>
          </div>

          <div style={{ margin: "12px 0", padding: "10px 14px", background: "rgba(42,171,238,0.08)", borderRadius: 12, fontSize: 12, color: "var(--text-light)", lineHeight: 1.7 }}>
            📱 <strong>BotFather</strong> থেকে bot তৈরি করো → token copy করো → এখানে paste করো
          </div>

          <div className="input-group"><label>Bot Name</label><input type="text" placeholder="MyTelegramBot" value={tgBotName} onChange={(e) => setTgBotName(e.target.value)} disabled={deployState !== "idle"} /></div>
          <div className="input-group"><label>Telegram Bot Token</label><input type="text" placeholder="1234567890:ABCDefGhIJKlmNoPQRsTUVwxyZ" value={tgToken} onChange={(e) => setTgToken(e.target.value)} disabled={deployState !== "idle"} /></div>
           <div className="input-group">
             <label>Promo Code</label>
             <div className="promo-row">
               <input type="text" placeholder="Your code...." value={promoCode} onChange={(e) => { setPromoCode(e.target.value); setPromoVerified(false); }} disabled={deployState !== "idle"} />
               <button className="verify-btn" onClick={verifyDeployPromo} disabled={deployState !== "idle"}>Verify</button>
             </div>
           </div>

          {deployState === "idle" && (
            <button className="btn-submit" onClick={deployTelegram}>
              <svg viewBox="0 0 24 24" fill="white" width="16" height="16" style={{ marginRight: 4 }}><path d="M11.944 0A12 12 0 1 0 24 12 12 12 0 0 0 11.944 0zm5.977 7.586-2.023 9.533c-.148.658-.537.818-1.088.508l-3-2.21-1.448 1.394c-.16.16-.295.295-.605.295l.214-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12L7.27 14.46l-2.95-.923c-.642-.2-.654-.642.134-.95l11.533-4.448c.535-.194 1.003.13.934.447z" /></svg>
              <span>Deploy Telegram Bot</span>
            </button>
          )}
          {deployState === "deploying" && (
            <button className="btn-submit loading" disabled><span className="spinner" /><span>Setting up...</span></button>
          )}
          {(deployState === "done" || deployState === "error") && (
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn-submit success" style={{ flex: 2 }} disabled>✅ <span>{deployState === "done" ? "Bot Live!" : "Error"}</span></button>
              <button className="btn-submit" onClick={reset} style={{ flex: 1, background: "var(--card-bg)", color: "var(--text)", boxShadow: "5px 5px 12px var(--shadow-dark),-5px -5px 12px var(--shadow-light)" }}>New</button>
            </div>
          )}
        </div>

        {deployLogs.length > 0 && (
          <div className="inner-box railway-terminal">
            <div className="console-dots"><span className="dot-red" /><span className="dot-orange" /><span className="dot-green" /></div>
            <div className="console-header">
              <h3><span>🖥</span> Deployment Logs {deployState === "deploying" && <span className="live-badge">● LIVE</span>}</h3>
              {deployState === "done" && <span style={{ fontSize: 11, color: "var(--success)", fontWeight: 700 }}>COMPLETED ✓</span>}
            </div>
            <div ref={logRef} className="log-container railway-log">
              {deployLogs.map((l, i) => (
                <div key={i} className="railway-line">
                  <span className="railway-ts">{l.ts}</span>
                  <span className={l.level === "err" ? "log-err" : l.level === "success" ? "railway-success" : l.level === "warn" ? "log-warn" : "log-msg"}>{l.message}</span>
                </div>
              ))}
              {deployState === "deploying" && <div className="railway-line"><span className="log-info log-cursor">█</span></div>}
            </div>
          </div>
        )}
      </div>
    );
  }

  // GitHub Deploy — Repo URL flow (no PAT token needed)
  return (
    <div>
      <button onClick={() => { setCategory("select"); reset(); }} className="log-clear-btn" style={{ marginBottom: 14, display: "flex", alignItems: "center", gap: 6, fontSize: 13, padding: "8px 14px", borderRadius: 10, background: "var(--card-bg)", border: "none", cursor: "pointer", boxShadow: "4px 4px 10px var(--shadow-dark), -4px -4px 10px var(--shadow-light)", color: "var(--text)", fontWeight: 600 }}>
        ← Back
      </button>

      {/* Repo URL Card */}
      {deployState === "idle" && (
        <>
          <div className="inner-box">
            <div className="deploy-header">
              <div className="deploy-icon-wrap" style={{ background: "#1a1a2e" }}>
                <svg viewBox="0 0 24 24" fill="white" width="22" height="22"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" /></svg>
              </div>
              <div>
                <div className="deploy-title">GitHub Repo URL</div>
                <div className="deploy-sub">Paste your repo URL — no token needed for public repos</div>
              </div>
            </div>

            <div className="info-banner">
              <span>💡</span>
              <span>তোমার GitHub repo URL দাও। Public repo হতে হবে। নিজের fork বা যেকোনো public bot repo চলবে।</span>
            </div>

            <div className="input-group" style={{ marginTop: 12 }}>
              <label>GitHub Repo URL</label>
              <div className="promo-row">
                <input
                  type="text"
                   placeholder="https://github.com/CYBER-SHAKIL/Latest_update_V3_model.git"
                  value={repoUrl}
                   onChange={(e) => { setRepoUrl(e.target.value); setRepoInfo(null); }}
                   readOnly
                  onKeyDown={(e) => e.key === "Enter" && validateRepo()}
                />
                <button className="verify-btn" onClick={validateRepo} disabled={validating || !repoUrl.trim()}>
                  {validating ? "..." : "Check"}
                </button>
              </div>
            </div>

            {repoInfo && (
              <div style={{ padding: "10px 14px", background: "rgba(39,174,96,0.08)", borderRadius: 12, marginTop: 4, fontSize: 12 }}>
                <div style={{ color: "var(--success)", fontWeight: 700, marginBottom: 4 }}>✅ Repo verified!</div>
                <div style={{ color: "var(--text)", fontWeight: 600 }}>{repoInfo.fullName}</div>
                {repoInfo.description && <div style={{ color: "var(--text-light)", marginTop: 2 }}>{repoInfo.description}</div>}
                <div style={{ color: "var(--text-light)", marginTop: 4 }}>
                  Branch: <strong>{repoInfo.defaultBranch}</strong> · Stars: ⭐{repoInfo.stars} · {repoInfo.isPublic ? "🔓 Public" : "🔒 Private"}
                </div>
              </div>
            )}
          </div>

          {/* Bot Config Form */}
          <div className="inner-box">
            <div className="deploy-header">
              <div className="deploy-icon-wrap">⚙️</div>
              <div>
                <div className="deploy-title">Bot Configuration</div>
                <div className="deploy-sub">Auto-reconnect · Session guard · 24/7 uptime</div>
              </div>
            </div>

            <div className="input-group"><label>Bot Name</label><input type="text" placeholder={BOT_DISPLAY} value={botName} onChange={(e) => setBotName(e.target.value)} /></div>
            <div className="input-group"><label>Prefix</label><input type="text" placeholder="!" value={prefix} onChange={(e) => setPrefix(e.target.value)} /></div>
            <div className="input-group"><label>Owner Name</label><input type="text" placeholder="Your Name" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} /></div>
            <div className="input-group"><label>Admin UID (Facebook ID)</label><input type="text" placeholder="1000xxxxxx" value={adminUid} onChange={(e) => setAdminUid(e.target.value)} /></div>
            <div className="input-group">
              <label>appstate.json</label>
              <textarea placeholder='Paste your appstate.json here...&#10;&#10;এটা Facebook login session। c3c-fbstate extension দিয়ে নাও।' value={appstate} onChange={(e) => setAppstate(e.target.value)} />
            </div>

            <div className="feature-chips">
              <span className="chip">🔄 Auto-Reconnect</span>
              <span className="chip">🛡️ Session Guard</span>
              <span className="chip">⏰ 24/7 Active</span>
            </div>

            <div className="input-group">
              <label>Promo Code</label>
              <div className="promo-row">
                <input type="text" placeholder="Your code...." value={promoCode} onChange={(e) => { setPromoCode(e.target.value); setPromoVerified(false); }} />
                <button className="verify-btn" onClick={verifyDeployPromo}>Verify</button>
              </div>
            </div>

            <button className="btn-submit" onClick={deployGithub}>
              🚀 <span>Configure & Deploy</span>
            </button>
          </div>
        </>
      )}

      {/* Realtime Deploy Logs */}
      {(deployState === "deploying" || deployState === "done" || deployState === "error") && (
        <>
          {deployState === "deploying" && (
            <div className="inner-box" style={{ marginBottom: 14 }}>
              <button className="btn-submit loading" disabled><span className="spinner" /><span>Validating & Configuring...</span></button>
            </div>
          )}

          <div className="inner-box railway-terminal">
            <div className="console-dots"><span className="dot-red" /><span className="dot-orange" /><span className="dot-green" /></div>
            <div className="console-header">
              <h3>🖥 Deployment Logs {deployState === "deploying" && <span className="live-badge">● LIVE</span>}</h3>
              {deployState !== "deploying" && <span style={{ fontSize: 11, color: deployState === "done" ? "var(--success)" : "var(--danger)", fontWeight: 700 }}>{deployState === "done" ? "COMPLETED ✓" : "FAILED ✗"}</span>}
            </div>

            <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
              {["VALIDATE", "CONFIG", "DEPLOY"].map((p, i) => {
                const doneSteps = deployLogs.filter(l => l.message.includes("[BUILD]") || l.message.includes("[DEPLOY]") || l.message.includes("[RUN]")).length;
                const isDone = deployState === "done" || doneSteps > (i === 0 ? 2 : i === 1 ? 5 : 8);
                const isActive = !isDone && deployState === "deploying" && doneSteps >= (i === 0 ? 0 : i === 1 ? 3 : 6);
                return (
                  <div key={p} className={`railway-phase ${isActive ? "active" : isDone ? "done" : ""}`}>
                    <span>{i === 0 ? "🔍" : i === 1 ? "📦" : "▶"}</span> {p}
                  </div>
                );
              })}
            </div>

            <div ref={logRef} className="log-container railway-log">
              {deployLogs.map((l, i) => (
                <div key={i} className="railway-line">
                  <span className="railway-ts">{l.ts}</span>
                  <span className={l.level === "err" ? "log-err" : l.level === "success" ? "railway-success" : l.level === "warn" ? "log-warn" : l.message.startsWith("$") ? "railway-cmd" : "railway-txt"}>{l.message}</span>
                </div>
              ))}
              {deployState === "deploying" && <div className="railway-line"><span className="log-info log-cursor">█</span></div>}
            </div>

             {deployState === "done" && railwayUrl && (
              <div className="deploy-success-banner">
                 🟢 Railway service live:
                 <a href={railwayUrl} target="_blank" rel="noreferrer" style={{ display: "block", marginTop: 10, padding: "12px 16px", background: "rgba(39,174,96,0.2)", borderRadius: 10, color: "var(--success)", fontWeight: 700, textDecoration: "none", fontSize: 13, textAlign: "center", border: "1px solid rgba(39,174,96,0.3)" }}>
                   🚀 Open Railway service →
                </a>
                <div style={{ marginTop: 10, padding: "10px 14px", background: "rgba(91,127,255,0.08)", borderRadius: 10, fontSize: 11, color: "var(--text-light)", lineHeight: 1.8 }}>
                   <strong style={{ color: "var(--text)" }}>📋 Railway variables securely configured:</strong><br />
                  <code style={{ color: "var(--accent)" }}>APPSTATE</code> = তোমার appstate.json এর value<br />
                  <code style={{ color: "var(--accent)" }}>BOT_NAME</code> = {botName || "তোমার bot name"}<br />
                  <code style={{ color: "var(--accent)" }}>PREFIX</code> = {prefix}
                </div>
              </div>
            )}
            {deployState === "error" && (
              <div style={{ padding: "10px 14px", background: "rgba(231,76,60,0.08)", borderRadius: 10, marginTop: 10, fontSize: 12, color: "var(--danger)" }}>
                 ❌ Railway deployment failed. Admin-এর configured public template বা credentials check করো।
              </div>
            )}
          </div>

          {deployState !== "deploying" && (
            <button className="btn-submit" onClick={reset} style={{ background: "var(--card-bg)", color: "var(--text)", boxShadow: "5px 5px 12px var(--shadow-dark),-5px -5px 12px var(--shadow-light)", marginTop: 0 }}>
              + Deploy Another Bot
            </button>
          )}
        </>
      )}
    </div>
  );
}

// ── Shared BotCard component ─────────────────────────────────────────────────
function BotCard({
  bot, isAdmin, onAction, onDelete,
}: {
  bot: BotItem & { sessionId?: string };
  isAdmin: boolean;
  onAction: (id: number, act: "start" | "stop" | "restart", name: string) => void;
  onDelete: (id: number, name: string) => void;
}) {
  const [confirmDel, setConfirmDel] = useState(false);
  const busy = bot.status === "restarting" || bot.status === "deploying";
  const statusColor = bot.status === "online" ? "var(--success)" : busy ? "#f39c12" : "var(--danger)";
  const statusText = bot.status === "online" ? "● Online" : bot.status === "restarting" ? "↺ Restarting..." : bot.status === "deploying" ? "⚙ Deploying..." : "● Offline";
  const isOwn = bot.sessionId === SESSION_ID;

  return (
    <div className="bot-card-vertical" style={isAdmin && !isOwn ? { borderLeft: "3px solid rgba(91,127,255,0.3)" } : {}}>
      <div className="bot-card-top">
        <div className="bot-card-indicator" style={{ background: statusColor, boxShadow: `0 0 8px ${statusColor}` }} />
        <div className="bot-card-info" style={{ flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div className="bot-card-name">{bot.botName}</div>
            {isAdmin && isOwn && <span style={{ fontSize: 9, background: "rgba(255,215,0,0.2)", color: "#f1c40f", padding: "2px 7px", borderRadius: 20, fontWeight: 800, flexShrink: 0 }}>👑 MINE</span>}
            {isAdmin && !isOwn && <span style={{ fontSize: 9, background: "rgba(91,127,255,0.15)", color: "var(--accent)", padding: "2px 7px", borderRadius: 20, fontWeight: 800, flexShrink: 0 }}>USER</span>}
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 2, flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ fontSize: 10, background: bot.botType === "telegram" ? "rgba(42,171,238,0.15)" : "rgba(91,127,255,0.15)", color: bot.botType === "telegram" ? "#2aabee" : "var(--accent)", padding: "2px 8px", borderRadius: 20, fontWeight: 700 }}>
              {bot.botType === "telegram" ? "📱 Telegram" : "💬 Messenger"}
            </span>
            {bot.prefix && <span style={{ fontSize: 10, color: "var(--text-light)" }}>prefix: {bot.prefix}</span>}
            {isAdmin && bot.sessionId && !isOwn && (
              <span style={{ fontSize: 9, color: "var(--text-light)", fontFamily: "monospace" }}>
                user: {bot.sessionId.slice(0, 8)}…
              </span>
            )}
          </div>
          <span className="bot-card-status" style={{ color: statusColor }}>{statusText}</span>
        </div>
      </div>

      {(bot.railwayUrl || bot.forkedRepoUrl) && (
        <div style={{ fontSize: 11, color: "var(--text-light)", display: "flex", gap: 10 }}>
          {bot.railwayUrl && <a href={bot.railwayUrl} target="_blank" rel="noreferrer" style={{ color: "var(--success)", fontWeight: 700, textDecoration: "none" }}>🚀 Railway Service →</a>}
          {bot.forkedRepoUrl && <a href={bot.forkedRepoUrl} target="_blank" rel="noreferrer" style={{ color: "var(--accent)", textDecoration: "none" }}>📁 View Repo</a>}
        </div>
      )}

      <div className="bot-card-actions">
        <button className="bot-action-btn start" onClick={() => onAction(bot.id, "start", bot.botName)}
          disabled={bot.status === "online" || busy}>
          <i className="fas fa-play" /><span>Start</span>
        </button>
        <button className="bot-action-btn stop" onClick={() => onAction(bot.id, "stop", bot.botName)}
          disabled={bot.status === "offline" || busy}>
          <i className="fas fa-stop" /><span>Off</span>
        </button>
        <button className="bot-action-btn restart" onClick={() => onAction(bot.id, "restart", bot.botName)}
          disabled={busy}>
          <i className="fas fa-rotate-right" /><span>Restart</span>
        </button>
        {!confirmDel ? (
          <button className="bot-action-btn delete" onClick={() => setConfirmDel(true)} disabled={busy}>
            <i className="fas fa-trash" /><span>Delete</span>
          </button>
        ) : (
          <button className="bot-action-btn delete" style={{ background: "rgba(231,76,60,0.25)", flex: 1.5 }}
            onClick={() => { setConfirmDel(false); onDelete(bot.id, bot.botName); }}>
            <i className="fas fa-exclamation-triangle" /><span>Confirm?</span>
          </button>
        )}
      </div>
      {confirmDel && (
        <div style={{ fontSize: 11, color: "var(--danger)", textAlign: "center", marginTop: -6 }}>
          ⚠️ চিরতরে মুছে যাবে — আর ফিরবে না! <button onClick={() => setConfirmDel(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-light)", fontSize: 11, textDecoration: "underline" }}>Cancel</button>
        </div>
      )}
    </div>
  );
}

// ── My Bots Panel (Real — with Owner admin mode) ──────────────────────────────
function MyBotsPanel({ showToast, socket }: { showToast: (msg: string, type?: string) => void; socket: Socket | null; }) {
  const [bots, setBots] = useState<(BotItem & { sessionId?: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(() => !!localStorage.getItem("shakil_admin_token"));
  const [adminSecret, setAdminSecret] = useState("");
  const [adminLogging, setAdminLogging] = useState(false);
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [adminStats, setAdminStats] = useState<{ total: number; online: number; offline: number; uniqueUsers: number } | null>(null);
  const [publicStats, setPublicStats] = useState<{ total: number; online: number; offline: number } | null>(null);
  const [defaultRepo, setDefaultRepo] = useState("");
  const [repoDraft, setRepoDraft] = useState("");
  const [promos, setPromos] = useState<PromoItem[]>([]);
  const [newPromoCode, setNewPromoCode] = useState("");
  const [newPromoMaxUses, setNewPromoMaxUses] = useState("25");
  const [newPromoPerUser, setNewPromoPerUser] = useState("1");
  const [configSaving, setConfigSaving] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [bulkWorking, setBulkWorking] = useState(false);

  const loadBots = useCallback(async () => {
    setLoading(true);
    try {
      if (isAdmin) {
        const [data, stats] = await Promise.all([
          adminFetch("/admin/bots"),
          adminFetch("/admin/stats"),
        ]);
        setBots(data);
        setAdminStats(stats);
      } else {
        const [data, stats] = await Promise.all([apiFetch("/bots"), apiFetch("/bots/stats")]);
        setBots(data);
        setPublicStats(stats);
      }
    } catch (e: unknown) {
      // If admin token is expired/invalid, fall back
      if (isAdmin) {
        localStorage.removeItem("shakil_admin_token");
        setIsAdmin(false);
        showToast("Admin session expired. Login again.", "warn");
      }
    } finally {
      setLoading(false);
    }
  }, [isAdmin, showToast]);

  useEffect(() => { loadBots(); }, [loadBots]);

  useEffect(() => {
    if (!isAdmin) return;
    void Promise.all([adminFetch("/admin/settings"), adminFetch("/admin/promos")]).then(([settings, promoList]) => {
      setDefaultRepo(settings.defaultRepoUrl || "");
      setRepoDraft(settings.defaultRepoUrl || "");
      setPromos(promoList);
    }).catch(() => undefined);
  }, [isAdmin]);

  useEffect(() => {
    if (!socket) return;
    const handler = (data: { botId: number; status: string }) => {
      setBots((p) => p.map((b) => b.id === data.botId ? { ...b, status: data.status } : b));
    };
    const delHandler = (data: { botId: number; status: string }) => {
      if (data.status === "deleted") setBots((p) => p.filter((b) => b.id !== data.botId));
    };
    socket.on("bot:status", handler);
    socket.on("bot:status", delHandler);
    return () => { socket.off("bot:status", handler); socket.off("bot:status", delHandler); };
  }, [socket]);

  const loginAdmin = async () => {
    if (!adminSecret.trim()) return;
    setAdminLogging(true);
    try {
      const result = await fetch(`${API}/admin/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: adminSecret }),
      });
      const data = await result.json() as { token?: string; error?: string };
      if (!result.ok || !data.token) throw new Error(data.error || "Invalid secret");
      localStorage.setItem("shakil_admin_token", data.token);
      setIsAdmin(true);
      setShowAdminLogin(false);
      setAdminSecret("");
      showToast("👑 Owner mode activated — all bots visible!", "success");
    } catch (e: unknown) {
      showToast((e as Error).message, "error");
    } finally {
      setAdminLogging(false);
    }
  };

  const logoutAdmin = () => {
    localStorage.removeItem("shakil_admin_token");
    setIsAdmin(false);
    setAdminStats(null);
    setPublicStats(null);
    setDefaultRepo("");
    setRepoDraft("");
    setPromos([]);
    showToast("Owner mode deactivated.", "warn");
  };

  const saveDefaultRepo = async () => {
    setConfigSaving(true);
    try {
      const result = await adminFetch("/admin/settings", { method: "PATCH", body: JSON.stringify({ defaultRepoUrl: repoDraft }) });
      setDefaultRepo(result.defaultRepoUrl);
      setRepoDraft(result.defaultRepoUrl);
      showToast("✅ Default repository updated for future deployments.", "success");
    } catch (error: unknown) {
      showToast(`❌ ${(error as Error).message}`, "error");
    } finally {
      setConfigSaving(false);
    }
  };

  const createPromo = async () => {
    if (!newPromoCode.trim()) return;
    setConfigSaving(true);
    try {
      const promo = await adminFetch("/admin/promos", {
        method: "POST",
        body: JSON.stringify({ code: newPromoCode, maxUses: Number(newPromoMaxUses), maxUsesPerUser: Number(newPromoPerUser) }),
      });
      setPromos((previous) => [...previous, promo]);
      setNewPromoCode("");
      showToast("✅ Promo code created.", "success");
    } catch (error: unknown) {
      showToast(`❌ ${(error as Error).message}`, "error");
    } finally {
      setConfigSaving(false);
    }
  };

  const togglePromo = async (promo: PromoItem) => {
    try {
      const updated = await adminFetch(`/admin/promos/${promo.id}`, {
        method: "PATCH",
        body: JSON.stringify({ disabled: !promo.disabled }),
      });
      setPromos((previous) => previous.map((item) => item.id === promo.id ? updated : item));
    } catch (error: unknown) {
      showToast(`❌ ${(error as Error).message}`, "error");
    }
  };

  const botAction = useCallback(async (id: number, act: "start" | "stop" | "restart", name: string) => {
    try {
      if (isAdmin) {
        await adminFetch(`/admin/bots/${id}/action`, { method: "POST", body: JSON.stringify({ action: act }) });
      } else {
        await apiFetch(`/bots/${id}/action`, { method: "POST", body: JSON.stringify({ action: act }) });
      }
      setBots((p) => p.map((b) => b.id === id ? { ...b, status: act === "stop" ? "offline" : "restarting" } : b));
      showToast(act === "stop" ? `⏹ ${name} stopped` : act === "start" ? `▶ Starting ${name}...` : `🔄 Restarting ${name}...`, act === "stop" ? "warn" : "");
    } catch (e: unknown) { showToast((e as Error).message, "error"); }
  }, [isAdmin, showToast]);

  const deleteBot = useCallback(async (id: number, name: string) => {
    try {
      if (isAdmin) {
        await adminFetch(`/admin/bots/${id}`, { method: "DELETE" });
      } else {
        await apiFetch(`/bots/${id}`, { method: "DELETE" });
      }
      setBots((p) => p.filter((b) => b.id !== id));
      if (adminStats) setAdminStats((s) => s ? { ...s, total: s.total - 1 } : s);
      showToast(`🗑️ "${name}" permanently deleted.`, "warn");
    } catch (e: unknown) { showToast((e as Error).message, "error"); }
  }, [isAdmin, showToast, adminStats]);

  const bulkAction = async (act: "start" | "stop") => {
    setBulkWorking(true);
    const targets = act === "stop"
      ? bots.filter(b => b.status === "online")
      : bots.filter(b => b.status === "offline");
    for (const b of targets) {
      try {
        if (isAdmin) await adminFetch(`/admin/bots/${b.id}/action`, { method: "POST", body: JSON.stringify({ action: act }) });
        else await apiFetch(`/bots/${b.id}/action`, { method: "POST", body: JSON.stringify({ action: act }) });
      } catch { /* skip failures */ }
    }
    showToast(act === "stop" ? "⏹ All bots stopped." : "▶ Starting all bots...", act === "stop" ? "warn" : "");
    setTimeout(loadBots, 3000);
    setBulkWorking(false);
  };

  const deleteAll = async () => {
    setConfirmDeleteAll(false);
    setBulkWorking(true);
    const targets = isAdmin ? bots : bots.filter(b => b.sessionId === SESSION_ID || !b.sessionId);
    for (const b of targets) {
      try {
        if (isAdmin) await adminFetch(`/admin/bots/${b.id}`, { method: "DELETE" });
        else await apiFetch(`/bots/${b.id}`, { method: "DELETE" });
      } catch { /* skip */ }
    }
    setBots(isAdmin ? [] : (p) => p.filter(b => b.sessionId !== SESSION_ID && !!b.sessionId));
    showToast("🗑️ All bots permanently deleted.", "warn");
    setBulkWorking(false);
    if (isAdmin) setAdminStats((s) => s ? { ...s, total: 0, online: 0, offline: 0 } : s);
  };

  const myBots = bots;
  const online = isAdmin ? (adminStats?.online ?? 0) : (publicStats?.online ?? 0);
  const offline = isAdmin ? (adminStats?.offline ?? 0) : (publicStats?.offline ?? 0);
  const totalBots = isAdmin ? (adminStats?.total ?? myBots.length) : (publicStats?.total ?? myBots.length);

  return (
    <div>
      {/* Owner login / mode banner */}
      {!isAdmin && !showAdminLogin && (
        <button onClick={() => setShowAdminLogin(true)} style={{
          width: "100%", marginBottom: 14, padding: "11px 16px", border: "none", borderRadius: 14, cursor: "pointer",
          background: "var(--card-bg)", boxShadow: "5px 5px 12px var(--shadow-dark),-5px -5px 12px var(--shadow-light)",
          display: "flex", alignItems: "center", gap: 8, color: "var(--text-light)", fontSize: 12, fontWeight: 600,
        }}>
          <i className="fas fa-crown" style={{ color: "#f1c40f" }} /> Owner? Enter secret key to manage all bots
          <i className="fas fa-chevron-right" style={{ marginLeft: "auto", fontSize: 10 }} />
        </button>
      )}

      {!isAdmin && showAdminLogin && (
        <div className="inner-box" style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
            <i className="fas fa-crown" style={{ color: "#f1c40f" }} /> Owner Login
          </div>
          <div className="promo-row">
            <input type="password" placeholder="Secret owner key..." value={adminSecret}
              onChange={e => setAdminSecret(e.target.value)}
              onKeyDown={e => e.key === "Enter" && loginAdmin()} />
            <button className="verify-btn" onClick={loginAdmin} disabled={adminLogging || !adminSecret.trim()}>
              {adminLogging ? "..." : "Enter"}
            </button>
          </div>
          <button onClick={() => setShowAdminLogin(false)} style={{ marginTop: 8, fontSize: 11, color: "var(--text-light)", background: "none", border: "none", cursor: "pointer" }}>
            Cancel
          </button>
        </div>
      )}

      {isAdmin && (
        <div className="inner-box" style={{ marginBottom: 14, background: "rgba(241,196,15,0.06)", border: "1px solid rgba(241,196,15,0.2)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <i className="fas fa-crown" style={{ color: "#f1c40f", fontSize: 18 }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: 13, color: "#f1c40f" }}>👑 Owner Mode Active</div>
              <div style={{ fontSize: 11, color: "var(--text-light)" }}>সব user-এর সব bot দেখছো ও control করতে পারছো</div>
            </div>
            <button onClick={logoutAdmin} style={{ fontSize: 11, color: "var(--danger)", background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>Exit</button>
          </div>
          {adminStats && (
            <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
              {[
                { val: adminStats.total, label: "Total Bots", color: "var(--text)" },
                { val: adminStats.online, label: "Online", color: "var(--success)" },
                { val: adminStats.uniqueUsers, label: "Users", color: "var(--accent)" },
              ].map((s, i) => (
                <div key={i} style={{ flex: 1, background: "var(--card-bg)", borderRadius: 12, padding: "10px 8px", textAlign: "center", boxShadow: "4px 4px 8px var(--shadow-dark),-4px -4px 8px var(--shadow-light)" }}>
                  <div style={{ fontSize: 20, fontWeight: 800, color: s.color }}>{s.val}</div>
                  <div style={{ fontSize: 10, color: "var(--text-light)" }}>{s.label}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="inner-box" style={{ marginBottom: 14 }}>
          <div className="section-title"><i className="fas fa-sliders" /> Hosting Controls</div>
          <div className="input-group">
            <label>Default Railway GitHub Repository</label>
            <div className="promo-row">
              <input type="url" value={repoDraft} onChange={(e) => setRepoDraft(e.target.value)} />
              <button className="verify-btn" onClick={saveDefaultRepo} disabled={configSaving}>Save</button>
            </div>
          </div>
          <div style={{ fontSize: 11, color: "var(--text-light)", marginBottom: 10 }}>Future deployments use this repository. Existing Railway services remain unchanged.</div>
          <div className="input-group">
            <label>Create Promo Code</label>
            <div style={{ display: "grid", gridTemplateColumns: "1.3fr .8fr .8fr auto", gap: 6 }}>
              <input type="text" placeholder="CODE" value={newPromoCode} onChange={(e) => setNewPromoCode(e.target.value)} />
              <input type="number" min="1" placeholder="Total" value={newPromoMaxUses} onChange={(e) => setNewPromoMaxUses(e.target.value)} />
              <input type="number" min="1" placeholder="Per user" value={newPromoPerUser} onChange={(e) => setNewPromoPerUser(e.target.value)} />
              <button className="verify-btn" onClick={createPromo} disabled={configSaving}>Add</button>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {promos.map((promo) => (
              <div key={promo.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: "var(--text-light)" }}>
                <strong style={{ color: "var(--text)", flex: 1 }}>{promo.code}</strong>
                <span>{promo.usedCount}/{promo.maxUses} total · {promo.maxUsesPerUser}/user</span>
                <button className="verify-btn" onClick={() => togglePromo(promo)}>{promo.disabled ? "Enable" : "Disable"}</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Stats row */}
      <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
        {[
          { val: online, color: "var(--success)", label: "🟢 Online" },
          { val: offline, color: "var(--danger)", label: "🔴 Offline" },
          { val: totalBots, color: "var(--text)", label: "📦 Total" },
        ].map((s, i) => (
          <div key={i} className="inner-box" style={{ flex: 1, padding: 14, textAlign: "center", marginBottom: 0 }}>
            <div style={{ fontSize: 26, fontWeight: 800, color: s.color }}>{s.val}</div>
            <div style={{ fontSize: 11, color: "var(--text-light)", marginTop: 2 }}>{s.label}</div>
          </div>
        ))}
      </div>

      <div className="inner-box">
        <div className="section-title">
          <i className="fas fa-robot" />
          {isAdmin ? " All Deployed Bots (Owner View)" : " My Bots"}
        </div>
        {loading ? (
          <div style={{ textAlign: "center", color: "var(--text-light)", padding: "24px 0", fontSize: 13 }}>
            <i className="fas fa-spinner fa-spin" style={{ marginRight: 6 }} />Loading bots...
          </div>
        ) : myBots.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--text-light)", padding: "24px 0", fontSize: 14 }}>
            <i className="fas fa-inbox" style={{ fontSize: 30, marginBottom: 8, display: "block" }} />
            {isAdmin ? "No bots deployed yet on this platform." : "কোনো bot নেই। Deploy ট্যাবে গিয়ে deploy করো!"}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {myBots.map((bot) => (
              <BotCard key={bot.id} bot={bot} isAdmin={isAdmin} onAction={botAction} onDelete={deleteBot} />
            ))}
          </div>
        )}
      </div>

      {/* Bulk actions */}
      <div className="inner-box">
        <div className="section-title"><i className="fas fa-layer-group" /> Bulk Actions {isAdmin && <span style={{ fontSize: 10, color: "var(--accent)", fontWeight: 700 }}>(Owner — all bots)</span>}</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="bulk-btn bulk-start" onClick={() => bulkAction("start")} disabled={myBots.length === 0 || bulkWorking}>
            <i className="fas fa-play" /> Start All
          </button>
          <button className="bulk-btn bulk-stop" onClick={() => bulkAction("stop")} disabled={myBots.length === 0 || bulkWorking}>
            <i className="fas fa-stop" /> Stop All
          </button>
          <button className="bulk-btn bulk-restart" onClick={() => { bulkAction("stop").then(() => setTimeout(() => bulkAction("start"), 3000)); }} disabled={myBots.length === 0 || bulkWorking}>
            <i className="fas fa-rotate-right" /> Restart All
          </button>
        </div>
        <div style={{ marginTop: 10 }}>
          {!confirmDeleteAll ? (
            <button className="bulk-btn bulk-delete-all" onClick={() => setConfirmDeleteAll(true)} disabled={myBots.length === 0 || bulkWorking}>
              <i className="fas fa-trash" /> Delete All {isAdmin ? "(All Users)" : ""}
            </button>
          ) : (
            <div style={{ padding: "12px 14px", background: "rgba(231,76,60,0.08)", borderRadius: 12, border: "1px solid rgba(231,76,60,0.2)" }}>
              <div style={{ fontSize: 12, color: "var(--danger)", fontWeight: 700, marginBottom: 8 }}>
                ⚠️ {isAdmin ? "সব user-এর সব bot" : "তোমার সব bot"} চিরতরে delete হয়ে যাবে — আর ফিরবে না!
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="bulk-btn bulk-delete-all" style={{ flex: 1 }} onClick={deleteAll}>✓ Confirm Delete</button>
                <button className="bulk-btn" style={{ flex: 1, background: "var(--card-bg)", color: "var(--text-light)" }} onClick={() => setConfirmDeleteAll(false)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── App Root ──────────────────────────────────────────────────────────────────
export default function App() {
  const [activeTab, setActiveTab] = useState("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState({ msg: "", type: "", show: false });
  const [socket, setSocket] = useState<Socket | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const s = io({ path: "/api/socket.io", query: { sessionId: SESSION_ID }, transports: ["polling", "websocket"] });
    setSocket(s);
    return () => { s.disconnect(); };
  }, []);

  const showToast = useCallback((msg: string, type = "") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ msg, type, show: true });
    toastTimer.current = setTimeout(() => setToast((t) => ({ ...t, show: false })), 3200);
  }, []);

  const handleNavigate = (tab: string) => {
    if (tab === "admin" || tab === "adminpanel") { showToast("🔒 Admin access restricted.", "warn"); return; }
    setActiveTab(tab);
  };

  const tabs = [
    { id: "dashboard", icon: "fa-solid fa-house", label: "Home" },
    { id: "logs", icon: "fa-solid fa-terminal", label: "Logs" },
    { id: "profile", icon: "fa-solid fa-user", label: "Profile" },
    { id: "deploy", icon: "fa-solid fa-paper-plane", label: "Deploy" },
    { id: "mybots", icon: "fa-solid fa-robot", label: "My Bots" },
  ];

  return (
    <div className="app-root">
      <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css" />
      <Toast msg={toast.msg} type={toast.type} show={toast.show} />
      <button className="menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Menu">
        <i className="fas fa-bars" />
      </button>
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} activeTab={activeTab} onNavigate={handleNavigate} />

      <div className="container">
        <div className="header">
          <div className="logo-icon"><img src={LOGO} alt={BOT_NAME} /></div>
          <h1>{BOT_NAME}</h1>
          <div className="subtitle">🫠ꜱʜᴀᴋɪʟ ʙᴏᴛ ʜᴏꜱᴛɪɴɢ ᴄᴇɴᴛᴇʀ😏👉🥲👈</div>
          <div className="status-row">
            <div className="pulse-dot" />
            <div className="status-text">System Online ({VERSION})</div>
          </div>
        </div>

        <div className="nav">
          {tabs.map((tab) => (
            <button key={tab.id} className={`nav-btn ${activeTab === tab.id ? "active" : ""}`} onClick={() => handleNavigate(tab.id)}>
              <i className={tab.icon} /> {tab.label}
            </button>
          ))}
        </div>

        <div className="panel-wrapper" key={activeTab}>
          {activeTab === "dashboard" && <DashboardPanel showToast={showToast} socket={socket} />}
          {activeTab === "logs" && <LogsPanel socket={socket} />}
          {activeTab === "profile" && <ProfilePanel />}
          {activeTab === "deploy" && <DeployPanel showToast={showToast} socket={socket} />}
          {activeTab === "mybots" && <MyBotsPanel showToast={showToast} socket={socket} />}
        </div>

        <div style={{ textAlign: "center", marginTop: 24, fontSize: 11, color: "var(--text-light)" }}>
          Developed by <strong style={{ color: "var(--accent)" }}>{OWNER_NAME}</strong>
        </div>
      </div>
    </div>
  );
}
