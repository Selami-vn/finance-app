// Trả khoá công khai để trình duyệt đăng ký nhận thông báo (khoá này không bí mật)
module.exports = (req, res) => {
  const k = process.env.VAPID_PUBLIC_KEY;
  if (!k) return res.status(503).json({ error: 'Chưa cài khoá thông báo trên Vercel' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ key: k });
};
