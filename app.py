import os, uuid, sqlite3
from contextlib import closing
from datetime import datetime, timezone
from functools import wraps
from flask import Flask, request, jsonify, make_response, send_from_directory

BASE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get('DB_PATH', os.path.join(BASE, 'giveaway.db'))
app = Flask(__name__)

def tx():
    c = sqlite3.connect(DB_PATH)
    c.row_factory = sqlite3.Row
    return closing(c)

def init_db():
    with tx() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
        CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY, name TEXT);
        CREATE TABLE IF NOT EXISTS stock(id TEXT PRIMARY KEY, product_id TEXT, key TEXT);
        CREATE TABLE IF NOT EXISTS claims(id TEXT PRIMARY KEY, time TEXT, name TEXT, device TEXT,
            web_device TEXT, ip TEXT, product TEXT, key TEXT);
        """)
        for k, v in [('adminPass', 'shadowXD'), ('ownerName', 'ShadowXCheatzz'), ('photo', '')]:
            c.execute('INSERT OR IGNORE INTO settings VALUES(?,?)', (k, v))
        if os.environ.get('OWNER_NAME'):
            c.execute('INSERT OR REPLACE INTO settings VALUES(?,?)', ('ownerName', os.environ['OWNER_NAME'].strip()[:40]))
        c.commit()

init_db()

def get_setting(k):
    with tx() as c:
        r = c.execute('SELECT v FROM settings WHERE k=?', (k,)).fetchone()
        return r['v'] if r else ''

def set_setting(k, v):
    with tx() as c:
        c.execute('INSERT OR REPLACE INTO settings VALUES(?,?)', (k, v))
        c.commit()

def new_dev():
    return uuid.uuid4().hex[:12].upper()

def fmt_dev(d):
    return f'{d[:4]}-{d[4:8]}-{d[8:12]}'

def current_dev():
    return request.cookies.get('ffg_dev') or new_dev()

def web_device():
    u = request.headers.get('User-Agent', '')
    os_ = ('Android' if 'Android' in u else 'iOS' if ('iPhone' in u or 'iPad' in u)
           else 'Windows' if 'Windows' in u else 'Mac' if 'Mac OS' in u
           else 'Linux' if 'Linux' in u else 'Unknown OS')
    br = ('Edge' if 'Edg/' in u else 'Chrome' if 'Chrome/' in u else 'Firefox' if 'Firefox/' in u
          else 'Safari' if 'Safari/' in u else 'Browser')
    return f'{br} on {os_}'

def client_ip():
    return (request.headers.get('X-Forwarded-For') or request.remote_addr or '').split(',')[0].strip()

def send_json(data, dev):
    resp = make_response(jsonify(data))
    resp.set_cookie('ffg_dev', dev, max_age=10 * 365 * 24 * 3600, httponly=True,
                    samesite='Lax', secure=request.is_secure)
    return resp

def claim_json(r):
    return {'id': r['id'], 'time': r['time'], 'name': r['name'], 'device': fmt_dev(r['device']),
            'webDevice': r['web_device'], 'ip': r['ip'], 'product': r['product'], 'key': r['key']}

def body():
    return request.get_json(silent=True) or {}

@app.route('/')
def index():
    return send_from_directory(BASE, 'index.html')

@app.route('/logo.jpg')
def logo():
    return send_from_directory(BASE, 'logo.jpg')

@app.route('/api/me')
def me():
    dev = current_dev()
    with tx() as c:
        r = c.execute('SELECT * FROM claims WHERE device=?', (dev,)).fetchone()
    return send_json({'device': fmt_dev(dev), 'name': get_setting('ownerName'),
                      'photo': get_setting('photo'),
                      'claim': claim_json(r) if r else None}, dev)

@app.route('/api/claim', methods=['POST'])
def claim():
    dev = current_dev()
    name = (body().get('name') or '').strip()[:40]
    with tx() as c:
        mine = c.execute('SELECT * FROM claims WHERE device=?', (dev,)).fetchone()
        if mine:
            return send_json({'already': True, 'claim': claim_json(mine)}, dev)
        if not name:
            return send_json({'error': 'Please type your name.'}, dev)
        if c.execute('SELECT 1 FROM claims WHERE lower(name)=lower(?)', (name,)).fetchone():
            return send_json({'error': 'This name already got a key. One key per person.'}, dev)
        st = c.execute('SELECT * FROM stock ORDER BY rowid LIMIT 1').fetchone()
        if not st:
            return send_json({'error': 'Sorry, no keys in stock right now.'}, dev)
        p = c.execute('SELECT name FROM products WHERE id=?', (st['product_id'],)).fetchone()
        cid = uuid.uuid4().hex
        c.execute('DELETE FROM stock WHERE id=?', (st['id'],))
        c.execute('INSERT INTO claims VALUES(?,?,?,?,?,?,?,?)',
                  (cid, datetime.now(timezone.utc).isoformat(), name, dev, web_device(),
                   client_ip(), p['name'] if p else '(removed product)', st['key']))
        c.commit()
        r = c.execute('SELECT * FROM claims WHERE id=?', (cid,)).fetchone()
    return send_json({'claim': claim_json(r)}, dev)

def admin_required(f):
    @wraps(f)
    def wrapper(*a, **k):
        if request.headers.get('X-Admin-Pass', '') != get_setting('adminPass'):
            return jsonify({'error': 'Unauthorized'}), 401
        return f(*a, **k)
    return wrapper

@app.route('/api/admin/login', methods=['POST'])
@admin_required
def admin_login():
    return jsonify({'ok': True})

@app.route('/api/admin/data')
@admin_required
def admin_data():
    with tx() as c:
        prods = [dict(r) for r in c.execute(
            'SELECT p.id, p.name, (SELECT COUNT(*) FROM stock s WHERE s.product_id=p.id) AS stock '
            'FROM products p ORDER BY p.rowid')]
        stock = [dict(r) for r in c.execute(
            'SELECT s.id, s.key, s.product_id, p.name AS product FROM stock s '
            'LEFT JOIN products p ON p.id=s.product_id ORDER BY s.rowid')]
        claims = [claim_json(r) for r in c.execute('SELECT * FROM claims ORDER BY rowid')]
    return jsonify({'products': prods, 'stock': stock, 'claims': claims,
                    'ownerName': get_setting('ownerName'), 'photo': get_setting('photo')})

@app.route('/api/admin/products', methods=['POST'])
@admin_required
def add_product():
    name = (body().get('name') or '').strip()
    if not name:
        return jsonify({'error': 'Type a product name.'}), 400
    with tx() as c:
        c.execute('INSERT INTO products VALUES(?,?)', (uuid.uuid4().hex, name))
        c.commit()
    return jsonify({'ok': True})

@app.route('/api/admin/products/<pid>', methods=['PUT', 'DELETE'])
@admin_required
def product(pid):
    with tx() as c:
        if request.method == 'DELETE':
            c.execute('DELETE FROM stock WHERE product_id=?', (pid,))
            c.execute('DELETE FROM products WHERE id=?', (pid,))
        else:
            name = (body().get('name') or '').strip()
            if name:
                c.execute('UPDATE products SET name=? WHERE id=?', (name, pid))
        c.commit()
    return jsonify({'ok': True})

@app.route('/api/admin/stock', methods=['POST'])
@admin_required
def add_stock():
    d = body()
    keys = [k.strip() for k in (d.get('keys') or []) if k and k.strip()]
    if not d.get('productId') or not keys:
        return jsonify({'error': 'Choose a product and add keys.'}), 400
    with tx() as c:
        c.executemany('INSERT INTO stock VALUES(?,?,?)',
                      [(uuid.uuid4().hex, d['productId'], k) for k in keys])
        c.commit()
    return jsonify({'ok': True, 'added': len(keys)})

@app.route('/api/admin/stock/<sid>', methods=['DELETE'])
@admin_required
def del_stock(sid):
    with tx() as c:
        c.execute('DELETE FROM stock WHERE id=?', (sid,))
        c.commit()
    return jsonify({'ok': True})

@app.route('/api/admin/claims/<cid>', methods=['DELETE'])
@admin_required
def reset_claim(cid):
    with tx() as c:
        c.execute('DELETE FROM claims WHERE id=?', (cid,))
        c.commit()
    return jsonify({'ok': True})

@app.route('/api/admin/claims/clear', methods=['POST'])
@admin_required
def clear_claims():
    with tx() as c:
        c.execute('DELETE FROM claims')
        c.commit()
    return jsonify({'ok': True})

@app.route('/api/admin/reset', methods=['POST'])
@admin_required
def full_reset():
    with tx() as c:
        c.execute('DELETE FROM stock')
        c.execute('DELETE FROM products')
        c.execute('DELETE FROM claims')
        c.commit()
    return jsonify({'ok': True})

@app.route('/api/admin/settings', methods=['POST'])
@admin_required
def settings():
    d = body()
    if (d.get('ownerName') or '').strip():
        set_setting('ownerName', d['ownerName'].strip()[:40])
    if 'photo' in d:
        set_setting('photo', d['photo'] or '')
    if d.get('newPass'):
        if d.get('oldPass') != get_setting('adminPass'):
            return jsonify({'error': 'Current password is wrong.'}), 400
        set_setting('adminPass', d['newPass'].strip())
    return jsonify({'ok': True})

if __name__ == '__main__':
    app.run(debug=True, port=5000)
