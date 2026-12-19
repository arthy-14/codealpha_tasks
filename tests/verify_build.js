/**
 * FreshMart Production Build & Asset Verification Script
 * Verifies syntax, static HTML/CSS/JS integrity, zero frontend secret leaks,
 * local product photography availability, and SQLite schema/data readiness.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

function checkJsSyntax() {
  const targets = [
    'server.js',
    'db.js',
    'search.js',
    'catalog_seed.js',
    path.join('tests', 'run_tests.js'),
    path.join('tests', 'verify_build.js'),
    ...fs.readdirSync(path.join(PUBLIC_DIR, 'js')).map((f) => path.join('public', 'js', f))
  ];
  for (const rel of targets) {
    execSync(`node --check "${path.join(ROOT, rel)}"`, { stdio: 'pipe' });
  }
  return targets.length;
}

function checkFrontendAssetsAndLinks() {
  const requiredHtml = [
    'index.html',
    'product.html',
    'cart.html',
    'checkout.html',
    'orders.html',
    'wishlist.html',
    'profile.html',
    'auth.html',
    'admin-login.html',
    'admin.html'
  ];

  const missingRefs = [];
  const forbiddenPatterns = [/Admin123!/, /freshmart-dev-secret-key/, /password_hash/];

  for (const page of requiredHtml) {
    const filePath = path.join(PUBLIC_DIR, page);
    assert(fs.existsSync(filePath), `Missing frontend page: ${page}`);
    const html = fs.readFileSync(filePath, 'utf8');

    const refRegex = /(?:src|href)=["'](\/(?:css|js|images)\/[^"'?#]+)["']/g;
    let match;
    while ((match = refRegex.exec(html)) !== null) {
      const targetPath = path.join(PUBLIC_DIR, match[1]);
      if (!fs.existsSync(targetPath)) {
        missingRefs.push(`${page} -> ${match[1]}`);
      }
    }

    for (const pat of forbiddenPatterns) {
      assert(!pat.test(html), `Forbidden secret pattern ${pat} found in ${page}`);
    }
  }

  for (const jsName of fs.readdirSync(path.join(PUBLIC_DIR, 'js'))) {
    const content = fs.readFileSync(path.join(PUBLIC_DIR, 'js', jsName), 'utf8');
    for (const pat of forbiddenPatterns) {
      assert(!pat.test(content), `Forbidden secret pattern ${pat} found in public/js/${jsName}`);
    }
  }

  assert.strictEqual(missingRefs.length, 0, `Broken static asset links: ${missingRefs.join(', ')}`);
  return requiredHtml.length;
}

async function checkDatabaseIntegrity() {
  const dbFile = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(ROOT, 'freshmart.db');
  if (!fs.existsSync(dbFile)) {
    return { status: 'skipped (will initialize on first boot)' };
  }

  const { get, closeDatabase } = require('../db');
  try {
    const products = await get('SELECT COUNT(*) AS count FROM products WHERE active = 1');
    const users = await get('SELECT COUNT(*) AS count FROM users');
    const orders = await get('SELECT COUNT(*) AS count FROM orders');
    const missingImages = await get(
      `SELECT COUNT(*) AS count FROM products
       WHERE active = 1 AND image IS NOT NULL AND image != '' AND image NOT LIKE '/images/products/%'`
    );
    assert(products.count >= 220, `Expected >= 220 active products, found ${products.count}`);
    assert.strictEqual(missingImages.count, 0, 'Found non-local product image path');

    const imgRows = await new Promise((resolve, reject) => {
      const { db } = require('../db');
      db.all("SELECT image FROM products WHERE active = 1 AND image LIKE '/images/products/%'", (err, rows) =>
        err ? reject(err) : resolve(rows)
      );
    });
    for (const row of imgRows) {
      const fullImg = path.join(PUBLIC_DIR, row.image);
      assert(fs.existsSync(fullImg) && fs.statSync(fullImg).size > 0, `Missing product image: ${row.image}`);
    }

    return {
      status: 'verified',
      products: products.count,
      users: users.count,
      orders: orders.count,
      localImagesVerified: imgRows.length
    };
  } finally {
    await closeDatabase();
  }
}

(async () => {
  const jsCount = checkJsSyntax();
  const htmlCount = checkFrontendAssetsAndLinks();
  const dbSummary = await checkDatabaseIntegrity();
  console.log('FreshMart Production Build Check Passed:', JSON.stringify({ jsCount, htmlCount, db: dbSummary }));
})().catch((err) => {
  console.error('FreshMart build verification failed:', err);
  process.exit(1);
});
