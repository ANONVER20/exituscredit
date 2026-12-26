process.on("uncaughtException", (err) => console.error("ERROR NO CAPTURADO:", err));
process.on("unhandledRejection", (err) => console.error("PROMESA RECHAZADA:", err));

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const pino = require("pino");
const QRCode = require("qrcode");
let makeWASocket;
let useMultiFileAuthState;
let DisconnectReason;
let fetchLatestBaileysVersion;

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const AUTH_DIR = path.join(DATA_DIR, "auth");
const UPLOAD_DIR = path.join(DATA_DIR, "materiales");
const DB_FILE = path.join(DATA_DIR, "db.json");
for (const dir of [DATA_DIR, AUTH_DIR, UPLOAD_DIR]) fs.mkdirSync(dir, { recursive: true });

if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12) {
  console.error("CONFIGURACIÓN INCOMPLETA: define ADMIN_PASSWORD con al menos 12 caracteres en Railway.");
  process.exit(1);
}

const DEFAULT_DB = {
  config: {
    businessName: "Exitus Credit",
    botName: "Asistente de orientación",
    greeting: "¡Hola! 😊 Gracias por escribir. Soy el asistente automático de orientación. Te haré unas preguntas breves para que un asesor pueda orientarte.",
    closing: "¡Gracias por compartir tus respuestas! Un asesor podrá revisar tu información y orientarte sobre los siguientes pasos. Esta conversación no representa una aprobación ni una oferta de crédito.",
    officialUrl: "https://www.facebook.com/profile.php?id=61592830982495",
    uploadUrl: "https://www.facebook.com/profile.php?id=61592830982495",
    privacyText: "Al continuar, aceptas proporcionar estos datos básicos para que un asesor pueda contactarte. No envíes por este chat INE, CURP, RFC, estados de cuenta, contraseñas ni documentos sensibles. La documentación debe entregarse únicamente por el canal oficial que te indique la financiera.",
    questions: [
      { id: "nombre", label: "¿Me compartes tu nombre completo?", type: "text", required: true, active: true },
      { id: "municipio", label: "¿En qué municipio y estado vives?", type: "text", required: true, active: true },
      { id: "perfil", label: "¿Cuál de estas opciones describe tu situación?", type: "choice", options: ["Jubilado(a) IMSS", "Pensionado(a) IMSS", "Jubilado(a) ISSSTE", "Pensionado(a) ISSSTE", "Jubilado(a) PEMEX", "Pensionado(a) PEMEX", "Jubilado(a) CFE", "Pensionado(a) CFE", "Empleado(a) activo(a) IMSS", "Maestro(a) / empleado(a) SEP", "Otro"], required: true, active: true },
      { id: "situacion", label: "¿Actualmente estás activo(a), jubilado(a) o pensionado(a)?", type: "choice", options: ["Activo(a)", "Jubilado(a)", "Pensionado(a)", "Otro"], required: true, active: true },
      { id: "monto", label: "¿Qué cantidad aproximada te interesa solicitar? No es una oferta ni aprobación.", type: "choice", options: ["Menos de $10,000", "$10,000 a $30,000", "$30,001 a $60,000", "$60,001 a $100,000", "Más de $100,000", "Aún no lo sé"], required: true, active: true },
      { id: "telefono", label: "¿Este mismo número es tu mejor contacto? Responde Sí o escribe otro número.", type: "text", required: true, active: true },
      { id: "consentimiento", label: "¿Autorizas que un asesor te contacte para dar seguimiento a tu consulta? Responde Sí o No.", type: "choice", options: ["Sí", "No"], required: true, active: true }
    ],
    infoMessage: "Exitus Credit ofrece opciones de crédito para determinados perfiles de jubilados, pensionados y trabajadores activos. La elegibilidad, monto, tasa, plazo y autorización dependen de la evaluación de la financiera. Consulta siempre los términos y costos antes de contratar.",
    docs: [],
    welcomeImage: null
  },
  leads: [],
  sessions: {},
  greeted: [],
  automationPaused: false,
  pausedContacts: []
};

function loadDB() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(DEFAULT_DB, null, 2));
      return structuredClone(DEFAULT_DB);
    }
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    return {
      ...structuredClone(DEFAULT_DB),
      ...parsed,
      config: { ...structuredClone(DEFAULT_DB.config), ...(parsed.config || {}) },
      sessions: parsed.sessions || {},
      leads: parsed.leads || [],
      greeted: parsed.greeted || [],
      automationPaused: parsed.automationPaused === true,
      pausedContacts: Array.isArray(parsed.pausedContacts) ? parsed.pausedContacts : []
    };
  } catch (e) {
    console.error("No se pudo leer db.json:", e);
    return structuredClone(DEFAULT_DB);
  }
}
let db = loadDB();
function saveDB() {
  const temp = DB_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(db, null, 2));
  fs.renameSync(temp, DB_FILE);
}
function id() { return crypto.randomBytes(8).toString("hex"); }
function cleanText(s, max = 500) { return String(s || "").replace(/[<>]/g, "").trim().slice(0, max); }
function normalizeJid(jid) { return String(jid || "").replace(/:\d+@/, "@"); }
function phoneFromJid(jid) { return String(jid || "").split("@")[0].split(":")[0]; }

let sock = null;
let qrDataUrl = null;
let connectionStatus = "Esperando conexión";
let lastError = "";
let reconnectTimer = null;

async function sendText(jid, text) {
  if (!sock || !sock.user) return;
  await sock.sendMessage(jid, { text });
}

function activeQuestions() {
  return (db.config.questions || []).filter(q => q.active !== false);
}
function startSession(jid) {
  db.sessions[jid] = { step: 0, answers: {}, startedAt: new Date().toISOString(), lastAt: Date.now() };
  saveDB();
}
function currentQuestion(session) {
  const qs = activeQuestions();
  return qs[session.step] || null;
}
function formatQuestion(q, index, total) {
  let out = `*${index + 1} de ${total}*\n${q.label}`;
  if (q.type === "choice" && Array.isArray(q.options)) {
    out += "\n\n" + q.options.map((x, i) => `${i + 1}. ${x}`).join("\n");
    out += "\n\nResponde con el número o escribe la opción.";
  }
  return out;
}
function parseChoice(q, answer) {
  if (q.type !== "choice") return cleanText(answer, 500);
  const options = Array.isArray(q.options) ? q.options : [];
  const raw = cleanText(answer, 300);
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1];
  const found = options.find(x => x.toLowerCase() === raw.toLowerCase());
  return found || raw;
}
async function notifyAdmin(lead) {
  const n = String(process.env.ADMIN_NOTIFY_NUMBER || "").replace(/\D/g, "");
  if (!n || !sock || !sock.user) return;
  const summary = [
    "📋 *Nuevo prospecto — Exitus Credit*",
    `WhatsApp: ${lead.phone}`,
    ...Object.entries(lead.answers).map(([k, v]) => `• ${k}: ${v}`),
    `Fecha: ${new Date(lead.createdAt).toLocaleString("es-MX")}`
  ].join("\n");
  try { await sendText(`${n}@s.whatsapp.net`, summary); }
  catch (e) { console.error("No se pudo enviar aviso al asesor:", e.message); }
}
async function notifyAdminProgress(jid, question, answer, step, total) {
  const n = String(process.env.ADMIN_NOTIFY_NUMBER || "").replace(/\D/g, "");
  if (!n || !sock || !sock.user) return;
  const notice = [
    "📝 *Respuesta nueva — Exitus Credit*",
    `Cliente: ${phoneFromJid(jid)}`,
    `Pregunta ${step} de ${total}: ${question}`,
    `Respuesta: ${answer}`,
    `Fecha: ${new Date().toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}`
  ].join("\n");
  try { await sendText(`${n}@s.whatsapp.net`, notice); }
  catch (e) { console.error("No se pudo enviar avance al asesor:", e.message); }
}
async function sendWelcomeImage(jid) {
  const item = db.config.welcomeImage;
  if (!item?.filename || !sock) return;
  const full = path.join(UPLOAD_DIR, path.basename(item.filename));
  if (!fs.existsSync(full)) return;
  try { await sock.sendMessage(jid, { image: { url: full }, caption: item.caption || `Bienvenido(a) a ${db.config.businessName}.` }); }
  catch (e) { console.error("No se pudo enviar imagen de bienvenida:", e.message); }
}
async function greetFirstContact(jid) {
  if (!db.greeted.includes(jid)) {
    db.greeted.push(jid);
    if (db.greeted.length > 10000) db.greeted = db.greeted.slice(-10000);
    saveDB();
    await sendWelcomeImage(jid);
    return true;
  }
  return false;
}
async function finishLead(jid, session) {
  const lead = {
    id: id(),
    phone: phoneFromJid(jid),
    answers: session.answers,
    createdAt: new Date().toISOString(),
    status: "Nuevo"
  };
  db.leads.unshift(lead);
  db.leads = db.leads.slice(0, 1000);
  delete db.sessions[jid];
  saveDB();
  await sendText(jid, db.config.closing || DEFAULT_DB.config.closing);
  await sendText(jid, `Puedes consultar información general en: ${db.config.officialUrl || DEFAULT_DB.config.officialUrl}\n\nPor seguridad, no envíes documentos personales por este chat. Utiliza únicamente el canal oficial que te indique la financiera.`);
  await notifyAdmin(lead);
}
function normalizePhoneNumber(value) {
  let digits = String(value || "").replace(/\D/g, "");
  // Normaliza el formato mexicano antiguo 521XXXXXXXXXX al formato 52XXXXXXXXXX.
  if (digits.length === 13 && digits.startsWith("521")) digits = "52" + digits.slice(3);
  return digits;
}
function configuredAdminNumbers() {
  return [process.env.ADMIN_NOTIFY_NUMBER, process.env.ADMIN_NUMBER, process.env.ADMIN_JID]
    .filter(Boolean).map(normalizePhoneNumber).filter(Boolean);
}
const configuredAdminLids = new Set(
  String(process.env.ADMIN_LID || "").split(/[;,\s]+/).map(x => x.trim()).filter(x => x.endsWith("@lid"))
);
function sameAdminNumber(a, b) {
  const x = normalizePhoneNumber(a);
  const y = normalizePhoneNumber(b);
  if (!x || !y) return false;
  // También admite que WhatsApp devuelva el número mexicano con/sin prefijo 52.
  return x === y || (x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10));
}
async function refreshAdminLidMappings() {
  const mapping = sock?.signalRepository?.lidMapping;
  if (!mapping || typeof mapping.getLIDForPN !== "function") {
    console.log("[CONTROL] La sesión no expone getLIDForPN; se intentará resolver el LID desde los mensajes entrantes.");
    return;
  }
  for (const number of configuredAdminNumbers()) {
    try {
      const lid = await mapping.getLIDForPN(`${number}@s.whatsapp.net`);
      if (typeof lid === "string" && lid.endsWith("@lid")) {
        configuredAdminLids.add(normalizeJid(lid));
        console.log("[CONTROL] LID de administrador localizado para un número configurado.");
      }
    } catch (e) {
      console.log("[CONTROL] No se pudo consultar el LID de un administrador:", e.message);
    }
  }
}
async function isConfiguredAdmin(keyOrJid) {
  const key = typeof keyOrJid === "string" ? { remoteJid: keyOrJid } : (keyOrJid || {});
  const candidates = [key.remoteJid, key.remoteJidAlt, key.participant, key.participantAlt, key.senderPn, key.participantPn]
    .filter(Boolean).map(normalizeJid);
  for (const candidate of candidates) {
    if (candidate.endsWith("@s.whatsapp.net") || candidate.endsWith("@c.us")) {
      const sender = phoneFromJid(candidate);
      if (configuredAdminNumbers().some(number => sameAdminNumber(number, sender))) return true;
    }
    if (candidate.endsWith("@lid") && configuredAdminLids.has(candidate)) return true;
  }
  const mapping = sock?.signalRepository?.lidMapping;
  if (mapping && typeof mapping.getPNForLID === "function") {
    for (const candidate of candidates.filter(x => x.endsWith("@lid"))) {
      try {
        const pn = await mapping.getPNForLID(candidate);
        if (pn && configuredAdminNumbers().some(number => sameAdminNumber(number, phoneFromJid(pn)))) return true;
      } catch (e) {
        console.log("[CONTROL] No se pudo resolver un LID entrante:", e.message);
      }
    }
  }
  return false;
}
function phoneToJid(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits ? `${digits}@s.whatsapp.net` : "";
}
async function handleIncoming(msg) {
  if (!msg.message || msg.key.fromMe) return;
  const jid = normalizeJid(msg.key.remoteJid);
  if (!jid || jid.endsWith("@g.us") || jid === "status@broadcast" || jid.endsWith("@newsletter")) return;

  const m = msg.message;
  const text = (m.conversation || m.extendedTextMessage?.text || "").trim();

  // Diagnóstico temporal: mostrar el identificador real que WhatsApp entrega para el administrador.
  const controlMatch = text.match(/^\.(pausar|activar)(?:\s+(\+?[0-9][0-9\s()-]{6,18}))?\s*$/i);
  if (controlMatch) {
    const adminMatch = await isConfiguredAdmin(msg.key);
    console.log(`[CONTROL-DIAG] remoteJid=${msg.key.remoteJid || ""} remoteJidAlt=${msg.key.remoteJidAlt || ""} senderPn=${msg.key.senderPn || ""} participant=${msg.key.participant || ""} admin=${adminMatch}`);
    if (adminMatch) {
      const match = controlMatch;
      const action = match[1].toLowerCase();
      const targetRaw = match[2] || "";
      if (!targetRaw) {
        db.automationPaused = action === "pausar";
        saveDB();
        await sendText(jid, db.automationPaused
          ? "⏸️ *Atención automática pausada.* No responderé a ningún cliente hasta que envíes *.activar*."
          : "▶️ *Atención automática activada.* Ya puedo atender nuevamente a los clientes.");
      } else {
        const targetJid = phoneToJid(targetRaw);
        const targetPhone = phoneFromJid(targetJid);
        const existing = db.pausedContacts.includes(targetJid);
        if (action === "pausar" && !existing) db.pausedContacts.push(targetJid);
        if (action === "activar") db.pausedContacts = db.pausedContacts.filter(item => item !== targetJid);
        saveDB();
        await sendText(jid, action === "pausar"
          ? `⏸️ Se pausaron las respuestas automáticas para ${targetPhone}.`
          : `▶️ Se reactivaron las respuestas automáticas para ${targetPhone}.`);
      }
      return;
    }
  }

  // Si la atención global está pausada, no se responde ni se envía la bienvenida.
  if (db.automationPaused) return;
  // Los contactos pausados se ignoran por completo.
  if (db.pausedContacts.includes(jid)) return;

  // La imagen de bienvenida se manda una sola vez por número, al primer mensaje recibido.
  await greetFirstContact(jid);
  const hasMedia = !!(m.imageMessage || m.documentMessage || m.videoMessage || m.audioMessage || m.stickerMessage);

  // Nunca descargamos ni almacenamos documentos enviados por clientes.
  if (hasMedia) {
    await sendText(jid, "Gracias por tu mensaje. 🔒 Por seguridad, este asistente no recibe ni almacena documentos personales. No envíes INE, CURP, RFC, comprobantes ni estados de cuenta por aquí. La documentación debe cargarse únicamente en la plataforma o canal oficial que te indique tu asesor.");
    return;
  }
  if (!text) return;

  const cmd = text.toLowerCase();
  if (["cancelar", "salir", "detener", "parar"].includes(cmd)) {
    delete db.sessions[jid]; saveDB();
    await sendText(jid, "Listo, detuve el formulario. Si deseas comenzar de nuevo, escribe *HOLA*.");
    return;
  }
  if (["hola", "buenas", "buenos días", "buenas tardes", "buenas noches", "inicio", "empezar", "menu", "menú"].includes(cmd)) {
    startSession(jid);
    await sendText(jid, `${db.config.greeting}\n\n${db.config.privacyText}\n\n${formatQuestion(currentQuestion(db.sessions[jid]), 0, activeQuestions().length)}\n\nEscribe *CANCELAR* para detener.`);
    return;
  }
  if (["info", "informes", "información", "informacion", "requisitos"].includes(cmd)) {
    await sendText(jid, `${db.config.infoMessage}\n\nInformación oficial: ${db.config.officialUrl}\n\nSi deseas que te orientemos, escribe *HOLA*.`);
    // Envía únicamente materiales informativos que el administrador cargó en el panel.
    for (const item of (db.config.docs || [])) {
      const full = path.join(UPLOAD_DIR, path.basename(item.filename));
      if (!fs.existsSync(full)) continue;
      try {
        if (item.type === "application/pdf") {
          await sock.sendMessage(jid, { document: { url: full }, mimetype: "application/pdf", fileName: item.name, caption: "Material informativo de Exitus Credit" });
        } else if (item.type.startsWith("image/")) {
          await sock.sendMessage(jid, { image: { url: full }, caption: item.name });
        }
      } catch (e) { console.error("No se pudo enviar material informativo:", e.message); }
    }
    return;
  }

  // Si no hay un formulario activo, no intervenir en la conversación.
  // El bot solo responde cuando el cliente escribe HOLA/INICIO o INFO,
  // o cuando ya está contestando un formulario que inició voluntariamente.
  let session = db.sessions[jid];
  if (!session) return;
  const q = currentQuestion(session);
  if (!q) {
    delete db.sessions[jid]; saveDB();
    await sendText(jid, "Tu formulario anterior terminó. Escribe *HOLA* si deseas comenzar otra consulta.");
    return;
  }
  const value = parseChoice(q, text);
  if (q.required && !value) {
    await sendText(jid, "Necesito una respuesta para continuar. Si no deseas seguir, escribe *CANCELAR*.");
    return;
  }
  session.answers[q.label] = value;
  session.step++;
  session.lastAt = Date.now();
  saveDB();
  await notifyAdminProgress(jid, q.label, value, session.step, activeQuestions().length);
  const next = currentQuestion(session);
  if (next) await sendText(jid, formatQuestion(next, session.step, activeQuestions().length));
  else await finishLead(jid, session);
}

async function startBot() {
  // Baileys 6.7.24 es un módulo ES; se carga con import() dinámico desde CommonJS.
  const baileys = await import("@whiskeysockets/baileys");
  makeWASocket = baileys.default;
  useMultiFileAuthState = baileys.useMultiFileAuthState;
  DisconnectReason = baileys.DisconnectReason;
  fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion;
  if (typeof makeWASocket !== "function" || typeof useMultiFileAuthState !== "function") {
    throw new Error("No se pudieron cargar las funciones de Baileys. Verifica la versión instalada.");
  }
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  let version;
  try {
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
    console.log("WhatsApp Web version:", version.join("."));
  } catch (e) { console.log("No se pudo consultar versión; usando versión predeterminada."); }
  sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: "silent" }),
    printQRInTerminal: false,
    browser: ["Exitus Credit Asistente", "Chrome", "1.0.0"],
    markOnlineOnConnect: false,
    syncFullHistory: false
  });
  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      qrDataUrl = await QRCode.toDataURL(qr);
      connectionStatus = "Escanea el QR";
      console.log("QR disponible en el panel web: /");
    }
    if (connection === "open") {
      connectionStatus = "Conectado";
      qrDataUrl = null;
      lastError = "";
      console.log("WhatsApp conectado.");
      await refreshAdminLidMappings();
    }
    if (connection === "close") {
      connectionStatus = "Desconectado";
      const code = lastDisconnect?.error?.output?.statusCode;
      lastError = String(lastDisconnect?.error?.message || "Conexión cerrada");
      if (code !== DisconnectReason.loggedOut) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => startBot().catch(e => console.error(e)), 5000);
      } else {
        connectionStatus = "Sesión cerrada. Borra la sesión solo si deseas vincular de nuevo.";
        console.error("WhatsApp cerró la sesión. Se requiere volver a vincular.");
      }
    }
  });
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const msg of messages) {
      try { await handleIncoming(msg); }
      catch (e) { console.error("Error procesando mensaje:", e); }
    }
  });
}

function auth(req, res, next) {
  const token = req.headers["x-admin-token"] || req.query.token || "";
  const cookie = req.headers.cookie || "";
  const cookieToken = (cookie.match(/(?:^|; )admin_token=([^;]+)/) || [])[1] || "";
  const supplied = String(token || cookieToken);
  const expected = crypto.createHash("sha256").update(process.env.ADMIN_PASSWORD).digest("hex");
  const actual = crypto.createHash("sha256").update(decodeURIComponent(supplied)).digest("hex");
  if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) return next();
  return res.status(401).json({ error: "No autorizado" });
}
app.use("/admin", express.static(path.join(__dirname, "public"), { index: "index.html" }));
app.get("/health", (req, res) => res.json({ ok: true, bot: "Exitus Credit Asistente", status: connectionStatus, lastError, time: new Date().toISOString() }));
app.get("/api/status", tokenAuth, (req, res) => res.json({ status: connectionStatus, qr: qrDataUrl, lastError }));
app.post("/api/login", (req, res) => {
  const pass = String(req.body.password || "");
  const a = crypto.createHash("sha256").update(pass).digest();
  const b = crypto.createHash("sha256").update(process.env.ADMIN_PASSWORD).digest();
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Contraseña incorrecta" });
  const token = crypto.randomBytes(32).toString("hex");
  // Token de sesión firmado localmente; cookie httpOnly.
  const signature = crypto.createHmac("sha256", process.env.ADMIN_PASSWORD).update(token).digest("hex");
  res.cookie?.("unused", ""); // no-op for Express without cookie-parser
  res.json({ token: `${token}.${signature}` });
});
function tokenAuth(req, res, next) {
  const raw = String(req.headers["x-admin-token"] || "");
  const [token, sig] = raw.split(".");
  if (!token || !sig || sig.length !== 64) return res.status(401).json({ error: "No autorizado" });
  const expected = crypto.createHmac("sha256", process.env.ADMIN_PASSWORD).update(token).digest("hex");
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return res.status(401).json({ error: "No autorizado" });
  next();
}
app.get("/api/data", tokenAuth, (req, res) => {
  res.json({ config: db.config, leads: db.leads });
});
app.put("/api/config", tokenAuth, (req, res) => {
  const c = req.body || {};
  if (!Array.isArray(c.questions) || c.questions.length > 50) return res.status(400).json({ error: "Máximo 50 preguntas." });
  for (const q of c.questions) {
    if (!q.id || !q.label || !["text", "choice"].includes(q.type)) return res.status(400).json({ error: "Cada pregunta requiere ID, texto y tipo válido." });
    if (q.type === "choice" && (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 30)) return res.status(400).json({ error: "Las preguntas de opción requieren entre 2 y 30 opciones." });
  }
  db.config = {
    ...db.config,
    businessName: cleanText(c.businessName, 80),
    botName: cleanText(c.botName, 80),
    greeting: cleanText(c.greeting, 1500),
    closing: cleanText(c.closing, 1500),
    officialUrl: cleanText(c.officialUrl, 300),
    uploadUrl: cleanText(c.uploadUrl, 300),
    privacyText: cleanText(c.privacyText, 1500),
    infoMessage: cleanText(c.infoMessage, 2500),
    questions: c.questions
  };
  saveDB();
  res.json({ ok: true });
});
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
    cb(allowed.includes(file.mimetype) ? null : new Error("Solo se permiten JPG, PNG, WEBP o PDF informativos."), allowed.includes(file.mimetype));
  }
});
app.post("/api/upload", tokenAuth, upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Selecciona un archivo." });
  const item = { id: id(), name: cleanText(req.file.originalname, 150), filename: req.file.filename, type: req.file.mimetype, uploadedAt: new Date().toISOString() };
  db.config.docs = db.config.docs || [];
  db.config.docs.unshift(item);
  saveDB();
  res.json({ ok: true, item });
});
app.post("/api/welcome-image", tokenAuth, upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Selecciona una imagen JPG, PNG o WEBP." });
  if (!req.file.mimetype.startsWith("image/")) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: "La imagen de bienvenida debe ser JPG, PNG o WEBP." });
  }
  const previous = db.config.welcomeImage;
  db.config.welcomeImage = { name: cleanText(req.file.originalname, 150), filename: req.file.filename, type: req.file.mimetype, caption: `Bienvenido(a) a ${db.config.businessName}.` };
  if (previous?.filename) {
    const old = path.join(UPLOAD_DIR, path.basename(previous.filename));
    if (fs.existsSync(old)) fs.unlinkSync(old);
  }
  saveDB();
  res.json({ ok: true, welcomeImage: db.config.welcomeImage });
});
app.delete("/api/welcome-image", tokenAuth, (req, res) => {
  const item = db.config.welcomeImage;
  if (item?.filename) {
    const full = path.join(UPLOAD_DIR, path.basename(item.filename));
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }
  db.config.welcomeImage = null;
  saveDB();
  res.json({ ok: true });
});
app.delete("/api/upload/:id", tokenAuth, (req, res) => {
  const docs = db.config.docs || [];
  const item = docs.find(x => x.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Archivo no encontrado." });
  const full = path.join(UPLOAD_DIR, path.basename(item.filename));
  if (fs.existsSync(full)) fs.unlinkSync(full);
  db.config.docs = docs.filter(x => x.id !== item.id);
  saveDB();
  res.json({ ok: true });
});
app.get("/api/leads.csv", tokenAuth, (req, res) => {
  const rows = [["Fecha", "WhatsApp", "Estado", "Respuestas"]];
  for (const l of db.leads) rows.push([l.createdAt, l.phone, l.status, Object.entries(l.answers).map(([k,v]) => `${k}: ${v}`).join(" | ")]);
  const csv = rows.map(r => r.map(x => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=prospectos-exitus.csv");
  res.send("\uFEFF" + csv);
});
app.post("/api/leads/:id/status", tokenAuth, (req, res) => {
  const lead = db.leads.find(x => x.id === req.params.id);
  if (!lead) return res.status(404).json({ error: "Prospecto no encontrado." });
  lead.status = cleanText(req.body.status, 40) || "En seguimiento";
  saveDB();
  res.json({ ok: true });
});
app.use((err, req, res, next) => {
  console.error(err);
  res.status(400).json({ error: err.message || "Error de solicitud" });
});
app.get("/", (req, res) => res.redirect("/admin/"));
app.listen(process.env.PORT || 3000, "0.0.0.0", () => console.log(`Panel listo en puerto ${process.env.PORT || 3000}`));
startBot().catch(err => { lastError = err.message; console.error("No se pudo iniciar WhatsApp:", err); });
