const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const port = process.env.PORT || 3000;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('localhost')
    ? false : (process.env.DATABASE_URL ? { rejectUnauthorized: false } : false)
});

const uploadDir = path.join(__dirname, 'public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, 'logo-' + Date.now() + ext);
    }
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) return cb(new Error('Use PNG, JPG or WEBP image.'));
    cb(null, true);
  }
});

app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(session({
  store: new PgSession({ pool, tableName: 'session' }),
  secret: process.env.SESSION_SECRET || 'change-this-session-secret-before-deploying',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: 'auto', sameSite: 'lax', maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, 'public')));

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS stock (
      id SERIAL PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      secret_key TEXT NOT NULL, claimed BOOLEAN NOT NULL DEFAULT FALSE,
      claimed_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS access_codes (
      id SERIAL PRIMARY KEY, code TEXT UNIQUE NOT NULL,
      max_uses INTEGER NOT NULL CHECK (max_uses > 0),
      used_count INTEGER NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS customers (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
      claimed_at TIMESTAMPTZ, reset_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS claims (
      id SERIAL PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      stock_id INTEGER NOT NULL REFERENCES stock(id),
      access_code_id INTEGER NOT NULL REFERENCES access_codes(id),
      customer_name TEXT NOT NULL, phone TEXT NOT NULL, delivered_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`INSERT INTO settings(key,value) VALUES
    ('site_title','SHADOWXCHEATZZ'),
    ('logo_url','/logo.jpg'),
    ('subtitle','Claim your free key')
    ON CONFLICT (key) DO NOTHING`);
}
const getSetting = async key => (await pool.query('SELECT value FROM settings WHERE key=$1', [key])).rows[0]?.value || '';
const setSetting = async (key, value) => pool.query(
  'INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value', [key, value]);

function adminOnly(req, res, next) {
  if (!req.session.admin) return res.status(401).json({ error: 'Admin login required.' });
  next();
}
function page(res, file) { res.sendFile(path.join(__dirname, 'public', file)); }

app.get('/', (_req, res) => page(res, 'index.html'));
app.get('/admin', (_req, res) => page(res, 'admin.html'));
app.get('/api/site', async (_req, res) => {
  res.json({ title: await getSetting('site_title'), subtitle: await getSetting('subtitle'), logo: await getSetting('logo_url') });
});

app.post('/api/claim', async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  const phone = String(req.body.phone || '').replace(/[^\d+]/g, '').slice(0, 20);
  const code = String(req.body.accessCode || '').trim().toUpperCase().slice(0, 80);
  if (!name || phone.replace(/\D/g, '').length < 7 || !code) return res.status(400).json({ error: 'Enter your access key, name and valid mobile number.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const access = await client.query('SELECT * FROM access_codes WHERE code=$1 AND active=TRUE FOR UPDATE', [code]);
    if (!access.rowCount) throw new Error('Invalid or disabled access key.');
    if (access.rows[0].used_count >= access.rows[0].max_uses) throw new Error('This access key has reached its claim limit.');

    const customerRows = await client.query('SELECT * FROM customers WHERE phone=$1 FOR UPDATE', [phone]);
    let customer = customerRows.rows[0];
    if (customer && customer.claimed_at && (!customer.reset_at || customer.claimed_at > customer.reset_at)) {
      throw new Error('This phone number has already claimed a free key. Contact the admin if you need a reset.');
    }
    if (!customer) {
      const inserted = await client.query('INSERT INTO customers(name,phone) VALUES($1,$2) RETURNING *', [name, phone]);
      customer = inserted.rows[0];
    } else {
      await client.query('UPDATE customers SET name=$1 WHERE id=$2', [name, customer.id]);
    }

    const stockResult = await client.query(
      `SELECT s.*, p.name AS product_name, p.id AS pid
       FROM stock s JOIN products p ON p.id=s.product_id
       WHERE s.claimed=FALSE AND p.active=TRUE
       ORDER BY s.id LIMIT 1 FOR UPDATE OF s SKIP LOCKED`
    );
    if (!stockResult.rowCount) throw new Error('Sorry, free key stock is empty. Please check again later.');
    const item = stockResult.rows[0];

    await client.query('UPDATE stock SET claimed=TRUE, claimed_at=NOW() WHERE id=$1', [item.id]);
    await client.query('UPDATE access_codes SET used_count=used_count+1 WHERE id=$1', [access.rows[0].id]);
    await client.query('UPDATE customers SET claimed_at=NOW(), reset_at=NULL WHERE id=$1', [customer.id]);
    await client.query(
      `INSERT INTO claims(customer_id,product_id,stock_id,access_code_id,customer_name,phone,delivered_key)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [customer.id, item.pid, item.id, access.rows[0].id, name, phone, item.secret_key]
    );
    await client.query('COMMIT');
    res.json({ success: true, product: item.product_name, key: item.secret_key });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(400).json({ error: e.message || 'Unable to claim key.' });
  } finally { client.release(); }
});

app.post('/api/admin/login', async (req, res) => {
  const password = String(req.body.password || '');
  const expected = process.env.ADMIN_PASSWORD || 'shadowXD';
  if (password !== expected) return res.status(401).json({ error: 'Incorrect admin password.' });
  req.session.admin = true;
  res.json({ success: true });
});
app.post('/api/admin/logout', adminOnly, (req, res) => req.session.destroy(() => res.json({ success: true })));
app.get('/api/admin/me', (req, res) => res.json({ admin: !!req.session.admin }));

app.get('/api/admin/data', adminOnly, async (_req, res) => {
  const [products, codes, claims, stock, customers] = await Promise.all([
    pool.query(`SELECT p.*, COUNT(s.id) FILTER (WHERE s.claimed=FALSE) AS available,
      COUNT(s.id) FILTER (WHERE s.claimed=TRUE) AS delivered
      FROM products p LEFT JOIN stock s ON s.product_id=p.id GROUP BY p.id ORDER BY p.id DESC`),
    pool.query('SELECT * FROM access_codes ORDER BY id DESC'),
    pool.query('SELECT * FROM claims ORDER BY id DESC LIMIT 500'),
    pool.query(`SELECT p.name, COUNT(s.id) FILTER (WHERE s.claimed=FALSE) AS available
      FROM products p LEFT JOIN stock s ON s.product_id=p.id GROUP BY p.id ORDER BY p.id DESC`),
    pool.query('SELECT * FROM customers ORDER BY id DESC')
  ]);
  res.json({ products: products.rows, codes: codes.rows, claims: claims.rows, stock: stock.rows, customers: customers.rows,
    title: await getSetting('site_title'), subtitle: await getSetting('subtitle'), logo: await getSetting('logo_url') });
});
app.post('/api/admin/codes', adminOnly, async (req, res) => {
  const uses = Math.max(1, Math.min(100000, parseInt(req.body.maxUses, 10) || 1));
  const code = (String(req.body.code || '').trim().toUpperCase() || 'SX-' + crypto.randomBytes(5).toString('hex').toUpperCase());
  try {
    await pool.query('INSERT INTO access_codes(code,max_uses) VALUES($1,$2)', [code, uses]);
    res.json({ success: true, code, maxUses: uses });
  } catch { res.status(400).json({ error: 'That access code already exists. Try another.' }); }
});
app.post('/api/admin/codes/:id/toggle', adminOnly, async (req, res) => {
  await pool.query('UPDATE access_codes SET active=NOT active WHERE id=$1', [req.params.id]); res.json({ success: true });
});
app.post('/api/admin/products', adminOnly, async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Enter product name.' });
  await pool.query('INSERT INTO products(name) VALUES($1)', [name]); res.json({ success: true });
});
app.delete('/api/admin/products/:id', adminOnly, async (req, res) => {
  await pool.query('DELETE FROM products WHERE id=$1', [req.params.id]); res.json({ success: true });
});
app.post('/api/admin/stock', adminOnly, async (req, res) => {
  const productId = parseInt(req.body.productId, 10);
  const keys = String(req.body.keys || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  if (!productId || !keys.length) return res.status(400).json({ error: 'Choose a product and enter at least one key.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const key of keys) await client.query('INSERT INTO stock(product_id,secret_key) VALUES($1,$2)', [productId, key.slice(0, 500)]);
    await client.query('COMMIT'); res.json({ success: true, added: keys.length });
  } catch (e) { await client.query('ROLLBACK'); res.status(400).json({ error: 'Could not add stock.' }); }
  finally { client.release(); }
});
app.post('/api/admin/customers/:id/reset', adminOnly, async (req, res) => {
  await pool.query('UPDATE customers SET reset_at=NOW() WHERE id=$1', [req.params.id]); res.json({ success: true });
});
app.post('/api/admin/settings', adminOnly, async (req, res) => {
  await setSetting('site_title', String(req.body.title || 'SHADOWXCHEATZZ').trim().slice(0, 70));
  await setSetting('subtitle', String(req.body.subtitle || 'Claim your free key').trim().slice(0, 120));
  res.json({ success: true });
});
app.post('/api/admin/logo', adminOnly, upload.single('logo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a PNG, JPG or WEBP image.' });
  await setSetting('logo_url', '/uploads/' + req.file.filename);
  res.json({ success: true, logo: '/uploads/' + req.file.filename });
});

app.use((err, _req, res, _next) => res.status(400).json({ error: err.message || 'Request failed.' }));
initDb().then(() => app.listen(port, () => console.log('SHADOWX site running on ' + port)))
  .catch(err => { console.error('Database startup failed:', err); process.exit(1); });
