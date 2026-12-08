// Được cron-job.org gọi mỗi 5 phút: tìm việc tới giờ nhắc và gửi thông báo ra điện thoại.
// Gọi: /api/remind (thêm ?key=<CRON_SECRET> nếu có đặt biến này trên Vercel)
const { VN, setup, dbGet, dbPatch, send } = require('./_common');

const pad = n => String(n).padStart(2, '0');
const toUTC = (date, time) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = (time || '08:00').split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, mi) - VN;
};
const safeKey = s => String(s).replace(/[.#$\[\]\/]/g, '_');
const addDay = (ds, n) => new Date(Date.UTC(+ds.slice(0, 4), +ds.slice(5, 7) - 1, +ds.slice(8, 10) + n)).toISOString().slice(0, 10);
const dow = ds => new Date(Date.UTC(+ds.slice(0, 4), +ds.slice(5, 7) - 1, +ds.slice(8, 10))).getUTCDay();
// Việc lặp lại: có hiện vào ngày ds không (giống logic trong life.html)
function repOn(r, ds) {
  if (!r || !r.freq || ds < (r.from || '0000') || (r.until && ds > r.until) || (r.skip && r.skip[ds])) return false;
  if (r.freq === 'daily') return true;
  if (r.freq === 'weekly') return (r.days || []).includes(dow(ds));
  if (r.freq === 'monthly') return +ds.slice(8, 10) === (r.dom || +r.from.slice(8, 10));
  if (r.freq === 'yearly') return ds.slice(5) === (r.md || r.from.slice(5));
  return false;
}

module.exports = async (req, res) => {
  // Nếu có đặt CRON_SECRET thì bắt buộc đúng khoá; không đặt thì ai gọi cũng chỉ là kiểm tra việc tới giờ (không gửi trùng)
  if (process.env.CRON_SECRET && req.query.key !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'Sai khoá' });
  }
  try {
    setup();
    const [tasks, subs, sent, repeats] = await Promise.all([dbGet('life/tasks'), dbGet('life/push'), dbGet('life/sent'), dbGet('life/repeats')]);
    const S = sent || {};
    const now = Date.now();
    const local = new Date(now + VN);
    const today = local.toISOString().slice(0, 10);
    const tomorrow = new Date(now + VN + 864e5).toISOString().slice(0, 10);
    const hm = local.getUTCHours() * 60 + local.getUTCMinutes();
    const list = Object.values(tasks || {});
    // thêm các lần của việc lặp lại trong hôm qua → 2 ngày tới
    for (const r of Object.values(repeats || {})) {
      for (let i = -1; i <= 2; i++) {
        const ds = addDay(today, i);
        if (repOn(r, ds)) list.push(Object.assign({}, r, { id: `r_${r.id}_${ds}`, date: ds, done: !!(r.done && r.done[ds]) }));
      }
    }
    const msgs = [], mark = {}, nhoGroups = {};

    // 1) Nhắc từng việc theo cài đặt "Nhắc nhở"
    for (const t of list) {
      if (!t || t.done || !t.date || t.remind === '' || t.remind == null) continue;
      const at = toUTC(t.date, t.start) - Number(t.remind) * 60000;
      const key = safeKey(t.id + '_' + at);
      if (now >= at && now - at < 30 * 60000 && !S[key]) {
        const when = (t.date === today ? 'Hôm nay' : t.date === tomorrow ? 'Ngày mai' : t.date.split('-').reverse().slice(0, 2).join('/'))
          + (t.start ? ' lúc ' + t.start : '');
        if (t.kind === 'nho') { // nhắc nhớ cùng giờ gộp thành 1 thông báo
          const g = t.date + ' ' + (t.start || '');
          (nhoGroups[g] = nhoGroups[g] || { when, items: [] }).items.push(t);
        } else {
          msgs.push({ title: (t.big ? '⭐ ' : '🔔 ') + t.title, body: when + (t.note ? ' · ' + t.note.slice(0, 80) : ''), tag: t.id, url: '/life.html' });
        }
        mark[key] = now;
      }
    }
    for (const [g, v] of Object.entries(nhoGroups)) {
      const its = v.items;
      msgs.push(its.length === 1
        ? { title: '🔔 Nhớ: ' + its[0].title, body: v.when + (its[0].note ? ' · ' + its[0].note.slice(0, 80) : ''), tag: its[0].id, url: '/life.html' }
        : { title: `🔔 ${its.length} việc cần nhớ · ${v.when}`, body: its.map(t => '• ' + t.title).join('\n').slice(0, 300), tag: 'nho_' + safeKey(g), url: '/life.html' });
    }

    // 2) Tóm tắt buổi sáng lúc 8:00: việc hôm nay + việc trễ hạn
    const mk = 'morning_' + today;
    if (hm >= 8 * 60 && hm < 9 * 60 && !S[mk]) {
      const todays = list.filter(t => t && t.date === today && !t.done);
      const over = list.filter(t => t && t.date && t.date < today && !t.done && !String(t.id).startsWith('r_'));
      if (todays.length || over.length) {
        const parts = [];
        if (todays.length) parts.push(`${todays.length} việc hôm nay`);
        if (over.length) parts.push(`${over.length} việc trễ hạn`);
        const first = todays.sort((a, b) => (a.start || '99').localeCompare(b.start || '99')).slice(0, 3)
          .map(t => (t.start ? t.start + ' ' : '') + t.title).join(' · ');
        msgs.push({ title: '🌤 Chào buổi sáng chị Mỹ', body: 'Chị có ' + parts.join(' và ') + (first ? ': ' + first : ''), tag: 'morning', url: '/life.html' });
      }
      mark[mk] = now;
    }

    // 3) Gửi tới mọi thiết bị đã bật thông báo
    const dead = {};
    for (const [id, s] of Object.entries(subs || {})) {
      if (!s || !s.sub) continue;
      for (const m of msgs) {
        const ok = await send(s.sub, m);
        if (!ok) { dead[id] = null; break; }
      }
    }
    if (Object.keys(dead).length) await dbPatch('life/push', dead);

    // 4) Ghi lại đã gửi, dọn dấu cũ hơn 10 ngày
    for (const [k, v] of Object.entries(S)) if (now - v > 10 * 864e5) mark[k] = null;
    if (Object.keys(mark).length) await dbPatch('life/sent', mark);

    res.json({ ok: true, now: local.toISOString().slice(0, 16), sent: msgs.length, devices: Object.keys(subs || {}).length - Object.keys(dead).length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
};
