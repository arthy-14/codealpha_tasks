const fs = require('fs');
const path = require('path');

// Load .env variables safely if a local .env file exists
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const rawVal = trimmed.slice(eqIdx + 1).trim();
      const val = rawVal.replace(/^(['"])(.*)\1$/, '$2');
      if (!(key in process.env)) process.env[key] = val;
    }
  }
}

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { run, get, all, withTransaction, initDatabase, closeDatabase } = require('./db');
const { scoreProductMatch } = require('./search');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const DEV_JWT_FALLBACK = 'freshmart-dev-secret-key-change-in-prod';
const JWT_SECRET = process.env.JWT_SECRET || DEV_JWT_FALLBACK;
const FREE_DELIVERY_THRESHOLD = 499;
const STANDARD_DELIVERY_FEE = 40;
const ORDER_STATUSES = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/admin-login', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin-login.html'));
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/api/health', async (_req, res) => {
  try {
    const dbCheck = await get('SELECT COUNT(*) AS products FROM products WHERE active = 1');
    res.json({
      status: 'ok',
      database: 'connected',
      storage: process.env.DB_PATH ? 'configured-path' : 'local-default',
      products: dbCheck ? dbCheck.products : 0,
      env: process.env.NODE_ENV || 'development',
      uptimeSeconds: Math.round(process.uptime())
    });
  } catch (err) {
    res.status(503).json({ status: 'error', database: 'disconnected' });
  }
});

// --- Helpers ---
function roundMoney(num) {
  return Math.round(num * 100) / 100;
}

function resolveCategoryAlias(rawCategory) {
  if (!rawCategory || rawCategory === 'All') return 'All';
  const aliases = {
    dairy: 'Dairy and Bakery',
    'dairy products': 'Dairy and Bakery',
    bakery: 'Dairy and Bakery',
    rice: 'Rice, Dals and Staples',
    'rice and grains': 'Rice, Dals and Staples',
    staples: 'Rice, Dals and Staples',
    dals: 'Rice, Dals and Staples',
    'snacks and beverages': 'Snacks',
    household: 'Household Essentials'
  };
  return aliases[rawCategory.trim().toLowerCase()] || rawCategory.trim();
}

function buildCartSummary(rawItems) {
  const items = rawItems.map((row) => {
    const lineTotal = roundMoney(row.price * row.quantity);
    return {
      productId: row.productId,
      name: row.name,
      category: row.category,
      brand: row.brand || 'FreshMart Select',
      price: row.price,
      unit: row.unit,
      stock: row.stock,
      image: row.image,
      quantity: row.quantity,
      lineTotal
    };
  });

  const subtotal = roundMoney(items.reduce((sum, item) => sum + item.lineTotal, 0));
  const deliveryFee =
    items.length === 0 || subtotal >= FREE_DELIVERY_THRESHOLD ? 0 : STANDARD_DELIVERY_FEE;
  const total = roundMoney(subtotal + deliveryFee);
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    items,
    subtotal,
    deliveryFee,
    total,
    freeDeliveryThreshold: FREE_DELIVERY_THRESHOLD,
    standardDeliveryFee: STANDARD_DELIVERY_FEE,
    itemCount
  };
}

async function getUserCart(userId, queryAll = all) {
  const rows = await queryAll(
    `SELECT
       ci.product_id AS productId,
       ci.quantity AS quantity,
       p.name,
       p.category,
       p.brand,
       p.price,
       p.unit,
       p.stock,
       p.image
     FROM cart_items ci
     JOIN products p ON p.id = ci.product_id
     WHERE ci.user_id = ? AND p.active = 1
     ORDER BY ci.id ASC`,
    [userId]
  );
  return buildCartSummary(rows);
}

async function getUserWishlist(userId) {
  return all(
    `SELECT p.*
     FROM wishlist_items wi
     JOIN products p ON p.id = wi.product_id
     WHERE wi.user_id = ? AND p.active = 1
     ORDER BY wi.created_at DESC, wi.id DESC`,
    [userId]
  );
}

async function evaluateCoupon(rawCode, subtotal, queryGet = get) {
  const code = (rawCode || '').trim().toUpperCase();
  if (!code) {
    return { error: 'Please enter a coupon code.' };
  }

  const coupon = await queryGet('SELECT * FROM coupons WHERE UPPER(code) = ?', [code]);
  if (!coupon || !coupon.active) {
    return { error: `Coupon "${code}" is invalid or no longer active.` };
  }

  if (subtotal < coupon.min_order) {
    return {
      error: `Coupon "${coupon.code}" requires a minimum subtotal of ₹${Number(coupon.min_order).toFixed(2)}.`
    };
  }

  let discountAmount = 0;
  if (coupon.discount_type === 'percent') {
    discountAmount = roundMoney((subtotal * coupon.discount_value) / 100);
  } else {
    discountAmount = roundMoney(coupon.discount_value);
  }
  discountAmount = Math.min(discountAmount, subtotal);

  return {
    coupon: {
      id: coupon.id,
      code: coupon.code,
      description: coupon.description,
      discountType: coupon.discount_type,
      discountValue: coupon.discount_value,
      minOrder: coupon.min_order,
      discountAmount
    }
  };
}

function mapOrderRow(order, items) {
  return {
    id: order.id,
    userId: order.user_id,
    fullName: order.full_name,
    phone: order.phone,
    address: order.address,
    city: order.city,
    postalCode: order.postal_code,
    paymentMethod: order.payment_method,
    couponCode: order.coupon_code || null,
    discountAmount: roundMoney(order.discount_amount || 0),
    subtotal: order.subtotal,
    deliveryFee: order.delivery_fee,
    total: order.total,
    status: order.status,
    trackingNumber: order.tracking_number || `FM-${1000 + order.id}`,
    statusUpdatedAt: order.status_updated_at || order.created_at,
    createdAt: order.created_at,
    items: (items || []).map((item) => ({
      ...item,
      lineTotal: roundMoney(item.lineTotal !== undefined ? item.lineTotal : item.price * item.quantity)
    }))
  };
}

async function queryDynamicProducts(queryParams) {
  const { category, search, minPrice, maxPrice, minRating, inStock, sort, includeInactive } =
    queryParams;
  const conditions = [];
  const params = [];

  if (!includeInactive) {
    conditions.push('active = 1');
  }

  const resolvedCategory = resolveCategoryAlias(category);
  if (resolvedCategory && resolvedCategory !== 'All') {
    conditions.push('LOWER(category) = LOWER(?)');
    params.push(resolvedCategory);
  }

  if (minPrice !== undefined && minPrice !== '') {
    const val = Number(minPrice);
    if (!Number.isNaN(val)) {
      conditions.push('price >= ?');
      params.push(val);
    }
  }

  if (maxPrice !== undefined && maxPrice !== '') {
    const val = Number(maxPrice);
    if (!Number.isNaN(val)) {
      conditions.push('price <= ?');
      params.push(val);
    }
  }

  if (minRating !== undefined && minRating !== '') {
    const val = Number(minRating);
    if (!Number.isNaN(val)) {
      conditions.push('rating >= ?');
      params.push(val);
    }
  }

  if (inStock === 'true' || inStock === '1') {
    conditions.push('stock > 0');
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await all(`SELECT * FROM products ${whereClause} ORDER BY id ASC`, params);

  const trimmedSearch = (search || '').trim();
  let matched = rows;

  if (trimmedSearch) {
    matched = rows
      .map((row) => ({ row, score: scoreProductMatch(row, trimmedSearch) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.row.id - b.row.id)
      .map((entry) => entry.row);
  }

  const effectiveSort = sort || (trimmedSearch ? 'relevance' : 'featured');
  if (effectiveSort === 'price-asc') {
    matched = [...matched].sort((a, b) => a.price - b.price || a.id - b.id);
  } else if (effectiveSort === 'price-desc') {
    matched = [...matched].sort((a, b) => b.price - a.price || a.id - b.id);
  } else if (effectiveSort === 'name-asc') {
    matched = [...matched].sort((a, b) => a.name.localeCompare(b.name));
  } else if (effectiveSort === 'rating-desc') {
    matched = [...matched].sort((a, b) => b.rating - a.rating || a.id - b.id);
  }

  return matched;
}

// --- Auth Middleware ---
function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ error: 'Your session has expired. Please log in again.' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator privileges required.' });
  }
  next();
}

// --- Product, Category & Search Routes ---
app.get('/api/categories', async (_req, res) => {
  try {
    const rows = await all(
      'SELECT category, COUNT(*) AS count FROM products WHERE active = 1 GROUP BY category ORDER BY category ASC'
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load categories.' });
  }
});

app.get('/api/products/suggestions', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const limit = Math.min(12, Math.max(1, Number(req.query.limit) || 6));
    if (!q) {
      return res.json({ products: [], categories: [] });
    }

    const matchedProducts = await queryDynamicProducts({ search: q });
    const allCats = await all(
      'SELECT DISTINCT category FROM products WHERE active = 1 ORDER BY category ASC'
    );
    const qLower = q.toLowerCase();
    const matchingCategories = allCats
      .map((c) => c.category)
      .filter((c) => c.toLowerCase().includes(qLower))
      .slice(0, 3);

    res.json({
      products: matchedProducts.slice(0, limit).map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        brand: p.brand,
        price: p.price,
        unit: p.unit,
        image: p.image
      })),
      totalMatches: matchedProducts.length,
      categories: matchingCategories
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load search suggestions.' });
  }
});

app.get('/api/products', async (req, res) => {
  try {
    const matched = await queryDynamicProducts(req.query);

    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
      const total = matched.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const offset = (page - 1) * limit;
      const items = matched.slice(offset, offset + limit);

      return res.json({
        items,
        total,
        page,
        limit,
        totalPages,
        hasMore: page < totalPages
      });
    }

    res.json(matched);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch products.' });
  }
});

app.get('/api/products/:id', async (req, res) => {
  try {
    const product = await get('SELECT * FROM products WHERE id = ? AND active = 1', [
      Number(req.params.id)
    ]);
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch product details.' });
  }
});

// --- Product Reviews & Ratings Routes ---
app.get('/api/products/:id/reviews', async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const product = await get('SELECT id, rating FROM products WHERE id = ?', [productId]);
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const reviews = await all(
      'SELECT id, product_id AS productId, user_id AS userId, user_name AS userName, rating, comment, created_at AS createdAt FROM reviews WHERE product_id = ? ORDER BY created_at DESC, id DESC',
      [productId]
    );

    const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    for (const r of reviews) {
      if (distribution[r.rating] !== undefined) {
        distribution[r.rating] += 1;
      }
    }

    const totalReviews = reviews.length;
    const averageRating =
      totalReviews > 0
        ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / totalReviews) * 10) / 10
        : product.rating;

    res.json({
      reviews,
      totalReviews,
      averageRating,
      distribution
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load product reviews.' });
  }
});

app.post('/api/products/:id/reviews', authenticateToken, async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const rating = Math.round(Number(req.body.rating));
    const comment = (req.body.comment || '').trim();

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Please select a star rating between 1 and 5.' });
    }
    if (comment.length < 3) {
      return res.status(400).json({ error: 'Please write a short review comment (at least 3 characters).' });
    }

    const product = await get('SELECT id FROM products WHERE id = ? AND active = 1', [productId]);
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const existing = await get(
      'SELECT id FROM reviews WHERE product_id = ? AND user_id = ?',
      [productId, req.user.id]
    );

    if (existing) {
      await run(
        'UPDATE reviews SET rating = ?, comment = ?, user_name = ?, created_at = CURRENT_TIMESTAMP WHERE id = ?',
        [rating, comment, req.user.name, existing.id]
      );
    } else {
      await run(
        'INSERT INTO reviews (product_id, user_id, user_name, rating, comment) VALUES (?, ?, ?, ?, ?)',
        [productId, req.user.id, req.user.name, rating, comment]
      );
    }

    const avgRow = await get(
      'SELECT AVG(rating) AS avgRating, COUNT(*) AS cnt FROM reviews WHERE product_id = ?',
      [productId]
    );
    const newRating = avgRow && avgRow.cnt > 0 ? Math.round(avgRow.avgRating * 10) / 10 : rating;
    await run('UPDATE products SET rating = ? WHERE id = ?', [newRating, productId]);

    const reviews = await all(
      'SELECT id, product_id AS productId, user_id AS userId, user_name AS userName, rating, comment, created_at AS createdAt FROM reviews WHERE product_id = ? ORDER BY created_at DESC, id DESC',
      [productId]
    );

    res.status(201).json({
      reviews,
      totalReviews: reviews.length,
      averageRating: newRating
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save your review.' });
  }
});

// --- Auth & User Profile Routes ---
app.post('/api/auth/register', async (req, res) => {
  try {
    const name = (req.body.name || '').trim();
    const email = (req.body.email || '').trim().toLowerCase();
    const password = req.body.password || '';

    if (name.length < 2) {
      return res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
    }
    if (!email.includes('@') || email.length < 5) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const existing = await get('SELECT id FROM users WHERE email = ?', [email]);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = await run(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      [name, email, passwordHash, 'customer']
    );

    const user = { id: result.lastID, name, email, role: 'customer' };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });

    res.status(201).json({ token, user });
  } catch (err) {
    res.status(500).json({ error: 'Failed to register account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
    const password = req.body.password || '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const userRow = await get('SELECT * FROM users WHERE email = ?', [email]);
    if (!userRow) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const isMatch = await bcrypt.compare(password, userRow.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      role: userRow.role || 'customer'
    };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });

    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: 'Failed to sign in.' });
  }
});

// Dedicated Admin Login, Verification & Logout endpoints (enforces admin role before issuing session)
app.post('/api/admin/login', async (req, res) => {
  try {
    const identifier = (req.body.identifier || req.body.email || req.body.username || '').trim().toLowerCase();
    const password = req.body.password || '';

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Administrator email/username and password are required.' });
    }

    let userRow = await get('SELECT * FROM users WHERE LOWER(email) = ?', [identifier]);
    if (!userRow && !identifier.includes('@')) {
      const usernameMatches = await all(
        "SELECT * FROM users WHERE LOWER(name) = ? OR (role = 'admin' AND LOWER(substr(email, 1, instr(email, '@') - 1)) = ?)",
        [identifier, identifier]
      );
      if (usernameMatches.length === 1) {
        userRow = usernameMatches[0];
      }
    }

    if (!userRow) {
      return res.status(401).json({ error: 'Invalid administrator credentials.' });
    }

    const isMatch = await bcrypt.compare(password, userRow.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid administrator credentials.' });
    }

    if ((userRow.role || 'customer') !== 'admin') {
      return res.status(403).json({ error: 'Access denied. Administrator privileges required.' });
    }

    const user = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      role: 'admin'
    };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });

    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: 'Failed to sign in to admin portal.' });
  }
});

app.get('/api/admin/verify', authenticateToken, requireAdmin, (req, res) => {
  res.json({ authorized: true, user: req.user });
});

app.post('/api/admin/logout', (_req, res) => {
  res.json({ loggedOut: true });
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  res.json({ user: req.user });
});

app.get('/api/profile', authenticateToken, async (req, res) => {
  try {
    const row = await get(
      'SELECT id, name, email, role, phone, default_address AS defaultAddress, city, postal_code AS postalCode, created_at AS createdAt FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!row) return res.status(404).json({ error: 'Profile not found.' });
    res.json(row);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

app.put('/api/profile', authenticateToken, async (req, res) => {
  try {
    const name = (req.body.name || '').trim();
    const phone = (req.body.phone || '').trim();
    const defaultAddress = (req.body.defaultAddress || '').trim();
    const city = (req.body.city || '').trim();
    const postalCode = (req.body.postalCode || '').trim();

    if (name.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    }

    await run(
      'UPDATE users SET name = ?, phone = ?, default_address = ?, city = ?, postal_code = ? WHERE id = ?',
      [name, phone, defaultAddress, city, postalCode, req.user.id]
    );

    const updated = await get(
      'SELECT id, name, email, role, phone, default_address AS defaultAddress, city, postal_code AS postalCode, created_at AS createdAt FROM users WHERE id = ?',
      [req.user.id]
    );
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

app.put('/api/profile/password', authenticateToken, async (req, res) => {
  try {
    const currentPassword = req.body.currentPassword || '';
    const newPassword = req.body.newPassword || '';

    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const userRow = await get('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!userRow) return res.status(404).json({ error: 'Account not found.' });

    const ok = await bcrypt.compare(currentPassword, userRow.password_hash);
    if (!ok) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await run('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);
    res.json({ updated: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

// --- Guest Cart Preview ---
app.post('/api/cart/preview', async (req, res) => {
  try {
    const rawList = Array.isArray(req.body.items) ? req.body.items : [];
    const previewRows = [];

    for (const entry of rawList) {
      const productId = Number(entry.productId);
      const qty = Math.max(0, Math.floor(Number(entry.quantity) || 0));
      if (!productId || qty <= 0) continue;

      const product = await get('SELECT * FROM products WHERE id = ? AND active = 1', [productId]);
      if (!product || product.stock <= 0) continue;

      previewRows.push({
        productId: product.id,
        name: product.name,
        category: product.category,
        brand: product.brand,
        price: product.price,
        unit: product.unit,
        stock: product.stock,
        image: product.image,
        quantity: Math.min(qty, product.stock)
      });
    }

    res.json(buildCartSummary(previewRows));
  } catch (err) {
    res.status(500).json({ error: 'Failed to preview cart.' });
  }
});

// --- Authenticated Cart Routes ---
app.get('/api/cart', authenticateToken, async (req, res) => {
  try {
    const cart = await getUserCart(req.user.id);
    res.json(cart);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load shopping cart.' });
  }
});

app.post('/api/cart/items', authenticateToken, async (req, res) => {
  try {
    const productId = Number(req.body.productId);
    const quantity = Math.max(1, Math.floor(Number(req.body.quantity) || 1));

    const product = await get('SELECT * FROM products WHERE id = ? AND active = 1', [productId]);
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    if (product.stock <= 0) {
      return res.status(400).json({ error: 'This product is currently out of stock.' });
    }

    const existing = await get(
      'SELECT * FROM cart_items WHERE user_id = ? AND product_id = ?',
      [req.user.id, productId]
    );

    const newQuantity = (existing ? existing.quantity : 0) + quantity;
    if (newQuantity > product.stock) {
      return res.status(400).json({ error: `Only ${product.stock} left in stock.` });
    }

    if (existing) {
      await run('UPDATE cart_items SET quantity = ? WHERE id = ?', [newQuantity, existing.id]);
    } else {
      await run('INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)', [
        req.user.id,
        productId,
        quantity
      ]);
    }

    const cart = await getUserCart(req.user.id);
    res.json(cart);
  } catch (err) {
    res.status(500).json({ error: 'Failed to add item to cart.' });
  }
});

app.put('/api/cart/items/:productId', authenticateToken, async (req, res) => {
  try {
    const productId = Number(req.params.productId);
    const quantity = Math.floor(Number(req.body.quantity));

    if (Number.isNaN(quantity)) {
      return res.status(400).json({ error: 'Invalid quantity.' });
    }

    if (quantity <= 0) {
      await run('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?', [
        req.user.id,
        productId
      ]);
      const cart = await getUserCart(req.user.id);
      return res.json(cart);
    }

    const product = await get('SELECT * FROM products WHERE id = ? AND active = 1', [productId]);
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    if (quantity > product.stock) {
      return res.status(400).json({ error: `Only ${product.stock} left in stock.` });
    }

    await run('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND product_id = ?', [
      quantity,
      req.user.id,
      productId
    ]);

    const cart = await getUserCart(req.user.id);
    res.json(cart);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update cart.' });
  }
});

app.delete('/api/cart/items/:productId', authenticateToken, async (req, res) => {
  try {
    const productId = Number(req.params.productId);
    await run('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?', [
      req.user.id,
      productId
    ]);
    const cart = await getUserCart(req.user.id);
    res.json(cart);
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove item from cart.' });
  }
});

app.post('/api/cart/sync', authenticateToken, async (req, res) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    for (const entry of items) {
      const productId = Number(entry.productId);
      const qty = Math.max(1, Math.floor(Number(entry.quantity) || 1));
      const product = await get('SELECT * FROM products WHERE id = ? AND active = 1', [productId]);
      if (!product || product.stock <= 0) continue;

      const existing = await get(
        'SELECT * FROM cart_items WHERE user_id = ? AND product_id = ?',
        [req.user.id, productId]
      );

      const cappedQty = Math.min((existing ? existing.quantity : 0) + qty, product.stock);
      if (existing) {
        await run('UPDATE cart_items SET quantity = ? WHERE id = ?', [cappedQty, existing.id]);
      } else {
        await run('INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)', [
          req.user.id,
          productId,
          cappedQty
        ]);
      }
    }

    const cart = await getUserCart(req.user.id);
    res.json(cart);
  } catch (err) {
    res.status(500).json({ error: 'Failed to sync guest cart.' });
  }
});

// --- Wishlist Routes ---
app.post('/api/wishlist/preview', async (req, res) => {
  try {
    const ids = Array.isArray(req.body.productIds)
      ? req.body.productIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
      : [];
    if (ids.length === 0) return res.json([]);
    const placeholders = ids.map(() => '?').join(',');
    const products = await all(
      `SELECT * FROM products WHERE id IN (${placeholders}) AND active = 1`,
      ids
    );
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load wishlist preview.' });
  }
});

app.get('/api/wishlist', authenticateToken, async (req, res) => {
  try {
    const items = await getUserWishlist(req.user.id);
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load wishlist.' });
  }
});

app.post('/api/wishlist/toggle', authenticateToken, async (req, res) => {
  try {
    const productId = Number(req.body.productId);
    const product = await get('SELECT id FROM products WHERE id = ? AND active = 1', [productId]);
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const existing = await get(
      'SELECT id FROM wishlist_items WHERE user_id = ? AND product_id = ?',
      [req.user.id, productId]
    );

    let saved = false;
    if (existing) {
      await run('DELETE FROM wishlist_items WHERE id = ?', [existing.id]);
    } else {
      await run('INSERT INTO wishlist_items (user_id, product_id) VALUES (?, ?)', [
        req.user.id,
        productId
      ]);
      saved = true;
    }

    const items = await getUserWishlist(req.user.id);
    res.json({ saved, items });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update wishlist.' });
  }
});

app.delete('/api/wishlist/:productId', authenticateToken, async (req, res) => {
  try {
    const productId = Number(req.params.productId);
    await run('DELETE FROM wishlist_items WHERE user_id = ? AND product_id = ?', [
      req.user.id,
      productId
    ]);
    const items = await getUserWishlist(req.user.id);
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove item from wishlist.' });
  }
});

app.post('/api/wishlist/sync', authenticateToken, async (req, res) => {
  try {
    const ids = Array.isArray(req.body.productIds)
      ? req.body.productIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
      : [];

    for (const productId of ids) {
      const exists = await get('SELECT id FROM products WHERE id = ? AND active = 1', [productId]);
      if (exists) {
        await run('INSERT OR IGNORE INTO wishlist_items (user_id, product_id) VALUES (?, ?)', [
          req.user.id,
          productId
        ]);
      }
    }

    const items = await getUserWishlist(req.user.id);
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: 'Failed to sync wishlist.' });
  }
});

// --- Coupon Routes ---
app.get('/api/coupons', async (_req, res) => {
  try {
    const coupons = await all(
      `SELECT id, code, description, discount_type AS discountType, discount_value AS discountValue, min_order AS minOrder
       FROM coupons WHERE active = 1 ORDER BY min_order ASC`
    );
    res.json(coupons);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch coupons.' });
  }
});

app.post('/api/coupons/validate', async (req, res) => {
  try {
    const subtotal = Number(req.body.subtotal) || 0;
    const result = await evaluateCoupon(req.body.code, subtotal);
    if (result.error) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result.coupon);
  } catch (err) {
    res.status(500).json({ error: 'Failed to validate coupon.' });
  }
});

// --- Order Processing, Duplicate Prevention, History & Tracking Routes ---
app.post('/api/orders', authenticateToken, async (req, res) => {
  try {
    const fullName = (req.body.fullName || '').trim();
    const phone = (req.body.phone || '').trim();
    const address = (req.body.address || '').trim();
    const city = (req.body.city || '').trim();
    const postalCode = (req.body.postalCode || '').trim();
    const paymentMethod = (req.body.paymentMethod || 'Cash on Delivery').trim();
    const rawCouponCode = (req.body.couponCode || '').trim();
    const idempotencyKey = (req.body.idempotencyKey || '').trim() || null;

    if (!fullName || !phone || !address || !city || !postalCode) {
      return res.status(400).json({ error: 'Please fill out all delivery address fields.' });
    }

    const txResult = await withTransaction(async ({ run: txRun, get: txGet, all: txAll }) => {
      // Prevent duplicate submission if client retries with same idempotencyKey
      if (idempotencyKey) {
        const existingOrder = await txGet(
          'SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?',
          [req.user.id, idempotencyKey]
        );
        if (existingOrder) {
          const existingItems = await txAll(
            'SELECT product_id AS productId, product_name AS name, unit, price, quantity FROM order_items WHERE order_id = ?',
            [existingOrder.id]
          );
          return { status: 200, order: mapOrderRow(existingOrder, existingItems) };
        }
      }

      const cart = await getUserCart(req.user.id, txAll);
      if (cart.items.length === 0) {
        const err = new Error('Your cart is empty.');
        err.statusCode = 400;
        throw err;
      }

      let couponCode = null;
      let discountAmount = 0;
      if (rawCouponCode) {
        const evalRes = await evaluateCoupon(rawCouponCode, cart.subtotal, txGet);
        if (evalRes.error) {
          const err = new Error(evalRes.error);
          err.statusCode = 400;
          throw err;
        }
        couponCode = evalRes.coupon.code;
        discountAmount = evalRes.coupon.discountAmount;
      }

      const discountedSubtotal = roundMoney(Math.max(0, cart.subtotal - discountAmount));
      const deliveryFee =
        discountedSubtotal >= FREE_DELIVERY_THRESHOLD ? 0 : STANDARD_DELIVERY_FEE;
      const finalTotal = roundMoney(discountedSubtotal + deliveryFee);

      const orderRes = await txRun(
        `INSERT INTO orders
          (user_id, full_name, phone, address, city, postal_code, payment_method, coupon_code, discount_amount, subtotal, delivery_fee, total, status, status_updated_at, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)`,
        [
          req.user.id,
          fullName,
          phone,
          address,
          city,
          postalCode,
          paymentMethod,
          couponCode,
          discountAmount,
          cart.subtotal,
          deliveryFee,
          finalTotal,
          'Confirmed',
          idempotencyKey
        ]
      );

      const orderId = orderRes.lastID;
      const trackingNumber = `FM-${1000 + orderId}`;
      await txRun('UPDATE orders SET tracking_number = ? WHERE id = ?', [trackingNumber, orderId]);

      for (const item of cart.items) {
        const stockUpdate = await txRun(
          'UPDATE products SET stock = stock - ? WHERE id = ? AND active = 1 AND stock >= ?',
          [item.quantity, item.productId, item.quantity]
        );
        if (stockUpdate.changes === 0) {
          const latestProd = await txGet('SELECT stock FROM products WHERE id = ?', [item.productId]);
          const available = latestProd ? Math.max(0, latestProd.stock) : 0;
          const err = new Error(`Insufficient stock for ${item.name}. Available: ${available}.`);
          err.statusCode = 400;
          throw err;
        }

        await txRun(
          `INSERT INTO order_items (order_id, product_id, product_name, unit, price, quantity)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [orderId, item.productId, item.name, item.unit, item.price, item.quantity]
        );
      }

      await txRun('DELETE FROM cart_items WHERE user_id = ?', [req.user.id]);

      return {
        status: 201,
        order: {
          id: orderId,
          trackingNumber,
          fullName,
          phone,
          address,
          city,
          postalCode,
          paymentMethod,
          couponCode,
          discountAmount,
          subtotal: cart.subtotal,
          deliveryFee,
          total: finalTotal,
          status: 'Confirmed',
          items: cart.items
        }
      };
    });

    res.status(txResult.status).json({ order: txResult.order });
  } catch (err) {
    if (err && err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    res.status(500).json({ error: 'Failed to place your order.' });
  }
});

app.get('/api/orders', authenticateToken, async (req, res) => {
  try {
    const orders = await all(
      'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC',
      [req.user.id]
    );

    const detailed = [];
    for (const order of orders) {
      const items = await all(
        'SELECT product_id AS productId, product_name AS name, unit, price, quantity FROM order_items WHERE order_id = ?',
        [order.id]
      );
      detailed.push(mapOrderRow(order, items));
    }

    res.json(detailed);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load orders.' });
  }
});

app.get('/api/orders/track/:query', authenticateToken, async (req, res) => {
  try {
    const q = (req.params.query || '').trim().toUpperCase();
    const numericId = Number(q.replace(/^#/, ''));
    const order = await get(
      `SELECT * FROM orders
       WHERE user_id = ? AND (UPPER(tracking_number) = ? OR id = ?)`,
      [req.user.id, q, Number.isInteger(numericId) ? numericId : -1]
    );

    if (!order) {
      return res.status(404).json({ error: 'No matching order found for your account.' });
    }

    const items = await all(
      'SELECT product_id AS productId, product_name AS name, unit, price, quantity FROM order_items WHERE order_id = ?',
      [order.id]
    );
    res.json(mapOrderRow(order, items));
  } catch (err) {
    res.status(500).json({ error: 'Failed to track order.' });
  }
});

// --- Admin Dashboard & Analytics Routes ---
app.get('/api/admin/stats', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const revRow = await get(
      "SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS orderCount FROM orders WHERE status != 'Cancelled'"
    );
    const totalOrderRow = await get('SELECT COUNT(*) AS allOrders FROM orders');
    const prodRow = await get(
      'SELECT COUNT(*) AS productCount, SUM(CASE WHEN stock <= 10 AND stock > 0 THEN 1 ELSE 0 END) AS lowStockCount, SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END) AS outOfStockCount FROM products WHERE active = 1'
    );
    const userRow = await get('SELECT COUNT(*) AS userCount FROM users');
    const custRow = await get("SELECT COUNT(*) AS customerCount FROM users WHERE role = 'customer'");
    const couponRow = await get('SELECT COUNT(*) AS activeCoupons FROM coupons WHERE active = 1');
    const reviewRow = await get('SELECT COUNT(*) AS reviewCount FROM reviews');

    const categoryBreakdown = await all(
      'SELECT category, COUNT(*) AS count, COALESCE(SUM(stock), 0) AS totalStock FROM products WHERE active = 1 GROUP BY category ORDER BY count DESC'
    );
    const statusBreakdown = await all(
      'SELECT status, COUNT(*) AS count, COALESCE(ROUND(SUM(total), 2), 0) AS sales FROM orders GROUP BY status ORDER BY count DESC'
    );
    const paymentBreakdown = await all(
      "SELECT payment_method AS paymentMethod, COUNT(*) AS orderCount, COALESCE(ROUND(SUM(total), 2), 0) AS totalSales FROM orders WHERE status != 'Cancelled' GROUP BY payment_method ORDER BY totalSales DESC"
    );
    const salesByCategory = await all(
      `SELECT COALESCE(p.category, 'Catalog Item') AS category, SUM(oi.quantity) AS unitsSold, ROUND(SUM(oi.price * oi.quantity), 2) AS sales
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN orders o ON o.id = oi.order_id
       WHERE COALESCE(o.status, 'Confirmed') != 'Cancelled'
       GROUP BY COALESCE(p.category, 'Catalog Item')
       ORDER BY sales DESC`
    );
    const dailySales = await all(
      `SELECT DATE(created_at) AS day, COUNT(*) AS orderCount, ROUND(SUM(total), 2) AS sales
       FROM orders
       WHERE status != 'Cancelled'
       GROUP BY DATE(created_at)
       ORDER BY day DESC
       LIMIT 14`
    );
    const topProducts = await all(
      `SELECT product_name AS name, SUM(quantity) AS unitsSold, ROUND(SUM(price * quantity), 2) AS sales
       FROM order_items oi
       LEFT JOIN orders o ON o.id = oi.order_id
       WHERE COALESCE(o.status, 'Confirmed') != 'Cancelled'
       GROUP BY product_name
       ORDER BY unitsSold DESC, sales DESC
       LIMIT 8`
    );

    const revenue = roundMoney(revRow.revenue || 0);
    const nonCancelledOrders = revRow.orderCount || 0;
    const orderCount = totalOrderRow.allOrders || 0;
    const avgOrderValue = nonCancelledOrders > 0 ? roundMoney(revenue / nonCancelledOrders) : 0;

    res.json({
      revenue,
      orderCount,
      nonCancelledOrders,
      avgOrderValue,
      productCount: prodRow.productCount || 0,
      lowStockCount: prodRow.lowStockCount || 0,
      outOfStockCount: prodRow.outOfStockCount || 0,
      userCount: userRow.userCount || 0,
      customerCount: custRow.customerCount || 0,
      activeCoupons: couponRow.activeCoupons || 0,
      reviewCount: reviewRow.reviewCount || 0,
      categoryBreakdown,
      statusBreakdown,
      paymentBreakdown,
      salesByCategory,
      dailySales,
      topProducts
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load admin stats.' });
  }
});

app.get('/api/admin/customers', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const customers = await all(
      `SELECT
         u.id,
         u.name,
         u.email,
         u.role,
         u.phone,
         u.default_address AS defaultAddress,
         u.city,
         u.postal_code AS postalCode,
         u.created_at AS createdAt,
         COUNT(o.id) AS orderCount,
         COALESCE(SUM(CASE WHEN o.status != 'Cancelled' THEN o.total ELSE 0 END), 0) AS totalSpent
       FROM users u
       LEFT JOIN orders o ON o.user_id = u.id
       WHERE u.role = 'customer'
       GROUP BY u.id
       ORDER BY u.id DESC`
    );
    res.json(
      customers.map((c) => ({
        ...c,
        totalSpent: roundMoney(c.totalSpent)
      }))
    );
  } catch (err) {
    res.status(500).json({ error: 'Failed to load customers.' });
  }
});

app.get('/api/admin/orders', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const orders = await all(
      `SELECT o.*, u.email AS customer_email
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       ORDER BY o.created_at DESC, o.id DESC`
    );

    const detailed = [];
    for (const order of orders) {
      const items = await all(
        'SELECT product_id AS productId, product_name AS name, unit, price, quantity FROM order_items WHERE order_id = ?',
        [order.id]
      );
      detailed.push({
        ...mapOrderRow(order, items),
        customerEmail: order.customer_email || ''
      });
    }

    res.json(detailed);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load all orders.' });
  }
});

app.patch('/api/admin/orders/:id/status', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const orderId = Number(req.params.id);
    const status = (req.body.status || '').trim();
    if (!ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${ORDER_STATUSES.join(', ')}` });
    }

    const updatedOrder = await withTransaction(async ({ run: txRun, get: txGet, all: txAll }) => {
      const existing = await txGet('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!existing) {
        const err = new Error('Order not found.');
        err.statusCode = 404;
        throw err;
      }

      const items = await txAll(
        'SELECT product_id AS productId, product_name AS name, unit, price, quantity FROM order_items WHERE order_id = ?',
        [orderId]
      );

      // Restore inventory when cancelling an active order; atomically re-reserve if un-cancelled
      if (existing.status !== 'Cancelled' && status === 'Cancelled') {
        for (const item of items) {
          await txRun('UPDATE products SET stock = stock + ? WHERE id = ?', [item.quantity, item.productId]);
        }
      } else if (existing.status === 'Cancelled' && status !== 'Cancelled') {
        for (const item of items) {
          const upd = await txRun(
            'UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?',
            [item.quantity, item.productId, item.quantity]
          );
          if (upd.changes === 0) {
            const err = new Error(`Insufficient stock to reactivate order for "${item.name}".`);
            err.statusCode = 400;
            throw err;
          }
        }
      }

      await txRun(
        'UPDATE orders SET status = ?, status_updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [status, orderId]
      );

      const updated = await txGet('SELECT * FROM orders WHERE id = ?', [orderId]);
      return mapOrderRow(updated, items);
    });

    res.json(updatedOrder);
  } catch (err) {
    if (err && err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    res.status(500).json({ error: 'Failed to update order status.' });
  }
});

app.get('/api/admin/products', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const products = await queryDynamicProducts({ ...req.query, includeInactive: true });
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load admin product list.' });
  }
});

app.post('/api/admin/products', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const name = (req.body.name || '').trim();
    const category = resolveCategoryAlias(req.body.category || '');
    const brand = (req.body.brand || 'FreshMart Select').trim();
    const price = Number(req.body.price);
    const unit = (req.body.unit || '').trim();
    const stock = Math.max(0, Math.floor(Number(req.body.stock) || 0));
    const origin = (req.body.origin || 'FreshMart Farms').trim();
    const image = (req.body.image || '').trim();
    const description = (req.body.description || '').trim();

    if (!name || !category || category === 'All' || Number.isNaN(price) || price <= 0 || !unit || !description) {
      return res.status(400).json({ error: 'Please complete all required product fields with valid price.' });
    }

    // Prevent duplicate product names
    const duplicate = await get('SELECT id FROM products WHERE LOWER(name) = LOWER(?)', [name]);
    if (duplicate) {
      return res.status(409).json({ error: `A product named "${name}" already exists.` });
    }

    const result = await run(
      `INSERT INTO products (name, category, brand, price, unit, stock, rating, origin, image, description, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [name, category, brand, roundMoney(price), unit, stock, 4.8, origin, image, description]
    );

    const created = await get('SELECT * FROM products WHERE id = ?', [result.lastID]);
    res.status(201).json(created);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create product.' });
  }
});

app.put('/api/admin/products/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const existing = await get('SELECT * FROM products WHERE id = ?', [productId]);
    if (!existing) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const name = (req.body.name || existing.name).trim();
    const category = req.body.category ? resolveCategoryAlias(req.body.category) : existing.category;
    const brand = (req.body.brand || existing.brand || 'FreshMart Select').trim();
    const price = req.body.price !== undefined ? Number(req.body.price) : existing.price;
    const unit = (req.body.unit || existing.unit).trim();
    const stock = req.body.stock !== undefined ? Math.max(0, Math.floor(Number(req.body.stock))) : existing.stock;
    const origin = (req.body.origin || existing.origin).trim();
    const image = req.body.image !== undefined ? String(req.body.image).trim() : existing.image;
    const description = (req.body.description || existing.description).trim();
    const active = req.body.active !== undefined ? (req.body.active ? 1 : 0) : existing.active;

    if (Number.isNaN(price) || price <= 0) {
      return res.status(400).json({ error: 'Price must be greater than zero.' });
    }

    const conflict = await get(
      'SELECT id FROM products WHERE LOWER(name) = LOWER(?) AND id != ?',
      [name, productId]
    );
    if (conflict) {
      return res.status(409).json({ error: `Another product named "${name}" already exists.` });
    }

    await run(
      `UPDATE products
       SET name = ?, category = ?, brand = ?, price = ?, unit = ?, stock = ?, origin = ?, image = ?, description = ?, active = ?
       WHERE id = ?`,
      [name, category, brand, roundMoney(price), unit, stock, origin, image, description, active, productId]
    );

    const updated = await get('SELECT * FROM products WHERE id = ?', [productId]);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update product.' });
  }
});

app.delete('/api/admin/products/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const result = await run('DELETE FROM products WHERE id = ?', [productId]);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    res.json({ deleted: true, id: productId });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete product.' });
  }
});

app.get('/api/admin/coupons', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const coupons = await all(
      `SELECT id, code, description, discount_type AS discountType, discount_value AS discountValue, min_order AS minOrder, active, created_at AS createdAt
       FROM coupons ORDER BY id DESC`
    );
    res.json(coupons);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load coupons.' });
  }
});

app.post('/api/admin/coupons', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const code = (req.body.code || '').trim().toUpperCase();
    const description = (req.body.description || '').trim();
    const discountType = req.body.discountType === 'fixed' ? 'fixed' : 'percent';
    const discountValue = Number(req.body.discountValue);
    const minOrder = Math.max(0, Number(req.body.minOrder) || 0);

    if (!code || code.length < 3 || !description || Number.isNaN(discountValue) || discountValue <= 0) {
      return res.status(400).json({ error: 'Valid coupon code, description, and discount value are required.' });
    }
    if (discountType === 'percent' && discountValue > 90) {
      return res.status(400).json({ error: 'Percentage discount cannot exceed 90%.' });
    }

    const exists = await get('SELECT id FROM coupons WHERE UPPER(code) = ?', [code]);
    if (exists) {
      return res.status(409).json({ error: `Coupon "${code}" already exists.` });
    }

    const result = await run(
      `INSERT INTO coupons (code, description, discount_type, discount_value, min_order, active)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [code, description, discountType, roundMoney(discountValue), roundMoney(minOrder)]
    );

    const created = await get(
      `SELECT id, code, description, discount_type AS discountType, discount_value AS discountValue, min_order AS minOrder, active
       FROM coupons WHERE id = ?`,
      [result.lastID]
    );
    res.status(201).json(created);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create coupon.' });
  }
});

app.patch('/api/admin/coupons/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const couponId = Number(req.params.id);
    const existing = await get('SELECT * FROM coupons WHERE id = ?', [couponId]);
    if (!existing) {
      return res.status(404).json({ error: 'Coupon not found.' });
    }

    const nextActive = req.body.active !== undefined ? (req.body.active ? 1 : 0) : existing.active ? 0 : 1;
    await run('UPDATE coupons SET active = ? WHERE id = ?', [nextActive, couponId]);

    const updated = await get(
      `SELECT id, code, description, discount_type AS discountType, discount_value AS discountValue, min_order AS minOrder, active
       FROM coupons WHERE id = ?`,
      [couponId]
    );
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update coupon.' });
  }
});

app.delete('/api/admin/coupons/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const couponId = Number(req.params.id);
    const result = await run('DELETE FROM coupons WHERE id = ?', [couponId]);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Coupon not found.' });
    }
    res.json({ deleted: true, id: couponId });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete coupon.' });
  }
});

app.get('/api/admin/reviews', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const reviews = await all(
      `SELECT r.id, r.product_id AS productId, p.name AS productName, r.user_id AS userId, r.user_name AS userName, r.rating, r.comment, r.created_at AS createdAt
       FROM reviews r
       JOIN products p ON p.id = r.product_id
       ORDER BY r.created_at DESC, r.id DESC`
    );
    res.json(reviews);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load reviews.' });
  }
});

app.delete('/api/admin/reviews/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const reviewId = Number(req.params.id);
    const rev = await get('SELECT product_id FROM reviews WHERE id = ?', [reviewId]);
    if (!rev) {
      return res.status(404).json({ error: 'Review not found.' });
    }

    await run('DELETE FROM reviews WHERE id = ?', [reviewId]);
    const avgRow = await get(
      'SELECT AVG(rating) AS avgRating, COUNT(*) AS cnt FROM reviews WHERE product_id = ?',
      [rev.product_id]
    );
    const nextRating = avgRow && avgRow.cnt > 0 ? Math.round(avgRow.avgRating * 10) / 10 : 4.8;
    await run('UPDATE products SET rating = ? WHERE id = ?', [nextRating, rev.product_id]);

    res.json({ deleted: true, id: reviewId });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete review.' });
  }
});

// Global JSON / unhandled error handler (prevents stack trace leaks in production)
app.use((err, _req, res, _next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  if (!IS_PROD) {
    console.error('Unhandled API error:', err);
  }
  res.status(500).json({ error: 'Internal server error.' });
});

// --- Start Server ---
if (require.main === module) {
  const rawJwtSecret = (process.env.JWT_SECRET || '').trim();
  const weakJwtValues = new Set([
    DEV_JWT_FALLBACK,
    'replace-with-a-strong-random-jwt-secret',
    'secret',
    'changeme'
  ]);
  if (IS_PROD && (!rawJwtSecret || rawJwtSecret.length < 24 || weakJwtValues.has(rawJwtSecret))) {
    console.error(
      '[FreshMart] FATAL: Strong non-default JWT_SECRET (at least 24 chars) is required when NODE_ENV=production.'
    );
    process.exit(1);
  }

  initDatabase()
    .then(() => {
      const server = app.listen(PORT, '0.0.0.0', () => {
        console.log(`FreshMart server running on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
      });
      // Prevent premature 5s idle keep-alive socket closes behind proxies or across client pauses
      server.keepAliveTimeout = 65000;
      server.headersTimeout = 66000;

      const shutdown = async (signal) => {
        console.log(`Received ${signal}; shutting down FreshMart gracefully...`);
        server.close(async () => {
          try {
            await closeDatabase();
          } catch (err) {
            console.error('Error closing SQLite database:', err);
          }
          process.exit(0);
        });
      };

      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));
    })
    .catch((err) => {
      console.error('Failed to initialize FreshMart database:', err);
      process.exit(1);
    });
}

module.exports = { app, initDatabase };
