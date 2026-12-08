// Được cron-job.org gọi mỗi 5 phút: tìm việc tới giờ nhắc và gửi thông báo ra điện thoại.
// Gọi: /api/remind?key=<CRON_SECRET>
const { VN, setup, dbGet, dbPatch, send } = require('./_common');

const pad = n => String(n).padStart(2, '0');
const toUTC = (date, time) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = (time || '08:00').split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, mi) - VN;
};
const safeKey = s => String(s).replace(/[.#$\[\]\/]/g, '_');

module.exports = async (req, res) => {
  if (!process.env.CRON_SECRET || req.query.key !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'Sai khoá' });
  }
  try {
    setup();
    const [tasks, subs, sent] = await Promise.all([dbGet('life/tasks'), dbGet('life/push'), dbGet('life/sent')]);
    const S = sent || {};
    const now = Date.now();
    const local = new Date(now + VN);
    const today = local.toISOString().slice(0, 10);
    const tomorrow = new Date(now + VN + 864e5).toISOString().slice(0, 10);
    const hm = local.getUTCHours() * 60 + local.getUTCMinutes();
    const list = Object.values(tasks || {});
    const msgs = [], mark = {};

    // 1) Nhắc từng việc theo cài đặt "Nhắc nhở"
    for (const t of list) {
      if (!t || t.done || !t.date || t.remind === '' || t.remind == null) continue;
      const at = toUTC(t.date, t.start) - Number(t.remind) * 60000;
      const key = safeKey(t.id + '_' + at);
      if (now >= at && now - at < 30 * 60000 && !S[key]) {
        const when = (t.date === today ? 'Hôm nay' : t.date === tomorrow ? 'Ngày mai' : t.date.split('-').reverse().slice(0, 2).join('/'))
          + (t.start ? ' lúc ' + t.start : '');
        msgs.push({ title: (t.big ? '⭐ ' : '🔔 ') + t.title, body: when + (t.note ? ' · ' + t.note.slice(0, 80) : ''), tag: t.id, url: '/life.html' });
        mark[key] = now;
      }
    }

    // 2) Tóm tắt buổi sáng lúc 8:00: việc hôm nay + việc trễ hạn
    const mk = 'morning_' + today;
    if (hm >= 8 * 60 && hm < 9 * 60 && !S[mk]) {
      const todays = list.filter(t => t && t.date === today && !t.done);
      const over = list.filter(t => t && t.date && t.date < today && !t.done);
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
