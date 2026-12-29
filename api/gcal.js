// Đọc lịch Google Calendar cho trang Cuộc sống (chỉ ĐỌC, không ghi gì vào lịch hay Firebase).
// Trang gửi lên (POST, JSON): { url, from:'YYYY-MM-DD', to:'YYYY-MM-DD', tz:'Asia/Ho_Chi_Minh' }
//   url = "Địa chỉ bí mật ở định dạng iCal" của Google Calendar,
//         hoặc link web app Google Apps Script (cách dự phòng, trả sẵn danh sách lịch hẹn).
// Link chỉ nằm trên máy của chị; hàm này không lưu, không ghi log link.
// Trả về: { name, events:[{ id, title, date, start, end, endDate, allDay, loc }] }
const ICAL = require('ical.js');

const OK_HOSTS = ['calendar.google.com', 'www.google.com', 'script.google.com', 'script.googleusercontent.com'];
const DAY = 864e5;
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const addDays = (ds, n) => new Date(Date.parse(ds + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

function fmtIn(tz) {
  let f;
  try { f = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  catch (e) { f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  return d => { const p = {}; f.formatToParts(d).forEach(x => { p[x.type] = x.value; }); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
}

async function get(url, ms) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { signal: ac.signal, redirect: 'follow', headers: { 'user-agent': 'Selami/1.0' } });
    if (!r.ok) { const e = new Error(r.status === 404 ? 'Link không đúng hoặc đã bị đặt lại' : 'Google trả lỗi ' + r.status); e.code = r.status; throw e; }
    return await r.text();
  } finally { clearTimeout(t); }
}

// File iCal của Google chứa cả lịch nhiều năm trước → bỏ bớt lịch lẻ nằm ngoài khoảng cần xem trước khi đọc kỹ (nhanh hơn nhiều)
function slim(text, from, to) {
  const parts = text.split(/\r?\nBEGIN:VEVENT/);
  if (parts.length < 2) return text;
  const head = parts.shift(), lo = addDays(from, -3).replace(/-/g, ''), hi = addDays(to, 3).replace(/-/g, '');
  const keep = parts.filter(p => {
    if (/\nRRULE[:;]|\nRECURRENCE-ID[:;]|\nRDATE[:;]/.test(p)) return true; // lịch lặp: giữ để tính đủ các lần
    const s = (p.match(/\nDTSTART[^:\n]*:(\d{8})/) || [])[1];
    if (!s) return true;
    const e = (p.match(/\nDTEND[^:\n]*:(\d{8})/) || [])[1] || s;
    return s <= hi && e >= lo;
  });
  let last = keep.length ? keep[keep.length - 1] : '';
  if (keep.length && !/END:VCALENDAR/.test(last)) keep[keep.length - 1] = last.replace(/\s*$/, '') + '\r\nEND:VCALENDAR';
  return head + keep.map(p => '\r\nBEGIN:VEVENT' + p).join('') + (keep.length ? '' : '\r\nEND:VCALENDAR');
}

// ---- Cách chính: file iCal của Google Calendar ----
function fromIcs(text, from, to, tz) {
  const comp = new ICAL.Component(ICAL.parse(slim(text, from, to)));
  comp.getAllSubcomponents('vtimezone').forEach(z => { try { ICAL.TimezoneService.register(z); } catch (e) {} });
  const name = comp.getFirstPropertyValue('x-wr-calname') || '';
  const me = /@/.test(name) ? name.toLowerCase() : '';
  const fmt = fmtIn(tz);
  const fromT = Date.parse(from + 'T00:00:00Z') - DAY, toT = Date.parse(to + 'T00:00:00Z') + 2 * DAY; // nới 1–2 ngày cho lệch múi giờ
  const masters = new Map(), lone = [];
  const evs = comp.getAllSubcomponents('vevent').map(v => { try { return new ICAL.Event(v, { strictExceptions: false }); } catch (e) { return null; } }).filter(Boolean);
  evs.forEach(ev => { if (!ev.isRecurrenceException()) masters.set(ev.uid, ev); });
  evs.forEach(ev => { if (ev.isRecurrenceException()) { const m = masters.get(ev.uid); if (m && m.isRecurring()) m.relateException(ev); else lone.push(ev); } });

  const out = [];
  const skip = item => {
    const c = item.component;
    if ((c.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') return true;
    // Chỉ giữ buổi chị tự tạo hoặc đã nhận lời; buổi được mời mà chưa trả lời / từ chối / "có thể" thì bỏ
    if (me) {
      const org = String(c.getFirstPropertyValue('organizer') || '').toLowerCase().replace(/^mailto:/, '');
      if (org === me) return false;
      for (const a of c.getAllProperties('attendee')) {
        if (String(a.getFirstValue() || '').toLowerCase().replace(/^mailto:/, '') === me) return String(a.getParameter('partstat') || '').toUpperCase() !== 'ACCEPTED';
      }
    }
    return false;
  };
  const push = (item, s, e, id) => {
    if (skip(item)) return;
    const title = (item.summary || '').trim() || '(Không có tiêu đề)';
    const loc = (item.location || '').trim();
    if (s.isDate) {
      const date = s.toString().slice(0, 10);
      let endDate = e ? e.toString().slice(0, 10) : addDays(date, 1);
      if (endDate <= date) endDate = addDays(date, 1);
      if (endDate <= from || date > to) return;
      out.push({ id, title, date, endDate, allDay: true, loc });
      return;
    }
    const sj = s.toJSDate(), ej = e ? e.toJSDate() : new Date(sj.getTime() + 30 * 6e4);
    const a = fmt(sj), b = fmt(ej.getTime() > sj.getTime() ? ej : new Date(sj.getTime() + 15 * 6e4));
    if (a.date > to || b.date < from) return;
    out.push({ id, title, date: a.date, start: a.time, endDate: b.date, end: b.time, allDay: false, loc });
  };

  for (const ev of [...masters.values(), ...lone]) {
    const uid = ev.uid || Math.random().toString(36).slice(2);
    if (!ev.startDate) continue;
    if (!ev.isRecurring()) {
      const st = ev.startDate.toJSDate().getTime();
      if (st > toT || (ev.endDate ? ev.endDate.toJSDate().getTime() : st) < fromT) continue;
      push(ev, ev.startDate, ev.endDate, uid + (ev.isRecurrenceException() && ev.recurrenceId ? '_' + ev.recurrenceId.toString() : ''));
      continue;
    }
    const it = ev.iterator(); let next, n = 0;
    while ((next = it.next()) && n++ < 20000) {
      const t = next.toJSDate().getTime();
      if (t > toT) break;
      if (t + 31 * DAY < fromT) continue;
      const d = ev.getOccurrenceDetails(next);
      if (d.endDate.toJSDate().getTime() < fromT) continue;
      push(d.item, d.startDate, d.endDate, uid + '_' + next.toString());
    }
  }
  return { name, events: out };
}

// ---- Cách dự phòng: Google Apps Script trả sẵn danh sách ----
function fromScript(text, from, to) {
  let j; try { j = JSON.parse(text); } catch (e) { throw new Error('Link Apps Script không trả về dữ liệu lịch (chị kiểm tra lại quyền truy cập "Bất kỳ ai")'); }
  if (j.error) throw new Error(String(j.error));
  const events = (j.events || []).filter(e => e && isDate(e.date) && e.date <= to && (e.endDate || e.date) >= from).map(e => ({
    id: String(e.id || e.date + e.start + e.title), title: String(e.title || '(Không có tiêu đề)'), date: e.date, start: e.allDay ? undefined : e.start,
    endDate: e.endDate || e.date, end: e.allDay ? undefined : e.end, allDay: !!e.allDay, loc: String(e.loc || ''),
  }));
  return { name: String(j.name || ''), events };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Chỉ nhận POST' });
  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  let u;
  try { u = new URL(String(b.url || '').trim().replace(/^webcal:\/\//i, 'https://')); } catch (e) { return res.status(400).json({ error: 'Link chưa đúng' }); }
  if (u.protocol !== 'https:' || !OK_HOSTS.includes(u.hostname)) return res.status(400).json({ error: 'Chỉ nhận link của Google Calendar hoặc Google Apps Script' });
  const today = new Date().toISOString().slice(0, 10);
  let from = isDate(b.from) ? b.from : addDays(today, -60), to = isDate(b.to) ? b.to : addDays(today, 180);
  if (to < from) [from, to] = [to, from];
  if ((Date.parse(to) - Date.parse(from)) / DAY > 400) to = addDays(from, 400);
  const tz = typeof b.tz === 'string' && b.tz.length < 64 ? b.tz : 'Asia/Ho_Chi_Minh';
  try {
    const script = u.hostname.startsWith('script.');
    if (script) { u.searchParams.set('from', from); u.searchParams.set('to', to); u.searchParams.set('tz', tz); }
    const text = await get(u.toString(), 9000);
    let r;
    if (script) r = fromScript(text, from, to);
    else {
      if (!/BEGIN:VCALENDAR/.test(text.slice(0, 2000))) return res.status(400).json({ error: 'Link này không phải lịch iCal (chị copy đúng dòng "Địa chỉ bí mật ở định dạng iCal")' });
      r = fromIcs(text, from, to, tz);
    }
    r.events.sort((a, c) => (a.date + (a.allDay ? '' : a.start)).localeCompare(c.date + (c.allDay ? '' : c.start)));
    res.json({ name: r.name, from, to, events: r.events });
  } catch (e) {
    res.status(502).json({ error: e.name === 'AbortError' ? 'Google phản hồi chậm, thử lại sau nhé' : (e.message || 'Không đọc được lịch') });
  }
};
