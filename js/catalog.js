import {
  doc, collection, onSnapshot, query, where, orderBy, limit, getDocs, addDoc, updateDoc, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

/* Physical archive catalog: room → shelf → box → binder → item. */
export function createCatalog(A) {
  const { db, S, $, $$, esc, icon, norm, ms, fmtDate, fmtDateTime, fmtDocDate, toast, errMsg, ask, confirmDlg,
    logActivity, canEdit, isAdmin, displayName, go, KIND, fmtSize, folderLabel, clearFilterState } = A;

  const L = new Map(); // locations (rooms, shelves, boxes, binders)
  const I = new Map(); // items
  const loans = new Map(); // open loans
  let readyL = false, readyI = false, _idx = null, onChange = () => {};
  let returnedCache = null; const histCache = new Map();
  const CF = { type: "", docType: "" };

  const TYPE = {
    room: { label: "חדר", full: "חדר / מחסן", plural: "חדרים", neu: "חדר / מחסן חדש", icon: "room" },
    shelf: { label: "מדף", plural: "מדפים", neu: "מדף חדש", icon: "shelf" },
    box: { label: "תיבה", plural: "תיבות", neu: "תיבה חדשה", icon: "box" },
    binder: { label: "קלסר", plural: "קלסרים", neu: "קלסר חדש", icon: "binder" },
    item: { label: "פריט", plural: "פריטים", neu: "פריט חדש", icon: "doc" }
  };
  const CHILD = { room: ["shelf"], shelf: ["box", "binder"], box: ["binder", "item"], binder: ["item"] };
  const PAD = { room: 0, shelf: 0, box: 0, binder: 2, item: 3 };
  const DOC_TYPES = ["מסמך", "תמונה", "מכתב", "תעודה", "חוזה / הסכם", "פרוטוקול", "מפה / תוכנית", "עיתון / גזיר", "אלבום", "חוברת / ספר", "אחר"];
  const CONDITIONS = ["תקין", "בלוי", "פגום", "דורש שימור"];
  const LENDABLE = new Set(["box", "binder", "item"]);
  const CAT_VIEWS = new Set(["cat", "c", "i", "loans", "labels"]);
  const natCmp = (a, b) => String(a ?? "").localeCompare(String(b ?? ""), "he", { numeric: true });
  const pad2 = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const localToday = () => ymd(new Date());
  const created = () => ({ createdAt: serverTimestamp(), createdBy: S.email, createdByName: displayName() });

  /* ---------- data ---------- */
  function subscribe(cb) {
    onChange = cb;
    const u1 = onSnapshot(collection(db, "locations"), (qs) => {
      qs.docChanges().forEach((c) => c.type === "removed" ? L.delete(c.doc.id) : L.set(c.doc.id, { id: c.doc.id, ...c.doc.data() }));
      _idx = null; readyL = true; onChange();
    }, (e) => toast(errMsg(e), true));
    const u2 = onSnapshot(collection(db, "items"), (qs) => {
      qs.docChanges().forEach((c) => c.type === "removed" ? I.delete(c.doc.id) : I.set(c.doc.id, { id: c.doc.id, ...c.doc.data(), type: "item" }));
      _idx = null; readyI = true; onChange();
    }, (e) => toast(errMsg(e), true));
    const u3 = onSnapshot(query(collection(db, "loans"), where("open", "==", true)), (qs) => {
      loans.clear(); qs.docs.forEach((d) => loans.set(d.id, { id: d.id, ...d.data() })); onChange();
    }, () => {});
    return [u1, u2, u3, () => { L.clear(); I.clear(); loans.clear(); _idx = null; readyL = readyI = false; returnedCache = null; histCache.clear(); }];
  }
  function index() {
    if (_idx) return _idx;
    _idx = new Map();
    const add = (n) => { const k = n.parentId || ""; if (!_idx.has(k)) _idx.set(k, []); _idx.get(k).push(n); };
    L.forEach(add); I.forEach(add);
    return _idx;
  }
  const getNode = (id) => L.get(id) || I.get(id);
  const kidsOf = (id, type) => (index().get(id || "") || []).filter((n) => !type || n.type === type).sort((a, b) => natCmp(a.num ?? a.code, b.num ?? b.code));
  function ancestors(n) {
    const out = []; const seen = new Set(); let p = n?.parentId ? L.get(n.parentId) : null;
    while (p && !seen.has(p.id)) { out.unshift(p); seen.add(p.id); p = p.parentId ? L.get(p.parentId) : null; }
    return out;
  }
  function descendants(id) {
    const out = []; const st = [id];
    while (st.length) { const k = st.pop(); for (const c of index().get(k) || []) { out.push(c); if (c.type !== "item") st.push(c.id); } }
    return out;
  }
  const iso = (c) => `\u2066${c}\u2069`; // keep codes like 1-3-12 in order inside Hebrew text
  const nodeLabel = (n) => (n.type === "room" ? n.name || `חדר ${iso(n.code)}` : `${TYPE[n.type].label} ${iso(n.code)}`);
  const nodeHref = (n) => (n.type === "item" ? `#/i/${n.id}` : `#/c/${n.id}`);
  const pathText = (n) => ancestors(n).map((a) => (a.type === "room" ? nodeLabel(a) : `${TYPE[a.type].label} ${a.num}`)).join(" › ");
  function countsUnder(id) { const c = { shelf: 0, box: 0, binder: 0, item: 0 }; for (const d of descendants(id)) c[d.type]++; return c; }
  const countsText = (c) => ["shelf", "box", "binder", "item"].filter((t) => c[t]).map((t) => `${c[t].toLocaleString("he-IL")} ${TYPE[t].plural}`).join(" · ") || "ריק";
  const yrs = (n) => (n.yearFrom || n.yearTo ? [n.yearFrom, n.yearTo].filter(Boolean).join("–") : "");
  const linkedFiles = (id) => [...S.files.values()].filter((f) => f.linkId === id && !f.deleted);
  function linkCounts() { const m = new Map(); for (const f of S.files.values()) if (f.linkId && !f.deleted) m.set(f.linkId, (m.get(f.linkId) || 0) + 1); return m; }
  const refOf = (n) => doc(db, n.type === "item" ? "items" : "locations", n.id);
  const buildCode = (parent, num) => (parent ? `${parent.code}-${num}` : String(num));
  const normNum = (s) => String(s ?? "").trim().replace(/^0+(?=\d)/, "").toLowerCase();
  const sameNum = (a, b) => normNum(a) === normNum(b);
  function nextNumIn(list, type) {
    let max = 0; for (const n of list) { const m = String(n.num ?? "").match(/(\d+)\s*$/); if (m) max = Math.max(max, +m[1]); }
    return String(max + 1).padStart(PAD[type] || 0, "0");
  }
  const nextNum = (parentId, type) => nextNumIn(kidsOf(parentId, type), type);
  function incNum(num, k) {
    const m = String(num).match(/^(.*?)(\d+)$/);
    return m ? m[1] + String(+m[2] + k).padStart(m[2].length, "0") : `${num}-${k + 1}`;
  }
  const yr = (v) => { const n = parseInt(v, 10); return n >= 1000 && n <= 2999 ? n : null; };
  const yearFromDate = (s) => { const m = String(s || "").match(/(1[5-9]\d\d|20\d\d)/); return m ? +m[1] : null; };
  const tagsOf = (s) => [...new Set(String(s || "").split(/[,،;\n]/).map((t) => t.trim().replace(/\s+/g, " ").slice(0, 40)).filter(Boolean))];
  async function commit(ops) {
    for (let i = 0; i < ops.length; i += 450) {
      const b = writeBatch(db);
      for (const o of ops.slice(i, i + 450)) o.del ? b.delete(o.ref) : o.set ? b.set(o.ref, o.data) : b.update(o.ref, o.data);
      await b.commit();
    }
  }
  function recodeOps(n, newCode) {
    const old = n.code; if (!old || old === newCode) return [];
    return descendants(n.id).filter((d) => d.code?.startsWith(old + "-")).map((d) => ({ ref: refOf(d), data: { code: newCode + d.code.slice(old.length) } }));
  }

  /* ---------- loans ---------- */
  const loanOf = (id) => { for (const l of loans.values()) if (l.targetId === id) return l; return null; };
  function loanState(n) {
    const own = loanOf(n.id); if (own) return { loan: own, via: null };
    for (const a of ancestors(n).reverse()) { const l = loanOf(a.id); if (l) return { loan: l, via: a }; }
    return null;
  }
  const isOverdue = (l) => !!l.dueDate && l.dueDate < localToday();
  function loanBadge(n) {
    const st = loanState(n); if (!st) return "";
    const late = isOverdue(st.loan);
    return `<span class="badge ${late ? "late" : "out"}" title="אצל ${esc(st.loan.borrower)}">${st.via ? `בהשאלה עם ה${TYPE[st.via.type].label}` : late ? "באיחור" : "בהשאלה"}</span>`;
  }
  function loanBanner(st) {
    const l = st.loan; const late = isOverdue(l);
    return `<div class="loan-banner${late ? " late" : ""}">${icon("loan")}<div><b>${st.via ? `נמצא מחוץ לארכיון יחד עם ה${TYPE[st.via.type].label} ${esc(st.via.code)}` : late ? "בהשאלה — עבר מועד ההחזרה" : "בהשאלה"}</b>
      <span>אצל ${esc(l.borrower)}${l.contact ? ` (${esc(l.contact)})` : ""} · מ־${esc(fmtDate(l.outAt))}${l.dueDate ? ` · להחזרה עד ${esc(fmtDocDate(l.dueDate))}` : ""}</span>
      ${l.purpose ? `<small>${esc(l.purpose)}</small>` : ""}</div>
      ${st.via ? `<a class="btn sm" href="${nodeHref(st.via)}">ל${TYPE[st.via.type].label}</a>` : canEdit() ? `<button class="btn sm" data-c="return" data-loan="${esc(l.id)}">${icon("restore")}החזרה</button>` : ""}</div>`;
  }
  async function lend(n) {
    if (loanState(n)) { toast("כבר נמצא בהשאלה", true); return; }
    const names = [...new Set([...loans.values(), ...(returnedCache || [])].map((l) => l.borrower).filter(Boolean))];
    const body = `<label>שם השואל<input name="borrower" required maxlength="80" list="borrowerList" autocomplete="off"></label>
      <datalist id="borrowerList">${names.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
      <label>טלפון / אימייל (לא חובה)<input name="contact" maxlength="80"></label>
      <label>מטרה (לא חובה)<input name="purpose" maxlength="200" placeholder="למשל: תערוכת 75 שנה"></label>
      <label>להחזרה עד<input type="date" name="dueDate" value="${ymd(new Date(Date.now() + 14 * 864e5))}"></label>`;
    const r = await ask({ title: `השאלת ${nodeLabel(n)}`, body, ok: "רישום השאלה" }); if (!r) return;
    const borrower = r.get("borrower").trim(); if (!borrower) return;
    try {
      await addDoc(collection(db, "loans"), {
        open: true, targetId: n.id, targetType: n.type, targetCode: n.code, targetTitle: n.title || n.name || "",
        borrower, contact: r.get("contact").trim(), purpose: r.get("purpose").trim(), dueDate: r.get("dueDate") || "",
        outAt: serverTimestamp(), outBy: S.email, outByName: displayName()
      });
      histCache.delete(n.id);
      logActivity("loan-out", nodeLabel(n), borrower);
      const inside = n.type === "item" ? 0 : descendants(n.id).length;
      toast(inside ? `נרשמה השאלה, כולל ${inside} פריטים ומיכלים שבתוכו` : "נרשמה השאלה");
    } catch (e) { toast(errMsg(e), true); }
  }
  async function giveBack(l) {
    if (!l) return;
    const r = await ask({ title: `החזרת ${TYPE[l.targetType]?.label || ""} ${l.targetCode}`, body: `<p>${esc(l.targetTitle || "")} — אצל ${esc(l.borrower)} מאז ${esc(fmtDate(l.outAt))}.</p><label>הערה (לא חובה)<input name="note" maxlength="200" placeholder="למשל: הוחזר חסר עמוד 3"></label>`, ok: "אישור החזרה" });
    if (!r) return;
    try {
      await updateDoc(doc(db, "loans", l.id), { open: false, returnedAt: serverTimestamp(), returnedBy: S.email, returnedByName: displayName(), returnNote: r.get("note").trim() });
      histCache.delete(l.targetId); returnedCache = null;
      logActivity("loan-return", `${TYPE[l.targetType]?.label || ""} ${l.targetCode}`, l.borrower); toast("הוחזר לארכיון");
    } catch (e) { toast(errMsg(e), true); }
  }

  /* ---------- forms ---------- */
  const fld = (name, label, val = "", attrs = "") => `<label>${label}<input name="${name}" value="${esc(val ?? "")}" ${attrs}></label>`;
  const area = (name, label, val = "") => `<label>${label}<textarea name="${name}" rows="2" maxlength="3000">${esc(val ?? "")}</textarea></label>`;
  const selF = (name, label, opts, val) => `<label>${label}<select name="${name}">${opts.map((o) => `<option value="${esc(o)}"${o === val ? " selected" : ""}>${esc(o || "—")}</option>`).join("")}</select></label>`;
  function formHTML(type, n, parent) {
    const out = [];
    if (type === "room") {
      out.push(fld("name", "שם", n.name, "required maxlength=80 placeholder='למשל: מחסן ראשי'"));
      out.push(fld("code", "קוד קצר — יופיע בתחילת כל מספור בחדר", n.code ?? nextNum(null, "room"), "required maxlength=10"));
    } else {
      const pc = parent ? parent.code + "-" : ""; const num = n.num ?? nextNum(parent?.id, type);
      out.push(`<div class="row2">${fld("num", `מספר ה${TYPE[type].label}`, num, `required maxlength=12 data-prefix="${esc(pc)}"`)}<div class="code-preview">הקוד המלא<b class="code" data-codeprev>${esc(pc + num)}</b></div></div>`);
      out.push(fld("title", "כותרת", n.title, `maxlength=200 ${type === "item" ? "required" : ""} placeholder="${type === "item" ? "למשל: פרוטוקול אסיפה כללית" : type === "shelf" ? "לא חובה" : "למשל: הנהלת חשבונות 1985–1990"}"`));
    }
    if (type === "box" || type === "binder") {
      out.push(area("description", "תיאור התוכן", n.description));
      out.push(`<div class="row2">${fld("yearFrom", "משנה", n.yearFrom, "inputmode=numeric maxlength=4")}${fld("yearTo", "עד שנה", n.yearTo, "inputmode=numeric maxlength=4")}</div>`);
      out.push(fld("tags", "תגיות (מופרדות בפסיק)", (n.tags || []).join(", ")));
    }
    if (type === "item") {
      out.push(`<div class="row2">${selF("docType", "סוג", DOC_TYPES, n.docType || "מסמך")}${fld("date", "תאריך", n.date, "maxlength=40 placeholder='1956 / 03/1956 / 12.03.1956'")}</div>`);
      out.push(area("description", "תיאור", n.description));
      out.push(fld("people", "אנשים שמופיעים / מוזכרים", n.people, "maxlength=300"));
      out.push(fld("tags", "תגיות (מופרדות בפסיק)", (n.tags || []).join(", ")));
      out.push(`<div class="row2">${fld("pages", "עמודים / תמונות", n.pages, "inputmode=numeric maxlength=6")}${selF("condition", "מצב פיזי", ["", ...CONDITIONS], n.condition || "")}</div>`);
    }
    out.push(area("notes", "הערות", n.notes));
    if (!n.id && ["shelf", "box", "binder"].includes(type)) out.push(fld("count", "כמה ליצור (במספור רציף)", 1, "type=number min=1 max=200"));
    return out.join("");
  }
  function wireCodePreview() {
    const inp = $("#dlgBody [name=num]"); const out = $("#dlgBody [data-codeprev]"); if (!inp || !out) return;
    inp.addEventListener("input", () => (out.textContent = inp.dataset.prefix + inp.value.trim()));
  }
  function readForm(type, fd) {
    const s = (k) => (fd.get(k) ?? "").toString().trim();
    const d = { notes: s("notes") };
    if (type === "room") { d.name = s("name"); d.code = s("code"); }
    else { d.num = s("num"); d.title = s("title"); }
    if (type === "box" || type === "binder") { d.description = s("description"); d.yearFrom = yr(s("yearFrom")); d.yearTo = yr(s("yearTo")); d.tags = tagsOf(s("tags")); }
    if (type === "item") {
      d.docType = s("docType"); d.date = s("date"); d.year = yearFromDate(d.date); d.description = s("description");
      d.people = s("people"); d.tags = tagsOf(s("tags")); d.pages = s("pages"); d.condition = s("condition");
    }
    return d;
  }

  /* ---------- create / edit / move / delete ---------- */
  async function createNode(type, parentId) {
    if (!canEdit()) return;
    const parent = parentId ? L.get(parentId) : null;
    const p = ask({ title: TYPE[type].neu + (parent ? ` ב${nodeLabel(parent)}` : ""), body: formHTML(type, {}, parent), ok: "יצירה", wide: true });
    wireCodePreview();
    const r = await p; if (!r) return;
    const d = readForm(type, r);
    const count = type === "room" || type === "item" ? 1 : Math.min(200, Math.max(1, parseInt(r.get("count") || "1", 10) || 1));
    const ops = []; const codes = [];
    if (type === "room") {
      if (!d.code || !d.name) return;
      if (kidsOf(null, "room").some((x) => sameNum(x.code, d.code))) { toast("כבר קיים חדר עם הקוד הזה", true); return; }
      const ref = doc(collection(db, "locations"));
      ops.push({ ref, set: true, data: { ...d, type, num: d.code, parentId: null, ...created() } }); codes.push(d.code);
    } else {
      if (!d.num) return;
      for (let k = 0; k < count; k++) {
        const num = k === 0 ? d.num : incNum(d.num, k); const code = buildCode(parent, num);
        if (kidsOf(parentId).some((x) => x.code === code)) { toast(`הקוד ${iso(code)} כבר תפוס`, true); return; }
        const ref = doc(collection(db, type === "item" ? "items" : "locations"));
        const data = { ...d, num, code, parentId: parentId || null, ...created() };
        if (type !== "item") data.type = type;
        ops.push({ ref, set: true, data }); codes.push(code);
      }
    }
    try {
      await commit(ops);
      logActivity("cat-create", count > 1 ? `${count} ${TYPE[type].plural} (${codes[0]} עד ${codes.at(-1)})` : `${TYPE[type].label} ${codes[0]}`, d.title || d.name || "");
      toast(count > 1 ? `נוצרו ${count} ${TYPE[type].plural}` : "נוצר");
      if (type === "room") go(`#/c/${ops[0].ref.id}`);
    } catch (e) { toast(errMsg(e), true); }
  }
  async function editNode(n) {
    const parent = n.parentId ? L.get(n.parentId) : null;
    const p = ask({ title: `עריכת ${nodeLabel(n)}`, body: formHTML(n.type, n, parent), ok: "שמירה", wide: true });
    wireCodePreview();
    const r = await p; if (!r) return;
    const d = readForm(n.type, r);
    let newCode = n.code;
    if (n.type === "room") {
      if (!d.code || !d.name) return;
      if (d.code !== n.code) {
        if (kidsOf(null, "room").some((x) => x.id !== n.id && sameNum(x.code, d.code))) { toast("כבר קיים חדר עם הקוד הזה", true); return; }
        newCode = d.code;
      }
      d.num = d.code;
    } else {
      if (!d.num) return;
      if (d.num !== n.num) {
        newCode = buildCode(parent, d.num);
        if (kidsOf(n.parentId).some((x) => x.id !== n.id && x.code === newCode)) { toast(`הקוד ${iso(newCode)} כבר תפוס`, true); return; }
      }
    }
    d.code = newCode; d.updatedAt = serverTimestamp(); d.updatedBy = S.email; d.updatedByName = displayName();
    const extra = newCode !== n.code ? recodeOps(n, newCode) : [];
    try {
      await commit([{ ref: refOf(n), data: d }, ...extra]);
      logActivity("cat-edit", `${TYPE[n.type].label} ${newCode}`, newCode !== n.code ? `קוד קודם: ${n.code}` : "");
      toast(extra.length ? `נשמר. גם ${extra.length} הרשומות שבתוכו קיבלו מספר חדש — כדאי להדפיס להן מדבקות מחדש` : "נשמר");
    } catch (e) { toast(errMsg(e), true); }
  }
  async function moveNode(n) {
    const excl = new Set([n.id, ...descendants(n.id).map((x) => x.id)]);
    const targets = [...L.values()].filter((p) => CHILD[p.type]?.includes(n.type) && !excl.has(p.id) && p.id !== n.parentId).sort((a, b) => natCmp(a.code, b.code));
    if (!targets.length) { toast("אין יעד מתאים להעברה", true); return; }
    const body = `<label>קוד היעד<input name="to" list="moveList" required autocomplete="off" placeholder="למשל ${esc(targets[0].code)}"></label>
      <datalist id="moveList">${targets.map((t) => `<option value="${esc(t.code)}">${esc(nodeLabel(t) + (t.title ? " — " + t.title : ""))}</option>`).join("")}</datalist>
      <label class="check"><input type="checkbox" name="renum" checked>לתת מספר חדש לפי המיקום החדש</label>
      <p class="help">ה־QR על המדבקה ימשיך לעבוד בכל מקרה. אם המספר משתנה, צריך להדפיס מדבקה חדשה כדי שהמספר המודפס יתאים.</p>`;
    const r = await ask({ title: `העברת ${nodeLabel(n)}`, body, ok: "העברה" }); if (!r) return;
    const code = r.get("to").trim();
    const t = targets.find((x) => x.code === code) || targets.find((x) => norm(x.code) === norm(code));
    if (!t) { toast("לא נמצא יעד מתאים בקוד הזה", true); return; }
    const data = { parentId: t.id, updatedAt: serverTimestamp(), updatedBy: S.email, updatedByName: displayName() };
    let extra = [];
    if (r.get("renum") === "on") {
      const num = nextNum(t.id, n.type); data.num = num; data.code = buildCode(t, num); extra = recodeOps(n, data.code);
    } else if (kidsOf(t.id).some((x) => x.code === n.code)) { toast(`הקוד ${iso(n.code)} כבר תפוס ביעד`, true); return; }
    try {
      await commit([{ ref: refOf(n), data }, ...extra]);
      logActivity("cat-move", `${TYPE[n.type].label} ${n.code}`, `אל ${nodeLabel(t)}${data.code ? ` · מספר חדש ${data.code}` : ""}`);
      toast(data.code ? `הועבר. המספר החדש: ${iso(data.code)}` : "הועבר");
    } catch (e) { toast(errMsg(e), true); }
  }
  async function deleteNode(n) {
    if (n.type !== "item" && kidsOf(n.id).length) { toast("אפשר למחוק רק כשאין בתוכו כלום. קודם יש להעביר או למחוק את התוכן.", true); return; }
    if (loanOf(n.id)) { toast("נמצא בהשאלה. יש לרשום החזרה לפני המחיקה", true); return; }
    const linked = linkedFiles(n.id);
    const ok = await confirmDlg(`מחיקת ${nodeLabel(n)}`, `${n.title || n.name ? `"${esc(n.title || n.name)}" ` : ""}יימחק מהקטלוג.${linked.length ? ` ${linked.length} הקבצים המצורפים יישארו במסך הקבצים.` : ""}`, "מחיקה");
    if (!ok) return;
    try {
      await commit([{ ref: refOf(n), del: true }, ...linked.map((f) => ({ ref: doc(db, "files", f.id), data: { linkId: null } }))]);
      logActivity("cat-delete", `${TYPE[n.type].label} ${n.code}`, n.title || n.name || "");
      go(n.parentId ? `#/c/${n.parentId}` : "#/cat"); toast("נמחק");
    } catch (e) { toast(errMsg(e), true); }
  }

  /* ---------- file links ---------- */
  async function linkExisting(n) {
    const cands = [...S.files.values()].filter((f) => !f.deleted && !f.linkId).sort((a, b) => ms(b.uploadedAt) - ms(a.uploadedAt)).slice(0, 3000);
    if (!cands.length) { toast("אין קבצים פנויים לקישור. אפשר להעלות סריקה חדשה.", true); return; }
    const body = `<label>שם הקובץ<input name="f" list="linkList" required autocomplete="off" placeholder="התחל להקליד שם קובץ"></label>
      <datalist id="linkList">${cands.map((f) => `<option value="${esc(f.name)}">${esc(folderLabel(f.folderId))} · ${esc(fmtDate(f.uploadedAt))}</option>`).join("")}</datalist>
      <p class="help">הקובץ יישאר גם במקומו במסך הקבצים.</p>`;
    const r = await ask({ title: `קישור קובץ ל${nodeLabel(n)}`, body, ok: "קישור" }); if (!r) return;
    const f = cands.find((x) => x.name === r.get("f").trim()); if (!f) { toast("לא נמצא קובץ בשם הזה", true); return; }
    try { await updateDoc(doc(db, "files", f.id), { linkId: n.id }); logActivity("link", f.name, nodeLabel(n)); toast("הקובץ קושר"); }
    catch (e) { toast(errMsg(e), true); }
  }
  async function linkFileTo(f) {
    const nodes = [...I.values(), ...L.values()].filter((n) => n.type !== "room").sort((a, b) => natCmp(a.code, b.code));
    if (!nodes.length) { toast("הקטלוג עדיין ריק", true); return; }
    const body = `<label>קוד הפריט, הקלסר או התיבה<input name="to" list="linkToList" required autocomplete="off" placeholder="למשל ${esc(nodes[0].code)}"></label>
      <datalist id="linkToList">${nodes.slice(0, 5000).map((n) => `<option value="${esc(n.code)}">${esc(TYPE[n.type].label + (n.title ? " — " + n.title : ""))}</option>`).join("")}</datalist>`;
    const r = await ask({ title: "שיוך הקובץ לקטלוג", body, ok: "שיוך" }); if (!r) return;
    const code = r.get("to").trim(); const n = nodes.find((x) => x.code === code) || nodes.find((x) => norm(x.code) === norm(code));
    if (!n) { toast("לא נמצא קוד כזה בקטלוג", true); return; }
    try { await updateDoc(doc(db, "files", f.id), { linkId: n.id }); logActivity("link", f.name, nodeLabel(n)); toast(`שויך ל${nodeLabel(n)}`); }
    catch (e) { toast(errMsg(e), true); }
  }
  function linkInfo(id) {
    const n = getNode(id); if (!n) return null;
    return { href: nodeHref(n), label: nodeLabel(n), icon: TYPE[n.type].icon, title: n.title || n.name || "" };
  }

  /* ---------- labels ---------- */
  let labelQ = JSON.parse(localStorage.getItem("gz.labels") || "[]");
  const saveQ = () => { localStorage.setItem("gz.labels", JSON.stringify(labelQ)); onChange(); };
  function addLabels(ids) {
    let n = 0; ids.forEach((id) => { if (!labelQ.includes(id)) { labelQ.push(id); n++; } });
    saveQ(); toast(n ? `${n === 1 ? "מדבקה נוספה" : `${n} מדבקות נוספו`} לרשימת ההדפסה (סה"כ ${labelQ.length})` : "כבר ברשימת ההדפסה");
  }
  const LAYOUTS = {
    "a4-24": { name: "A4 — 24 מדבקות, 70×37 מ״מ", page: "A4", pw: 210, ph: 297, cols: 3, rows: 8, w: 70, h: 37.125, qr: 27, fs: 16, pad: 3 },
    "a4-10": { name: "A4 — 10 מדבקות גדולות, 105×59 מ״מ (לתיבות)", page: "A4", pw: 210, ph: 297, cols: 2, rows: 5, w: 105, h: 59.4, qr: 44, fs: 26, pad: 5 },
    "a4-4": { name: "A4 — 4 מדבקות ענקיות, 105×148 מ״מ (לחזית תיבה)", page: "A4", pw: 210, ph: 297, cols: 2, rows: 2, w: 105, h: 148.5, qr: 70, fs: 40, pad: 8, stack: true },
    "roll-62": { name: "גליל מדפסת מדבקות, 62×29 מ״מ", page: "62mm 29mm", pw: 62, ph: 29, cols: 1, rows: 1, w: 62, h: 29, qr: 23, fs: 13, pad: 2.5 }
  };
  function labelHTML(n) {
    const url = location.origin + location.pathname + nodeHref(n);
    let svg = "";
    try { const qr = window.qrcode(0, "M"); qr.addData(url); qr.make(); svg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }
    catch { svg = ""; }
    const org = S.settings.orgName || "";
    const where = pathText(n);
    return `<div class="lb"><div class="qr">${svg}</div><div class="tx"><div class="ty">${esc(TYPE[n.type].label)}${org ? " · " + esc(org) : ""}</div><div class="cd">${esc(n.code)}</div>${n.title || n.name ? `<div class="tt">${esc(n.title || n.name)}</div>` : ""}${yrs(n) ? `<div class="yr">${esc(yrs(n))}</div>` : where ? `<div class="yr">${esc(where)}</div>` : ""}</div></div>`;
  }
  function labelCSS(lay, border) {
    const f = lay.fs;
    return `@page { size: ${lay.page}; margin: 0; }
      * { box-sizing: border-box; } body { margin: 0; font-family: Assistant, Arial, sans-serif; color: #000; }
      .page { width: ${lay.pw}mm; height: ${lay.ph}mm; display: grid; grid-template-columns: repeat(${lay.cols}, ${lay.w}mm); grid-auto-rows: ${lay.h}mm; overflow: hidden; break-after: page; page-break-after: always; }
      .page:last-child { break-after: auto; page-break-after: auto; }
      .lb { width: ${lay.w}mm; height: ${lay.h}mm; padding: ${lay.pad}mm; display: flex; ${lay.stack ? "flex-direction: column; justify-content: center; text-align: center;" : ""} gap: ${lay.pad}mm; align-items: center; overflow: hidden; direction: rtl; ${border ? "outline: 0.25mm dashed #999; outline-offset: -0.15mm;" : ""} }
      .qr { width: ${lay.qr}mm; height: ${lay.qr}mm; flex: none; } .qr svg { width: 100%; height: 100%; display: block; }
      .tx { min-width: 0; flex: 1; line-height: 1.15; ${lay.stack ? "flex: none; width: 100%;" : ""} }
      .ty { font-size: ${(f * 0.5).toFixed(1)}pt; color: #333; }
      .cd { font-size: ${f}pt; font-weight: 700; direction: ltr; unicode-bidi: isolate; ${lay.stack ? "" : "text-align: right;"} white-space: nowrap; }
      .tt { font-size: ${(f * 0.6).toFixed(1)}pt; font-weight: 600; overflow: hidden; display: -webkit-box; -webkit-line-clamp: ${lay.stack ? 4 : 2}; -webkit-box-orient: vertical; }
      .yr { font-size: ${(f * 0.48).toFixed(1)}pt; color: #333; margin-top: .5mm; }`;
  }
  function printLabels(nodes, layoutKey, border) {
    if (typeof window.qrcode !== "function") { toast("רכיב ה-QR לא נטען. רענן את הדף ונסה שוב.", true); return; }
    const lay = LAYOUTS[layoutKey] || LAYOUTS["a4-24"]; const per = lay.cols * lay.rows;
    const pages = []; for (let i = 0; i < nodes.length; i += per) pages.push(`<div class="page">${nodes.slice(i, i + per).map(labelHTML).join("")}</div>`);
    const w = window.open("", "_blank");
    if (!w) { toast("הדפדפן חסם את חלון ההדפסה. יש לאפשר חלונות קופצים לאתר.", true); return; }
    w.document.write(`<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>מדבקות · גנזך</title>
      <link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;600;700&display=swap" rel="stylesheet">
      <style>${labelCSS(lay, border)} @media screen { body { background: #d9d6cf; padding: 12px 0; } .page { background: #fff; margin: 0 auto 12px; box-shadow: 0 2px 10px rgba(0,0,0,.2); } }</style>
      </head><body>${pages.join("")}<script>window.onload=function(){(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){setTimeout(function(){window.print();},250);});};<\/script></body></html>`);
    w.document.close();
  }

  /* ---------- excel ---------- */
  const COLS = ["חדר", "מדף", "תיבה", "קלסר", "מס׳ פריט", "כותרת", "סוג", "תאריך", "תיאור", "אנשים", "תגיות", "עמודים", "מצב", "הערות", "כותרת מדף", "כותרת תיבה", "כותרת קלסר"];
  const HEAD = {
    room: ["חדר", "מחסן", "חדר/מחסן", "קוד חדר"], shelf: ["מדף"], box: ["תיבה", "ארגז"], binder: ["קלסר"],
    num: ["מס׳ פריט", "מס' פריט", "מספר פריט", "מס פריט"], title: ["כותרת", "כותרת פריט", "שם הפריט", "נושא"], docType: ["סוג"],
    date: ["תאריך"], description: ["תיאור"], people: ["אנשים"], tags: ["תגיות"], pages: ["עמודים"], condition: ["מצב"], notes: ["הערות"],
    shelfTitle: ["כותרת מדף"], boxTitle: ["כותרת תיבה"], binderTitle: ["כותרת קלסר"]
  };
  const hk = (h) => norm(h).replace(/["'׳״\s/\-_.]/g, "");
  function mapHeaders(keys) {
    const m = {};
    for (const k of keys) { const h = hk(k); for (const [f, al] of Object.entries(HEAD)) if (!m[f] && al.some((a) => hk(a) === h)) m[f] = k; }
    return m;
  }
  const loadXLSX = () => import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs");
  async function downloadTemplate() {
    try {
      const X = await loadXLSX(); const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([COLS]), "קטלוג");
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([COLS,
        ["1", "3", "12", "4", "", "פרוטוקול אסיפה כללית", "פרוטוקול", "03/1956", "", "", "אסיפות", "4", "", "", "", "הנהלה 1950–1960", "פרוטוקולים 1956"],
        ["1", "3", "12", "4", "", "תמונת מחזור ראשון", "תמונה", "1956", "", "יוסי כהן, רחל לוי", "חינוך", "1", "בלוי", "", "", "", ""],
        ["1", "3", "13", "", "", "", "", "", "", "", "", "", "", "", "", "תיבה ריקה — שורה בלי כותרת יוצרת רק את המיקום", ""]
      ]), "דוגמה");
      wb.Workbook = { Views: [{ RTL: true }, { RTL: true }] };
      X.writeFile(wb, "תבנית-קטלוג.xlsx");
    } catch (e) { toast("לא ניתן ליצור את הקובץ: " + errMsg(e), true); }
  }
  function planImport(rows) {
    const H = mapHeaders(Object.keys(rows[0] || {}));
    const vk = new Map(); const addKid = (n) => { const k = n.parentId || ""; if (!vk.has(k)) vk.set(k, []); vk.get(k).push(n); };
    L.forEach((n) => addKid({ ...n })); I.forEach((n) => addKid({ ...n }));
    const kids = (pid, type) => (vk.get(pid || "") || []).filter((n) => n.type === type);
    const ops = []; const stat = { room: 0, shelf: 0, box: 0, binder: 0, item: 0, upd: 0 }; const errors = [];
    const fix = (num, type) => (/^\d+$/.test(num) ? num.padStart(PAD[type], "0") : num);
    function ensure(parent, type, num, title) {
      let n = kids(parent?.id, type).find((x) => sameNum(x.num, num));
      if (n) { if (title && !n.title) { n.title = title; ops.push({ ref: doc(db, "locations", n.id), data: { title } }); } return n; }
      const ref = doc(collection(db, "locations")); const pnum = fix(num, type);
      n = { id: ref.id, type, parentId: parent?.id || null, num: pnum, code: buildCode(parent, pnum), title: title || "" };
      ops.push({ ref, set: true, data: { type, parentId: n.parentId, num: pnum, code: n.code, title: n.title, notes: "", ...created() } });
      addKid(n); stat[type]++; return n;
    }
    if (!H.room && !H.shelf && !H.title) return { ops, stat, errors: ["לא נמצאו בקובץ עמודות מוכרות (חדר, מדף, תיבה, קלסר, כותרת…). השתמש בקובץ הדוגמה."] };
    rows.forEach((row, i) => {
      const g = (k) => (H[k] ? String(row[H[k]] ?? "").trim() : "");
      if (!Object.values(row).some((v) => String(v ?? "").trim())) return;
      const line = i + 2; const rooms = kids(null, "room"); const rc = g("room");
      let room;
      if (rc) {
        room = rooms.find((r) => sameNum(r.code, rc) || norm(r.name) === norm(rc));
        if (!room) {
          const ref = doc(collection(db, "locations")); const code = rc.length <= 10 ? rc : nextNumIn(rooms, "room");
          room = { id: ref.id, type: "room", parentId: null, num: code, code, name: rc };
          ops.push({ ref, set: true, data: { type: "room", parentId: null, num: code, code, name: rc, notes: "", ...created() } });
          addKid(room); stat.room++;
        }
      } else if (rooms.length === 1) room = rooms[0];
      else { errors.push(`שורה ${line}: חסר חדר`); return; }
      let cur = room;
      if (g("shelf")) cur = ensure(cur, "shelf", g("shelf"), g("shelfTitle"));
      if (g("box")) { if (cur.type !== "shelf") { errors.push(`שורה ${line}: תיבה חייבת להיות על מדף`); return; } cur = ensure(cur, "box", g("box"), g("boxTitle")); }
      if (g("binder")) { if (!["shelf", "box"].includes(cur.type)) { errors.push(`שורה ${line}: קלסר חייב להיות על מדף או בתוך תיבה`); return; } cur = ensure(cur, "binder", g("binder"), g("binderTitle")); }
      const title = g("title"); if (!title) return;
      if (!["box", "binder"].includes(cur.type)) { errors.push(`שורה ${line}: פריט חייב להיות בתוך תיבה או קלסר`); return; }
      const date = g("date");
      const data = { title, docType: g("docType") || "מסמך", date, year: yearFromDate(date), description: g("description"), people: g("people"), tags: tagsOf(g("tags")), pages: g("pages"), condition: g("condition"), notes: g("notes") };
      const inum = g("num"); const ex = inum ? kids(cur.id, "item").find((x) => sameNum(x.num, inum)) : null;
      if (ex) { ops.push({ ref: doc(db, "items", ex.id), data }); stat.upd++; return; }
      const num = inum ? fix(inum, "item") : nextNumIn(kids(cur.id, "item"), "item");
      const ref = doc(collection(db, "items")); const n = { id: ref.id, type: "item", parentId: cur.id, num, code: buildCode(cur, num) };
      ops.push({ ref, set: true, data: { parentId: cur.id, num, code: n.code, ...data, ...created() } }); addKid(n); stat.item++;
    });
    return { ops, stat, errors };
  }
  async function importExcel() {
    const p = ask({
      title: "ייבוא קטלוג מאקסל", wide: true, ok: "המשך",
      body: `<p class="help">כל שורה היא פריט. שורה בלי כותרת יוצרת רק את המיקום (מדף, תיבה או קלסר). מיקומים שלא קיימים ייווצרו לפי המספרים, וקיימים יזוהו לפי המספר. שורה עם מס׳ פריט שכבר קיים תעדכן אותו.</p>
        <p class="help">העמודות: ${COLS.join(", ")}.</p>
        <div><button type="button" class="btn sm" id="tplBtn">${icon("download")}הורדת קובץ דוגמה</button></div>
        <label>קובץ אקסל או CSV<input type="file" name="file" accept=".xlsx,.xls,.csv" required></label>`
    });
    $("#tplBtn")?.addEventListener("click", downloadTemplate);
    const r = await p; if (!r) return;
    const file = r.get("file"); if (!file || !file.size) return;
    let rows;
    try {
      const X = await loadXLSX(); const wb = X.read(await file.arrayBuffer());
      rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
    } catch (e) { toast("לא ניתן לקרוא את הקובץ: " + errMsg(e), true); return; }
    if (!rows.length) { toast("הקובץ ריק", true); return; }
    const plan = planImport(rows); const s = plan.stat;
    const parts = [["room", "חדרים חדשים"], ["shelf", "מדפים חדשים"], ["box", "תיבות חדשות"], ["binder", "קלסרים חדשים"], ["item", "פריטים חדשים"]].filter(([k]) => s[k]).map(([k, l]) => `<li>${l}: ${s[k].toLocaleString("he-IL")}</li>`);
    if (s.upd) parts.push(`<li>פריטים קיימים שיעודכנו: ${s.upd.toLocaleString("he-IL")}</li>`);
    const errs = plan.errors.length ? `<p class="help" style="color:var(--danger)">${plan.errors.length} שורות ידולגו:</p><ul class="errs">${plan.errors.slice(0, 12).map((e) => `<li>${esc(e)}</li>`).join("")}${plan.errors.length > 12 ? `<li>ועוד ${plan.errors.length - 12}…</li>` : ""}</ul>` : "";
    if (!plan.ops.length) { await ask({ title: "אין מה לייבא", body: errs || "<p>לא נמצאו שורות חדשות בקובץ.</p>", ok: "סגירה" }); return; }
    const ok = await ask({ title: `ייבוא ${rows.length.toLocaleString("he-IL")} שורות`, body: `<ul>${parts.join("")}</ul>${errs}`, ok: "ייבוא", wide: true });
    if (!ok) return;
    try { await commit(plan.ops); logActivity("cat-import", file.name, `${s.item} פריטים, ${s.box + s.binder + s.shelf + s.room} מיקומים`); toast("הייבוא הסתיים"); }
    catch (e) { toast(errMsg(e), true); }
  }
  async function exportExcel() {
    try {
      const X = await loadXLSX(); const lc = linkCounts();
      const chain = (n) => { const o = {}; for (const a of [...ancestors(n), n]) o[a.type] = a; return o; };
      const rowFor = (cont, it) => {
        const c = chain(cont);
        return [c.room?.code || "", c.shelf?.num || "", c.box?.num || "", c.binder?.num || "", it?.num || "", it?.title || "", it?.docType || "", it?.date || "", it?.description || "", it?.people || "", (it?.tags || []).join(", "), it?.pages || "", it?.condition || "", it?.notes || "", c.shelf?.title || "", c.box?.title || "", c.binder?.title || "", (it || cont).code, it ? lc.get(it.id) || 0 : "", loanState(it || cont)?.loan.borrower || ""];
      };
      const rows = [[...COLS, "קוד מלא", "סריקות", "בהשאלה אצל"]];
      const walk = (pid) => {
        for (const k of kidsOf(pid)) {
          if (k.type === "item") { rows.push(rowFor(L.get(k.parentId), k)); continue; }
          const before = rows.length; walk(k.id);
          if (rows.length === before && k.type !== "room") rows.push(rowFor(k, null));
        }
      };
      walk(null);
      const conts = [["סוג", "קוד", "כותרת", "תיאור", "שנים", "תגיות", "הערות", "תוכן", "בהשאלה אצל"]];
      const walk2 = (pid) => { for (const k of kidsOf(pid)) { if (k.type === "item") continue; conts.push([TYPE[k.type].label, k.code, k.title || k.name || "", k.description || "", yrs(k), (k.tags || []).join(", "), k.notes || "", countsText(countsUnder(k.id)), loanState(k)?.loan.borrower || ""]); walk2(k.id); } };
      walk2(null);
      const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), "קטלוג");
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(conts), "מיקומים");
      wb.Workbook = { Views: [{ RTL: true }, { RTL: true }] };
      X.writeFile(wb, `קטלוג-ארכיון-${localToday()}.xlsx`);
    } catch (e) { toast("הייצוא נכשל: " + errMsg(e), true); }
  }

  /* ---------- rendering ---------- */
  const btn = (act, ic, label, cls = "", extra = "") => `<button class="btn sm ${cls}" data-c="${act}" ${extra}>${icon(ic)}${label}</button>`;
  function headHTML(n) {
    const st = loanState(n);
    const sub = n.type === "item" ? `פריט${n.docType ? " · " + n.docType : ""}` : TYPE[n.type].full || TYPE[n.type].label;
    const title = n.type === "room" ? n.name : n.title;
    const a = [];
    if (canEdit()) a.push(btn("edit", "edit", "עריכה"));
    if (canEdit() && LENDABLE.has(n.type) && !st) a.push(btn("lend", "loan", "השאלה"));
    if (n.type !== "room") a.push(btn("label", "qr", "למדבקה"));
    if (canEdit()) a.push(btn("attach", "upload", n.type === "item" ? "העלאת סריקה" : "צירוף תמונה"));
    if (canEdit() && n.type === "item") a.push(btn("link", "link", "קישור קובץ קיים"));
    if (canEdit() && n.type !== "room") a.push(btn("move", "move", "העברה"));
    if (isAdmin()) a.push(btn("delete", "trash", "מחיקה", "danger"));
    return `<div class="cat-head"><div class="cat-id">${icon(TYPE[n.type].icon)}<div><div class="cat-type">${esc(sub)}</div>
      <h1><span class="code">${esc(n.code)}</span>${title ? `<span class="ttl">${esc(title)}</span>` : ""}</h1></div></div>
      <div class="cat-actions">${a.join("")}</div></div>${st ? loanBanner(st) : ""}`;
  }
  function metaHTML(n) {
    const rows = [
      ["תיאור", n.description], ["שנים", yrs(n)], ["תאריך", n.date], ["אנשים", n.people], ["עמודים", n.pages], ["מצב פיזי", n.condition],
      ["תגיות", (n.tags || []).length ? (n.tags || []).map((t) => `<button class="chip" data-tag="${esc(t)}">${esc(t)}</button>`).join(" ") : "", true],
      ["הערות", n.notes],
      ["נוצר", n.createdAt ? `${fmtDateTime(n.createdAt)}${n.createdByName ? " · " + n.createdByName : ""}` : ""],
      ["עודכן", n.updatedAt ? `${fmtDateTime(n.updatedAt)}${n.updatedByName ? " · " + n.updatedByName : ""}` : ""]
    ].filter(([, v]) => v);
    if (!rows.length) return "";
    return `<dl class="cat-meta">${rows.map(([k, v, raw]) => `<dt>${k}</dt><dd>${raw ? v : esc(v).replace(/\n/g, "<br>")}</dd>`).join("")}</dl>`;
  }
  const scanCard = (f) => {
    const k = KIND[f.kind] || KIND.other;
    return `<article class="card" data-file="${esc(f.id)}" tabindex="0" aria-label="${esc(f.name)}"><div class="thumb${f.kind !== "image" ? " doc" : ""}">${f.thumbUrl ? `<img src="${esc(f.thumbUrl)}" alt="" loading="lazy">` : icon(k.icon)}</div><div class="cap"><b title="${esc(f.name)}">${esc(f.name)}</b><small>${fmtSize(f.size)}</small></div></article>`;
  };
  function attachHTML(n) {
    const fs = linkedFiles(n.id).sort((a, b) => ms(a.uploadedAt) - ms(b.uploadedAt));
    S.visibleImages = fs.filter((f) => f.kind === "image");
    if (!fs.length) return n.type === "item" && canEdit() ? `<div class="drop-hint">${icon("upload")}<span>אפשר לגרור לכאן סריקות או צילומים של הפריט, או ללחוץ על "העלאת סריקה".</span></div>` : "";
    return `<div class="sec-head"><h3>${n.type === "item" ? "סריקות וקבצים" : "תמונות וקבצים"} (${fs.length})</h3></div><div class="grid scans">${fs.map(scanCard).join("")}</div>`;
  }
  function contTable(list) {
    return `<table class="table cat-table"><thead><tr><th>קוד</th><th>כותרת</th><th class="hide-sm">תוכן</th><th class="hide-sm">שנים</th><th></th></tr></thead><tbody>${list.map((k) =>
      `<tr class="row" data-go="${nodeHref(k)}"><td class="code">${esc(k.code)}</td><td>${esc(k.title || k.name || "")}</td><td class="hide-sm muted">${esc(countsText(countsUnder(k.id)))}</td><td class="hide-sm">${esc(yrs(k))}</td><td>${loanBadge(k)}</td></tr>`).join("")}</tbody></table>`;
  }
  function itemTable(list, lc = linkCounts(), showWhere = false) {
    return `<table class="table cat-table"><thead><tr><th>קוד</th><th>כותרת</th><th class="hide-sm">סוג</th><th class="hide-sm">תאריך</th>${showWhere ? `<th class="hide-sm">מיקום</th>` : ""}<th class="hide-sm">סריקות</th><th></th></tr></thead><tbody>${list.map((k) =>
      `<tr class="row" data-go="${nodeHref(k)}"><td class="code">${esc(k.code)}</td><td>${esc(k.title || "")}${(k.tags || []).length ? `<div class="row-tags">${k.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join("")}</div>` : ""}</td><td class="hide-sm">${esc(k.docType || "")}</td><td class="hide-sm">${esc(k.date || "")}</td>${showWhere ? `<td class="hide-sm muted">${esc(pathText(k))}</td>` : ""}<td class="hide-sm">${lc.get(k.id) ? `<span class="scan-n">${icon("image")}${lc.get(k.id)}</span>` : ""}</td><td>${loanBadge(k)}</td></tr>`).join("")}</tbody></table>`;
  }
  function quickAddHTML(parent) {
    return `<form class="quick-add" data-quick="${esc(parent.id)}" autocomplete="off">
      <span class="code qa-code">${esc(buildCode(parent, nextNum(parent.id, "item")))}</span>
      <input name="title" data-keep="qa-title" placeholder="כותרת הפריט ואז Enter" required maxlength="200" aria-label="כותרת הפריט">
      <select name="docType" data-keep="qa-type" aria-label="סוג">${DOC_TYPES.map((t) => `<option>${esc(t)}</option>`).join("")}</select>
      <input name="date" data-keep="qa-date" placeholder="תאריך" maxlength="40" aria-label="תאריך">
      <input name="tags" data-keep="qa-tags" placeholder="תגיות, בפסיקים" aria-label="תגיות">
      <button class="btn primary sm">הוספה</button>
    </form>`;
  }
  function historyHTML(n) {
    if (!LENDABLE.has(n.type)) return "";
    const h = histCache.get(n.id);
    if (!h) return `<div class="history"><button class="btn sm ghost" data-c="history">${icon("clock")}היסטוריית השאלות</button></div>`;
    if (!h.length) return `<div class="history"><p class="muted">לא היו השאלות.</p></div>`;
    return `<div class="history"><div class="sec-head"><h3>היסטוריית השאלות</h3></div><table class="table"><thead><tr><th>אצל</th><th>יצא</th><th>הוחזר</th><th class="hide-sm">הערות</th></tr></thead><tbody>${h.map((l) =>
      `<tr><td>${esc(l.borrower)}</td><td>${esc(fmtDate(l.outAt))}</td><td>${l.open ? loanBadge(n) || "בהשאלה" : esc(fmtDate(l.returnedAt))}</td><td class="hide-sm">${esc([l.purpose, l.returnNote].filter(Boolean).join(" · "))}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function childrenHTML(n) {
    const types = CHILD[n.type] || []; if (!types.length) return "";
    const lc = linkCounts();
    const add = canEdit() ? `<div class="add-bar">${types.map((t) => `<button class="btn sm" data-c="new" data-type="${t}" data-parent="${esc(n.id)}">${icon("plus")}${TYPE[t].neu}</button>`).join("")}</div>` : "";
    let secs = "";
    for (const t of types) {
      const kids = kidsOf(n.id, t);
      const head = `<div class="sec-head"><h3>${TYPE[t].plural} (${kids.length})</h3>${kids.length ? `<button class="btn sm ghost" data-c="labels-kids" data-type="${t}">${icon("qr")}כולם למדבקות</button>` : ""}</div>`;
      if (t === "item") {
        if (kids.length || n.type === "binder") secs += head + (canEdit() ? quickAddHTML(n) : "") + (kids.length ? itemTable(kids, lc) : `<p class="muted">אין עדיין פריטים. הקלד כותרת בשורה למעלה ולחץ Enter כדי להוסיף במהירות.</p>`);
      } else if (kids.length) secs += head + contTable(kids);
    }
    if (!secs) secs = `<div class="empty sm">${icon(TYPE[types[0]].icon)}<p>אין עדיין ${TYPE[types[0]].plural}${n.type === "box" ? " או פריטים" : ""}${n.type === "shelf" ? " או קלסרים" : ""}.</p></div>`;
    return `<div class="children">${add}${secs}</div>`;
  }
  function notFound(c) { c.innerHTML = `<div class="empty">${icon("box")}<h3>לא נמצא בקטלוג</h3><p>ייתכן שנמחק.</p><a class="btn" href="#/cat">לקטלוג</a></div>`; }

  function renderOverview(c) {
    const rooms = kidsOf(null, "room");
    const tot = { shelf: 0, box: 0, binder: 0, item: I.size }; L.forEach((n) => { if (n.type in tot) tot[n.type]++; });
    const acts = `<div class="cat-actions">${canEdit() ? btn("new", "plus", "חדר / מחסן חדש", "primary", `data-type="room"`) : ""}${canEdit() ? btn("import", "sheet", "ייבוא מאקסל") : ""}${L.size ? btn("export", "download", "ייצוא לאקסל") : ""}</div>`;
    if (!rooms.length) {
      c.innerHTML = `<div class="empty">${icon("room")}<h3>הקטלוג עדיין ריק</h3><p>מתחילים בהגדרת חדר או מחסן, ובתוכו מדפים, תיבות וקלסרים.<br>אפשר גם לייבא רשימה קיימת מאקסל.</p>${canEdit() ? acts : ""}</div>`;
      return;
    }
    const late = [...loans.values()].filter(isOverdue).length;
    const recent = [...I.values()].sort((a, b) => ms(b.createdAt) - ms(a.createdAt)).slice(0, 12);
    c.innerHTML = `<div class="cat-top">${acts}</div>
      <div class="stats">${["shelf", "box", "binder", "item"].map((t) => `<div><b>${tot[t].toLocaleString("he-IL")}</b><span>${TYPE[t].plural}</span></div>`).join("")}
        <a href="#/loans"><b>${loans.size}</b><span>בהשאלה${late ? ` · <em>${late} באיחור</em>` : ""}</span></a></div>
      <div class="sec-head"><h3>חדרים ומחסנים</h3></div>
      <div class="room-cards">${rooms.map((r) => `<button class="room-card" data-go="${nodeHref(r)}">${icon("room")}<div><b>${esc(r.name || r.code)}</b><small>קוד <span class="code">${esc(r.code)}</span></small><span>${esc(countsText(countsUnder(r.id)))}</span></div></button>`).join("")}</div>
      ${recent.length ? `<div class="sec-head"><h3>נוספו לאחרונה</h3></div>${itemTable(recent, linkCounts(), true)}` : ""}`;
  }
  function renderContainer(c, id) {
    const n = L.get(id); if (!n) return notFound(c);
    c.innerHTML = headHTML(n) + metaHTML(n) + attachHTML(n) + childrenHTML(n) + historyHTML(n);
  }
  function renderItem(c, id) {
    const n = I.get(id); if (!n) return notFound(c);
    const parent = L.get(n.parentId); const sibs = parent ? kidsOf(parent.id, "item") : [n]; const i = sibs.findIndex((x) => x.id === id);
    const prev = sibs[i - 1], next = sibs[i + 1];
    const nav = parent ? `<div class="item-nav">${prev ? `<a class="btn sm" href="#/i/${prev.id}">${icon("chev-r")}<span class="code">${esc(prev.code)}</span></a>` : "<span></span>"}
      <a href="${nodeHref(parent)}" class="muted">${i + 1} מתוך ${sibs.length} ב${esc(nodeLabel(parent))}</a>
      ${next ? `<a class="btn sm" href="#/i/${next.id}"><span class="code">${esc(next.code)}</span>${icon("chev-l")}</a>` : canEdit() ? `<button class="btn sm" data-c="new" data-type="item" data-parent="${esc(parent.id)}">${icon("plus")}פריט הבא</button>` : "<span></span>"}</div>` : "";
    c.innerHTML = headHTML(n) + metaHTML(n) + attachHTML(n) + nav + historyHTML(n);
  }
  function hay(n) { return norm([n.code, n.title, n.name, n.description, n.people, n.notes, n.date, n.docType, (n.tags || []).join(" "), n.yearFrom, n.yearTo].join(" ")); }
  function searchList(scopeId) {
    const words = norm(S.search).split(/\s+/).filter(Boolean);
    const pool = scopeId ? descendants(scopeId) : [...L.values(), ...I.values()];
    const q = norm(S.search.trim());
    return pool.filter((n) =>
      (!CF.type || n.type === CF.type) && (!CF.docType || n.docType === CF.docType) &&
      [...S.tags].every((t) => (n.tags || []).includes(t)) && words.every((w) => hay(n).includes(w)))
      .sort((a, b) => (b.code === q) - (a.code === q) || (norm(b.code).startsWith(q)) - (norm(a.code).startsWith(q)) || natCmp(a.code, b.code));
  }
  function renderSearch(c, scopeId) {
    const list = searchList(scopeId); const scope = scopeId ? L.get(scopeId) : null;
    const shown = list.slice(0, 300);
    const filters = `<div class="filters"><select data-cf="type" aria-label="סוג רשומה"><option value="">הכל</option>${["room", "shelf", "box", "binder", "item"].map((t) => `<option value="${t}"${CF.type === t ? " selected" : ""}>${TYPE[t].plural}</option>`).join("")}</select>
      <select data-cf="docType" aria-label="סוג פריט"><option value="">כל סוגי הפריטים</option>${DOC_TYPES.map((t) => `<option${CF.docType === t ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>
      ${[...S.tags].map((t) => `<span class="chip on">${esc(t)}<button data-untag="${esc(t)}" aria-label="הסרת ${esc(t)}">×</button></span>`).join("")}
      <button class="btn sm ghost" id="clearFilters">ניקוי</button></div>`;
    const lc = linkCounts();
    c.innerHTML = filters + `<div class="section-title">${list.length.toLocaleString("he-IL")} תוצאות${scope ? ` בתוך ${esc(nodeLabel(scope))}` : " בקטלוג"}</div>` +
      (shown.length ? `<table class="table cat-table"><thead><tr><th>קוד</th><th>כותרת</th><th class="hide-sm">סוג</th><th class="hide-sm">תאריך / שנים</th><th class="hide-sm">מיקום</th><th class="hide-sm">סריקות</th><th></th></tr></thead><tbody>${shown.map((k) =>
        `<tr class="row" data-go="${nodeHref(k)}" data-goclear><td class="code">${esc(k.code)}</td><td>${esc(k.title || k.name || "")}</td><td class="hide-sm">${esc(k.type === "item" ? k.docType || "פריט" : TYPE[k.type].label)}</td><td class="hide-sm">${esc(k.date || yrs(k))}</td><td class="hide-sm muted">${esc(pathText(k))}</td><td class="hide-sm">${lc.get(k.id) ? `<span class="scan-n">${icon("image")}${lc.get(k.id)}</span>` : ""}</td><td>${loanBadge(k)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">${icon("search")}<h3>לא נמצאו תוצאות</h3><p>אפשר לחפש לפי קוד (למשל 3-12), כותרת, שם, תגית או שנה.</p></div>`) +
      (list.length > 300 ? `<p class="muted">מוצגות 300 התוצאות הראשונות. צמצם את החיפוש.</p>` : "");
  }
  async function loadReturned() {
    try {
      const qs = await getDocs(query(collection(db, "loans"), orderBy("returnedAt", "desc"), limit(100)));
      returnedCache = qs.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (e) { toast(errMsg(e), true); returnedCache = []; }
    onChange();
  }
  function renderLoans(c) {
    const list = [...loans.values()].sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
    const tRow = (l, open) => {
      const n = getNode(l.targetId); const late = open && isOverdue(l);
      return `<tr class="${n ? "row" : ""}" ${n ? `data-go="${nodeHref(n)}"` : ""}><td class="code">${esc(n?.code || l.targetCode)}</td><td>${esc(TYPE[l.targetType]?.label || "")} · ${esc(n?.title || n?.name || l.targetTitle || "")}</td>
        <td>${esc(l.borrower)}${l.contact ? `<br><small class="muted">${esc(l.contact)}</small>` : ""}</td><td class="hide-sm">${esc(fmtDate(l.outAt))}</td>
        <td>${open ? (l.dueDate ? `<span class="${late ? "late-txt" : ""}">${esc(fmtDocDate(l.dueDate))}</span>` : "—") : esc(fmtDate(l.returnedAt))}</td>
        <td class="hide-sm">${esc([l.purpose, l.returnNote].filter(Boolean).join(" · "))}</td>
        <td>${open ? (late ? `<span class="badge late">באיחור</span> ` : "") + (canEdit() ? btn("return", "restore", "החזרה", "", `data-loan="${esc(l.id)}"`) : "") : ""}</td></tr>`;
    };
    const head = (last) => `<thead><tr><th>קוד</th><th>מה</th><th>אצל</th><th class="hide-sm">יצא</th><th>${last}</th><th class="hide-sm">הערות</th><th></th></tr></thead>`;
    c.innerHTML = (list.length ? `<table class="table cat-table">${head("להחזרה עד")}<tbody>${list.map((l) => tRow(l, true)).join("")}</tbody></table>`
      : `<div class="empty">${icon("loan")}<h3>כל החומר נמצא בארכיון</h3><p>כדי לרשום השאלה, פותחים תיבה, קלסר או פריט ולוחצים "השאלה".</p></div>`) +
      `<div class="sec-head"><h3>הוחזרו לאחרונה</h3></div>` +
      (returnedCache === null ? `<button class="btn sm ghost" data-c="loans-history">${icon("clock")}הצגה</button>`
        : returnedCache.length ? `<table class="table cat-table">${head("הוחזר")}<tbody>${returnedCache.map((l) => tRow(l, false)).join("")}</tbody></table>` : `<p class="muted">אין עדיין החזרות.</p>`);
  }
  function renderLabels(c) {
    const nodes = labelQ.map(getNode).filter(Boolean);
    if (nodes.length !== labelQ.length) { labelQ = nodes.map((n) => n.id); localStorage.setItem("gz.labels", JSON.stringify(labelQ)); }
    if (!nodes.length) {
      c.innerHTML = `<div class="empty">${icon("qr")}<h3>רשימת ההדפסה ריקה</h3><p>בכל תיבה, קלסר או פריט יש כפתור "למדבקה".<br>בדף של מדף או תיבה אפשר להוסיף את כל התכולה בבת אחת ("כולם למדבקות").</p><a class="btn" href="#/cat">לקטלוג</a></div>`;
      return;
    }
    const lay = localStorage.getItem("gz.layout.labels") || "a4-24"; const border = localStorage.getItem("gz.labels.border") === "1";
    const L0 = LAYOUTS[lay] || LAYOUTS["a4-24"];
    const sheets = Math.ceil(nodes.length / (L0.cols * L0.rows));
    c.innerHTML = `<div class="panel label-ctl">
        <label>פורמט<select data-lset="layout">${Object.entries(LAYOUTS).map(([k, v]) => `<option value="${k}"${k === lay ? " selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label>
        <label class="check"><input type="checkbox" data-lset="border"${border ? " checked" : ""}>קווי חיתוך (להדפסה על דף רגיל)</label>
        <div class="cat-actions">${btn("print", "print", `הדפסת ${nodes.length} מדבקות${L0.page === "A4" ? ` (${sheets} דפים)` : ""}`, "primary")}${btn("clear-labels", "trash", "ניקוי הרשימה", "ghost")}</div>
        <p class="help">בחלון ההדפסה: גודל דף A4, שוליים "ללא", קנה מידה 100%. הסריקה של ה־QR בטלפון פותחת ישר את הרשומה.</p>
      </div>
      <div class="label-preview" style="--lw:${L0.w}mm;--lh:${L0.h}mm"><style>${labelCSS(L0, true).replace(/@page[^}]*}/, "").replace(/\.page[^}]*}/g, "").replace(/body \{[^}]*}/, "")}</style>${nodes.slice(0, 3).map(labelHTML).join("")}</div>
      <table class="table cat-table"><thead><tr><th>קוד</th><th>סוג</th><th>כותרת</th><th></th></tr></thead><tbody>${nodes.map((n) =>
        `<tr><td class="code">${esc(n.code)}</td><td>${esc(TYPE[n.type].label)}</td><td>${esc(n.title || n.name || "")}</td><td><button class="icon-btn sm" data-c="rm-label" data-id="${esc(n.id)}" aria-label="הסרה מהרשימה">${icon("x")}</button></td></tr>`).join("")}</tbody></table>`;
  }

  function render(c, route) {
    if (!readyL || !readyI) { c.innerHTML = `<p class="muted">טוען את הקטלוג…</p>`; return; }
    const keep = {}; $$("[data-keep]", c).forEach((el) => (keep[el.dataset.keep] = el.value));
    const foc = document.activeElement?.dataset?.keep;
    const v = route.view; const filtering = !!(S.search.trim() || S.tags.size);
    if (filtering && (v === "cat" || v === "c")) renderSearch(c, v === "c" && L.has(route.id) ? route.id : null);
    else if (v === "cat") renderOverview(c);
    else if (v === "c") renderContainer(c, route.id);
    else if (v === "i") renderItem(c, route.id);
    else if (v === "loans") renderLoans(c);
    else if (v === "labels") renderLabels(c);
    for (const [k, val] of Object.entries(keep)) { const el = c.querySelector(`[data-keep="${k}"]`); if (el) el.value = val; }
    if (foc) c.querySelector(`[data-keep="${foc}"]`)?.focus();
  }
  function crumbs(route) {
    const sep = icon("chev-l"); const v = route.view;
    if (v === "loans") return `<span>השאלות</span>`;
    if (v === "labels") return `<span>מדבקות להדפסה</span>`;
    const filtering = !!(S.search.trim() || S.tags.size);
    if (v === "cat") return filtering ? `<a href="#/cat">קטלוג</a>${sep}<span>חיפוש</span>` : `<span>קטלוג הארכיון</span>`;
    const n = getNode(route.id); if (!n) return `<a href="#/cat">קטלוג</a>`;
    return `<a href="#/cat">קטלוג</a>` + ancestors(n).map((a) => `${sep}<a href="${nodeHref(a)}">${esc(a.type === "room" ? nodeLabel(a) : `${TYPE[a.type].label} ${a.num}`)}</a>`).join("") +
      `${sep}<span>${esc(n.type === "room" ? nodeLabel(n) : `${TYPE[n.type].label} ${n.num}`)}</span>`;
  }

  /* ---------- events ---------- */
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-c]");
    const g = e.target.closest("[data-go]");
    if (g && !b && !e.target.closest("a, [data-tag], [data-file]")) { if (g.hasAttribute("data-goclear")) clearFilterState(); go(g.dataset.go); return; }
    if (!b) return;
    const act = b.dataset.c; const n = getNode(b.dataset.id || S.route.id);
    switch (act) {
      case "new": return createNode(b.dataset.type, b.dataset.parent || null);
      case "edit": return n && editNode(n);
      case "move": return n && moveNode(n);
      case "delete": return n && deleteNode(n);
      case "lend": return n && lend(n);
      case "return": return giveBack(b.dataset.loan ? loans.get(b.dataset.loan) : n && loanOf(n.id));
      case "label": return n && addLabels([n.id]);
      case "labels-kids": return n && addLabels(kidsOf(n.id, b.dataset.type).map((x) => x.id));
      case "rm-label": labelQ = labelQ.filter((x) => x !== b.dataset.id); return saveQ();
      case "clear-labels": if (await confirmDlg("ניקוי רשימת ההדפסה", `להסיר את כל ${labelQ.length} המדבקות מהרשימה?`, "ניקוי", false)) { labelQ = []; saveQ(); } return;
      case "print": {
        const nodes = labelQ.map(getNode).filter(Boolean);
        return printLabels(nodes, localStorage.getItem("gz.layout.labels") || "a4-24", localStorage.getItem("gz.labels.border") === "1");
      }
      case "attach": return $("#fileInput").click();
      case "link": return n && linkExisting(n);
      case "import": return importExcel();
      case "export": return exportExcel();
      case "history": {
        try { const qs = await getDocs(query(collection(db, "loans"), where("targetId", "==", n.id))); histCache.set(n.id, qs.docs.map((d) => d.data()).sort((a, b) => ms(b.outAt) - ms(a.outAt))); }
        catch (err) { toast(errMsg(err), true); histCache.set(n.id, []); }
        return onChange();
      }
      case "loans-history": return loadReturned();
    }
  });
  document.addEventListener("change", (e) => {
    const cf = e.target.closest("[data-cf]"); if (cf) { CF[cf.dataset.cf] = cf.value; onChange(); return; }
    const ls = e.target.closest("[data-lset]");
    if (ls) {
      if (ls.dataset.lset === "layout") localStorage.setItem("gz.layout.labels", ls.value);
      if (ls.dataset.lset === "border") localStorage.setItem("gz.labels.border", ls.checked ? "1" : "0");
      onChange();
    }
  });
  document.addEventListener("submit", async (e) => {
    const f = e.target.closest("form[data-quick]"); if (!f) return;
    e.preventDefault();
    const parent = L.get(f.dataset.quick); if (!parent) return;
    const el = f.elements; const title = el.title.value.trim(); if (!title) return;
    const num = nextNum(parent.id, "item"); const date = el.date.value.trim();
    const data = { parentId: parent.id, num, code: buildCode(parent, num), title, docType: el.docType.value, date, year: yearFromDate(date), tags: tagsOf(el.tags.value), description: "", people: "", pages: "", condition: "", notes: "", ...created() };
    el.title.value = ""; el.title.focus();
    try { await addDoc(collection(db, "items"), data); logActivity("cat-create", `פריט ${data.code}`, title); }
    catch (err) { toast(errMsg(err), true); el.title.value = title; }
  });
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("tr[data-go]")) { e.preventDefault(); e.target.click(); }
  });

  return {
    subscribe, render, crumbs, isCatView: (v) => CAT_VIEWS.has(v), getNode, nodeLabel, linkInfo, linkFileTo,
    loanCount: () => loans.size, overdueCount: () => [...loans.values()].filter(isOverdue).length, labelCount: () => labelQ.length,
    addTagCounts(m) { for (const n of [...L.values(), ...I.values()]) for (const t of n.tags || []) m.set(t, (m.get(t) || 0) + 1); },
    countMatches() { return readyL && readyI && S.search.trim() ? searchList(null).length : 0; }
  };
}
