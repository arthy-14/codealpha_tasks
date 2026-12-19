const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const { CATALOG_PRODUCTS } = require('./catalog_seed');

const BUNDLED_DB_PATH = path.join(__dirname, 'freshmart.db');
const DB_PATH = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : BUNDLED_DB_PATH;
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
if (DB_PATH !== BUNDLED_DB_PATH && !fs.existsSync(DB_PATH) && fs.existsSync(BUNDLED_DB_PATH)) {
  fs.copyFileSync(BUNDLED_DB_PATH, DB_PATH);
}
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
db.run('PRAGMA foreign_keys = ON');

// Dedicated serialized connection for multi-statement transactions (prevents interleaved async BEGIN/COMMIT races)
const txDb = new sqlite3.Database(DB_PATH);
txDb.configure('busyTimeout', 5000);
txDb.run('PRAGMA foreign_keys = ON');

let txQueue = Promise.resolve();

function makeDbHelpers(conn) {
  return {
    run(sql, params = []) {
      return new Promise((resolve, reject) => {
        conn.run(sql, params, function (err) {
          if (err) return reject(err);
          resolve({ lastID: this.lastID, changes: this.changes });
        });
      });
    },
    get(sql, params = []) {
      return new Promise((resolve, reject) => {
        conn.get(sql, params, (err, row) => {
          if (err) return reject(err);
          resolve(row);
        });
      });
    },
    all(sql, params = []) {
      return new Promise((resolve, reject) => {
        conn.all(sql, params, (err, rows) => {
          if (err) return reject(err);
          resolve(rows);
        });
      });
    }
  };
}

const { run, get, all } = makeDbHelpers(db);
const txHelpers = makeDbHelpers(txDb);

function withTransaction(fn) {
  const next = txQueue.then(async () => {
    await txHelpers.run('BEGIN IMMEDIATE');
    try {
      const result = await fn(txHelpers);
      await txHelpers.run('COMMIT');
      return result;
    } catch (err) {
      await txHelpers.run('ROLLBACK').catch(() => {});
      throw err;
    }
  });
  txQueue = next.catch(() => {});
  return next;
}

async function ensureColumn(tableName, columnName, columnDef) {
  const cols = await all(`PRAGMA table_info(${tableName})`);
  const exists = cols.some((c) => c.name === columnName);
  if (!exists) {
    await run(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
  }
}

function resolveVerifiedProductImage(slug) {
  const rel = `/images/products/${slug}.jpg`;
  const abs = path.join(__dirname, 'public', 'images', 'products', `${slug}.jpg`);
  return fs.existsSync(abs) ? rel : '';
}

async function initDatabase() {
  await run('PRAGMA foreign_keys = ON');

  await run(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer',
      phone TEXT,
      default_address TEXT,
      city TEXT,
      postal_code TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      brand TEXT NOT NULL DEFAULT 'FreshMart Select',
      price REAL NOT NULL,
      unit TEXT NOT NULL,
      stock INTEGER NOT NULL DEFAULT 25,
      rating REAL NOT NULL DEFAULT 4.8,
      origin TEXT NOT NULL,
      image TEXT NOT NULL,
      description TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      UNIQUE(user_id, product_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      postal_code TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      coupon_code TEXT,
      discount_amount REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL,
      delivery_fee REAL NOT NULL,
      total REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Confirmed',
      tracking_number TEXT,
      status_updated_at TEXT,
      idempotency_key TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS wishlist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, product_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      discount_type TEXT NOT NULL CHECK(discount_type IN ('percent', 'fixed')),
      discount_value REAL NOT NULL,
      min_order REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(product_id, user_id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Safe additive column migrations for pre-existing databases
  await ensureColumn('users', 'role', "TEXT NOT NULL DEFAULT 'customer'");
  await ensureColumn('users', 'phone', 'TEXT');
  await ensureColumn('users', 'default_address', 'TEXT');
  await ensureColumn('users', 'city', 'TEXT');
  await ensureColumn('users', 'postal_code', 'TEXT');

  await ensureColumn('products', 'brand', "TEXT NOT NULL DEFAULT 'FreshMart Select'");
  await ensureColumn('products', 'active', 'INTEGER NOT NULL DEFAULT 1');

  await ensureColumn('orders', 'coupon_code', 'TEXT');
  await ensureColumn('orders', 'discount_amount', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('orders', 'tracking_number', 'TEXT');
  await ensureColumn('orders', 'status_updated_at', 'TEXT');
  await ensureColumn('orders', 'idempotency_key', 'TEXT');

  // Indexes for fast SQLite lookups across 220+ products and orders
  await run('CREATE INDEX IF NOT EXISTS idx_products_active_cat ON products(active, category)');
  await run('CREATE INDEX IF NOT EXISTS idx_products_name ON products(name)');
  await run('CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_wishlist_user ON wishlist_items(user_id)');
  await run(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency ON orders(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL'
  );

  // Backfill tracking_number & status_updated_at on pre-existing orders
  await run(`
    UPDATE orders
    SET tracking_number = COALESCE(tracking_number, 'FM-' || printf('%04d', 1000 + id)),
        status_updated_at = COALESCE(status_updated_at, created_at)
    WHERE tracking_number IS NULL OR status_updated_at IS NULL
  `);

  // One-time migration: align initial 26 products to INR + 7 categories + brands + verified photos,
  // and seed all remaining 205+ products without duplicating or overwriting future admin edits.
  const v2CatalogMig = await get(
    'SELECT name FROM schema_migrations WHERE name = ?',
    ['v2_supermarket_catalog_231']
  );

  if (!v2CatalogMig) {
    for (const item of CATALOG_PRODUCTS) {
      const imagePath = resolveVerifiedProductImage(item.slug);
      const existing = await get('SELECT id FROM products WHERE LOWER(name) = LOWER(?)', [item.name]);
      if (existing) {
        // Update category/brand/INR price/image/description on existing initial products, preserving stock!
        await run(
          `UPDATE products
           SET category = ?, brand = ?, price = ?, unit = ?, origin = ?, image = ?, description = ?, active = 1
           WHERE id = ?`,
          [
            item.category,
            item.brand,
            item.price,
            item.unit,
            item.origin,
            imagePath,
            item.description,
            existing.id
          ]
        );
      } else {
        await run(
          `INSERT INTO products (name, category, brand, price, unit, stock, rating, origin, image, description, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [
            item.name,
            item.category,
            item.brand,
            item.price,
            item.unit,
            item.stock,
            item.rating,
            item.origin,
            imagePath,
            item.description
          ]
        );
      }
    }
    await run('INSERT INTO schema_migrations (name) VALUES (?)', ['v2_supermarket_catalog_231']);
  }

  // One-time INR coupon migration preserving any user/admin-added coupons
  const v2CouponMig = await get(
    'SELECT name FROM schema_migrations WHERE name = ?',
    ['v2_inr_coupons']
  );
  if (!v2CouponMig) {
    const inrCoupons = [
      {
        code: 'FRESH10',
        description: '10% off your grocery order of ₹299 or more',
        discount_type: 'percent',
        discount_value: 10,
        min_order: 299
      },
      {
        code: 'SAVE50',
        description: '₹50 instant discount on orders of ₹599 or more',
        discount_type: 'fixed',
        discount_value: 50,
        min_order: 599
      },
      {
        code: 'WELCOME15',
        description: '15% welcome savings on orders of ₹399 or more',
        discount_type: 'percent',
        discount_value: 15,
        min_order: 399
      }
    ];

    for (const c of inrCoupons) {
      const existing = await get('SELECT id FROM coupons WHERE UPPER(code) = ?', [c.code]);
      if (existing) {
        await run(
          'UPDATE coupons SET description = ?, discount_type = ?, discount_value = ?, min_order = ?, active = 1 WHERE id = ?',
          [c.description, c.discount_type, c.discount_value, c.min_order, existing.id]
        );
      } else {
        await run(
          'INSERT INTO coupons (code, description, discount_type, discount_value, min_order, active) VALUES (?, ?, ?, ?, ?, 1)',
          [c.code, c.description, c.discount_type, c.discount_value, c.min_order]
        );
      }
    }
    // Deactivate legacy USD-denominated SAVE5 if present
    await run("UPDATE coupons SET active = 0 WHERE UPPER(code) = 'SAVE5'");
    await run('INSERT INTO schema_migrations (name) VALUES (?)', ['v2_inr_coupons']);
  }

  // Ensure Admin account exists & syncs securely with ADMIN_PASSWORD env var
  const isProd = process.env.NODE_ENV === 'production';
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@freshmart.com').toLowerCase();
  const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
  const weakAdminPasswords = new Set(['Admin123!', 'ChangeMe123!', 'admin123', 'password', '123456']);

  if (isProd && (!envAdminPass || envAdminPass.length < 8 || weakAdminPasswords.has(envAdminPass))) {
    throw new Error(
      'Strong non-default ADMIN_PASSWORD (at least 8 chars) must be set via environment variable when NODE_ENV=production.'
    );
  }

  const adminPass = envAdminPass || 'Admin123!';
  const adminUser = await get('SELECT id, password_hash, role FROM users WHERE email = ?', [adminEmail]);
  if (!adminUser) {
    const adminHash = await bcrypt.hash(adminPass, 10);
    await run(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      ['FreshMart Admin', adminEmail, adminHash, 'admin']
    );
  } else if (envAdminPass) {
    const matchesExisting = await bcrypt.compare(envAdminPass, adminUser.password_hash);
    if (!matchesExisting || adminUser.role !== 'admin') {
      const updatedHash = await bcrypt.hash(envAdminPass, 10);
      await run('UPDATE users SET password_hash = ?, role = ? WHERE id = ?', [
        updatedHash,
        'admin',
        adminUser.id
      ]);
    }
  }

  // Ensure sample verified buyer reviews exist if reviews table is empty
  const reviewCount = await get('SELECT COUNT(*) AS count FROM reviews');
  if (!reviewCount || reviewCount.count === 0) {
    const reviewerEmail = 'elena.buyer@freshmart.local';
    let reviewer = await get('SELECT id, name FROM users WHERE email = ?', [reviewerEmail]);
    if (!reviewer) {
      const reviewerHash = await bcrypt.hash('ReviewerPass123!', 10);
      const ins = await run(
        'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
        ['Elena Green', reviewerEmail, reviewerHash, 'customer']
      );
      reviewer = { id: ins.lastID, name: 'Elena Green' };
    }

    const sampleReviews = [
      { productName: 'Honeycrisp Red Apples', rating: 5, comment: 'Super crisp and sweet right out of the box!' },
      { productName: 'Farm Fresh Whole Milk', rating: 5, comment: 'Rich, creamy taste and always delivered chilled.' },
      { productName: 'Royal Aged Basmati Rice', rating: 5, comment: 'Long fragrant grains that cook up fluffy every time.' },
      { productName: 'Fresh Pressed Orange Juice', rating: 5, comment: 'Tastes just like freshly squeezed oranges at home.' }
    ];

    for (const rev of sampleReviews) {
      const prod = await get('SELECT id FROM products WHERE name = ?', [rev.productName]);
      if (prod) {
        await run(
          'INSERT OR IGNORE INTO reviews (product_id, user_id, user_name, rating, comment) VALUES (?, ?, ?, ?, ?)',
          [prod.id, reviewer.id, reviewer.name, rev.rating, rev.comment]
        );
      }
    }
  }
}

function closeConn(conn) {
  return new Promise((resolve, reject) => {
    conn.close((err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

async function closeDatabase() {
  await Promise.all([closeConn(db), closeConn(txDb)]);
}

module.exports = {
  db,
  DB_PATH,
  run,
  get,
  all,
  withTransaction,
  initDatabase,
  closeDatabase
};
