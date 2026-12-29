import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut, GoogleAuthProvider, signInWithPopup, updateProfile
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, onSnapshot,
  query, orderBy, limit, serverTimestamp, writeBatch, arrayUnion
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
  getStorage, ref, uploadBytesResumable, uploadBytes, getDownloadURL, deleteObject
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-storage.js";
import { firebaseConfig } from "./firebase-config.js";
import { createCatalog } from "./catalog.js";
let cat;

const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
const db = getFirestore(fb);
const storage = getStorage(fb);

/* ---------------- helpers ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (n) => `<svg><use href="#i-${n}"/></svg>`;
const norm = (s) => String(s ?? "").toLowerCase().replace(/[֑-ׇ]/g, "").trim();
const ms = (t) => (t && t.toMillis ? t.toMillis() : typeof t === "number" ? t : Date.now());
const fmtDate = (t) => new Date(ms(t)).toLocaleDateString("he-IL", { day: "numeric", month: "short", year: "numeric" });
const fmtDateTime = (t) => new Date(ms(t)).toLocaleString("he-IL", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtDocDate = (d) => (d ? new Date(d + "T00:00:00").toLocaleDateString("he-IL", { day: "numeric", month: "short", year: "numeric" }) : "");
function fmtSize(b) {
  if (!b) return "0 KB";
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; let n = b;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}
const ROLE_LABEL = { admin: "מנהל", editor: "עורך", viewer: "צופה" };
const KIND = {
  image: { label: "תמונה", icon: "image" }, pdf: { label: "PDF", icon: "doc" }, doc: { label: "מסמך", icon: "doc" },
  sheet: { label: "גיליון", icon: "sheet" }, slides: { label: "מצגת", icon: "doc" }, video: { label: "וידאו", icon: "video" },
  audio: { label: "שמע", icon: "audio" }, other: { label: "קובץ", icon: "file" }
};
const DOC_KINDS = new Set(["pdf", "doc", "sheet", "slides"]);
function kindOf(mime = "", name = "") {
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (mime.startsWith("image/") || ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp", "svg"].includes(ext)) return "image";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (["xls", "xlsx", "csv", "ods"].includes(ext)) return "sheet";
  if (["ppt", "pptx", "odp", "key"].includes(ext)) return "slides";
  if (["doc", "docx", "odt", "rtf", "txt", "md", "pages"].includes(ext) || mime.startsWith("text/")) return "doc";
  return "other";
}
const extOf = (name) => { const e = (name.split(".").pop() || "").toUpperCase(); return e.length <= 5 && e !== name.toUpperCase() ? e : ""; };

let toastTimer;
function toast(msg, err = false) {
  const t = $("#toast"); t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = "toast"), 3200);
}
function errMsg(e) {
  const c = e?.code || "";
  const map = {
    "auth/invalid-credential": "אימייל או סיסמה שגויים", "auth/wrong-password": "אימייל או סיסמה שגויים",
    "auth/user-not-found": "אימייל או סיסמה שגויים", "auth/email-already-in-use": "כתובת זו כבר רשומה. נסה להיכנס או לאפס סיסמה",
    "auth/weak-password": "הסיסמה קצרה מדי", "auth/invalid-email": "כתובת אימייל לא תקינה",
    "auth/too-many-requests": "יותר מדי ניסיונות. נסה שוב בעוד כמה דקות", "auth/popup-closed-by-user": "החלון נסגר לפני סיום הכניסה",
    "permission-denied": "אין לך הרשאה לפעולה זו", "storage/unauthorized": "אין לך הרשאה להעלות או לגשת לקובץ",
    "storage/quota-exceeded": "נגמר נפח האחסון", "storage/canceled": "ההעלאה בוטלה"
  };
  return map[c] || e?.message || "שגיאה לא צפויה";
}

/* ---------------- dialog ---------------- */
function ask({ title, body = "", ok = "אישור", danger = false, focus = true, wide = false }) {
  const dlg = $("#dlg");
  $("#dlgTitle").textContent = title;
  $("#dlgBody").innerHTML = body;
  $("#dlgOk").textContent = ok;
  dlg.classList.toggle("danger", danger);
  dlg.classList.toggle("wide", wide);
  dlg.returnValue = "";
  return new Promise((resolve) => {
    const onClose = () => {
      dlg.removeEventListener("close", onClose);
      resolve(dlg.returnValue === "ok" ? new FormData($("#dlgForm")) : null);
    };
    dlg.addEventListener("close", onClose);
    dlg.showModal();
    if (focus) { const f = $("#dlgBody input, #dlgBody select, #dlgBody textarea"); if (f) { f.focus(); f.select?.(); } }
  });
}
const confirmDlg = (title, text, ok = "אישור", danger = true) => ask({ title, body: `<p>${text}</p>`, ok, danger }).then((r) => !!r);

/* ---------------- state ---------------- */
const S = {
  user: null, email: "", member: null,
  folders: new Map(), files: new Map(), members: [], settings: {},
  route: { view: "root", id: null },
  search: "", tags: new Set(), kindFilter: "", yearFilter: "",
  sort: localStorage.getItem("gz.sort") || "date-desc",
  layout: localStorage.getItem("gz.layout") || "grid",
  selected: new Set(), openFolders: new Set(JSON.parse(localStorage.getItem("gz.open") || "[]")),
  drawerId: null, visibleImages: [], lbIndex: 0, shown: 200, unsubs: []
};
const canEdit = () => ["admin", "editor"].includes(S.member?.role);
const isAdmin = () => S.member?.role === "admin";
const displayName = () => S.member?.name || S.user?.displayName || S.email.split("@")[0];

async function logActivity(action, target, detail = "") {
  try { await addDoc(collection(db, "activity"), { at: serverTimestamp(), by: S.email, byName: displayName(), action, target, detail }); } catch { /* non-critical */ }
}

/* ---------------- auth UI ---------------- */
function showAuth(panel, msg = "", ok = false) {
  $("#appView").hidden = true; $("#authView").hidden = false;
  ["loginForm", "registerForm", "resetForm", "verifyBox", "noAccessBox"].forEach((id) => ($("#" + id).hidden = id !== panel));
  $$("[data-email]").forEach((el) => (el.textContent = S.email));
  const m = $("#authMsg"); m.textContent = msg; m.className = "auth-msg" + (ok ? " ok" : "");
}
$$("[data-auth]").forEach((a) => a.addEventListener("click", (e) => {
  e.preventDefault();
  showAuth({ login: "loginForm", register: "registerForm", reset: "resetForm" }[a.dataset.auth]);
}));
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault(); const f = new FormData(e.target);
  try { await signInWithEmailAndPassword(auth, f.get("email").trim(), f.get("password")); }
  catch (err) { showAuth("loginForm", errMsg(err)); }
});
$("[data-google]").addEventListener("click", async () => {
  try { await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (err) { showAuth("loginForm", errMsg(err)); }
});
$("#registerForm").addEventListener("submit", async (e) => {
  e.preventDefault(); const f = new FormData(e.target);
  try {
    const cred = await createUserWithEmailAndPassword(auth, f.get("email").trim(), f.get("password"));
    await updateProfile(cred.user, { displayName: f.get("name").trim() });
    await sendEmailVerification(cred.user);
  } catch (err) { showAuth("registerForm", errMsg(err)); }
});
$("#resetForm").addEventListener("submit", async (e) => {
  e.preventDefault(); const f = new FormData(e.target);
  try { await sendPasswordResetEmail(auth, f.get("email").trim()); showAuth("loginForm", "אם הכתובת רשומה, נשלח אליה קישור לאיפוס סיסמה.", true); }
  catch (err) { showAuth("resetForm", errMsg(err)); }
});
$("[data-verified]").addEventListener("click", async () => {
  await auth.currentUser.reload(); await auth.currentUser.getIdToken(true);
  if (auth.currentUser.emailVerified) enter(auth.currentUser); else showAuth("verifyBox", "הכתובת עדיין לא אומתה. בדוק גם בתיקיית הספאם.");
});
$("[data-resend]").addEventListener("click", async () => {
  try { await sendEmailVerification(auth.currentUser); showAuth("verifyBox", "נשלח שוב.", true); } catch (err) { showAuth("verifyBox", errMsg(err)); }
});
$("[data-retry]").addEventListener("click", () => enter(auth.currentUser));
$$("[data-logout]").forEach((b) => b.addEventListener("click", () => signOut(auth)));

onAuthStateChanged(auth, (u) => {
  if (!u) { teardown(); S.user = null; S.email = ""; S.member = null; showAuth("loginForm"); return; }
  enter(u);
});

async function enter(u) {
  S.user = u; S.email = (u.email || "").toLowerCase();
  if (!u.emailVerified) { showAuth("verifyBox"); return; }
  const mref = doc(db, "members", S.email);
  try {
    // A token issued before the email was verified still says email_verified=false; the rules need a fresh one.
    const tr = await u.getIdTokenResult();
    if (!tr.claims.email_verified) await u.getIdToken(true);
    let snap = await getDoc(mref); let bootErr = null;
    if (!snap.exists() || !snap.data().active) {
      // Only the bootstrap owner is allowed by the rules to create their own admin record.
      try {
        await setDoc(mref, { role: "admin", active: true, name: u.displayName || "", addedAt: serverTimestamp(), addedBy: S.email });
        snap = await getDoc(mref);
      } catch (e) { bootErr = e; console.warn("bootstrap", e); }
    }
    if (!snap.exists() || !snap.data().active) { showAuth("noAccessBox", bootErr && bootErr.code !== "permission-denied" ? errMsg(bootErr) : ""); return; }
    S.member = snap.data();
    if (!S.member.name && u.displayName) S.member.name = u.displayName;
    updateDoc(mref, { lastSeen: serverTimestamp(), ...(snap.data().name ? {} : { name: u.displayName || "" }) }).catch(() => {});
    startApp();
  } catch (err) {
    console.error(err);
    showAuth("noAccessBox", errMsg(err));
  }
}

function teardown() { S.unsubs.forEach((f) => f()); S.unsubs = []; S.folders.clear(); S.files.clear(); S.members = []; }

/* ---------------- app start ---------------- */
let started = false;
function startApp() {
  teardown();
  $("#authView").hidden = true; $("#appView").hidden = false;
  document.body.classList.toggle("can-edit", canEdit());
  document.body.classList.toggle("is-admin", isAdmin());
  $("#userName").textContent = displayName();
  $("#userRole").textContent = ROLE_LABEL[S.member.role];
  $("#userAvatar").textContent = displayName().trim().charAt(0).toUpperCase();
  $("#sortSel").value = S.sort;
  setLayoutButtons();

  let firstFiles = true, firstFolders = true;
  S.unsubs.push(onSnapshot(collection(db, "folders"), (qs) => {
    qs.docChanges().forEach((c) => c.type === "removed" ? S.folders.delete(c.doc.id) : S.folders.set(c.doc.id, { id: c.doc.id, ...c.doc.data() }));
    firstFolders = false; if (!firstFiles) renderAll();
  }, (e) => toast(errMsg(e), true)));
  S.unsubs.push(onSnapshot(collection(db, "files"), (qs) => {
    qs.docChanges().forEach((c) => c.type === "removed" ? S.files.delete(c.doc.id) : S.files.set(c.doc.id, { id: c.doc.id, ...c.doc.data() }));
    firstFiles = false; if (!firstFolders) renderAll();
  }, (e) => toast(errMsg(e), true)));
  S.unsubs.push(onSnapshot(doc(db, "settings", "org"), (d) => {
    S.settings = d.exists() ? d.data() : {};
    const n = S.settings.orgName || "";
    $("#orgName").textContent = n; document.title = n ? `גנזך · ${n}` : "גנזך · ארכיון תמונות ומסמכים";
    if (S.route.view === "settings") renderMain();
  }, () => {}));
  S.unsubs.push(...cat.subscribe(() => { renderSidebar(); if (cat.isCatView(S.route.view)) renderMain(); }));
  if (isAdmin()) {
    S.unsubs.push(onSnapshot(collection(db, "members"), (qs) => {
      S.members = qs.docs.map((d) => ({ email: d.id, ...d.data() }));
      if (S.route.view === "members") renderMain();
    }, () => {}));
  }
  if (!started) { started = true; window.addEventListener("hashchange", onRoute); }
  onRoute();
}

/* ---------------- routing ---------------- */
function onRoute() {
  const h = location.hash.replace(/^#\/?/, "");
  const [view, id] = h.split("/");
  const valid = ["recent", "images", "docs", "trash", "members", "activity", "settings", "cat", "loans", "labels"];
  let r = { view: "root", id: null };
  if (view === "f" && id) r = { view: "folder", id: decodeURIComponent(id) };
  else if ((view === "c" || view === "i") && id) r = { view, id: decodeURIComponent(id) };
  else if (valid.includes(view)) r = { view, id: null };
  if (["members", "activity", "settings"].includes(r.view) && !isAdmin()) r = { view: "root", id: null };
  if (r.view === "trash" && !canEdit()) r = { view: "root", id: null };
  if (S.route.view !== r.view || S.route.id !== r.id) { if (S.drawerId) closeDrawer(); }
  S.route = r; S.selected.clear(); S.shown = 200;
  if (r.view === "folder") { let p = S.folders.get(r.id); while (p?.parentId) { S.openFolders.add(p.parentId); p = S.folders.get(p.parentId); } }
  closeSidebar();
  renderAll();
  $("#main").scrollTop = 0;
}
const go = (hash) => { if (location.hash === hash) onRoute(); else location.hash = hash; };
const folderHash = (id) => (id ? `#/f/${encodeURIComponent(id)}` : "#/");
$$("[data-nav]").forEach((a) => a.addEventListener("click", (e) => {
  e.preventDefault(); const v = a.dataset.nav; go(v === "root" ? "#/" : `#/${v}`);
}));

/* ---------------- derived data ---------------- */
const childFolders = (pid) => [...S.folders.values()].filter((f) => (f.parentId || null) === (pid || null)).sort((a, b) => a.name.localeCompare(b.name, "he"));
const liveFiles = () => [...S.files.values()].filter((f) => !f.deleted);
function folderPath(id) {
  const out = []; let f = S.folders.get(id); const seen = new Set();
  while (f && !seen.has(f.id)) { out.unshift(f); seen.add(f.id); f = f.parentId ? S.folders.get(f.parentId) : null; }
  return out;
}
const folderLabel = (id) => (id && S.folders.get(id) ? folderPath(id).map((f) => f.name).join(" / ") : "ראשי");
function descendantIds(id) {
  const out = new Set([id]); let grew = true;
  while (grew) { grew = false; for (const f of S.folders.values()) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; } }
  return out;
}
function folderCounts() {
  const c = new Map();
  for (const f of liveFiles()) { const k = f.folderId || ""; c.set(k, (c.get(k) || 0) + 1); }
  return c;
}
function allTags() {
  const m = new Map();
  for (const f of liveFiles()) for (const t of f.tags || []) m.set(t, (m.get(t) || 0) + 1);
  cat?.addTagCounts(m);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "he"));
}
const yearOf = (f) => (f.docDate ? f.docDate.slice(0, 4) : String(new Date(ms(f.uploadedAt)).getFullYear()));

function matchesSearch(f, words) {
  const hay = norm([f.name, f.description, (f.tags || []).join(" "), folderLabel(f.folderId), f.uploaderName].join(" "));
  return words.every((w) => hay.includes(w));
}
function applyFilters(list) {
  const words = norm(S.search).split(/\s+/).filter(Boolean);
  return list.filter((f) =>
    (!words.length || matchesSearch(f, words)) &&
    [...S.tags].every((t) => (f.tags || []).includes(t)) &&
    (!S.kindFilter || (S.kindFilter === "docs" ? DOC_KINDS.has(f.kind) : f.kind === S.kindFilter)) &&
    (!S.yearFilter || yearOf(f) === S.yearFilter));
}
function sortFiles(list) {
  const [k, dir] = S.sort.split("-"); const m = dir === "asc" ? 1 : -1;
  const key = { date: (f) => ms(f.uploadedAt), docdate: (f) => f.docDate || "", name: (f) => f.name, size: (f) => f.size || 0 }[k];
  return list.sort((a, b) => {
    const x = key(a), y = key(b);
    return (typeof x === "string" ? x.localeCompare(y, "he") : x - y) * (k === "name" ? 1 : m);
  });
}
const isFiltering = () => !!(S.search.trim() || S.tags.size || S.kindFilter || S.yearFilter);

/* ---------------- rendering ---------------- */
function renderAll() { renderSidebar(); renderMain(); if (S.drawerId) renderDrawer(); }

function renderSidebar() {
  const r = S.route;
  $$(".nav a").forEach((a) => a.classList.toggle("active",
    (a.dataset.nav === "root" && r.view === "root" && !isFiltering()) || a.dataset.nav === r.view || (a.dataset.nav === "cat" && (r.view === "c" || r.view === "i"))));
  const lc = cat.loanCount(), od = cat.overdueCount();
  $("#loanCount").textContent = lc ? (od ? `${lc} · ${od} באיחור` : lc) : "";
  $("#loanCount").classList.toggle("late-txt", od > 0);
  $("#labelCount").textContent = cat.labelCount() || "";
  const counts = folderCounts();
  const tree = (pid, depth) => childFolders(pid).map((f) => {
    const kids = childFolders(f.id).length > 0;
    const open = S.openFolders.has(f.id);
    return `<div class="tree-row${r.view === "folder" && r.id === f.id ? " active" : ""}" role="treeitem" tabindex="0" data-folder="${esc(f.id)}" ${kids ? `aria-expanded="${open}"` : ""}>
      <button class="tw ${kids ? (open ? "" : "closed") : "none"}" data-toggle="${esc(f.id)}" tabindex="-1" aria-hidden="true">${icon("chev-d")}</button>
      ${icon("folder")}<span>${esc(f.name)}</span>${counts.get(f.id) ? `<small class="muted" style="margin-inline-start:auto;font-size:.78rem">${counts.get(f.id)}</small>` : ""}
    </div>${kids && open ? `<div class="tree-children" role="group">${tree(f.id, depth + 1)}</div>` : ""}`;
  }).join("");
  $("#folderTree").innerHTML = tree(null, 0) || `<div class="tree-empty">אין עדיין תיקיות</div>`;

  const tags = allTags();
  $("#tagsHead").hidden = !tags.length;
  $("#tagCloud").innerHTML = tags.slice(0, 40).map(([t, n]) => `<button class="chip${S.tags.has(t) ? " on" : ""}" data-tag="${esc(t)}" title="${n} קבצים">${esc(t)}</button>`).join("");
  $("#tagList").innerHTML = tags.map(([t]) => `<option value="${esc(t)}">`).join("");

  const trashN = [...S.files.values()].filter((f) => f.deleted).length;
  $("#trashCount").textContent = trashN || "";
  const total = [...S.files.values()].reduce((s, f) => s + (f.size || 0), 0);
  $("#usage").innerHTML = `${liveFiles().length.toLocaleString("he-IL")} קבצים · ${fmtSize(total)}`;
}

function setContextButtons() {
  const v = S.route.view;
  const fileViews = ["root", "folder", "recent", "images", "docs", "trash"].includes(v);
  $("#toolbar").hidden = !fileViews;
  $$("[data-folder-only]").forEach((b) => (b.hidden = !(v === "root" || v === "folder") || isFiltering()));
  $$("[data-in-folder]").forEach((b) => (b.hidden = v !== "folder" || isFiltering()));
  $$("[data-trash-only]").forEach((b) => (b.hidden = v !== "trash"));
  $$("[data-not-trash]").forEach((b) => (b.hidden = v === "trash"));
}

function renderCrumbs() {
  const v = S.route.view; const sep = icon("chev-l");
  const titles = { recent: "הועלו לאחרונה", images: "תמונות", docs: "מסמכים", trash: "סל מחזור", members: "משתמשים והרשאות", activity: "יומן פעולות", settings: "הגדרות" };
  let html;
  if (cat.isCatView(v)) { $("#crumbs").innerHTML = cat.crumbs(S.route); return; }
  if (v === "folder") {
    const path = folderPath(S.route.id);
    html = `<a href="#/">הארכיון</a>` + path.map((f, i) => sep + (i === path.length - 1 ? `<span>${esc(f.name)}</span>` : `<a href="${folderHash(f.id)}">${esc(f.name)}</a>`)).join("");
  } else if (v === "root") html = isFiltering() ? `<span>תוצאות חיפוש</span>` : `<span>הארכיון</span>`;
  else html = `<span>${titles[v]}</span>`;
  $("#crumbs").innerHTML = html;
}

function renderFilters() {
  const v = S.route.view;
  if (!["root", "folder", "recent", "images", "docs", "trash"].includes(v)) { $("#filters").innerHTML = ""; return; }
  const years = [...new Set(liveFiles().map(yearOf))].sort().reverse();
  const kindOpts = v === "images" || v === "docs" ? "" : `<select id="kindSel" aria-label="סוג קובץ">
      <option value="">כל הסוגים</option><option value="image">תמונות</option><option value="docs">מסמכים</option>
      <option value="video">וידאו</option><option value="audio">שמע</option><option value="other">אחר</option></select>`;
  const yearSel = years.length > 1 ? `<select id="yearSel" aria-label="שנה"><option value="">כל השנים</option>${years.map((y) => `<option${S.yearFilter === y ? " selected" : ""}>${y}</option>`).join("")}</select>` : "";
  const tagChips = [...S.tags].map((t) => `<span class="chip on">${esc(t)}<button data-untag="${esc(t)}" aria-label="הסרת סינון ${esc(t)}">×</button></span>`).join("");
  const clear = isFiltering() ? `<button class="btn sm ghost" id="clearFilters">ניקוי סינון</button>` : "";
  $("#filters").innerHTML = kindOpts + yearSel + tagChips + clear;
  if ($("#kindSel")) $("#kindSel").value = S.kindFilter;
}

function cardHTML(f) {
  const k = KIND[f.kind] || KIND.other;
  const sel = S.selected.has(f.id);
  const th = f.thumbUrl ? `<img src="${esc(f.thumbUrl)}" alt="" loading="lazy">` : icon(k.icon);
  return `<article class="card${sel ? " sel" : ""}" data-file="${esc(f.id)}" draggable="${canEdit()}" tabindex="0" aria-label="${esc(f.name)}">
    <button class="selbox" data-sel="${esc(f.id)}" aria-label="בחירה" aria-pressed="${sel}">${icon("check")}</button>
    <div class="thumb${f.kind !== "image" ? " doc" : ""}">${th}</div>
    ${f.kind !== "image" ? `<span class="kind-badge">${esc(extOf(f.name) || k.label)}</span>` : ""}
    <div class="cap"><b title="${esc(f.name)}">${esc(f.name)}</b><small>${esc(f.docDate ? fmtDocDate(f.docDate) : fmtDate(f.uploadedAt))}</small></div>
  </article>`;
}
function rowHTML(f, showFolder) {
  const k = KIND[f.kind] || KIND.other; const sel = S.selected.has(f.id);
  return `<tr class="row${sel ? " sel" : ""}" data-file="${esc(f.id)}" draggable="${canEdit()}">
    <td><input type="checkbox" data-sel="${esc(f.id)}" ${sel ? "checked" : ""} aria-label="בחירה"></td>
    <td><div class="nm">${f.thumbUrl ? `<img src="${esc(f.thumbUrl)}" alt="" loading="lazy">` : `<span class="ico">${icon(k.icon)}</span>`}<b title="${esc(f.name)}">${esc(f.name)}</b></div></td>
    ${showFolder ? `<td class="hide-sm">${esc(folderLabel(f.folderId))}</td>` : ""}
    <td class="tags hide-sm">${(f.tags || []).map((t) => `<span class="chip">${esc(t)}</span>`).join("")}</td>
    <td class="hide-sm">${esc(fmtDocDate(f.docDate))}</td>
    <td class="hide-sm">${esc(fmtDate(f.uploadedAt))}</td>
    <td class="hide-sm">${fmtSize(f.size)}</td></tr>`;
}

function renderMain() {
  renderCrumbs(); setContextButtons(); renderFilters();
  const v = S.route.view; const c = $("#content");
  if (v === "members") return renderMembers(c);
  if (v === "activity") return renderActivity(c);
  if (v === "settings") return renderSettings(c);
  if (cat.isCatView(v)) { $("#bulkbar").hidden = true; return cat.render(c, S.route); }

  if (v === "folder" && !S.folders.has(S.route.id)) {
    c.innerHTML = `<div class="empty">${icon("folder")}<h3>התיקייה לא נמצאה</h3><p>ייתכן שנמחקה.</p><a class="btn" href="#/">חזרה לארכיון</a></div>`; return;
  }

  const filtering = isFiltering();
  let folders = []; let files;
  if (v === "root" || v === "folder") {
    const fid = v === "folder" ? S.route.id : null;
    if (filtering) {
      const scope = fid ? descendantIds(fid) : null;
      files = applyFilters(liveFiles().filter((f) => !scope || scope.has(f.folderId)));
      const words = norm(S.search).split(/\s+/).filter(Boolean);
      if (words.length && !S.tags.size && !S.kindFilter && !S.yearFilter)
        folders = [...S.folders.values()].filter((f) => (!scope || scope.has(f.id)) && words.every((w) => norm(f.name).includes(w)));
    } else {
      folders = childFolders(fid);
      files = liveFiles().filter((f) => (f.folderId || null) === fid && !(fid === null && f.linkId));
    }
    files = sortFiles(files);
  } else if (v === "recent") {
    files = applyFilters(liveFiles()).sort((a, b) => ms(b.uploadedAt) - ms(a.uploadedAt)).slice(0, 100);
  } else if (v === "images") files = sortFiles(applyFilters(liveFiles().filter((f) => f.kind === "image")));
  else if (v === "docs") files = sortFiles(applyFilters(liveFiles().filter((f) => DOC_KINDS.has(f.kind))));
  else if (v === "trash") files = applyFilters([...S.files.values()].filter((f) => f.deleted)).sort((a, b) => ms(b.deletedAt) - ms(a.deletedAt));

  S.visibleImages = files.filter((f) => f.kind === "image");
  S.currentList = files;
  const showFolder = filtering || ["recent", "images", "docs", "trash"].includes(v);
  const counts = folderCounts();
  let html = "";
  if (folders.length) {
    html += `<div class="section-title">תיקיות</div><div class="folders">` + folders.map((f) => {
      const sub = childFolders(f.id).length; const n = counts.get(f.id) || 0;
      return `<button class="folder-card" data-folder="${esc(f.id)}">${icon("folder")}<div><b>${esc(f.name)}</b><small>${n} קבצים${sub ? ` · ${sub} תיקיות` : ""}${filtering ? ` · ${esc(folderLabel(f.parentId))}` : ""}</small></div></button>`;
    }).join("") + `</div>`;
  }
  if (files.length) {
    const shown = files.slice(0, S.shown);
    html += `<div class="section-title">${filtering ? `${files.length} קבצים נמצאו` : v === "trash" ? `${files.length} קבצים בסל (נמחקים לצמיתות רק על ידי מנהל)` : `קבצים (${files.length})`}</div>`;
    if (S.layout === "grid") html += `<div class="grid">${shown.map(cardHTML).join("")}</div>`;
    else html += `<table class="table"><thead><tr><th style="width:32px"><input type="checkbox" id="selAll" aria-label="בחירת הכל"></th><th>שם</th>${showFolder ? `<th class="hide-sm">תיקייה</th>` : ""}<th class="hide-sm">תגיות</th><th class="hide-sm">תאריך מסמך</th><th class="hide-sm">הועלה</th><th class="hide-sm">גודל</th></tr></thead><tbody>${shown.map((f) => rowHTML(f, showFolder)).join("")}</tbody></table>`;
    if (files.length > S.shown) html += `<div class="more"><button class="btn" id="showMore">הצגת עוד ${Math.min(200, files.length - S.shown)}</button></div>`;
  }
  const catN = filtering && S.search.trim() && (v === "root" || v === "folder") ? cat.countMatches() : 0;
  if (catN) html = `<div class="hint-bar">${icon("box")}<span>נמצאו גם ${catN.toLocaleString("he-IL")} רשומות בקטלוג הפיזי</span><a class="btn sm" href="#/cat">הצגה</a></div>` + html;
  if (!folders.length && !files.length && !catN) {
    if (filtering) html = `<div class="empty">${icon("search")}<h3>לא נמצאו תוצאות</h3><p>נסה מילה אחרת או נקה את הסינון.</p></div>`;
    else if (v === "trash") html = `<div class="empty">${icon("trash")}<h3>הסל ריק</h3></div>`;
    else if (v === "root" || v === "folder") html = `<div class="empty">${icon(v === "folder" ? "folder" : "home")}<h3>${v === "folder" ? "התיקייה ריקה" : "הארכיון עדיין ריק"}</h3><p>${canEdit() ? "גרור לכאן קבצים, או השתמש בכפתור ההעלאה." : "עוד לא הועלו קבצים."}</p>${canEdit() ? `<button class="btn primary" data-action="upload">${icon("upload")}העלאת קבצים</button>` : ""}</div>`;
    else html = `<div class="empty">${icon("file")}<h3>אין קבצים להצגה</h3></div>`;
  }
  c.innerHTML = html;
  c.classList.toggle("selecting", S.selected.size > 0);
  renderBulk();
}

function renderBulk() {
  const n = S.selected.size;
  $("#bulkbar").hidden = n === 0;
  $("#bulkCount").textContent = `${n} נבחרו`;
  $("#content").classList.toggle("selecting", n > 0);
}

/* ---------------- drawer ---------------- */
function openDrawer(id) { S.drawerId = id; renderDrawer(); $("#drawer").hidden = false; }
function closeDrawer() { S.drawerId = null; $("#drawer").hidden = true; $("#dPreview").innerHTML = ""; }
$("[data-close-drawer]").addEventListener("click", closeDrawer);

let tagDraft = [];
function renderDrawer() {
  const f = S.files.get(S.drawerId);
  if (!f) { closeDrawer(); return; }
  $("#dTitle").textContent = f.name;
  const k = KIND[f.kind] || KIND.other;
  const pv = $("#dPreview");
  const key = f.id + "|" + f.url;
  if (pv.dataset.key !== key) {
    pv.dataset.key = key;
    if (f.kind === "image") pv.innerHTML = `<img src="${esc(f.thumbUrl || f.url)}" data-full="${esc(f.url)}" alt="${esc(f.description || f.name)}">`;
    else if (f.kind === "pdf") pv.innerHTML = `<iframe src="${esc(f.url)}#view=FitH" title="${esc(f.name)}"></iframe>`;
    else if (f.kind === "video") pv.innerHTML = `<video src="${esc(f.url)}" controls preload="metadata"></video>`;
    else if (f.kind === "audio") pv.innerHTML = `<audio src="${esc(f.url)}" controls preload="metadata"></audio>`;
    else pv.innerHTML = f.thumbUrl ? `<img src="${esc(f.thumbUrl)}" alt="">` : `<div class="ico">${icon(k.icon)}</div>`;
    if (f.kind === "image") { const im = $("img", pv); const full = new Image(); full.onload = () => { if (pv.dataset.key === key) im.src = f.url; }; full.src = f.url; }
  }
  const a = [];
  if (!f.deleted) {
    if (f.kind === "image") a.push(`<button class="btn sm" data-d="zoom">${icon("image")}הגדלה</button>`);
    a.push(`<a class="btn sm" href="${esc(f.url)}" target="_blank" rel="noopener">${icon("open")}פתיחה</a>`);
    a.push(`<button class="btn sm" data-d="download">${icon("download")}הורדה</button>`);
    if (f.linkId && cat.linkInfo(f.linkId)) {
      const li = cat.linkInfo(f.linkId);
      a.push(`<a class="btn sm" href="${li.href}" title="${esc(li.title)}">${icon(li.icon)}${esc(li.label)}</a>`);
      if (canEdit()) a.push(`<button class="btn sm ghost" data-d="unlink">ביטול שיוך</button>`);
    } else if (canEdit()) a.push(`<button class="btn sm" data-d="link">${icon("link")}שיוך לקטלוג</button>`);
    if (canEdit()) a.push(`<button class="btn sm danger" data-d="trash">${icon("trash")}לסל</button>`);
  } else {
    if (canEdit()) a.push(`<button class="btn sm" data-d="restore">${icon("restore")}שחזור</button>`);
    if (isAdmin()) a.push(`<button class="btn sm danger" data-d="purge">${icon("trash")}מחיקה לצמיתות</button>`);
  }
  $("#dActions").innerHTML = a.join("");

  const form = $("#dForm");
  if (form.dataset.id !== f.id || !form.contains(document.activeElement)) {
    form.dataset.id = f.id;
    form.name.value = f.name; form.description.value = f.description || ""; form.docDate.value = f.docDate || "";
    form.folderId.innerHTML = folderOptions(f.folderId);
    tagDraft = [...(f.tags || [])]; renderTagDraft();
  }
  const ro = !canEdit() || f.deleted;
  $$("input, textarea, select", form).forEach((el) => (el.disabled = ro));
  $("button[type=submit]", form).hidden = ro;

  $("#dMeta").innerHTML = [
    ["סוג", `${k.label}${extOf(f.name) ? " · " + extOf(f.name) : ""}`], ["גודל", fmtSize(f.size)],
    f.width ? ["מידות", `${f.width} × ${f.height}`] : null,
    ["מיקום", folderLabel(f.folderId)], ["הועלה", fmtDateTime(f.uploadedAt)], ["על ידי", f.uploaderName || f.uploadedBy],
    f.updatedAt ? ["עודכן", `${fmtDateTime(f.updatedAt)}${f.updatedByName ? " · " + f.updatedByName : ""}`] : null,
    f.deleted ? ["הועבר לסל", `${fmtDateTime(f.deletedAt)}${f.deletedByName ? " · " + f.deletedByName : ""}`] : null
  ].filter(Boolean).map(([t, d]) => `<dt>${t}</dt><dd>${esc(d)}</dd>`).join("");
}
function folderOptions(selected, excludeSet = null) {
  const out = [`<option value="">ראשי (ללא תיקייה)</option>`];
  const walk = (pid, depth) => childFolders(pid).forEach((f) => {
    if (excludeSet?.has(f.id)) return;
    out.push(`<option value="${esc(f.id)}"${f.id === selected ? " selected" : ""}>${"  ".repeat(depth * 2)}${esc(f.name)}</option>`);
    walk(f.id, depth + 1);
  });
  walk(null, 0); return out.join("");
}
function renderTagDraft() {
  const box = $("#dTags"); const input = $("input", box);
  $$(".chip", box).forEach((c) => c.remove());
  tagDraft.forEach((t) => input.insertAdjacentHTML("beforebegin", `<span class="chip">${esc(t)}${canEdit() ? `<button type="button" data-rmtag="${esc(t)}" aria-label="הסרת ${esc(t)}">×</button>` : ""}</span>`));
}
const cleanTag = (t) => t.replace(/[,#]/g, " ").trim().replace(/\s+/g, " ").slice(0, 40);
$("#dTags input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === ",") {
    e.preventDefault(); const t = cleanTag(e.target.value);
    if (t && !tagDraft.includes(t)) { tagDraft.push(t); renderTagDraft(); }
    e.target.value = "";
  } else if (e.key === "Backspace" && !e.target.value && tagDraft.length) { tagDraft.pop(); renderTagDraft(); }
});
$("#dTags").addEventListener("click", (e) => {
  const b = e.target.closest("[data-rmtag]"); if (!b) { $("#dTags input").focus(); return; }
  tagDraft = tagDraft.filter((t) => t !== b.dataset.rmtag); renderTagDraft();
});
$("#dForm").addEventListener("submit", async (e) => {
  e.preventDefault(); const form = e.target; const f = S.files.get(form.dataset.id); if (!f) return;
  const pending = cleanTag($("#dTags input").value); if (pending && !tagDraft.includes(pending)) tagDraft.push(pending); $("#dTags input").value = "";
  const data = {
    name: form.name.value.trim() || f.name, description: form.description.value.trim(), docDate: form.docDate.value || "",
    folderId: form.folderId.value || null, tags: tagDraft, updatedAt: serverTimestamp(), updatedBy: S.email, updatedByName: displayName()
  };
  try {
    await updateDoc(doc(db, "files", f.id), data);
    if ((f.folderId || null) !== data.folderId) logActivity("move", f.name, folderLabel(data.folderId));
    else logActivity("edit", f.name);
    toast("נשמר"); form.dataset.id = ""; renderDrawer();
  } catch (err) { toast(errMsg(err), true); }
});
$("#dActions").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-d]"); if (!b) return; const f = S.files.get(S.drawerId); if (!f) return;
  const act = b.dataset.d;
  if (act === "zoom") openLightbox(f.id);
  if (act === "download") downloadFile(f);
  if (act === "trash") await trashFiles([f.id]);
  if (act === "link") await cat.linkFileTo(f);
  if (act === "unlink") { try { await updateDoc(doc(db, "files", f.id), { linkId: null }); toast("השיוך בוטל"); } catch (err) { toast(errMsg(err), true); } }
  if (act === "restore") await restoreFiles([f.id]);
  if (act === "purge") { if (await confirmDlg("מחיקה לצמיתות", `הקובץ "${esc(f.name)}" יימחק לצמיתות ולא ניתן יהיה לשחזר אותו.`, "מחיקה")) { await purgeFiles([f.id]); closeDrawer(); } }
});
$("#dPreview").addEventListener("click", (e) => { if (e.target.matches("img[data-full]")) openLightbox(S.drawerId); });

async function downloadFile(f) {
  try {
    const res = await fetch(f.url); if (!res.ok) throw new Error();
    const blob = await res.blob(); const u = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: u, download: f.name }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  } catch { window.open(f.url, "_blank", "noopener"); }
}

/* ---------------- lightbox ---------------- */
function openLightbox(id) {
  let list = S.visibleImages; let i = list.findIndex((f) => f.id === id);
  if (i < 0) { list = [S.files.get(id)]; i = 0; S.visibleImages = list; }
  S.lbIndex = i; showLb(); $("#lightbox").hidden = false; $(".lb-close").focus();
}
function showLb() {
  const list = S.visibleImages; const f = list[S.lbIndex]; if (!f) return;
  $("#lbImg").src = f.url; $("#lbImg").alt = f.description || f.name;
  $("#lbCap").textContent = `${f.name}${f.docDate ? " · " + fmtDocDate(f.docDate) : ""}${f.description ? " — " + f.description : ""}  (${S.lbIndex + 1}/${list.length})`;
  $(".lb-prev").hidden = $(".lb-next").hidden = list.length < 2;
}
function lbStep(d) { const n = S.visibleImages.length; S.lbIndex = (S.lbIndex + d + n) % n; showLb(); }
const closeLb = () => { $("#lightbox").hidden = true; $("#lbImg").src = ""; };
$("#lightbox").addEventListener("click", (e) => {
  const b = e.target.closest("[data-lb]");
  if (b) { const a = b.dataset.lb; if (a === "close") closeLb(); if (a === "prev") lbStep(-1); if (a === "next") lbStep(1); }
  else if (e.target.id === "lightbox") closeLb();
});
document.addEventListener("keydown", (e) => {
  if (!$("#lightbox").hidden) {
    if (e.key === "Escape") closeLb();
    if (e.key === "ArrowRight") lbStep(-1);
    if (e.key === "ArrowLeft") lbStep(1);
    return;
  }
  if (e.key === "Escape" && !$("#dlg").open) {
    if (S.drawerId) closeDrawer(); else if (S.selected.size) { S.selected.clear(); renderMain(); }
  }
  if (e.key === "/" && !e.target.closest("input, textarea, select")) { e.preventDefault(); $("#searchInput").focus(); }
});

/* ---------------- file operations ---------------- */
async function batched(ids, fn) {
  for (let i = 0; i < ids.length; i += 400) {
    const b = writeBatch(db); ids.slice(i, i + 400).forEach((id) => fn(b, doc(db, "files", id))); await b.commit();
  }
}
async function trashFiles(ids) {
  try {
    await batched(ids, (b, r) => b.update(r, { deleted: true, deletedAt: serverTimestamp(), deletedBy: S.email, deletedByName: displayName() }));
    logActivity("trash", ids.length === 1 ? S.files.get(ids[0])?.name : `${ids.length} קבצים`);
    toast(ids.length === 1 ? "הקובץ הועבר לסל" : `${ids.length} קבצים הועברו לסל`);
    S.selected.clear(); if (ids.includes(S.drawerId)) closeDrawer(); renderMain();
  } catch (err) { toast(errMsg(err), true); }
}
async function restoreFiles(ids) {
  try {
    await batched(ids, (b, r) => {
      const f = S.files.get(r.id);
      b.update(r, { deleted: false, deletedAt: null, ...(f?.folderId && !S.folders.has(f.folderId) ? { folderId: null } : {}) });
    });
    logActivity("restore", ids.length === 1 ? S.files.get(ids[0])?.name : `${ids.length} קבצים`);
    toast("שוחזר"); S.selected.clear(); renderMain();
  } catch (err) { toast(errMsg(err), true); }
}
async function purgeFiles(ids) {
  let ok = 0;
  for (const id of ids) {
    const f = S.files.get(id); if (!f) continue;
    try {
      await deleteObject(ref(storage, f.path)).catch((e) => { if (e.code !== "storage/object-not-found") throw e; });
      if (f.thumbPath) await deleteObject(ref(storage, f.thumbPath)).catch(() => {});
      await deleteDoc(doc(db, "files", id)); ok++;
    } catch (err) { toast(errMsg(err), true); }
  }
  if (ok) { logActivity("purge", ids.length === 1 ? S.files.get(ids[0])?.name || "קובץ" : `${ok} קבצים`); toast(`${ok} קבצים נמחקו לצמיתות`); }
  S.selected.clear(); renderMain();
}
async function moveFiles(ids, folderId) {
  try {
    await batched(ids, (b, r) => b.update(r, { folderId: folderId || null, updatedAt: serverTimestamp(), updatedBy: S.email, updatedByName: displayName() }));
    logActivity("move", ids.length === 1 ? S.files.get(ids[0])?.name : `${ids.length} קבצים`, folderLabel(folderId));
    toast(`הועבר אל ${folderLabel(folderId)}`); S.selected.clear(); renderMain();
  } catch (err) { toast(errMsg(err), true); }
}

/* ---------------- folders ---------------- */
async function newFolder() {
  const parent = S.route.view === "folder" ? S.route.id : null;
  const r = await ask({ title: "תיקייה חדשה", body: `<label>שם התיקייה<input name="name" required maxlength="120"></label><label>בתוך<select name="parent">${folderOptions(parent)}</select></label>`, ok: "יצירה" });
  if (!r) return; const name = r.get("name").trim(); if (!name) return;
  const pid = r.get("parent") || null;
  if (childFolders(pid).some((f) => f.name === name)) { toast("כבר קיימת תיקייה בשם הזה במקום הזה", true); return; }
  try {
    const d = await addDoc(collection(db, "folders"), { name, parentId: pid, createdAt: serverTimestamp(), createdBy: S.email });
    if (pid) S.openFolders.add(pid); saveOpen();
    logActivity("folder-create", name, folderLabel(pid)); go(folderHash(d.id));
  } catch (err) { toast(errMsg(err), true); }
}
async function renameFolder() {
  const f = S.folders.get(S.route.id); if (!f) return;
  const ex = descendantIds(f.id);
  const r = await ask({ title: "עריכת תיקייה", body: `<label>שם<input name="name" required maxlength="120" value="${esc(f.name)}"></label><label>מיקום<select name="parent">${folderOptions(f.parentId, ex)}</select></label>` });
  if (!r) return; const name = r.get("name").trim(); const pid = r.get("parent") || null;
  if (!name) return;
  try {
    await updateDoc(doc(db, "folders", f.id), { name, parentId: pid });
    logActivity("folder-edit", name, name !== f.name ? `שם קודם: ${f.name}` : folderLabel(pid)); toast("עודכן");
  } catch (err) { toast(errMsg(err), true); }
}
async function deleteFolder() {
  const f = S.folders.get(S.route.id); if (!f) return;
  if (childFolders(f.id).length || liveFiles().some((x) => x.folderId === f.id)) { toast("אפשר למחוק רק תיקייה ריקה. העבר או מחק קודם את התוכן.", true); return; }
  if (!(await confirmDlg("מחיקת תיקייה", `למחוק את התיקייה "${esc(f.name)}"?`, "מחיקה"))) return;
  try { await deleteDoc(doc(db, "folders", f.id)); logActivity("folder-delete", f.name); go(folderHash(f.parentId)); toast("התיקייה נמחקה"); }
  catch (err) { toast(errMsg(err), true); }
}
const saveOpen = () => localStorage.setItem("gz.open", JSON.stringify([...S.openFolders]));

/* ---------------- upload ---------------- */
const MAX = 200 * 1024 * 1024;
const queue = []; let active = 0;
function uploadTarget() { return S.route.view === "folder" && S.folders.has(S.route.id) ? S.route.id : null; }
function uploadCtx() {
  const r = S.route; const n = (r.view === "c" || r.view === "i") ? cat.getNode(r.id) : null;
  if (n) return { folderId: null, linkId: n.id, html: `שחרר כאן כדי לצרף ל<strong>${esc(cat.nodeLabel(n))}</strong>` };
  return { folderId: uploadTarget(), linkId: null, html: `שחרר כאן כדי להעלות לתיקייה <strong>${esc(folderLabel(uploadTarget()))}</strong>` };
}
function enqueue(fileList, ctx = uploadCtx()) {
  const { folderId, linkId } = ctx;
  if (!canEdit()) return;
  const files = [...fileList].filter((f) => f.size > 0 || f.type);
  if (!files.length) return;
  $("#queue").hidden = false;
  for (const file of files) {
    const li = document.createElement("li");
    li.innerHTML = `<div class="row"><span>${esc(file.name)}</span><span class="st">ממתין</span></div><div class="pb"><i></i></div>`;
    $("#queueList").prepend(li);
    if (file.size > MAX) { li.classList.add("err"); $(".st", li).textContent = "גדול מ-200MB"; continue; }
    queue.push({ file, folderId, linkId, li });
  }
  updateQueueTitle(); pump();
}
function updateQueueTitle() {
  const left = queue.length + active;
  $("#queueTitle").textContent = left ? `מעלה ${left} קבצים…` : "ההעלאה הסתיימה";
}
function pump() { while (active < 3 && queue.length) { active++; uploadOne(queue.shift()).finally(() => { active--; updateQueueTitle(); pump(); }); } updateQueueTitle(); }
$("#queueClose").addEventListener("click", () => { if (!queue.length && !active) { $("#queue").hidden = true; $("#queueList").innerHTML = ""; } else toast("ההעלאה עדיין בתהליך"); });

async function uploadOne({ file, folderId, linkId, li }) {
  const st = $(".st", li); const bar = $(".pb i", li);
  const id = doc(collection(db, "files")).id;
  const safe = file.name.replace(/[\/\\#?\[\]*]/g, "_").slice(0, 180) || "file";
  const path = `files/${id}/${safe}`;
  const kind = kindOf(file.type, file.name);
  try {
    st.textContent = "מכין…";
    const thumb = await makeThumb(file, kind).catch(() => null);
    const task = uploadBytesResumable(ref(storage, path), file, { contentType: file.type || "application/octet-stream" });
    await new Promise((res, rej) => task.on("state_changed", (s) => {
      const p = Math.round((s.bytesTransferred / s.totalBytes) * 100); bar.style.width = p + "%"; st.textContent = p + "%";
    }, rej, res));
    const url = await getDownloadURL(task.snapshot.ref);
    let thumbUrl = "", thumbPath = "";
    if (thumb?.blob) {
      thumbPath = `thumbs/${id}`;
      try { await uploadBytes(ref(storage, thumbPath), thumb.blob, { contentType: "image/jpeg" }); thumbUrl = await getDownloadURL(ref(storage, thumbPath)); }
      catch { thumbPath = ""; }
    }
    const lm = file.lastModified ? new Date(file.lastModified) : new Date();
    const docDate = `${lm.getFullYear()}-${String(lm.getMonth() + 1).padStart(2, "0")}-${String(lm.getDate()).padStart(2, "0")}`;
    await setDoc(doc(db, "files", id), {
      name: file.name, folderId: folderId || null, mime: file.type || "", kind, size: file.size, path, url, thumbPath, thumbUrl,
      width: thumb?.w || null, height: thumb?.h || null, tags: [], description: "", docDate,
      uploadedBy: S.email, uploaderName: displayName(), uploadedAt: serverTimestamp(), deleted: false, linkId: linkId || null
    });
    li.classList.add("done"); st.textContent = "הועלה"; bar.style.width = "100%";
    uploadedBatch.push(file.name); flushUploadLog();
  } catch (err) {
    console.error(err); li.classList.add("err"); st.textContent = errMsg(err);
  }
}
let uploadedBatch = []; let logTimer;
function flushUploadLog() {
  clearTimeout(logTimer);
  logTimer = setTimeout(() => {
    if (!uploadedBatch.length) return;
    const n = uploadedBatch.length; const first = uploadedBatch[0]; uploadedBatch = [];
    logActivity("upload", n === 1 ? first : `${n} קבצים`, folderLabel(uploadTarget()));
  }, 1500);
}

async function makeThumb(file, kind) {
  const W = 480;
  const toBlob = (canvas) => new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.82));
  if (kind === "image") {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const sc = Math.min(1, W / Math.max(bmp.width, bmp.height) * 1.4);
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const out = { blob: await toBlob(c), w: bmp.width, h: bmp.height }; bmp.close?.(); return out;
  }
  if (kind === "pdf" && file.size < 60 * 1024 * 1024) {
    const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs";
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await pdf.getPage(1);
    const v1 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: W / v1.width });
    const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const out = { blob: await toBlob(c) }; pdf.destroy(); return out;
  }
  return null;
}

/* drag & drop from desktop */
let dragDepth = 0;
const isFileDrag = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
window.addEventListener("dragenter", (e) => {
  if (!isFileDrag(e) || !canEdit() || $("#appView").hidden) return;
  dragDepth++; $("#dzText").innerHTML = uploadCtx().html; $("#dropzone").hidden = false;
});
window.addEventListener("dragleave", (e) => { if (!isFileDrag(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $("#dropzone").hidden = true; });
window.addEventListener("dragover", (e) => { if (isFileDrag(e) || e.dataTransfer?.types.includes("application/x-gz")) e.preventDefault(); });
window.addEventListener("drop", (e) => {
  if (!isFileDrag(e)) return; e.preventDefault(); dragDepth = 0; $("#dropzone").hidden = true;
  if (canEdit() && !$("#appView").hidden) enqueue(e.dataTransfer.files);
});
$("#fileInput").addEventListener("change", (e) => { enqueue(e.target.files); e.target.value = ""; });

/* internal drag: cards → folders */
document.addEventListener("dragstart", (e) => {
  const card = e.target.closest?.("[data-file]"); if (!card || !canEdit()) return;
  const id = card.dataset.file; const ids = S.selected.has(id) ? [...S.selected] : [id];
  e.dataTransfer.setData("application/x-gz", JSON.stringify(ids)); e.dataTransfer.effectAllowed = "move";
});
document.addEventListener("dragover", (e) => {
  const t = e.target.closest?.("[data-folder]"); if (!t || !e.dataTransfer.types.includes("application/x-gz")) return;
  e.preventDefault(); $$(".drop").forEach((x) => x !== t && x.classList.remove("drop")); t.classList.add("drop");
});
document.addEventListener("dragleave", (e) => { const t = e.target.closest?.("[data-folder]"); if (t && !t.contains(e.relatedTarget)) t.classList.remove("drop"); });
document.addEventListener("drop", (e) => {
  const t = e.target.closest?.("[data-folder]"); const raw = e.dataTransfer.getData("application/x-gz");
  $$(".drop").forEach((x) => x.classList.remove("drop"));
  if (!t || !raw) return; e.preventDefault(); e.stopPropagation();
  const ids = JSON.parse(raw).filter((id) => S.files.get(id)?.folderId !== t.dataset.folder);
  if (ids.length) moveFiles(ids, t.dataset.folder);
});

/* ---------------- global clicks ---------------- */
document.addEventListener("click", async (e) => {
  const act = e.target.closest("[data-action]")?.dataset.action;
  if (act === "upload") { $("#fileInput").click(); return; }
  if (act === "new-folder") return newFolder();
  if (act === "rename-folder") return renameFolder();
  if (act === "delete-folder") return deleteFolder();
  if (act === "empty-trash") {
    const ids = [...S.files.values()].filter((f) => f.deleted).map((f) => f.id);
    if (!ids.length) return;
    if (await confirmDlg("ריקון סל המחזור", `${ids.length} קבצים יימחקו לצמיתות. לא ניתן לבטל פעולה זו.`, "מחיקה לצמיתות")) purgeFiles(ids);
    return;
  }
  if (act === "logout") { closeUserMenu(); return signOut(auth); }
  if (act === "rename-self") {
    closeUserMenu();
    const r = await ask({ title: "השם שלך", body: `<label>שם מלא<input name="name" required maxlength="80" value="${esc(displayName())}"></label>` });
    if (!r) return; const name = r.get("name").trim(); if (!name) return;
    try { await updateDoc(doc(db, "members", S.email), { name }); S.member.name = name; $("#userName").textContent = name; $("#userAvatar").textContent = name.charAt(0); toast("עודכן"); }
    catch (err) { toast(errMsg(err), true); }
    return;
  }

  const tw = e.target.closest("[data-toggle]");
  if (tw) { e.stopPropagation(); const id = tw.dataset.toggle; S.openFolders.has(id) ? S.openFolders.delete(id) : S.openFolders.add(id); saveOpen(); renderSidebar(); return; }
  const fo = e.target.closest("[data-folder]");
  if (fo) { clearFilterState(); go(folderHash(fo.dataset.folder)); return; }

  const tag = e.target.closest("[data-tag]");
  if (tag) {
    const t = tag.dataset.tag; S.tags.has(t) ? S.tags.delete(t) : S.tags.add(t);
    const v = S.route.view;
    if (["root", "folder", "recent", "images", "docs", "cat", "c"].includes(v)) renderAll();
    else go(cat.isCatView(v) ? "#/cat" : "#/");
    closeSidebar(); return;
  }
  const untag = e.target.closest("[data-untag]");
  if (untag) { S.tags.delete(untag.dataset.untag); renderAll(); return; }
  if (e.target.id === "clearFilters") { clearFilterState(); renderAll(); return; }
  if (e.target.id === "showMore") { S.shown += 200; renderMain(); return; }

  const sel = e.target.closest("[data-sel]");
  if (sel) { e.stopPropagation(); toggleSel(sel.dataset.sel); return; }
  if (e.target.id === "selAll") { const all = S.currentList.slice(0, S.shown).map((f) => f.id); const on = e.target.checked; all.forEach((id) => on ? S.selected.add(id) : S.selected.delete(id)); renderMain(); return; }
  const card = e.target.closest("[data-file]");
  if (card && e.target.closest("#content")) {
    if (S.selected.size || e.ctrlKey || e.metaKey) { toggleSel(card.dataset.file); return; }
    const f = S.files.get(card.dataset.file);
    if (f.kind === "image" && !f.deleted && e.detail === 2) { openLightbox(f.id); return; }
    openDrawer(f.id); return;
  }

  const bulk = e.target.closest("[data-bulk]")?.dataset.bulk;
  if (bulk) {
    const ids = [...S.selected];
    if (bulk === "clear") { S.selected.clear(); renderMain(); }
    if (bulk === "trash") trashFiles(ids);
    if (bulk === "restore") restoreFiles(ids);
    if (bulk === "purge" && await confirmDlg("מחיקה לצמיתות", `${ids.length} קבצים יימחקו לצמיתות.`, "מחיקה")) purgeFiles(ids);
    if (bulk === "move") {
      const r = await ask({ title: `העברת ${ids.length} קבצים`, body: `<label>לתיקייה<select name="to">${folderOptions(S.route.view === "folder" ? S.route.id : null)}</select></label>`, ok: "העברה" });
      if (r) moveFiles(ids, r.get("to") || null);
    }
    if (bulk === "tag") {
      const r = await ask({ title: `תגית ל-${ids.length} קבצים`, body: `<label>תגית<input name="tag" list="tagList" required maxlength="40"></label>`, ok: "הוספה" });
      const t = r && cleanTag(r.get("tag")); if (!t) return;
      try { await batched(ids, (b, rf) => b.update(rf, { tags: arrayUnion(t) })); toast(`התגית "${t}" נוספה`); S.selected.clear(); renderMain(); }
      catch (err) { toast(errMsg(err), true); }
    }
  }
});
document.addEventListener("dblclick", (e) => {
  const card = e.target.closest("#content [data-file]"); if (!card || S.selected.size) return;
  const f = S.files.get(card.dataset.file); if (f?.kind === "image" && !f.deleted) openLightbox(f.id);
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const el = e.target;
  if (el.matches?.(".card, .tree-row")) { e.preventDefault(); el.click(); }
});
function toggleSel(id) { S.selected.has(id) ? S.selected.delete(id) : S.selected.add(id); renderMain(); }
function clearFilterState() { S.search = ""; $("#searchInput").value = ""; S.tags.clear(); S.kindFilter = ""; S.yearFilter = ""; }

let searchTimer;
$("#searchInput").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    S.search = e.target.value; S.shown = 200;
    const v = S.route.view;
    if (v === "cat" || v === "c") { renderAll(); return; }
    if (cat.isCatView(v)) { go("#/cat"); return; }
    if (!["root", "folder", "recent", "images", "docs", "trash"].includes(v)) { go("#/"); return; }
    renderAll();
  }, 180);
});
$("#filters").addEventListener("change", (e) => {
  if (e.target.id === "kindSel") S.kindFilter = e.target.value;
  if (e.target.id === "yearSel") S.yearFilter = e.target.value;
  renderAll();
});
$("#sortSel").addEventListener("change", (e) => { S.sort = e.target.value; localStorage.setItem("gz.sort", S.sort); renderMain(); });
$$("[data-view]").forEach((b) => b.addEventListener("click", () => { S.layout = b.dataset.view; localStorage.setItem("gz.layout", S.layout); setLayoutButtons(); renderMain(); }));
function setLayoutButtons() { $$("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === S.layout))); }

/* user menu & mobile sidebar */
const closeUserMenu = () => { $("#userMenu").hidden = true; $("#userBtn").setAttribute("aria-expanded", "false"); };
$("#userBtn").addEventListener("click", (e) => { e.stopPropagation(); const m = $("#userMenu"); m.hidden = !m.hidden; $("#userBtn").setAttribute("aria-expanded", String(!m.hidden)); });
document.addEventListener("click", (e) => { if (!e.target.closest(".user")) closeUserMenu(); });
const closeSidebar = () => { $("#sidebar").classList.remove("open"); $("#scrim").classList.remove("open"); };
$("#menuBtn").addEventListener("click", () => { $("#sidebar").classList.toggle("open"); $("#scrim").classList.toggle("open"); });
$("#scrim").addEventListener("click", closeSidebar);

/* ---------------- admin: members ---------------- */
function renderMembers(c) {
  const list = [...S.members].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, "he"));
  c.innerHTML = `
  <div class="panel"><h3>הוספת משתמש</h3>
    <p class="help">הוסף כאן את כתובת האימייל, ואז בקש מהמשתמש להיכנס לארכיון ולבחור "הרשמה" עם אותה כתובת (או להיכנס עם Google). רק כתובות שמופיעות ברשימה יכולות לגשת.</p>
    <form id="addMember" class="form-row">
      <label>אימייל<input type="email" name="email" required></label>
      <label>שם<input name="name" maxlength="80"></label>
      <label style="flex:0 0 140px">הרשאה<select name="role"><option value="viewer">צופה</option><option value="editor">עורך</option><option value="admin">מנהל</option></select></label>
      <button class="btn primary">הוספה</button>
    </form>
    <p class="help" style="margin:12px 0 0"><b>צופה</b> — צפייה, חיפוש והורדה. <b>עורך</b> — גם העלאה, עריכת פרטים, תיקיות והעברה לסל. <b>מנהל</b> — גם משתמשים, מחיקה לצמיתות והגדרות.</p>
  </div>
  <table class="table"><thead><tr><th>משתמש</th><th>הרשאה</th><th class="hide-sm">כניסה אחרונה</th><th>מצב</th><th></th></tr></thead><tbody>
  ${list.map((m) => {
    const self = m.email === S.email;
    return `<tr data-member="${esc(m.email)}"><td><b>${esc(m.name || "—")}</b><br><small class="muted">${esc(m.email)}</small></td>
      <td>${self ? `<span class="role-tag ${m.role}">${ROLE_LABEL[m.role]}</span>` : `<select data-mrole aria-label="הרשאה">${["viewer", "editor", "admin"].map((r) => `<option value="${r}"${m.role === r ? " selected" : ""}>${ROLE_LABEL[r]}</option>`).join("")}</select>`}</td>
      <td class="hide-sm">${m.lastSeen ? esc(fmtDateTime(m.lastSeen)) : `<span class="muted">טרם נכנס</span>`}</td>
      <td>${m.active ? "פעיל" : `<span class="role-tag off">מושבת</span>`}</td>
      <td style="white-space:nowrap">${self ? `<small class="muted">זה אתה</small>` : `<button class="btn sm" data-mactive>${m.active ? "השבתה" : "הפעלה"}</button> <button class="btn sm danger" data-mdel>הסרה</button>`}</td></tr>`;
  }).join("")}</tbody></table>`;
  $("#addMember").addEventListener("submit", async (e) => {
    e.preventDefault(); const f = new FormData(e.target); const email = f.get("email").trim().toLowerCase();
    if (S.members.some((m) => m.email === email)) { toast("המשתמש כבר קיים ברשימה", true); return; }
    try { await setDoc(doc(db, "members", email), { name: f.get("name").trim(), role: f.get("role"), active: true, addedAt: serverTimestamp(), addedBy: S.email }); logActivity("member-add", email, ROLE_LABEL[f.get("role")]); toast("המשתמש נוסף"); }
    catch (err) { toast(errMsg(err), true); }
  });
  c.querySelectorAll("tr[data-member]").forEach((tr) => {
    const email = tr.dataset.member; const m = S.members.find((x) => x.email === email);
    tr.querySelector("[data-mrole]")?.addEventListener("change", async (e) => {
      try { await updateDoc(doc(db, "members", email), { role: e.target.value }); logActivity("member-role", email, ROLE_LABEL[e.target.value]); toast("ההרשאה עודכנה"); }
      catch (err) { toast(errMsg(err), true); }
    });
    tr.querySelector("[data-mactive]")?.addEventListener("click", async () => {
      try { await updateDoc(doc(db, "members", email), { active: !m.active }); logActivity(m.active ? "member-disable" : "member-enable", email); }
      catch (err) { toast(errMsg(err), true); }
    });
    tr.querySelector("[data-mdel]")?.addEventListener("click", async () => {
      if (!(await confirmDlg("הסרת משתמש", `להסיר את ${esc(email)} מהארכיון? הקבצים שהעלה יישארו.`, "הסרה"))) return;
      try { await deleteDoc(doc(db, "members", email)); logActivity("member-remove", email); }
      catch (err) { toast(errMsg(err), true); }
    });
  });
}

/* ---------------- admin: activity ---------------- */
const ACT_LABEL = {
  upload: "העלאה", edit: "עריכת פרטים", move: "העברה", trash: "העברה לסל", restore: "שחזור", purge: "מחיקה לצמיתות",
  "folder-create": "יצירת תיקייה", "folder-edit": "עריכת תיקייה", "folder-delete": "מחיקת תיקייה",
  "member-add": "הוספת משתמש", "member-role": "שינוי הרשאה", "member-disable": "השבתת משתמש", "member-enable": "הפעלת משתמש", "member-remove": "הסרת משתמש",
  settings: "עדכון הגדרות", link: "שיוך קובץ לקטלוג",
  "cat-create": "קטלוג: יצירה", "cat-edit": "קטלוג: עריכה", "cat-move": "קטלוג: העברה", "cat-delete": "קטלוג: מחיקה",
  "cat-import": "קטלוג: ייבוא מאקסל", "loan-out": "השאלה", "loan-return": "החזרה מהשאלה"
};
function renderActivity(c) {
  if (!S.actUnsub) {
    c.innerHTML = `<p class="muted">טוען…</p>`;
    S.actUnsub = onSnapshot(query(collection(db, "activity"), orderBy("at", "desc"), limit(300)), (qs) => {
      S.actRows = qs.docs.map((d) => d.data());
      if (S.route.view === "activity") renderActivity($("#content"));
    }, (e) => (c.innerHTML = `<div class="empty"><h3>${esc(errMsg(e))}</h3></div>`));
    S.unsubs.push(() => { S.actUnsub?.(); S.actUnsub = null; S.actRows = null; });
    return;
  }
  if (!S.actRows) return;
  const rows = S.actRows;
  c.innerHTML = rows.length ? `<table class="table"><thead><tr><th>מתי</th><th>מי</th><th>פעולה</th><th>על</th><th class="hide-sm">פרטים</th></tr></thead><tbody>${rows.map((r) =>
    `<tr><td style="white-space:nowrap">${esc(fmtDateTime(r.at))}</td><td>${esc(r.byName || r.by)}</td><td>${esc(ACT_LABEL[r.action] || r.action)}</td><td>${esc(r.target)}</td><td class="hide-sm">${esc(r.detail)}</td></tr>`).join("")}</tbody></table>`
    : `<div class="empty">${icon("list")}<h3>אין עדיין פעולות</h3></div>`;
}

/* ---------------- admin: settings ---------------- */
function renderSettings(c) {
  const all = [...S.files.values()];
  const by = (pred) => all.filter(pred).reduce((s, f) => s + (f.size || 0), 0);
  const total = by(() => true);
  c.innerHTML = `
  <div class="panel"><h3>פרטי הארגון</h3>
    <form id="orgForm" class="form-row"><label>שם הארגון (יופיע בראש המסך)<input name="orgName" maxlength="80" value="${esc(S.settings.orgName || "")}"></label><button class="btn primary">שמירה</button></form>
  </div>
  <div class="panel"><h3>נפח ואחסון</h3>
    <table class="table"><tbody>
      <tr><td>סה"כ קבצים</td><td>${all.length.toLocaleString("he-IL")}</td><td>${fmtSize(total)}</td></tr>
      <tr><td>תמונות</td><td>${all.filter((f) => f.kind === "image").length.toLocaleString("he-IL")}</td><td>${fmtSize(by((f) => f.kind === "image"))}</td></tr>
      <tr><td>מסמכים</td><td>${all.filter((f) => DOC_KINDS.has(f.kind)).length.toLocaleString("he-IL")}</td><td>${fmtSize(by((f) => DOC_KINDS.has(f.kind)))}</td></tr>
      <tr><td>בסל המחזור</td><td>${all.filter((f) => f.deleted).length.toLocaleString("he-IL")}</td><td>${fmtSize(by((f) => f.deleted))}</td></tr>
      <tr><td>תיקיות</td><td>${S.folders.size.toLocaleString("he-IL")}</td><td></td></tr>
    </tbody></table>
  </div>
  <div class="panel"><h3>גיבוי רשימת הקבצים</h3>
    <p class="help">ייצוא של כל פרטי הקבצים (שם, תיקייה, תגיות, תיאור, תאריכים וקישור) לקובץ CSV שנפתח באקסל.</p>
    <button class="btn" id="exportCsv">${icon("download")}ייצוא CSV</button>
  </div>`;
  $("#orgForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const orgName = new FormData(e.target).get("orgName").trim();
    try { await setDoc(doc(db, "settings", "org"), { orgName }, { merge: true }); logActivity("settings", "שם הארגון", orgName); toast("נשמר"); }
    catch (err) { toast(errMsg(err), true); }
  });
  $("#exportCsv").addEventListener("click", () => {
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["שם", "תיקייה", "סוג", "גודל (בתים)", "תגיות", "תיאור", "תאריך מסמך", "הועלה", "הועלה על ידי", "בסל", "קישור"];
    const lines = all.map((f) => [f.name, folderLabel(f.folderId), KIND[f.kind]?.label, f.size, (f.tags || []).join(", "), f.description, f.docDate, fmtDateTime(f.uploadedAt), f.uploaderName || f.uploadedBy, f.deleted ? "כן" : "", f.url].map(q).join(","));
    const blob = new Blob(["﻿" + [head.map(q).join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `archive-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  });
}

cat = createCatalog({
  db, S, $, $$, esc, icon, norm, ms, fmtDate, fmtDateTime, fmtDocDate, toast, errMsg, ask, confirmDlg, logActivity,
  canEdit, isAdmin, displayName, go, KIND, fmtSize, folderLabel, clearFilterState
});
