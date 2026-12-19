/**
 * FreshMart Shared API, Auth, Cart, Wishlist, Smart Search, Footer & UI Helper
 */

const TOKEN_KEY = 'freshmart_token';
const USER_KEY = 'freshmart_user';
const GUEST_CART_KEY = 'freshmart_guest_cart';
const GUEST_WISHLIST_KEY = 'freshmart_guest_wishlist';
const APPLIED_COUPON_KEY = 'freshmart_applied_coupon';

const PRODUCT_PROMO_META = {
  'Honeycrisp Red Apples': { discountPercent: 15, bestSeller: true },
  'Sweet Garden Strawberries': { discountPercent: 20 },
  'Vine-Ripened Tomatoes': { discountPercent: 15 },
  'Farm Fresh Whole Milk': { bestSeller: true },
  'Royal Aged Basmati Rice': { discountPercent: 15, bestSeller: true },
  'Fresh Pressed Orange Juice': { discountPercent: 10 },
  'Roasted Salted Almonds': { bestSeller: true },
  'Plant-Based Dish Soap': { discountPercent: 15 }
};

const POLICY_MODAL_CONTENT = {
  about: {
    title: 'About FreshMart',
    body: 'FreshMart connects neighborhood kitchens with trusted local farms, dairies, bakeries, and pantry makers. Every order is hand-inspected for peak freshness and delivered in temperature-controlled packaging.'
  },
  support: {
    title: 'Customer Support',
    body: 'Need help with an order, item substitution, or refund? Reach our FreshMart Care Team 7 days a week from 7:00 AM to 10:00 PM at support@freshmart.com or +91 1800-555-0194.'
  },
  delivery: {
    title: 'Delivery Information',
    body: 'Orders placed before 6:00 PM qualify for same-day doorstep delivery. Orders of ₹499.00 or more enjoy FREE delivery; orders under ₹499.00 have a flat ₹40.00 delivery fee.'
  },
  privacy: {
    title: 'Privacy Policy',
    body: 'FreshMart respects your privacy. Your account details, delivery addresses, and order history are stored securely and used solely to fulfill your grocery orders and improve your shopping experience.'
  }
};

const FreshMart = {
  wishlistIds: new Set(),

  // --- Auth Helpers ---
  getToken() {
    return localStorage.getItem(TOKEN_KEY);
  },

  getUser() {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  isLoggedIn() {
    return Boolean(this.getToken() && this.getUser());
  },

  isAdmin() {
    const user = this.getUser();
    return Boolean(this.isLoggedIn() && user && user.role === 'admin');
  },

  setSession(token, user) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    this.updateNavbar();
  },

  clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    this.updateNavbar();
  },

  // --- Guest Cart & Wishlist Storage ---
  getGuestCart() {
    try {
      const raw = localStorage.getItem(GUEST_CART_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  saveGuestCart(items) {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(items));
  },

  clearGuestCart() {
    localStorage.removeItem(GUEST_CART_KEY);
  },

  getGuestWishlist() {
    try {
      const raw = localStorage.getItem(GUEST_WISHLIST_KEY);
      return raw ? JSON.parse(raw).map(Number) : [];
    } catch {
      return [];
    }
  },

  saveGuestWishlist(ids) {
    localStorage.setItem(GUEST_WISHLIST_KEY, JSON.stringify([...new Set(ids.map(Number))]));
  },

  clearGuestWishlist() {
    localStorage.removeItem(GUEST_WISHLIST_KEY);
  },

  // --- Coupon State ---
  getAppliedCouponCode() {
    return sessionStorage.getItem(APPLIED_COUPON_KEY) || '';
  },

  setAppliedCouponCode(code) {
    if (code) {
      sessionStorage.setItem(APPLIED_COUPON_KEY, code.trim().toUpperCase());
    } else {
      sessionStorage.removeItem(APPLIED_COUPON_KEY);
    }
  },

  // --- HTTP Fetch Wrapper ---
  async request(url, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };

    const token = this.getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      ...options,
      headers
    });

    const data = await response.json().catch(() => ({}));

    if (response.status === 401 && token) {
      this.clearSession();
    }

    if (!response.ok) {
      throw new Error(data.error || `Request failed (${response.status})`);
    }

    return data;
  },

  // --- Cart Operations ---
  async getCart() {
    if (this.isLoggedIn()) {
      return this.request('/api/cart');
    }

    const guestItems = this.getGuestCart();
    if (guestItems.length === 0) {
      return {
        items: [],
        subtotal: 0,
        deliveryFee: 0,
        total: 0,
        freeDeliveryThreshold: 499,
        standardDeliveryFee: 40,
        itemCount: 0
      };
    }

    return this.request('/api/cart/preview', {
      method: 'POST',
      body: JSON.stringify({ items: guestItems })
    });
  },

  async addToCart(productId, quantity = 1) {
    const qty = Math.max(1, Number(quantity) || 1);

    if (this.isLoggedIn()) {
      const cart = await this.request('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify({ productId, quantity: qty })
      });
      this.updateCartBadge(cart.itemCount);
      return cart;
    }

    const guestItems = this.getGuestCart();
    const existing = guestItems.find((item) => item.productId === Number(productId));
    if (existing) {
      existing.quantity += qty;
    } else {
      guestItems.push({ productId: Number(productId), quantity: qty });
    }
    this.saveGuestCart(guestItems);
    const cart = await this.getCart();
    this.updateCartBadge(cart.itemCount);
    return cart;
  },

  async updateCartQuantity(productId, quantity) {
    const qty = Number(quantity);

    if (this.isLoggedIn()) {
      const cart = await this.request(`/api/cart/items/${productId}`, {
        method: 'PUT',
        body: JSON.stringify({ quantity: qty })
      });
      this.updateCartBadge(cart.itemCount);
      return cart;
    }

    let guestItems = this.getGuestCart();
    if (qty <= 0) {
      guestItems = guestItems.filter((item) => item.productId !== Number(productId));
    } else {
      const target = guestItems.find((item) => item.productId === Number(productId));
      if (target) {
        target.quantity = qty;
      }
    }
    this.saveGuestCart(guestItems);
    const cart = await this.getCart();
    this.updateCartBadge(cart.itemCount);
    return cart;
  },

  async removeFromCart(productId) {
    if (this.isLoggedIn()) {
      const cart = await this.request(`/api/cart/items/${productId}`, {
        method: 'DELETE'
      });
      this.updateCartBadge(cart.itemCount);
      return cart;
    }

    const guestItems = this.getGuestCart().filter((item) => item.productId !== Number(productId));
    this.saveGuestCart(guestItems);
    const cart = await this.getCart();
    this.updateCartBadge(cart.itemCount);
    return cart;
  },

  async syncGuestCartToAccount() {
    const guestItems = this.getGuestCart();
    if (!this.isLoggedIn() || guestItems.length === 0) return;

    await this.request('/api/cart/sync', {
      method: 'POST',
      body: JSON.stringify({ items: guestItems })
    });
    this.clearGuestCart();
    await this.refreshCartBadge();
  },

  // --- Wishlist Operations ---
  async getWishlist() {
    if (this.isLoggedIn()) {
      const items = await this.request('/api/wishlist');
      this.wishlistIds = new Set(items.map((i) => i.id));
      this.updateWishlistBadge(items.length);
      return items;
    }

    const ids = this.getGuestWishlist();
    this.wishlistIds = new Set(ids);
    if (ids.length === 0) {
      this.updateWishlistBadge(0);
      return [];
    }
    const items = await this.request('/api/wishlist/preview', {
      method: 'POST',
      body: JSON.stringify({ productIds: ids })
    });
    this.updateWishlistBadge(items.length);
    return items;
  },

  async toggleWishlist(productId) {
    const id = Number(productId);
    if (this.isLoggedIn()) {
      const res = await this.request('/api/wishlist/toggle', {
        method: 'POST',
        body: JSON.stringify({ productId: id })
      });
      this.wishlistIds = new Set(res.items.map((i) => i.id));
      this.updateWishlistBadge(res.items.length);
      return res;
    }

    const current = this.getGuestWishlist();
    let saved = false;
    let next;
    if (current.includes(id)) {
      next = current.filter((x) => x !== id);
    } else {
      next = [id, ...current];
      saved = true;
    }
    this.saveGuestWishlist(next);
    this.wishlistIds = new Set(next);
    this.updateWishlistBadge(next.length);
    return { saved, items: await this.getWishlist() };
  },

  async syncGuestWishlistToAccount() {
    const ids = this.getGuestWishlist();
    if (!this.isLoggedIn() || ids.length === 0) return;

    const items = await this.request('/api/wishlist/sync', {
      method: 'POST',
      body: JSON.stringify({ productIds: ids })
    });
    this.clearGuestWishlist();
    this.wishlistIds = new Set(items.map((i) => i.id));
    this.updateWishlistBadge(items.length);
  },

  async refreshWishlistState() {
    try {
      await this.getWishlist();
      document.querySelectorAll('.wishlist-btn').forEach((btn) => {
        const id = Number(btn.dataset.productId);
        const saved = this.wishlistIds.has(id);
        btn.classList.toggle('saved', saved);
        btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
      });
    } catch {
      this.updateWishlistBadge(0);
    }
  },

  // --- UI Helpers ---
  formatPrice(amount) {
    return `₹${Number(amount || 0).toFixed(2)}`;
  },

  getPromoMeta(product) {
    return PRODUCT_PROMO_META[product.name] || {};
  },

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text == null ? '' : String(text);
    return div.innerHTML;
  },

  renderUnavailablePlaceholder(altText = 'Photo Unavailable') {
    return `
      <div class="img-unavailable-box" role="img" aria-label="${this.escapeHtml(altText)}">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/>
          <line x1="2" x2="22" y1="2" y2="22"/>
        </svg>
        <span>Photo Unavailable</span>
      </div>
    `;
  },

  handleImgError(imgEl) {
    const container = imgEl.parentElement;
    if (!container) return;
    container.innerHTML = this.renderUnavailablePlaceholder(imgEl.alt || 'Photo Unavailable');
  },

  showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.remove();
    }, 3000);
  },

  updateCartBadge(count) {
    const badge = document.getElementById('cartBadge');
    if (badge) {
      badge.textContent = String(count || 0);
    }
  },

  updateWishlistBadge(count) {
    const badge = document.getElementById('wishlistBadge');
    if (badge) {
      badge.textContent = String(count || 0);
    }
  },

  async refreshCartBadge() {
    try {
      const cart = await this.getCart();
      this.updateCartBadge(cart.itemCount);
    } catch {
      this.updateCartBadge(0);
    }
  },

  updateNavbar() {
    const user = this.getUser();
    const authNavLink = document.getElementById('authNavLink');
    const userNavPill = document.getElementById('userNavPill');
    const ordersNavLink = document.getElementById('ordersNavLink');
    const profileNavLink = document.getElementById('profileNavLink');
    const adminNavLink = document.getElementById('adminNavLink');

    if (user && this.isLoggedIn()) {
      if (authNavLink) authNavLink.style.display = 'none';
      if (ordersNavLink) ordersNavLink.style.display = 'inline-flex';
      if (profileNavLink) profileNavLink.style.display = 'inline-flex';
      if (adminNavLink) {
        adminNavLink.style.display = user.role === 'admin' ? 'inline-flex' : 'none';
      }
      if (userNavPill) {
        userNavPill.style.display = 'inline-flex';
        userNavPill.innerHTML = `
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
          </svg>
          <span>${this.escapeHtml(user.name.split(' ')[0])} · Logout</span>
        `;
        userNavPill.onclick = () => {
          this.clearSession();
          this.showToast('Signed out of FreshMart', 'success');
          window.location.href = '/index.html';
        };
      }
    } else {
      if (authNavLink) authNavLink.style.display = 'inline-flex';
      if (ordersNavLink) ordersNavLink.style.display = 'none';
      if (profileNavLink) profileNavLink.style.display = 'none';
      if (adminNavLink) adminNavLink.style.display = 'none';
      if (userNavPill) userNavPill.style.display = 'none';
    }
  },

  renderProductCard(product) {
    const outOfStock = product.stock <= 0;
    const promo = this.getPromoMeta(product);
    const discountHtml = promo.discountPercent
      ? `<span class="discount-badge">${promo.discountPercent}% OFF</span>`
      : '';
    const compareAtPrice = promo.discountPercent
      ? (product.price / (1 - promo.discountPercent / 100)).toFixed(2)
      : null;
    const isSaved = this.wishlistIds.has(product.id);
    const hasImage = Boolean(product.image && product.image.trim());

    const mediaHtml = hasImage
      ? `<img src="${this.escapeHtml(product.image)}" alt="${this.escapeHtml(product.name)}" loading="lazy" onerror="FreshMart.handleImgError(this)" />`
      : this.renderUnavailablePlaceholder(product.name);

    return `
      <article class="product-card">
        <div class="product-image-wrap">
          <a href="/product.html?id=${product.id}" style="display: block; width: 100%; height: 100%;">
            ${mediaHtml}
          </a>
          <div class="product-badges-top">
            <span class="product-category-tag">${this.escapeHtml(product.category)}</span>
            ${discountHtml}
          </div>
          <button
            type="button"
            class="wishlist-btn ${isSaved ? 'saved' : ''}"
            data-product-id="${product.id}"
            data-product-name="${this.escapeHtml(product.name)}"
            aria-label="Save ${this.escapeHtml(product.name)} to wishlist"
            aria-pressed="${isSaved ? 'true' : 'false'}"
            title="Save to Wishlist"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>
            </svg>
          </button>
        </div>
        <div class="product-body">
          <a href="/product.html?id=${product.id}" class="product-title">${this.escapeHtml(product.name)}</a>
          <div class="product-meta">
            <span>${this.escapeHtml(product.unit)}</span>
            <span class="rating">★ ${Number(product.rating).toFixed(1)}</span>
          </div>
          <div class="product-origin">${this.escapeHtml(product.brand || product.origin)}</div>
          <div class="product-footer">
            <div class="price-block">
              <div class="price-row">
                <span class="product-price">${this.formatPrice(product.price)}</span>
                ${compareAtPrice ? `<span class="product-old-price">₹${compareAtPrice}</span>` : ''}
              </div>
              <div class="product-unit">${outOfStock ? 'Out of stock' : `${product.stock} in stock`}</div>
            </div>
            <button
              type="button"
              class="btn btn-primary btn-sm add-to-cart-btn"
              data-product-id="${product.id}"
              data-product-name="${this.escapeHtml(product.name)}"
              ${outOfStock ? 'disabled' : ''}
            >
              ${outOfStock ? 'Sold Out' : 'Add to Cart'}
            </button>
          </div>
        </div>
      </article>
    `;
  },

  bindAddToCartButtons(root = document, { onWishlistChange } = {}) {
    root.querySelectorAll('.add-to-cart-btn').forEach((btn) => {
      if (btn.dataset.boundCart) return;
      btn.dataset.boundCart = '1';
      btn.addEventListener('click', async () => {
        const productId = Number(btn.dataset.productId);
        const productName = btn.dataset.productName;
        btn.disabled = true;
        const originalText = btn.textContent;
        btn.textContent = 'Adding...';

        try {
          await this.addToCart(productId, 1);
          this.showToast(`Added "${productName}" to your cart`);
          btn.textContent = 'Added';
          setTimeout(() => {
            btn.textContent = originalText;
            btn.disabled = false;
          }, 800);
        } catch (err) {
          this.showToast(err.message || 'Could not add item', 'error');
          btn.textContent = originalText;
          btn.disabled = false;
        }
      });
    });

    root.querySelectorAll('.wishlist-btn').forEach((btn) => {
      if (btn.dataset.boundWish) return;
      btn.dataset.boundWish = '1';
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const productId = Number(btn.dataset.productId);
        const productName = btn.dataset.productName;

        try {
          const res = await this.toggleWishlist(productId);
          document.querySelectorAll(`.wishlist-btn[data-product-id="${productId}"]`).forEach((b) => {
            b.classList.toggle('saved', res.saved);
            b.setAttribute('aria-pressed', res.saved ? 'true' : 'false');
            const svg = b.querySelector('svg');
            if (svg) svg.setAttribute('fill', res.saved ? 'currentColor' : 'none');
          });
          this.showToast(
            res.saved ? `Saved "${productName}" to Wishlist` : `Removed "${productName}" from Wishlist`
          );
          if (typeof onWishlistChange === 'function') {
            await onWishlistChange(res);
          }
        } catch (err) {
          this.showToast(err.message || 'Could not update wishlist', 'error');
        }
      });
    });
  },

  initSmartSearchAutocomplete() {
    const searchForm = document.getElementById('searchForm');
    const searchInput = document.getElementById('searchInput');
    if (!searchForm || !searchInput) return;

    let wrap = searchForm.closest('.search-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'search-wrap';
      searchForm.parentNode.insertBefore(wrap, searchForm);
      wrap.appendChild(searchForm);
    }

    let dropdown = document.getElementById('searchSuggestions');
    if (!dropdown) {
      dropdown = document.createElement('div');
      dropdown.id = 'searchSuggestions';
      dropdown.className = 'search-suggestions';
      wrap.appendChild(dropdown);
    }

    let debounceTimer = null;
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim();
      clearTimeout(debounceTimer);
      if (q.length < 2) {
        dropdown.classList.remove('open');
        dropdown.innerHTML = '';
        return;
      }

      debounceTimer = setTimeout(async () => {
        try {
          const data = await this.request(
            `/api/products/suggestions?q=${encodeURIComponent(q)}&limit=6`
          );
          const matches = data.products || [];

          if (matches.length === 0) {
            dropdown.innerHTML = `
              <div class="suggestion-item" style="color: var(--text-muted); font-size: 0.88rem;">
                No matching products in FreshMart catalogue for "${this.escapeHtml(q)}"
              </div>
            `;
            dropdown.classList.add('open');
            return;
          }

          const categoryChips = (data.categories || [])
            .map(
              (cat) => `
              <a href="/index.html?category=${encodeURIComponent(cat)}#catalog" class="suggestion-item" style="background: var(--bg-cream); font-size: 0.84rem;">
                <span style="color: var(--green-primary); font-weight: 700;">Browse Category:</span>
                <strong>${this.escapeHtml(cat)}</strong>
              </a>
            `
            )
            .join('');

          const productRows = matches
            .map((p) => {
              const thumb = p.image
                ? `<img src="${this.escapeHtml(p.image)}" alt="${this.escapeHtml(p.name)}" onerror="this.style.display='none'" />`
                : `<div style="width: 42px; height: 42px; border-radius: 6px; background: var(--bg-subtle); flex-shrink: 0;"></div>`;
              return `
                <a href="/product.html?id=${p.id}" class="suggestion-item">
                  ${thumb}
                  <div style="flex: 1; min-width: 0;">
                    <div style="font-weight: 700; font-size: 0.9rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                      ${this.escapeHtml(p.name)}
                    </div>
                    <div style="font-size: 0.78rem; color: var(--text-muted);">
                      ${this.escapeHtml(p.brand || p.category)} · ${this.escapeHtml(p.unit)}
                    </div>
                  </div>
                  <strong style="color: var(--green-primary); font-size: 0.92rem;">${this.formatPrice(p.price)}</strong>
                </a>
              `;
            })
            .join('');

          const viewAllLink =
            data.totalMatches > matches.length
              ? `<a href="/index.html?search=${encodeURIComponent(q)}#catalog" class="suggestion-item" style="justify-content: center; font-weight: 700; color: var(--green-primary); font-size: 0.85rem;">
                   View all ${data.totalMatches} matching products →
                 </a>`
              : '';

          dropdown.innerHTML = categoryChips + productRows + viewAllLink;
          dropdown.classList.add('open');
        } catch {
          dropdown.classList.remove('open');
        }
      }, 180);
    });

    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) {
        dropdown.classList.remove('open');
      }
    });

    searchForm.addEventListener('submit', () => {
      dropdown.classList.remove('open');
    });
  },

  renderFooter() {
    const footer = document.getElementById('siteFooter');
    if (!footer) return;

    footer.innerHTML = `
      <div class="container">
        <div class="footer-grid">
          <div>
            <div class="footer-brand">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#38A852" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/>
                <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>
              </svg>
              <span>FreshMart</span>
            </div>
            <p class="footer-desc">
              FreshMart is your neighborhood online supermarket with 230+ fresh fruits, farm vegetables, dals &amp; staples, dairy &amp; bakery, snacks, beverages, and household essentials.
            </p>
            <div class="social-links" aria-label="Social Media">
              <a href="#instagram" class="social-btn" aria-label="Instagram" data-info="about">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg>
              </a>
              <a href="#facebook" class="social-btn" aria-label="Facebook" data-info="about">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>
              </a>
              <a href="#x" class="social-btn" aria-label="X" data-info="about">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4l11.733 16h4.267l-11.733 -16z"/><path d="M4 20l6.768 -6.768m2.46 -2.46l6.772 -6.772"/></svg>
              </a>
              <a href="#youtube" class="social-btn" aria-label="YouTube" data-info="about">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17"/><path d="m10 15 5-3-5-3z"/></svg>
              </a>
            </div>
          </div>

          <div>
            <h3 class="footer-heading">Shop Categories</h3>
            <ul class="footer-links">
              <li><a href="/index.html?category=Fruits#catalog">Fruits</a></li>
              <li><a href="/index.html?category=Vegetables#catalog">Vegetables</a></li>
              <li><a href="/index.html?category=Dairy%20and%20Bakery#catalog">Dairy &amp; Bakery</a></li>
              <li><a href="/index.html?category=Rice%2C%20Dals%20and%20Staples#catalog">Rice, Dals &amp; Staples</a></li>
              <li><a href="/index.html?category=Snacks#catalog">Snacks</a></li>
              <li><a href="/index.html?category=Beverages#catalog">Beverages</a></li>
              <li><a href="/index.html?category=Household%20Essentials#catalog">Household Essentials</a></li>
            </ul>
          </div>

          <div>
            <h3 class="footer-heading">Customer Care</h3>
            <ul class="footer-links">
              <li><button type="button" data-info="about">About FreshMart</button></li>
              <li><button type="button" data-info="support">Customer Support</button></li>
              <li><button type="button" data-info="delivery">Delivery Information</button></li>
              <li><button type="button" data-info="privacy">Privacy Policy</button></li>
              <li><a href="/profile.html">My Profile</a></li>
              <li><a href="/wishlist.html">Saved Wishlist</a></li>
              <li><a href="/orders.html">Track My Orders</a></li>
            </ul>
          </div>

          <div>
            <h3 class="footer-heading">Contact Information</h3>
            <ul class="footer-links">
              <li>Support: support@freshmart.com</li>
              <li>Phone: +91 1800-555-0194</li>
              <li>Hours: Daily, 7:00 AM – 10:00 PM</li>
              <li>Hub: 450 Market Green Blvd, Bengaluru</li>
            </ul>
          </div>
        </div>

        <div class="footer-bottom">
          <span>&copy; 2026 FreshMart Supermarket. All rights reserved.</span>
          <span>Free delivery over ₹499 · Cash on Delivery · Codes: FRESH10, SAVE50, WELCOME15</span>
        </div>
      </div>

      <div class="modal-backdrop" id="infoModal" role="dialog" aria-modal="true" aria-labelledby="infoModalTitle">
        <div class="modal-box">
          <div class="modal-header">
            <h3 id="infoModalTitle" style="font-size: 1.2rem; font-weight: 800;">Info</h3>
            <button type="button" class="modal-close" id="infoModalClose" aria-label="Close">×</button>
          </div>
          <p id="infoModalBody" style="color: var(--text-body); line-height: 1.7;"></p>
        </div>
      </div>
    `;

    const modal = document.getElementById('infoModal');
    const modalTitle = document.getElementById('infoModalTitle');
    const modalBody = document.getElementById('infoModalBody');
    const closeBtn = document.getElementById('infoModalClose');

    footer.querySelectorAll('[data-info]').forEach((trigger) => {
      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        const key = trigger.dataset.info;
        const info = POLICY_MODAL_CONTENT[key];
        if (!info) return;
        modalTitle.textContent = info.title;
        modalBody.textContent = info.body;
        modal.classList.add('open');
      });
    });

    closeBtn?.addEventListener('click', () => modal.classList.remove('open'));
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.remove('open');
    });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  FreshMart.updateNavbar();
  FreshMart.refreshCartBadge();
  FreshMart.refreshWishlistState();
  FreshMart.renderFooter();
  FreshMart.initSmartSearchAutocomplete();

  const searchForm = document.getElementById('searchForm');
  const searchInput = document.getElementById('searchInput');
  if (searchForm && searchInput && !window.location.pathname.endsWith('/index.html') && window.location.pathname !== '/') {
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = searchInput.value.trim();
      window.location.href = `/index.html${q ? `?search=${encodeURIComponent(q)}#catalog` : ''}`;
    });
  }
});
