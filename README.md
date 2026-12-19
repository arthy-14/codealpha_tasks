# FreshMart — Full-Stack Online Supermarket

FreshMart is a responsive, full-stack grocery and supermarket web application built with **HTML, CSS, JavaScript**, **Node.js + Express.js**, and **SQLite**. It features **230+ supermarket products** across 7 aisles, dynamic multi-word and typo-tolerant SQLite search, INR (`₹`) pricing, customer profiles, wishlist, coupons, Cash on Delivery checkout, live 4-step order tracking, product reviews & ratings, and a full role-protected Admin Dashboard.

---

## Key Features

### Supermarket Catalogue & Real Product Photography
- **233 active products** across 7 categories:
  - **Fruits** (32 products)
  - **Vegetables** (44 products)
  - **Snacks** (42 products)
  - **Rice, Dals and Staples** (36 products)
  - **Household Essentials** (31 products)
  - **Dairy and Bakery** (26 products)
  - **Beverages** (22 products)
- Genuine photographic product images stored locally under `public/images/products/` with a clean **"Photo Unavailable"** fallback placeholder whenever a verified photograph is absent.

### Smart Universal Search & Filtering
- Dynamically queries the complete SQLite `products` table (including newly added admin products immediately).
- Supports case-insensitive partial matching, multi-word searches, singular/plural forms, spelling variations (`yoghurt`/`yogurt`, `veggies`, `daal`, `atta`, `namkeen`, `chai`), bounded typo tolerance, and relevance scoring.
- Searches across product names, descriptions, categories, brands, origins, and pack units.
- Live autocomplete suggestions (`GET /api/products/suggestions`), price range filters, minimum rating filters, in-stock toggle, sorting, **Load More** pagination, and clear no-results handling.

### Customer Experience
- **Authentication & Security**: Registration & login with `bcryptjs` password hashing and JWT tokens (`7d` expiry).
- **User Profiles** (`/profile.html`): Manage name, phone, default delivery address, city, PIN code, and update password.
- **Shopping Cart & Wishlist**: Persisted in SQLite for signed-in users and `localStorage` for guests, syncing automatically upon login.
- **Coupons & Checkout**: Validate and apply promo codes (`FRESH10`, `SAVE50`, `WELCOME15`), free delivery over ₹499 (₹40 standard fee below ₹499), Cash on Delivery / Card / UPI selection, and duplicate-order prevention via idempotency keys.
- **Order Tracking & History** (`/orders.html`): 4-step visual tracking timeline (`Confirmed` → `Packed` → `Out for Delivery` → `Delivered`) and live lookup by Order ID or Tracking Number (`FM-1001`).
- **Product Reviews & Ratings** (`/product.html`): Star distribution chart, interactive 1–5 star review submission, and dynamic rating recalculation.

### Admin Dashboard (`/admin.html`)
- Protected by JWT + `requireAdmin` middleware.
- **Analytics & Overview**: Revenue, order count, average order value, low-stock & out-of-stock alerts, category inventory breakdown.
- **Products & Stock Management**: Search/filter inventory, add products (with duplicate name prevention), update price/stock inline, delete products.
- **Orders & Tracking**: Inspect all customer orders and update tracking status.
- **Customers**: Directory with order counts and total spend (no passwords exposed).
- **Coupons & Reviews**: Create/toggle/delete promo coupons and moderate customer reviews.

---

## Project Structure

```text
FreshMart/
├── server.js               # Express app, auth middleware & REST API routes
├── db.js                   # SQLite connection, schema & idempotent migrations
├── catalog_seed.js         # 231+ supermarket product definitions
├── search.js               # Dynamic search tokenizer, synonyms, typo tolerance & scorer
├── package.json            # Dependencies, build & test scripts
├── render.yaml             # Render Blueprint with persistent /data SQLite disk
├── Dockerfile              # Production container image with /data volume & healthcheck
├── .env.example            # Environment variable template (NODE_ENV, PORT, DB_PATH, JWT_SECRET)
├── .gitignore              # Excludes node_modules, .env, local *.db files
├── tests/                  # Automated build verification & end-to-end API/DB test suite
└── public/
    ├── index.html          # Home page (hero, 7 categories, offers, smart catalog)
    ├── product.html        # Product details, wishlist & customer reviews
    ├── cart.html           # Shopping cart & promo coupon application
    ├── checkout.html       # Profile-prefilled checkout & order confirmation
    ├── orders.html         # Order history & 4-step live order tracking
    ├── wishlist.html       # Saved wishlist page
    ├── profile.html        # User profile & password management
    ├── auth.html           # Login & Registration
    ├── admin.html          # Role-protected Admin Dashboard
    ├── css/styles.css      # Responsive green-and-white supermarket stylesheet
    ├── js/                 # Vanilla JS controllers per page
    └── images/             # Real product & banner photographs
```

---

## Installation & Database Setup

1. **Clone the repository and enter the folder**:
   ```bash
   cd FreshMart
   ```
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Configure environment variables** *(optional for local dev; defaults are provided)*:
   ```bash
   cp .env.example .env
   ```
4. **Start the server** *(automatically creates/migrates `freshmart.db` and seeds products, coupons, and default admin on first run)*:
   ```bash
   npm start
   ```
5. **Open in browser**:
   Visit `http://localhost:3000`.

---

## Testing & Production Verification

1. **Verify production build, static assets, and database integrity**:
   ```bash
   npm run build
   ```
2. **Start the server** (`npm start`) and check `GET /api/health`.
3. **Run the automated API, security, database, and Admin test suite**:
   ```bash
   npm test
   ```

---

## Deploying with Persistent SQLite Storage

FreshMart reads `DB_PATH` (defaulting to `./freshmart.db`) and bootstraps the bundled `freshmart.db` onto the persistent path on first boot if the volume is initially empty:

- **Render** (`render.yaml` included): Push to GitHub, create a Blueprint on Render, set secret `ADMIN_PASSWORD`, and Render attaches a persistent disk mounted at `/data` (`DB_PATH=/data/freshmart.db`) with `/api/health` health checks.
- **Railway / Docker** (`Dockerfile` included): Connect the repository or Railway plugin, attach a persistent volume at `/data`, set `NODE_ENV=production`, `DB_PATH=/data/freshmart.db`, `JWT_SECRET`, and `ADMIN_PASSWORD`.
