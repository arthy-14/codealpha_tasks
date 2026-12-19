/**
 * FreshMart Comprehensive API, Security, Database & Admin Test Suite
 * Runs cleanly against a live http://localhost:3000 server and cleans up temporary test records.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');
const { run, get, closeDatabase } = require('../db');

const BASE = process.env.FRESHMART_URL || 'http://localhost:3000';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@freshmart.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin123!';

async function api(urlPath, opts = {}) {
  const res = await fetch(BASE + urlPath, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Connection: 'close', ...(opts.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

function runNodeAsync(args, envOverrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, ...envOverrides },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ status: code, stdout, stderr }));
  });
}

(async () => {
  // 1. JS Syntax check
  const jsFiles = [
    'server.js',
    'db.js',
    'search.js',
    'catalog_seed.js',
    ...fs.readdirSync(path.join(__dirname, '..', 'public', 'js')).map((f) => path.join('public', 'js', f))
  ];
  for (const f of jsFiles) {
    execSync(`node --check "${path.join(__dirname, '..', f)}"`, { stdio: 'pipe' });
  }
  console.log(`PASS 1/8: JS syntax verified across ${jsFiles.length} files`);

  // 2. Verify /api/health, security headers, frontend pages & zero secrets in frontend code
  const health = await api('/api/health');
  assert.strictEqual(health.status, 200);
  assert.strictEqual(health.data.status, 'ok');
  assert.strictEqual(health.data.database, 'connected');
  assert.strictEqual(health.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(health.headers.get('x-frame-options'), 'DENY');
  assert.strictEqual(health.headers.get('x-powered-by'), null);

  const badJson = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad-json'
  });
  assert.strictEqual(badJson.status, 400);

  const pages = [
    '/index.html',
    '/product.html',
    '/cart.html',
    '/checkout.html',
    '/orders.html',
    '/wishlist.html',
    '/profile.html',
    '/auth.html',
    '/admin-login.html',
    '/admin-login',
    '/admin.html',
    '/admin',
    '/css/styles.css',
    '/js/admin-login.js',
    '/js/admin.js',
    '/js/api.js'
  ];
  for (const p of pages) {
    const res = await fetch(BASE + p);
    assert.strictEqual(res.status, 200, `Expected HTTP 200 for ${p}`);
  }
  const adminJsCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'admin.js'), 'utf8');
  const adminLoginJsCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'admin-login.js'), 'utf8');
  const adminLoginHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-login.html'), 'utf8');
  assert(!adminJsCode.includes(ADMIN_PASSWORD), 'Admin password must NEVER appear in frontend admin.js');
  assert(!adminLoginJsCode.includes(ADMIN_PASSWORD), 'Admin password must NEVER appear in frontend admin-login.js');
  assert(!adminLoginHtml.includes(ADMIN_PASSWORD), 'Admin password must NEVER appear in frontend admin-login.html');
  assert(adminLoginHtml.includes('toggleAdminPassBtn'), 'admin-login.html must include show/hide password toggle');
  assert(adminJsCode.includes('/admin-login.html'), 'admin.js must redirect unauthorized visitors to /admin-login.html');
  assert(adminJsCode.includes('adminLogoutBtn'), 'admin.js must include dashboard logout control');
  console.log('PASS 2/8: Frontend pages load (200), admin login/guard UI present & zero secrets in frontend');

  // 3. Verify existing catalogue (220+ products) & dynamic search + suggestions + pagination + spelling variations
  const cats = await api('/api/categories');
  assert.strictEqual(cats.status, 200);
  const totalProds = cats.data.reduce((s, c) => s + c.count, 0);
  assert(totalProds >= 220, `Expected >= 220 products, got ${totalProds}`);
  const searchApple = await api('/api/products?search=apple');
  assert(searchApple.data.length > 0);
  const searchTypo = await api('/api/products?search=yoghurt');
  assert(searchTypo.data.length > 0, 'Expected yoghurt spelling variation to match catalog yogurt/curd items');
  const searchMulti = await api('/api/products?search=basmati+rice&page=1&limit=12');
  assert.strictEqual(searchMulti.status, 200);
  assert(searchMulti.data.items.length > 0 && searchMulti.data.total >= searchMulti.data.items.length);
  const suggestions = await api('/api/products/suggestions?q=tomato&limit=5');
  assert.strictEqual(suggestions.status, 200);
  assert(suggestions.data.products.length > 0);
  const searchNone = await api('/api/products?search=xyznonexistentproduct999');
  assert.strictEqual(searchNone.data.length, 0);
  console.log(`PASS 3/8: Catalogue (${totalProds} products), dynamic search, suggestions & pagination verified`);

  // 4. Register temporary customer, test login/profile/password & verify admin RBAC blocks non-admins
  const tempEmail = `test.cust.${Date.now()}@freshmart.local`;
  const regRes = await api('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'Test Customer', email: tempEmail, password: 'UserPass123' })
  });
  assert.strictEqual(regRes.status, 201);
  const custHeaders = { Authorization: `Bearer ${regRes.data.token}` };

  const profUpdate = await api('/api/profile', {
    method: 'PUT',
    headers: custHeaders,
    body: JSON.stringify({
      name: 'Test Customer Updated',
      phone: '9876543210',
      defaultAddress: '22 Park Road',
      city: 'Bengaluru',
      postalCode: '560001'
    })
  });
  assert.strictEqual(profUpdate.status, 200);
  assert.strictEqual(profUpdate.data.city, 'Bengaluru');

  const passUpdate = await api('/api/profile/password', {
    method: 'PUT',
    headers: custHeaders,
    body: JSON.stringify({ currentPassword: 'UserPass123', newPassword: 'UserPass456' })
  });
  assert.strictEqual(passUpdate.status, 200);
  const reLogin = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: tempEmail, password: 'UserPass456' })
  });
  assert.strictEqual(reLogin.status, 200);

  assert.strictEqual((await api('/api/admin/verify')).status, 401);
  assert.strictEqual((await api('/api/admin/stats')).status, 401);
  assert.strictEqual((await api('/api/admin/orders')).status, 401);
  assert.strictEqual((await api('/api/admin/verify', { headers: custHeaders })).status, 403);
  assert.strictEqual((await api('/api/admin/stats', { headers: custHeaders })).status, 403);
  assert.strictEqual((await api('/api/admin/orders', { headers: custHeaders })).status, 403);
  assert.strictEqual(
    (await api('/api/admin/orders/1/status', { method: 'PATCH', headers: custHeaders, body: JSON.stringify({ status: 'Delivered' }) })).status,
    403
  );
  assert.strictEqual(
    (await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ email: tempEmail, password: 'UserPass456' }) })).status,
    403
  );
  assert.strictEqual(
    (await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ identifier: ADMIN_EMAIL, password: 'WrongAdminPassword!' }) })).status,
    401
  );
  console.log('PASS 4/8: Admin RBAC & wrong-password security verified (401 unauth/bad-pass, 403 customer blocked)');

  // 5. Admin Login (email + username), Verify, Logout & Real SQLite Dashboard Stats / Sales Reports / Customers
  const adminLogin = await api('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })
  });
  assert.strictEqual(adminLogin.status, 200);
  assert.strictEqual(adminLogin.data.user.role, 'admin');
  const adminHeaders = { Authorization: `Bearer ${adminLogin.data.token}` };

  const adminUsernameLogin = await api('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'admin', password: ADMIN_PASSWORD })
  });
  assert.strictEqual(adminUsernameLogin.status, 200);
  assert.strictEqual(adminUsernameLogin.data.user.role, 'admin');

  const verifyAdminRes = await api('/api/admin/verify', { headers: adminHeaders });
  assert.strictEqual(verifyAdminRes.status, 200);
  assert.strictEqual(verifyAdminRes.data.authorized, true);

  const logoutAdminRes = await api('/api/admin/logout', { method: 'POST' });
  assert.strictEqual(logoutAdminRes.status, 200);
  assert.strictEqual(logoutAdminRes.data.loggedOut, true);

  const statsRes = await api('/api/admin/stats', { headers: adminHeaders });
  assert.strictEqual(statsRes.status, 200);
  assert(typeof statsRes.data.revenue === 'number');
  assert(Array.isArray(statsRes.data.paymentBreakdown));
  assert(Array.isArray(statsRes.data.salesByCategory));
  assert(Array.isArray(statsRes.data.dailySales));
  assert(Array.isArray(statsRes.data.topProducts));

  const custRes = await api('/api/admin/customers', { headers: adminHeaders });
  assert.strictEqual(custRes.status, 200);
  assert(custRes.data.some((c) => c.email === tempEmail));
  assert(custRes.data.every((c) => c.role === 'customer'));
  assert.strictEqual(custRes.data.length, statsRes.data.customerCount);
  assert(!('password_hash' in custRes.data[0]));
  console.log('PASS 5/8: Admin login, real SQLite sales reports & customer list verified');

  // 6. Admin Product Management (Add, Full Edit, Inventory Stock Update, Duplicate Guard, Delete)
  const prodName = `Admin QA Plum ${Date.now()}`;
  const created = await api('/api/admin/products', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: prodName,
      brand: 'FreshQA',
      category: 'Fruits',
      price: 120,
      unit: '500 g pack',
      stock: 15,
      origin: 'Himachal',
      image: '/images/products/plums.jpg',
      description: 'Initial QA fruit item.'
    })
  });
  assert.strictEqual(created.status, 201);
  const pid = created.data.id;

  // Duplicate check
  const dup = await api('/api/admin/products', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: prodName,
      brand: 'FreshQA',
      category: 'Fruits',
      price: 120,
      unit: '500 g pack',
      stock: 15,
      origin: 'Himachal',
      image: '',
      description: 'Dup'
    })
  });
  assert.strictEqual(dup.status, 409);

  // Full Edit & Stock Update
  const edited = await api(`/api/admin/products/${pid}`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      name: `${prodName} Edited`,
      brand: 'FreshQA Pro',
      price: 145,
      stock: 42,
      description: 'Updated description & inventory.'
    })
  });
  assert.strictEqual(edited.status, 200);
  assert.strictEqual(edited.data.price, 145);
  assert.strictEqual(edited.data.stock, 42);
  console.log('PASS 6/8: Admin product Add, Edit, Inventory stock update & duplicate guard verified');

  // 7. Customer Wishlist, Reviews, Coupons & Order + Admin Order Status Lifecycle
  const wishAdd = await api('/api/wishlist/toggle', {
    method: 'POST',
    headers: custHeaders,
    body: JSON.stringify({ productId: pid })
  });
  assert.strictEqual(wishAdd.status, 200);
  assert.strictEqual(wishAdd.data.saved, true);
  const wishGet = await api('/api/wishlist', { headers: custHeaders });
  assert.strictEqual(wishGet.status, 200);
  assert(wishGet.data.some((w) => w.id === pid));
  await api(`/api/wishlist/${pid}`, { method: 'DELETE', headers: custHeaders });

  const revAdd = await api(`/api/products/${pid}/reviews`, {
    method: 'POST',
    headers: custHeaders,
    body: JSON.stringify({ rating: 5, comment: 'Automated QA verified fresh fruit!' })
  });
  assert.strictEqual(revAdd.status, 201);

  const couponCheck = await api('/api/coupons/validate', {
    method: 'POST',
    body: JSON.stringify({ code: 'FRESH10', subtotal: 500 })
  });
  assert.strictEqual(couponCheck.status, 200);
  assert.strictEqual(couponCheck.data.discountAmount, 50);

  // Verify guest cart preview & delivery fee math (< ₹499 => ₹40 delivery)
  const previewRes = await api('/api/cart/preview', {
    method: 'POST',
    body: JSON.stringify({ items: [{ productId: pid, quantity: 2 }] })
  });
  assert.strictEqual(previewRes.status, 200);
  assert.strictEqual(previewRes.data.subtotal, 290);
  assert.strictEqual(previewRes.data.deliveryFee, 40);
  assert.strictEqual(previewRes.data.total, 330);

  // Sync guest cart, update quantity (3 -> 2), verify order math & tracking
  await api('/api/cart/sync', {
    method: 'POST',
    headers: custHeaders,
    body: JSON.stringify({ items: [{ productId: pid, quantity: 3 }] })
  });
  const updCart = await api(`/api/cart/items/${pid}`, {
    method: 'PUT',
    headers: custHeaders,
    body: JSON.stringify({ quantity: 2 })
  });
  assert.strictEqual(updCart.status, 200);
  assert.strictEqual(updCart.data.subtotal, 290);
  assert.strictEqual(updCart.data.deliveryFee, 40);
  assert.strictEqual(updCart.data.total, 330);

  const idempKey = `qa-order-${Date.now()}`;
  const orderPayload = {
    fullName: 'Test Customer',
    phone: '9876543210',
    address: '22 Park Road',
    city: 'Bengaluru',
    postalCode: '560001',
    paymentMethod: 'Cash on Delivery',
    idempotencyKey: idempKey
  };
  const placed = await api('/api/orders', {
    method: 'POST',
    headers: custHeaders,
    body: JSON.stringify(orderPayload)
  });
  assert.strictEqual(placed.status, 201);
  assert.strictEqual(placed.data.order.total, 330);
  assert.strictEqual(placed.data.order.items[0].lineTotal, 290);
  const oid = placed.data.order.id;
  const trackingCode = placed.data.order.trackingNumber;

  const orderHistory = await api('/api/orders', { headers: custHeaders });
  assert.strictEqual(orderHistory.status, 200);
  assert(orderHistory.data.some((o) => o.id === oid));
  const tracked = await api(`/api/orders/track/${encodeURIComponent(trackingCode)}`, { headers: custHeaders });
  assert.strictEqual(tracked.status, 200);
  assert.strictEqual(tracked.data.id, oid);

  // Admin coupon create/toggle/delete & review moderation verification
  const qaCouponCode = `QACOUPON${Date.now().toString().slice(-4)}`;
  const createdCoupon = await api('/api/admin/coupons', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ code: qaCouponCode, description: 'QA coupon', discountType: 'fixed', discountValue: 25, minOrder: 200 })
  });
  assert.strictEqual(createdCoupon.status, 201);
  const toggledCoupon = await api(`/api/admin/coupons/${createdCoupon.data.id}`, { method: 'PATCH', headers: adminHeaders });
  assert.strictEqual(toggledCoupon.status, 200);
  assert.strictEqual(toggledCoupon.data.active, 0);
  assert.strictEqual((await api(`/api/admin/coupons/${createdCoupon.data.id}`, { method: 'DELETE', headers: adminHeaders })).status, 200);
  const adminRevs = await api('/api/admin/reviews', { headers: adminHeaders });
  assert.strictEqual(adminRevs.status, 200);
  const createdRev = adminRevs.data.find((r) => r.productId === pid);
  assert(createdRev);
  assert.strictEqual((await api(`/api/admin/reviews/${createdRev.id}`, { method: 'DELETE', headers: adminHeaders })).status, 200);

  // Idempotent retry must return HTTP 200 with computed lineTotal
  const replayed = await api('/api/orders', {
    method: 'POST',
    headers: custHeaders,
    body: JSON.stringify(orderPayload)
  });
  assert.strictEqual(replayed.status, 200);
  assert.strictEqual(replayed.data.order.id, oid);
  assert.strictEqual(replayed.data.order.items[0].lineTotal, 290);

  // Stock decremented from 42 -> 40 on checkout
  const prodAfterOrder = await get('SELECT stock FROM products WHERE id = ?', [pid]);
  assert.strictEqual(prodAfterOrder.stock, 40);

  const statuses = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];
  for (const st of statuses) {
    const upd = await api(`/api/admin/orders/${oid}/status`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status: st })
    });
    assert.strictEqual(upd.status, 200);
    assert.strictEqual(upd.data.status, st);
  }
  const dbOrder = await get('SELECT status FROM orders WHERE id = ?', [oid]);
  assert.strictEqual(dbOrder.status, 'Cancelled');

  // Stock restored 40 -> 42 upon order cancellation
  const prodAfterCancel = await get('SELECT stock FROM products WHERE id = ?', [pid]);
  assert.strictEqual(prodAfterCancel.stock, 42);

  // Concurrent checkout serialization & atomic stock guard (2 simultaneous orders for full 42 stock -> only 1 wins)
  const tempEmail2 = `test.cust2.${Date.now()}@freshmart.local`;
  const regRes2 = await api('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'Test Customer 2', email: tempEmail2, password: 'UserPass123' })
  });
  assert.strictEqual(regRes2.status, 201);
  const cust2Headers = { Authorization: `Bearer ${regRes2.data.token}` };

  await api('/api/cart/items', { method: 'POST', headers: custHeaders, body: JSON.stringify({ productId: pid, quantity: 42 }) });
  await api('/api/cart/items', { method: 'POST', headers: cust2Headers, body: JSON.stringify({ productId: pid, quantity: 42 }) });
  const [raceA, raceB] = await Promise.all([
    api('/api/orders', { method: 'POST', headers: custHeaders, body: JSON.stringify({ ...orderPayload, idempotencyKey: `raceA-${Date.now()}` }) }),
    api('/api/orders', { method: 'POST', headers: cust2Headers, body: JSON.stringify({ ...orderPayload, idempotencyKey: `raceB-${Date.now()}` }) })
  ]);
  const raceStatuses = [raceA.status, raceB.status].sort();
  assert.deepStrictEqual(raceStatuses, [201, 400], `Expected one 201 and one 400 on stock race, got ${raceStatuses}`);
  const stockAfterRace = await get('SELECT stock FROM products WHERE id = ?', [pid]);
  assert.strictEqual(stockAfterRace.stock, 0);
  const raceOrderId = raceA.status === 201 ? raceA.data.order.id : raceB.data.order.id;

  // Verify production fails fast if JWT_SECRET or ADMIN_PASSWORD is missing/weak,
  // and verify custom persistent DB_PATH bootstrap + admin password sync works cleanly.
  const prodJwtGuard = await runNodeAsync([path.join(__dirname, '..', 'server.js')], {
    NODE_ENV: 'production',
    JWT_SECRET: '',
    ADMIN_PASSWORD: 'StrongProdPass!99'
  });
  assert.notStrictEqual(prodJwtGuard.status, 0, 'Production startup must fail without strong JWT_SECRET');

  const prodAdminGuard = await runNodeAsync([path.join(__dirname, '..', 'server.js')], {
    NODE_ENV: 'production',
    JWT_SECRET: 'prod-secret-key-with-at-least-32-chars',
    ADMIN_PASSWORD: 'Admin123!'
  });
  assert.notStrictEqual(prodAdminGuard.status, 0, 'Production startup must fail with default/weak ADMIN_PASSWORD');

  const scratchRoot = path.join(__dirname, '.tmp-persist-qa');
  const scratchDbPath = path.join(scratchRoot, 'data', 'freshmart.db');
  try {
    const persistCheck = await runNodeAsync(
      [
        '-e',
        `const { initDatabase, get, closeDatabase, DB_PATH } = require('./db');
         const bcrypt = require('bcryptjs');
         (async () => {
           await initDatabase();
           const admin = await get('SELECT password_hash, role FROM users WHERE email = ?', ['admin@freshmart.com']);
           const counts = await get('SELECT (SELECT COUNT(*) FROM products WHERE active=1) AS products, (SELECT COUNT(*) FROM orders) AS orders');
           const okPass = await bcrypt.compare(process.env.ADMIN_PASSWORD, admin.password_hash);
           console.log(JSON.stringify({ DB_PATH, okPass, role: admin.role, counts }));
           await closeDatabase();
         })().catch((e) => { console.error(e); process.exit(1); });`
      ],
      { NODE_ENV: 'production', DB_PATH: scratchDbPath, ADMIN_PASSWORD: 'StrongRenderPass!2026' }
    );
    assert.strictEqual(persistCheck.status, 0, `Persistent DB_PATH check failed: ${persistCheck.stderr}`);
    const persistOut = JSON.parse(persistCheck.stdout.trim().split('\n').pop());
    assert.strictEqual(persistOut.okPass, true, 'Production ADMIN_PASSWORD must sync on bootstrapped DB');
    assert.strictEqual(persistOut.role, 'admin');
    assert(persistOut.counts.products >= 220);
    assert(fs.existsSync(scratchDbPath));
  } finally {
    fs.rmSync(scratchRoot, { recursive: true, force: true });
  }

  const authJsCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'auth.js'), 'utf8');
  assert(authJsCode.includes('sanitizeRedirectTarget'), 'auth.js must sanitize redirect query parameter');

  const invalidStatus = await api(`/api/admin/orders/${oid}/status`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: JSON.stringify({ status: 'UnknownStatus' })
  });
  assert.strictEqual(invalidStatus.status, 400);
  console.log('PASS 7/8: Idempotency lineTotal, stock restock, race guard, prod secret check & status lifecycle verified');

  // 8. Cleanup temporary QA records
  await api(`/api/admin/products/${pid}`, { method: 'DELETE', headers: adminHeaders });
  await run('DELETE FROM reviews WHERE product_id = ?', [pid]);
  await run('DELETE FROM order_items WHERE order_id IN (?, ?)', [oid, raceOrderId]);
  await run('DELETE FROM orders WHERE id IN (?, ?)', [oid, raceOrderId]);
  await run('DELETE FROM users WHERE email IN (?, ?)', [tempEmail, tempEmail2]);
  const deletedProdCheck = await get('SELECT id FROM products WHERE id = ?', [pid]);
  assert.strictEqual(deletedProdCheck, undefined);
  await closeDatabase();
  console.log('PASS 8/8: Product deletion & temporary QA cleanup verified');
})().catch(async (err) => {
  console.error('TEST FAILURE:', err);
  await run("DELETE FROM products WHERE name LIKE 'Admin QA Plum %'").catch(() => {});
  await run("DELETE FROM users WHERE email LIKE 'test.cust%@freshmart.local'").catch(() => {});
  await closeDatabase().catch(() => {});
  process.exit(1);
});
