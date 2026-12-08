// Nút "Gửi thử" trong app: gửi 1 thông báo thử tới đúng thiết bị vừa bật.
const { setup, send } = require('./_common');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  try {
    setup();
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const sub = body && body.sub;
    if (!sub || !sub.endpoint || !/^https:\/\/[a-z0-9.-]+\//i.test(sub.endpoint)) return res.status(400).json({ error: 'Thiếu thiết bị' });
    const ok = await send(sub, { title: '🌸 Selami đã nhắc được rồi nè', body: 'Từ giờ việc tới giờ nhắc sẽ hiện ra đây, kể cả khi chị không mở Selami.', tag: 'test', url: '/life.html' });
    res.json(ok ? { ok } : { ok, error: 'Máy này đăng ký bằng khoá cũ. Chị tắt rồi bật lại thông báo nha.' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
