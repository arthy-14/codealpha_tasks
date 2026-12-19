/**
 * FreshMart My Orders & Order Tracking Page Controller
 */

document.addEventListener('DOMContentLoaded', async () => {
  const ordersList = document.getElementById('ordersList');
  const TRACKING_STEPS = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered'];
  const LEGACY_STATUS_MAP = {
    Packed: 'Processing',
    'Out for Delivery': 'Shipped'
  };

  if (!FreshMart.isLoggedIn()) {
    ordersList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon-circle" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
        </div>
        <h2>Sign in to track your orders</h2>
        <p>Log in with your FreshMart account to see live delivery progress, tracking numbers, and receipts.</p>
        <a href="/auth.html?redirect=/orders.html" class="btn btn-primary btn-lg">Sign In</a>
      </div>
    `;
    return;
  }

  function renderTrackingStepper(status) {
    if (status === 'Cancelled') {
      return `
        <div class="alert alert-error" style="margin: 0.75rem 0 1rem;">
          This order was cancelled. Contact customer support if you need assistance.
        </div>
      `;
    }

    const normalizedStatus = LEGACY_STATUS_MAP[status] || status;
    const activeIdx = Math.max(0, TRACKING_STEPS.indexOf(normalizedStatus));
    return `
      <div class="tracking-stepper" style="grid-template-columns: repeat(${TRACKING_STEPS.length}, 1fr);" aria-label="Order tracking timeline">
        ${TRACKING_STEPS.map((step, idx) => {
          const completed = idx <= activeIdx;
          const isCurrent = idx === activeIdx;
          return `
            <div class="track-step ${completed ? 'completed' : ''} ${isCurrent ? 'current' : ''}">
              <div class="track-dot">${completed ? '✓' : idx + 1}</div>
              <div class="track-label">${FreshMart.escapeHtml(step)}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderOrders(orders, lookupBarNeeded = true, filterMessage = '') {
    const lookupHtml = lookupBarNeeded
      ? `
        <div class="tracking-lookup-bar">
          <div>
            <strong style="color: var(--text-dark);">Live Order Tracking</strong>
            <div style="font-size: 0.85rem; color: var(--text-muted);">Search by Order ID (e.g. 1) or Tracking Code (e.g. FM-1001)</div>
          </div>
          <form class="tracking-lookup-form" id="trackLookupForm">
            <input type="text" id="trackQueryInput" class="form-control" placeholder="Enter FM-1001 or Order #" />
            <button type="submit" class="btn btn-primary btn-sm">Track</button>
            <button type="button" class="btn btn-outline btn-sm" id="trackResetBtn">All</button>
          </form>
        </div>
      `
      : '';

    const messageBanner = filterMessage
      ? `<div class="alert alert-info">${FreshMart.escapeHtml(filterMessage)}</div>`
      : '';

    if (!orders || orders.length === 0) {
      ordersList.innerHTML = `
        ${lookupHtml}
        ${messageBanner}
        <div class="empty-state">
          <h2>No orders found</h2>
          <p>When you place a FreshMart grocery order, you can track every step right here.</p>
          <a href="/index.html" class="btn btn-primary btn-lg">Shop Groceries</a>
        </div>
      `;
      bindLookupEvents();
      return;
    }

    ordersList.innerHTML = `
      ${lookupHtml}
      ${messageBanner}
      ${orders
        .map(
          (order) => `
        <article class="order-card">
          <div class="order-header">
            <div>
              <strong style="font-size: 1.12rem; color: var(--text-dark);">
                Order #${order.id} · <span style="color: var(--green-primary);">${FreshMart.escapeHtml(order.trackingNumber)}</span>
              </strong>
              <div style="font-size: 0.85rem; color: var(--text-muted);">
                Placed on ${new Date(order.createdAt).toLocaleString()} · Payment: ${FreshMart.escapeHtml(order.paymentMethod)}
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 0.85rem;">
              <span class="status-pill">${FreshMart.escapeHtml(order.status)}</span>
              <strong style="font-size: 1.2rem; color: var(--green-primary);">${FreshMart.formatPrice(order.total)}</strong>
            </div>
          </div>

          ${renderTrackingStepper(order.status)}

          <div style="font-size: 0.9rem; color: var(--text-body); margin-bottom: 0.85rem;">
            Deliver to: <strong>${FreshMart.escapeHtml(order.fullName)}</strong>,
            ${FreshMart.escapeHtml(order.address)}, ${FreshMart.escapeHtml(order.city)} ${FreshMart.escapeHtml(order.postalCode)}
          </div>

          <div style="display: flex; flex-direction: column; gap: 0.45rem; background: var(--bg-cream); padding: 0.9rem; border-radius: var(--radius-sm); border: 1px solid var(--border-light);">
            ${order.items
              .map(
                (item) => `
              <div style="display: flex; justify-content: space-between; font-size: 0.92rem;">
                <span>${item.quantity} × ${FreshMart.escapeHtml(item.name)} (${FreshMart.escapeHtml(item.unit)})</span>
                <strong>${FreshMart.formatPrice(item.price * item.quantity)}</strong>
              </div>
            `
              )
              .join('')}
            ${
              order.couponCode
                ? `<div style="display: flex; justify-content: space-between; font-size: 0.88rem; color: var(--green-primary); padding-top: 0.4rem; border-top: 1px dashed var(--border-light);">
                     <span>Promo Coupon (${FreshMart.escapeHtml(order.couponCode)})</span>
                     <strong>-${FreshMart.formatPrice(order.discountAmount)}</strong>
                   </div>`
                : ''
            }
          </div>
        </article>
      `
        )
        .join('')}
    `;

    bindLookupEvents();
  }

  function bindLookupEvents() {
    const form = document.getElementById('trackLookupForm');
    const resetBtn = document.getElementById('trackResetBtn');

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = document.getElementById('trackQueryInput').value.trim();
      if (!q) return loadAllOrders();
      try {
        const order = await FreshMart.request(`/api/orders/track/${encodeURIComponent(q)}`);
        renderOrders([order], true, `Showing tracking details for "${q}"`);
      } catch (err) {
        renderOrders([], true, err.message);
      }
    });

    resetBtn?.addEventListener('click', loadAllOrders);
  }

  async function loadAllOrders() {
    try {
      const orders = await FreshMart.request('/api/orders');
      renderOrders(orders, true);
    } catch (err) {
      ordersList.innerHTML = `<div class="alert alert-error">${FreshMart.escapeHtml(err.message)}</div>`;
    }
  }

  await loadAllOrders();
});
