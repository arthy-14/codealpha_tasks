/**
 * FreshMart Complete Admin Dashboard Controller
 * - Standalone secure Admin Login (no exposed secrets, no public admin registration)
 * - Dashboard KPIs: Total Sales, Orders, Customers, Active Products
 * - Sales Reports & Recent Orders (backed by real SQLite aggregations)
 * - Complete Order Management (Pending, Confirmed, Processing, Shipped, Delivered, Cancelled)
 * - Product Management (Add, Full Edit Modal, Delete)
 * - Inventory Management (Stock tracking, low-stock alerts, quick +/- adjustments)
 * - Customer Management, Coupon Management, Review Moderation
 */

document.addEventListener('DOMContentLoaded', async () => {
  const adminRoot = document.getElementById('adminRoot');
  const adminHeaderBar = document.getElementById('adminHeaderBar');
  const adminHeaderActions = document.getElementById('adminHeaderActions');

  function redirectToAdminLogin(reason = 'auth_required') {
    window.location.replace(`/admin-login.html?reason=${encodeURIComponent(reason)}`);
  }

  // Immediate client guard before rendering any protected dashboard UI
  if (!FreshMart.isLoggedIn()) {
    redirectToAdminLogin('auth_required');
    return;
  }
  if (!FreshMart.isAdmin()) {
    redirectToAdminLogin('forbidden');
    return;
  }

  const STATUS_OPTIONS = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];
  const LEGACY_STATUS_MAP = {
    Packed: 'Processing',
    'Out for Delivery': 'Shipped'
  };
  const CATEGORY_OPTIONS = [
    'Fruits',
    'Vegetables',
    'Dairy and Bakery',
    'Rice, Dals and Staples',
    'Snacks',
    'Beverages',
    'Household Essentials'
  ];

  let activeTab = 'overview';
  let stats = {};
  let orders = [];
  let products = [];
  let coupons = [];
  let customers = [];
  let reviews = [];

  // Filter states
  let orderSearch = '';
  let orderStatusFilter = 'All';
  let prodSearch = '';
  let prodCategoryFilter = 'All';
  let prodLimit = 30;
  let invSearch = '';
  let invStockFilter = 'all';
  let invLimit = 30;
  let custSearch = '';

  function statusSlug(status) {
    return (status || 'confirmed').toLowerCase().replace(/\s+/g, '-');
  }

  async function handleAdminLogout() {
    try {
      await FreshMart.request('/api/admin/logout', { method: 'POST' });
    } catch {
      // Proceed with local session clear regardless
    }
    FreshMart.clearSession();
    window.location.replace('/admin-login.html?logged_out=1');
  }

  async function loadAllAdminData() {
    [stats, orders, products, coupons, customers, reviews] = await Promise.all([
      FreshMart.request('/api/admin/stats'),
      FreshMart.request('/api/admin/orders'),
      FreshMart.request('/api/admin/products'),
      FreshMart.request('/api/admin/coupons'),
      FreshMart.request('/api/admin/customers'),
      FreshMart.request('/api/admin/reviews')
    ]);
  }

  function renderOrderRowsHtml() {
    const q = orderSearch.trim().toLowerCase();
    const filtered = orders.filter((o) => {
      if (orderStatusFilter !== 'All' && o.status !== orderStatusFilter) return false;
      if (q) {
        const hay = `${o.id} ${o.trackingNumber} ${o.fullName} ${o.customerEmail} ${o.phone} ${o.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      return `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 2rem;">No matching orders found.</td></tr>`;
    }

    return filtered
      .map(
        (o) => `
      <tr>
        <td>
          <strong>#${o.id}</strong><br/>
          <small style="color: var(--green-primary); font-weight: 700;">${FreshMart.escapeHtml(o.trackingNumber)}</small><br/>
          <small style="color: var(--text-muted);">${new Date(o.createdAt).toLocaleDateString()}</small>
        </td>
        <td>
          <strong>${FreshMart.escapeHtml(o.fullName)}</strong><br/>
          <small style="color: var(--text-muted);">${FreshMart.escapeHtml(o.customerEmail || '')}</small><br/>
          <small style="color: var(--text-muted);">${FreshMart.escapeHtml(o.phone)} · ${FreshMart.escapeHtml(o.address)}, ${FreshMart.escapeHtml(o.city)} ${FreshMart.escapeHtml(o.postalCode)}</small>
        </td>
        <td>
          ${o.items.map((i) => `${i.quantity}× ${FreshMart.escapeHtml(i.name)} <small style="color: var(--text-muted);">(${FreshMart.formatPrice(i.price)})</small>`).join('<br/>')}
        </td>
        <td>
          <strong>${FreshMart.escapeHtml(o.paymentMethod)}</strong>
          ${o.couponCode ? `<br/><small style="color: var(--green-primary);">Coupon: ${FreshMart.escapeHtml(o.couponCode)} (-${FreshMart.formatPrice(o.discountAmount)})</small>` : ''}
        </td>
        <td><strong>${FreshMart.formatPrice(o.total)}</strong></td>
        <td>
          <div style="display: flex; flex-direction: column; gap: 0.4rem;">
            <span class="status-pill ${statusSlug(o.status)}">${FreshMart.escapeHtml(o.status)}</span>
            <select class="filter-select order-status-select" data-order-id="${o.id}" aria-label="Update status for order ${o.id}">
              ${STATUS_OPTIONS.map((st) => {
                const normalizedStatus = LEGACY_STATUS_MAP[o.status] || o.status;
                return `<option value="${st}" ${normalizedStatus === st ? 'selected' : ''}>${st}</option>`;
              }).join('')}
            </select>
          </div>
        </td>
      </tr>
    `
      )
      .join('');
  }

  function getFilteredProducts() {
    const qLower = prodSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (prodCategoryFilter !== 'All' && p.category !== prodCategoryFilter) return false;
      if (qLower) {
        const hay = `${p.name} ${p.brand} ${p.category} ${p.description}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }

  function renderProductRowsHtml() {
    const filtered = getFilteredProducts();
    const shown = filtered.slice(0, prodLimit);

    const countEl = document.getElementById('adminProdCountLabel');
    if (countEl) countEl.textContent = `Product Catalog (${filtered.length} matching / ${products.length} total)`;

    const moreWrap = document.getElementById('adminProdMoreWrap');
    if (moreWrap) {
      moreWrap.innerHTML =
        filtered.length > shown.length
          ? `<button type="button" class="btn btn-outline" id="adminLoadMoreProds">Show More (${filtered.length - shown.length} remaining)</button>`
          : '';
      document.getElementById('adminLoadMoreProds')?.addEventListener('click', () => {
        prodLimit += 50;
        updateProductsTableDOM();
      });
    }

    if (shown.length === 0) {
      return `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 2rem;">No products match your filter.</td></tr>`;
    }

    return shown
      .map(
        (p) => `
      <tr>
        <td>
          <div style="display: flex; align-items: center; gap: 0.65rem;">
            ${
              p.image
                ? `<img src="${FreshMart.escapeHtml(p.image)}" alt="${FreshMart.escapeHtml(p.name)}" style="width: 42px; height: 42px; object-fit: cover; border-radius: 6px;" onerror="this.style.display='none'" />`
                : `<div style="width: 42px; height: 42px; border-radius: 6px; background: var(--bg-subtle);"></div>`
            }
            <div>
              <strong>${FreshMart.escapeHtml(p.name)}</strong><br/>
              <small style="color: var(--text-muted);">${FreshMart.escapeHtml(p.brand || '')} · ${FreshMart.escapeHtml(p.unit)}</small>
            </div>
          </div>
        </td>
        <td>${FreshMart.escapeHtml(p.category)}</td>
        <td><strong>${FreshMart.formatPrice(p.price)}</strong></td>
        <td>
          <span class="stock-pill ${p.stock <= 0 ? 'out' : p.stock <= 10 ? 'low' : 'ok'}">
            ${p.stock <= 0 ? 'Out of Stock' : `${p.stock} units`}
          </span>
        </td>
        <td><span class="status-pill">${p.active ? 'Active' : 'Hidden'}</span></td>
        <td>
          <div style="display: flex; gap: 0.4rem;">
            <button type="button" class="btn btn-outline btn-sm edit-prod-btn" data-id="${p.id}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm delete-prod-btn" data-id="${p.id}" data-name="${FreshMart.escapeHtml(p.name)}">Delete</button>
          </div>
        </td>
      </tr>
    `
      )
      .join('');
  }

  function updateProductsTableDOM() {
    const tbody = document.getElementById('adminProdTableBody');
    if (!tbody) return;
    tbody.innerHTML = renderProductRowsHtml();
    bindProductRowActions(tbody);
  }

  function getFilteredInventory() {
    const qLower = invSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (invStockFilter === 'low' && !(p.stock > 0 && p.stock <= 10)) return false;
      if (invStockFilter === 'out' && p.stock > 0) return false;
      if (invStockFilter === 'ok' && p.stock <= 10) return false;
      if (qLower) {
        const hay = `${p.name} ${p.brand} ${p.category}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }

  function renderInventoryRowsHtml() {
    const filtered = getFilteredInventory();
    const shown = filtered.slice(0, invLimit);

    const countEl = document.getElementById('adminInvCountLabel');
    if (countEl) countEl.textContent = `Inventory Stock Tracker (${filtered.length} matching)`;

    const moreWrap = document.getElementById('adminInvMoreWrap');
    if (moreWrap) {
      moreWrap.innerHTML =
        filtered.length > shown.length
          ? `<button type="button" class="btn btn-outline" id="adminLoadMoreInv">Show More (${filtered.length - shown.length} remaining)</button>`
          : '';
      document.getElementById('adminLoadMoreInv')?.addEventListener('click', () => {
        invLimit += 50;
        updateInventoryTableDOM();
      });
    }

    if (shown.length === 0) {
      return `<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 2rem;">No inventory items match your filter.</td></tr>`;
    }

    return shown
      .map(
        (p) => `
      <tr>
        <td>
          <strong>${FreshMart.escapeHtml(p.name)}</strong><br/>
          <small style="color: var(--text-muted);">${FreshMart.escapeHtml(p.category)} · ${FreshMart.escapeHtml(p.unit)}</small>
        </td>
        <td>
          <span class="stock-pill ${p.stock <= 0 ? 'out' : p.stock <= 10 ? 'low' : 'ok'}">
            ${p.stock <= 0 ? 'Out of Stock' : p.stock <= 10 ? `Low (${p.stock})` : `In Stock (${p.stock})`}
          </span>
        </td>
        <td>
          <input type="number" step="0.01" min="0.1" class="form-control inv-price-input" data-id="${p.id}" value="${p.price}" style="width: 96px; padding: 0.38rem 0.55rem;" />
        </td>
        <td>
          <div class="admin-quick-qty">
            <button type="button" class="btn btn-outline admin-btn-xs inv-step-btn" data-id="${p.id}" data-delta="-1">-1</button>
            <input type="number" min="0" class="form-control inv-stock-input" data-id="${p.id}" value="${p.stock}" style="width: 82px; padding: 0.38rem 0.55rem;" />
            <button type="button" class="btn btn-outline admin-btn-xs inv-step-btn" data-id="${p.id}" data-delta="10">+10</button>
          </div>
        </td>
        <td>
          <button type="button" class="btn btn-primary btn-sm inv-save-btn" data-id="${p.id}">Update Stock</button>
        </td>
      </tr>
    `
      )
      .join('');
  }

  function updateInventoryTableDOM() {
    const tbody = document.getElementById('adminInvTableBody');
    if (!tbody) return;
    tbody.innerHTML = renderInventoryRowsHtml();
    bindInventoryRowActions(tbody);
  }

  function renderCustomerRowsHtml() {
    const q = custSearch.trim().toLowerCase();
    const filtered = customers.filter((c) => {
      if (!q) return true;
      return `${c.name} ${c.email} ${c.city || ''} ${c.phone || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      return `<tr><td colspan="7" style="text-align: center; color: var(--text-muted); padding: 2rem;">No matching customers found.</td></tr>`;
    }

    return filtered
      .map(
        (c) => `
      <tr>
        <td>#${c.id}</td>
        <td><strong>${FreshMart.escapeHtml(c.name)}</strong></td>
        <td>
          ${FreshMart.escapeHtml(c.email)}
          ${c.phone ? `<br/><small style="color: var(--text-muted);">${FreshMart.escapeHtml(c.phone)}</small>` : ''}
        </td>
        <td><span class="status-pill">${FreshMart.escapeHtml(c.role)}</span></td>
        <td>${FreshMart.escapeHtml(c.city ? `${c.city}${c.postalCode ? ` (${c.postalCode})` : ''}` : '—')}</td>
        <td>${c.orderCount}</td>
        <td><strong>${FreshMart.formatPrice(c.totalSpent)}</strong></td>
      </tr>
    `
      )
      .join('');
  }

  function openEditProductModal(product) {
    const existingModal = document.getElementById('adminEditProductModal');
    existingModal?.remove();

    const modal = document.createElement('div');
    modal.id = 'adminEditProductModal';
    modal.className = 'modal-backdrop open';
    modal.innerHTML = `
      <div class="modal-box admin-modal-box">
        <div class="modal-header">
          <h3 style="font-size: 1.2rem; font-weight: 800;">Edit Product #${product.id}</h3>
          <button type="button" class="modal-close" id="closeEditProdModal" aria-label="Close">×</button>
        </div>
        <form id="editProductModalForm">
          <div class="form-grid-2">
            <div class="form-group">
              <label for="editProdName">Product Name</label>
              <input type="text" id="editProdName" class="form-control" value="${FreshMart.escapeHtml(product.name)}" required />
            </div>
            <div class="form-group">
              <label for="editProdBrand">Brand</label>
              <input type="text" id="editProdBrand" class="form-control" value="${FreshMart.escapeHtml(product.brand || '')}" required />
            </div>
          </div>
          <div class="form-grid-2">
            <div class="form-group">
              <label for="editProdCategory">Category</label>
              <select id="editProdCategory" class="form-control">
                ${CATEGORY_OPTIONS.map(
                  (c) => `<option value="${c}" ${product.category === c ? 'selected' : ''}>${c}</option>`
                ).join('')}
              </select>
            </div>
            <div class="form-group">
              <label for="editProdPrice">Price (₹)</label>
              <input type="number" step="0.01" min="0.1" id="editProdPrice" class="form-control" value="${product.price}" required />
            </div>
          </div>
          <div class="form-grid-2">
            <div class="form-group">
              <label for="editProdUnit">Unit</label>
              <input type="text" id="editProdUnit" class="form-control" value="${FreshMart.escapeHtml(product.unit)}" required />
            </div>
            <div class="form-group">
              <label for="editProdStock">Stock Quantity</label>
              <input type="number" min="0" id="editProdStock" class="form-control" value="${product.stock}" required />
            </div>
          </div>
          <div class="form-grid-2">
            <div class="form-group">
              <label for="editProdOrigin">Origin</label>
              <input type="text" id="editProdOrigin" class="form-control" value="${FreshMart.escapeHtml(product.origin)}" required />
            </div>
            <div class="form-group">
              <label for="editProdActive">Visibility</label>
              <select id="editProdActive" class="form-control">
                <option value="1" ${product.active ? 'selected' : ''}>Active (Visible in Store)</option>
                <option value="0" ${!product.active ? 'selected' : ''}>Hidden</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label for="editProdImage">Image Path</label>
            <input type="text" id="editProdImage" class="form-control" value="${FreshMart.escapeHtml(product.image || '')}" />
          </div>
          <div class="form-group">
            <label for="editProdDesc">Description</label>
            <textarea id="editProdDesc" class="form-control" rows="3" required>${FreshMart.escapeHtml(product.description)}</textarea>
          </div>
          <div style="display: flex; justify-content: flex-end; gap: 0.65rem;">
            <button type="button" class="btn btn-outline" id="cancelEditProdBtn">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Changes</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(modal);
    const close = () => modal.remove();
    document.getElementById('closeEditProdModal')?.addEventListener('click', close);
    document.getElementById('cancelEditProdBtn')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });

    document.getElementById('editProductModalForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await FreshMart.request(`/api/admin/products/${product.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: document.getElementById('editProdName').value.trim(),
            brand: document.getElementById('editProdBrand').value.trim(),
            category: document.getElementById('editProdCategory').value,
            price: Number(document.getElementById('editProdPrice').value),
            unit: document.getElementById('editProdUnit').value.trim(),
            stock: Number(document.getElementById('editProdStock').value),
            origin: document.getElementById('editProdOrigin').value.trim(),
            active: document.getElementById('editProdActive').value === '1',
            image: document.getElementById('editProdImage').value.trim(),
            description: document.getElementById('editProdDesc').value.trim()
          })
        });
        close();
        FreshMart.showToast('Product updated permanently in SQLite');
        await loadAllAdminData();
        renderDashboard();
      } catch (err) {
        FreshMart.showToast(err.message, 'error');
      }
    });
  }

  function bindOrderRowActions(root) {
    root.querySelectorAll('.order-status-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const orderId = Number(sel.dataset.orderId);
        try {
          await FreshMart.request(`/api/admin/orders/${orderId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: sel.value })
          });
          FreshMart.showToast(`Order #${orderId} updated to ${sel.value}`);
          await loadAllAdminData();
          renderDashboard();
        } catch (err) {
          FreshMart.showToast(err.message, 'error');
        }
      });
    });
  }

  function bindProductRowActions(root) {
    root.querySelectorAll('.edit-prod-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.id);
        const prod = products.find((p) => p.id === id);
        if (prod) openEditProductModal(prod);
      });
    });

    root.querySelectorAll('.delete-prod-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const name = btn.dataset.name;
        if (!window.confirm(`Delete "${name}" permanently from catalog?`)) return;
        try {
          await FreshMart.request(`/api/admin/products/${id}`, { method: 'DELETE' });
          FreshMart.showToast(`Deleted "${name}"`);
          await loadAllAdminData();
          renderDashboard();
        } catch (err) {
          FreshMart.showToast(err.message, 'error');
        }
      });
    });
  }

  function bindInventoryRowActions(root) {
    root.querySelectorAll('.inv-step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.id);
        const delta = Number(btn.dataset.delta);
        const input = root.querySelector(`.inv-stock-input[data-id="${id}"]`);
        if (!input) return;
        input.value = String(Math.max(0, (Number(input.value) || 0) + delta));
      });
    });

    root.querySelectorAll('.inv-save-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const priceInput = root.querySelector(`.inv-price-input[data-id="${id}"]`);
        const stockInput = root.querySelector(`.inv-stock-input[data-id="${id}"]`);
        try {
          await FreshMart.request(`/api/admin/products/${id}`, {
            method: 'PUT',
            body: JSON.stringify({
              price: Number(priceInput.value),
              stock: Number(stockInput.value)
            })
          });
          FreshMart.showToast('Inventory updated in database');
          await loadAllAdminData();
          renderDashboard();
        } catch (err) {
          FreshMart.showToast(err.message, 'error');
        }
      });
    });
  }

  function renderDashboard() {
    if (adminHeaderBar) {
      adminHeaderBar.style.display = 'flex';
    }
    if (adminHeaderActions) {
      adminHeaderActions.innerHTML = `
        <a href="/index.html" class="btn btn-outline btn-sm">View Storefront</a>
        <button type="button" class="btn btn-danger btn-sm" id="adminLogoutBtn">Logout</button>
      `;
      document.getElementById('adminLogoutBtn')?.addEventListener('click', handleAdminLogout);
    }

    const statsHtml = `
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Total Sales</div>
          <div class="stat-value">${FreshMart.formatPrice(stats.revenue)}</div>
          <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 0.25rem;">Avg Order: ${FreshMart.formatPrice(stats.avgOrderValue)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Orders</div>
          <div class="stat-value">${stats.orderCount}</div>
          <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 0.25rem;">${stats.nonCancelledOrders || 0} active / fulfilled</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Customers</div>
          <div class="stat-value">${stats.customerCount ?? stats.userCount}</div>
          <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 0.25rem;">${stats.userCount} total accounts</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Products</div>
          <div class="stat-value">${stats.productCount}</div>
          <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 0.25rem;">Low Stock: ${stats.lowStockCount} · Out: ${stats.outOfStockCount}</div>
        </div>
      </div>
    `;

    const tabsHtml = `
      <div class="admin-tabs" role="tablist">
        <button type="button" class="admin-tab-btn ${activeTab === 'overview' ? 'active' : ''}" data-tab="overview">Overview &amp; Sales Reports</button>
        <button type="button" class="admin-tab-btn ${activeTab === 'orders' ? 'active' : ''}" data-tab="orders">Orders (${orders.length})</button>
        <button type="button" class="admin-tab-btn ${activeTab === 'products' ? 'active' : ''}" data-tab="products">Products (${products.length})</button>
        <button type="button" class="admin-tab-btn ${activeTab === 'inventory' ? 'active' : ''}" data-tab="inventory">Inventory (${stats.lowStockCount + stats.outOfStockCount} Alerts)</button>
        <button type="button" class="admin-tab-btn ${activeTab === 'customers' ? 'active' : ''}" data-tab="customers">Customers (${customers.length})</button>
        <button type="button" class="admin-tab-btn ${activeTab === 'coupons' ? 'active' : ''}" data-tab="coupons">Coupons (${coupons.length})</button>
        <button type="button" class="admin-tab-btn ${activeTab === 'reviews' ? 'active' : ''}" data-tab="reviews">Reviews (${reviews.length})</button>
      </div>
    `;

    let bodyHtml = '';

    if (activeTab === 'overview') {
      const recentOrders = orders.slice(0, 6);
      bodyHtml = `
        <div class="two-col-layout">
          <div class="panel">
            <h2 class="panel-title">Recent Orders</h2>
            ${
              recentOrders.length === 0
                ? '<p style="color: var(--text-muted);">No orders placed yet.</p>'
                : `<div class="table-scroll">
                     <table class="admin-table">
                       <thead>
                         <tr><th>Order</th><th>Customer</th><th>Payment</th><th>Total</th><th>Status</th></tr>
                       </thead>
                       <tbody>
                         ${recentOrders
                           .map(
                             (o) => `
                           <tr>
                             <td><strong>#${o.id}</strong><br/><small style="color: var(--text-muted);">${FreshMart.escapeHtml(o.trackingNumber)}</small></td>
                             <td>${FreshMart.escapeHtml(o.fullName)}</td>
                             <td>${FreshMart.escapeHtml(o.paymentMethod)}</td>
                             <td><strong>${FreshMart.formatPrice(o.total)}</strong></td>
                             <td><span class="status-pill ${statusSlug(o.status)}">${FreshMart.escapeHtml(o.status)}</span></td>
                           </tr>
                         `
                           )
                           .join('')}
                       </tbody>
                     </table>
                   </div>`
            }

            <h3 style="font-size: 1rem; margin: 1.5rem 0 0.75rem;">Daily Sales Report</h3>
            ${
              (stats.dailySales || []).length === 0
                ? '<p style="color: var(--text-muted);">No sales data yet.</p>'
                : `<div class="table-scroll">
                     <table class="admin-table">
                       <thead><tr><th>Date</th><th>Orders</th><th>Total Sales</th></tr></thead>
                       <tbody>
                         ${stats.dailySales
                           .map(
                             (d) => `
                           <tr>
                             <td>${FreshMart.escapeHtml(d.day)}</td>
                             <td>${d.orderCount}</td>
                             <td><strong>${FreshMart.formatPrice(d.sales)}</strong></td>
                           </tr>
                         `
                           )
                           .join('')}
                       </tbody>
                     </table>
                   </div>`
            }
          </div>

          <div style="display: grid; gap: 1.25rem;">
            <div class="panel">
              <h2 class="panel-title">Sales by Payment Method</h2>
              ${
                (stats.paymentBreakdown || []).length === 0
                  ? '<p style="color: var(--text-muted);">No sales yet.</p>'
                  : stats.paymentBreakdown
                      .map(
                        (pm) => `
                      <div class="summary-row">
                        <span>${FreshMart.escapeHtml(pm.paymentMethod)} (${pm.orderCount})</span>
                        <strong>${FreshMart.formatPrice(pm.totalSales)}</strong>
                      </div>
                    `
                      )
                      .join('')
              }
            </div>

            <div class="panel">
              <h2 class="panel-title">Orders by Status</h2>
              ${(stats.statusBreakdown || [])
                .map(
                  (sb) => `
                <div class="summary-row">
                  <span class="status-pill ${statusSlug(sb.status)}">${FreshMart.escapeHtml(sb.status)}</span>
                  <strong>${sb.count} orders (${FreshMart.formatPrice(sb.sales)})</strong>
                </div>
              `
                )
                .join('')}
            </div>

            <div class="panel">
              <h2 class="panel-title">Top-Selling Products</h2>
              ${
                (stats.topProducts || []).length === 0
                  ? '<p style="color: var(--text-muted);">No items sold yet.</p>'
                  : stats.topProducts
                      .map(
                        (tp) => `
                      <div class="summary-row" style="font-size: 0.9rem;">
                        <span>${FreshMart.escapeHtml(tp.name)} (${tp.unitsSold} sold)</span>
                        <strong>${FreshMart.formatPrice(tp.sales)}</strong>
                      </div>
                    `
                      )
                      .join('')
              }
            </div>

            <div class="panel">
              <h2 class="panel-title">Sales by Category</h2>
              ${
                (stats.salesByCategory || []).length === 0
                  ? '<p style="color: var(--text-muted);">No category sales yet.</p>'
                  : stats.salesByCategory
                      .map(
                        (sc) => `
                      <div class="summary-row" style="font-size: 0.9rem;">
                        <span>${FreshMart.escapeHtml(sc.category)} (${sc.unitsSold} units)</span>
                        <strong>${FreshMart.formatPrice(sc.sales)}</strong>
                      </div>
                    `
                      )
                      .join('')
              }
            </div>
          </div>
        </div>
      `;
    } else if (activeTab === 'orders') {
      bodyHtml = `
        <div class="panel" style="margin-bottom: 2.5rem;">
          <h2 class="panel-title">Complete Order Management</h2>
          <div class="smart-filter-bar">
            <div class="filter-controls" style="flex: 1;">
              <input type="search" id="adminOrderSearch" class="form-control" placeholder="Search order #, customer, phone, city..." value="${FreshMart.escapeHtml(orderSearch)}" style="max-width: 300px;" />
              <select id="adminOrderStatusFilter" class="filter-select" aria-label="Filter orders by status">
                <option value="All">Status: All</option>
                ${STATUS_OPTIONS.map((st) => `<option value="${st}" ${orderStatusFilter === st ? 'selected' : ''}>${st}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="table-scroll">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Order / Date</th>
                  <th>Customer &amp; Delivery</th>
                  <th>Ordered Products</th>
                  <th>Payment</th>
                  <th>Amount</th>
                  <th>Order Status</th>
                </tr>
              </thead>
              <tbody id="adminOrderTableBody">
                ${renderOrderRowsHtml()}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (activeTab === 'products') {
      bodyHtml = `
        <div class="panel" style="margin-bottom: 1.5rem;">
          <h2 class="panel-title">Add New Product</h2>
          <form id="addProductForm">
            <div class="form-grid-2">
              <div class="form-group">
                <label for="newProdName">Product Name</label>
                <input type="text" id="newProdName" class="form-control" placeholder="e.g. Organic Hass Avocados" required />
              </div>
              <div class="form-group">
                <label for="newProdBrand">Brand</label>
                <input type="text" id="newProdBrand" class="form-control" placeholder="e.g. FreshMart Farms" value="FreshMart Select" required />
              </div>
            </div>
            <div class="form-grid-2">
              <div class="form-group">
                <label for="newProdCategory">Category</label>
                <select id="newProdCategory" class="form-control">
                  ${CATEGORY_OPTIONS.map((c) => `<option value="${c}">${c}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label for="newProdPrice">Price (₹)</label>
                <input type="number" step="0.01" min="1" id="newProdPrice" class="form-control" placeholder="149" required />
              </div>
            </div>
            <div class="form-grid-2">
              <div class="form-group">
                <label for="newProdUnit">Unit / Pack Size</label>
                <input type="text" id="newProdUnit" class="form-control" placeholder="500 g pack" required />
              </div>
              <div class="form-group">
                <label for="newProdStock">Initial Stock</label>
                <input type="number" min="0" id="newProdStock" class="form-control" value="30" required />
              </div>
            </div>
            <div class="form-grid-2">
              <div class="form-group">
                <label for="newProdOrigin">Origin / Region</label>
                <input type="text" id="newProdOrigin" class="form-control" value="India" required />
              </div>
              <div class="form-group">
                <label for="newProdImage">Image Path (optional)</label>
                <input type="text" id="newProdImage" class="form-control" placeholder="/images/products/apples.jpg" />
              </div>
            </div>
            <div class="form-group">
              <label for="newProdDesc">Description</label>
              <input type="text" id="newProdDesc" class="form-control" placeholder="Fresh quality supermarket product." required />
            </div>
            <button type="submit" class="btn btn-primary">Add Product to Catalog</button>
          </form>
        </div>

        <div class="panel" style="margin-bottom: 2.5rem;">
          <h2 class="panel-title" id="adminProdCountLabel">Product Catalog</h2>
          <div class="smart-filter-bar">
            <div class="filter-controls" style="flex: 1;">
              <input type="search" id="adminProdSearch" class="form-control" placeholder="Search catalog by name, brand..." value="${FreshMart.escapeHtml(prodSearch)}" style="max-width: 280px;" />
              <select id="adminProdCat" class="filter-select">
                <option value="All">All Categories</option>
                ${CATEGORY_OPTIONS.map((c) => `<option value="${c}" ${prodCategoryFilter === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="table-scroll">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th>Price</th>
                  <th>Stock</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody id="adminProdTableBody">
                ${renderProductRowsHtml()}
              </tbody>
            </table>
          </div>
          <div id="adminProdMoreWrap" style="text-align: center; margin-top: 1rem;"></div>
        </div>
      `;
    } else if (activeTab === 'inventory') {
      bodyHtml = `
        <div class="panel" style="margin-bottom: 2.5rem;">
          <h2 class="panel-title" id="adminInvCountLabel">Inventory Stock Tracker</h2>
          <div class="smart-filter-bar">
            <div class="filter-controls" style="flex: 1;">
              <input type="search" id="adminInvSearch" class="form-control" placeholder="Search inventory..." value="${FreshMart.escapeHtml(invSearch)}" style="max-width: 260px;" />
              <select id="adminInvFilter" class="filter-select">
                <option value="all" ${invStockFilter === 'all' ? 'selected' : ''}>All Stock Levels</option>
                <option value="low" ${invStockFilter === 'low' ? 'selected' : ''}>Low Stock (1–10)</option>
                <option value="out" ${invStockFilter === 'out' ? 'selected' : ''}>Out of Stock (0)</option>
                <option value="ok" ${invStockFilter === 'ok' ? 'selected' : ''}>Healthy Stock (&gt;10)</option>
              </select>
            </div>
          </div>
          <div class="table-scroll">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Stock Status</th>
                  <th>Price (₹)</th>
                  <th>Stock Quantity</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody id="adminInvTableBody">
                ${renderInventoryRowsHtml()}
              </tbody>
            </table>
          </div>
          <div id="adminInvMoreWrap" style="text-align: center; margin-top: 1rem;"></div>
        </div>
      `;
    } else if (activeTab === 'customers') {
      bodyHtml = `
        <div class="panel" style="margin-bottom: 2.5rem;">
          <h2 class="panel-title">Registered Customers (${customers.length})</h2>
          <div class="smart-filter-bar">
            <div class="filter-controls" style="flex: 1;">
              <input type="search" id="adminCustSearch" class="form-control" placeholder="Search customers by name, email, city..." value="${FreshMart.escapeHtml(custSearch)}" style="max-width: 320px;" />
            </div>
          </div>
          <div class="table-scroll">
            <table class="admin-table">
              <thead>
                <tr><th>ID</th><th>Name</th><th>Email &amp; Phone</th><th>Role</th><th>City</th><th>Orders</th><th>Total Spent</th></tr>
              </thead>
              <tbody id="adminCustTableBody">
                ${renderCustomerRowsHtml()}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (activeTab === 'coupons') {
      bodyHtml = `
        <div class="two-col-layout">
          <div class="panel">
            <h2 class="panel-title">Create Promo Coupon</h2>
            <form id="addCouponForm">
              <div class="form-group">
                <label for="couponCodeInput">Coupon Code</label>
                <input type="text" id="couponCodeInput" class="form-control" placeholder="e.g. GREEN20" style="text-transform: uppercase;" required />
              </div>
              <div class="form-group">
                <label for="couponDescInput">Description</label>
                <input type="text" id="couponDescInput" class="form-control" placeholder="20% off orders over ₹300" required />
              </div>
              <div class="form-grid-2">
                <div class="form-group">
                  <label for="couponTypeInput">Discount Type</label>
                  <select id="couponTypeInput" class="form-control">
                    <option value="percent">Percentage (%)</option>
                    <option value="fixed">Fixed Amount (₹)</option>
                  </select>
                </div>
                <div class="form-group">
                  <label for="couponValInput">Discount Value</label>
                  <input type="number" step="0.01" min="1" id="couponValInput" class="form-control" placeholder="20" required />
                </div>
              </div>
              <div class="form-group">
                <label for="couponMinInput">Minimum Order Subtotal (₹)</label>
                <input type="number" step="0.01" min="0" id="couponMinInput" class="form-control" value="299" required />
              </div>
              <button type="submit" class="btn btn-primary">Create Coupon</button>
            </form>
          </div>

          <div class="panel">
            <h2 class="panel-title">Existing Coupons</h2>
            <div class="table-scroll">
              <table class="admin-table">
                <thead>
                  <tr><th>Code</th><th>Offer</th><th>Min Order</th><th>Status</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  ${coupons
                    .map(
                      (c) => `
                    <tr>
                      <td><strong>${FreshMart.escapeHtml(c.code)}</strong></td>
                      <td>${c.discountType === 'percent' ? `${c.discountValue}% off` : `₹${Number(c.discountValue).toFixed(2)} off`}</td>
                      <td>${FreshMart.formatPrice(c.minOrder)}</td>
                      <td><span class="status-pill">${c.active ? 'Active' : 'Paused'}</span></td>
                      <td>
                        <div style="display: flex; gap: 0.4rem;">
                          <button type="button" class="btn btn-outline btn-sm toggle-coupon-btn" data-id="${c.id}">
                            ${c.active ? 'Disable' : 'Enable'}
                          </button>
                          <button type="button" class="btn btn-danger btn-sm delete-coupon-btn" data-id="${c.id}">Delete</button>
                        </div>
                      </td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
    } else if (activeTab === 'reviews') {
      bodyHtml = `
        <div class="panel" style="margin-bottom: 2.5rem;">
          <h2 class="panel-title">Customer Product Reviews (${reviews.length})</h2>
          <div class="table-scroll">
            <table class="admin-table">
              <thead>
                <tr><th>Product</th><th>Customer</th><th>Rating</th><th>Comment</th><th>Action</th></tr>
              </thead>
              <tbody>
                ${reviews
                  .map(
                    (r) => `
                  <tr>
                    <td><strong>${FreshMart.escapeHtml(r.productName)}</strong></td>
                    <td>${FreshMart.escapeHtml(r.userName)}</td>
                    <td class="rating">★ ${r.rating}</td>
                    <td>${FreshMart.escapeHtml(r.comment)}</td>
                    <td>
                      <button type="button" class="btn btn-danger btn-sm delete-review-btn" data-id="${r.id}">Remove</button>
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    adminRoot.innerHTML = statsHtml + tabsHtml + bodyHtml;

    // Tab switching
    adminRoot.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        renderDashboard();
      });
    });

    // Order search, filter & status updates (no full-page re-render while typing)
    if (activeTab === 'orders') {
      const orderBody = document.getElementById('adminOrderTableBody');
      bindOrderRowActions(orderBody);
      document.getElementById('adminOrderSearch')?.addEventListener('input', (e) => {
        orderSearch = e.target.value;
        orderBody.innerHTML = renderOrderRowsHtml();
        bindOrderRowActions(orderBody);
      });
      document.getElementById('adminOrderStatusFilter')?.addEventListener('change', (e) => {
        orderStatusFilter = e.target.value;
        orderBody.innerHTML = renderOrderRowsHtml();
        bindOrderRowActions(orderBody);
      });
    }

    // Products search, category filter, add, edit modal & delete
    if (activeTab === 'products') {
      updateProductsTableDOM();
      document.getElementById('adminProdSearch')?.addEventListener('input', (e) => {
        prodSearch = e.target.value;
        prodLimit = 30;
        updateProductsTableDOM();
      });
      document.getElementById('adminProdCat')?.addEventListener('change', (e) => {
        prodCategoryFilter = e.target.value;
        prodLimit = 30;
        updateProductsTableDOM();
      });
      document.getElementById('addProductForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await FreshMart.request('/api/admin/products', {
            method: 'POST',
            body: JSON.stringify({
              name: document.getElementById('newProdName').value.trim(),
              brand: document.getElementById('newProdBrand').value.trim(),
              category: document.getElementById('newProdCategory').value,
              price: Number(document.getElementById('newProdPrice').value),
              unit: document.getElementById('newProdUnit').value.trim(),
              stock: Number(document.getElementById('newProdStock').value),
              origin: document.getElementById('newProdOrigin').value.trim(),
              image: document.getElementById('newProdImage').value.trim(),
              description: document.getElementById('newProdDesc').value.trim()
            })
          });
          FreshMart.showToast('New product added to FreshMart catalog');
          await loadAllAdminData();
          renderDashboard();
        } catch (err) {
          FreshMart.showToast(err.message, 'error');
        }
      });
    }

    // Inventory search, filter & quick stock updates
    if (activeTab === 'inventory') {
      updateInventoryTableDOM();
      document.getElementById('adminInvSearch')?.addEventListener('input', (e) => {
        invSearch = e.target.value;
        invLimit = 30;
        updateInventoryTableDOM();
      });
      document.getElementById('adminInvFilter')?.addEventListener('change', (e) => {
        invStockFilter = e.target.value;
        invLimit = 30;
        updateInventoryTableDOM();
      });
    }

    // Customer search
    if (activeTab === 'customers') {
      const custBody = document.getElementById('adminCustTableBody');
      document.getElementById('adminCustSearch')?.addEventListener('input', (e) => {
        custSearch = e.target.value;
        custBody.innerHTML = renderCustomerRowsHtml();
      });
    }

    // Coupon actions
    document.getElementById('addCouponForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await FreshMart.request('/api/admin/coupons', {
          method: 'POST',
          body: JSON.stringify({
            code: document.getElementById('couponCodeInput').value.trim(),
            description: document.getElementById('couponDescInput').value.trim(),
            discountType: document.getElementById('couponTypeInput').value,
            discountValue: Number(document.getElementById('couponValInput').value),
            minOrder: Number(document.getElementById('couponMinInput').value)
          })
        });
        FreshMart.showToast('Promo coupon created');
        await loadAllAdminData();
        renderDashboard();
      } catch (err) {
        FreshMart.showToast(err.message, 'error');
      }
    });

    adminRoot.querySelectorAll('.toggle-coupon-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        try {
          await FreshMart.request(`/api/admin/coupons/${id}`, { method: 'PATCH' });
          FreshMart.showToast('Coupon status updated');
          await loadAllAdminData();
          renderDashboard();
        } catch (err) {
          FreshMart.showToast(err.message, 'error');
        }
      });
    });

    adminRoot.querySelectorAll('.delete-coupon-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        try {
          await FreshMart.request(`/api/admin/coupons/${id}`, { method: 'DELETE' });
          FreshMart.showToast('Coupon deleted');
          await loadAllAdminData();
          renderDashboard();
        } catch (err) {
          FreshMart.showToast(err.message, 'error');
        }
      });
    });

    // Review moderation
    adminRoot.querySelectorAll('.delete-review-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        try {
          await FreshMart.request(`/api/admin/reviews/${id}`, { method: 'DELETE' });
          FreshMart.showToast('Review removed');
          await loadAllAdminData();
          renderDashboard();
        } catch (err) {
          FreshMart.showToast(err.message, 'error');
        }
      });
    });
  }

  async function initAdminPortal() {
    if (!FreshMart.isLoggedIn()) {
      redirectToAdminLogin('auth_required');
      return;
    }
    if (!FreshMart.isAdmin()) {
      redirectToAdminLogin('forbidden');
      return;
    }

    try {
      await FreshMart.request('/api/admin/verify');
      await loadAllAdminData();
      renderDashboard();
    } catch {
      // Server rejected token/role (e.g., forged localStorage role, customer token, or expired JWT)
      FreshMart.clearSession();
      redirectToAdminLogin('unauthorized');
    }
  }

  await initAdminPortal();
});
