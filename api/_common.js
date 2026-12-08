// Dùng chung cho các hàm gửi thông báo của Selami · Cuộc sống
const webpush = require('web-push');

const DB = 'https://selami-money-default-rtdb.asia-southeast1.firebasedatabase.app';
const VAPID_PUBLIC = 'BBCHLFlG3CdtOTq73U6yV4mBpq_v1r0uNlSxHS0y-USmoB539G8_Gx6Mywz_lybS2VqH7VUU2gPQUAPoFCTCmgg';
const VN = 7 * 3600e3; // giờ Việt Nam UTC+7

function setup() {
  if (!process.env.VAPID_PRIVATE_KEY) throw new Error('Thiếu biến VAPID_PRIVATE_KEY trên Vercel');
  webpush.setVapidDetails('mailto:ngmy2908@gmail.com', VAPID_PUBLIC, process.env.VAPID_PRIVATE_KEY);
}

async function dbGet(path) {
  const r = await fetch(`${DB}/${path}.json`);
  if (!r.ok) throw new Error('Firebase ' + r.status);
  return r.json();
}
async function dbPatch(path, body) {
  const r = await fetch(`${DB}/${path}.json`, { method: 'PATCH', body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Firebase ' + r.status);
}

// Gửi 1 thông báo; trả về false nếu thiết bị đã huỷ đăng ký (cần xoá)
async function send(sub, msg) {
  try {
    await webpush.sendNotification(sub, JSON.stringify(msg), { TTL: 3600, urgency: 'high' });
    return true;
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) return false;
    console.error('push lỗi', e.statusCode, e.body);
    return true;
  }
}

module.exports = { webpush, DB, VAPID_PUBLIC, VN, setup, dbGet, dbPatch, send };
