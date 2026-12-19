/**
 * FreshMart Checkout, Profile Prefill, Coupons & Duplicate-Safe Order Processing Controller
 */

document.addEventListener('DOMContentLoaded', async () => {
  const checkoutRoot = document.getElementById('checkoutRoot');

  if (!FreshMart.isLoggedIn()) {
    checkoutRoot.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon-circle" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
        </div>
        <h2>Please sign in to complete your checkout</h2>
        <p>Your cart items are saved and will stay waiting for you right after you log in or register.</p>
        <a href="/auth.html?redirect=/checkout.html" class="btn btn-primary btn-lg">Login or Create Account</a>
      </div>
    `;
    return;
  }

  let cart;
  let userProfile = FreshMart.getUser() || {};
  try {
    const [cartRes, profRes] = await Promise.all([
      FreshMart.getCart(),
      FreshMart.request('/api/profile').catch(() => null)
    ]);
    cart = cartRes;
    if (profRes) userProfile = profRes;
  } catch (err) {
    checkoutRoot.innerHTML = `<div class="alert alert-error">${FreshMart.escapeHtml(err.message)}</div>`;
    return;
  }

  if (!cart.items || cart.items.length === 0) {
    checkoutRoot.innerHTML = `
      <div class="empty-state">
        <h2>Your cart is empty</h2>
        <p>Add some fresh groceries before proceeding to checkout.</p>
        <a href="/index.html" class="btn btn-primary btn-lg">Browse Groceries</a>
      </div>
    `;
    return;
  }

  let appliedCoupon = null;
  const savedCode = FreshMart.getAppliedCouponCode();
  if (savedCode) {
    try {
      appliedCoupon = await FreshMart.request('/api/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code: savedCode, subtotal: cart.subtotal })
      });
    } catch {
      FreshMart.setAppliedCouponCode('');
    }
  }

  const orderIdempotencyKey =
    (window.crypto && crypto.randomUUID && crypto.randomUUID()) ||
    `fm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  function getCheckoutTotals() {
    const threshold = cart.freeDeliveryThreshold || 499;
    const stdFee = cart.standardDeliveryFee || 40;
    const discountAmount = appliedCoupon ? appliedCoupon.discountAmount : 0;
    const discountedSubtotal = Math.max(0, Math.round((cart.subtotal - discountAmount) * 100) / 100);
    const deliveryFee = discountedSubtotal >= threshold ? 0 : stdFee;
    const finalTotal = Math.round((discountedSubtotal + deliveryFee) * 100) / 100;
    return { discountAmount, deliveryFee, finalTotal };
  }

  function refreshSummaryUI() {
    const { discountAmount, deliveryFee, finalTotal } = getCheckoutTotals();
    const discountRow = document.getElementById('checkoutDiscountRow');
    const discountVal = document.getElementById('checkoutDiscountVal');
    const deliveryVal = document.getElementById('checkoutDeliveryVal');
    const totalVal = document.getElementById('checkoutTotalVal');
    const placeOrderBtn = document.getElementById('placeOrderBtn');
    const codNoteAmount = document.getElementById('codNoteAmount');

    if (discountRow && discountVal) {
      if (appliedCoupon) {
        discountRow.style.display = 'flex';
        discountRow.querySelector('span').textContent = `Coupon (${appliedCoupon.code})`;
        discountVal.textContent = `-${FreshMart.formatPrice(discountAmount)}`;
      } else {
        discountRow.style.display = 'none';
      }
    }
    if (deliveryVal) deliveryVal.textContent = deliveryFee === 0 ? 'FREE' : FreshMart.formatPrice(deliveryFee);
    if (totalVal) totalVal.textContent = FreshMart.formatPrice(finalTotal);
    if (codNoteAmount) codNoteAmount.textContent = FreshMart.formatPrice(finalTotal);
    if (placeOrderBtn) placeOrderBtn.textContent = `Place Order (${FreshMart.formatPrice(finalTotal)})`;
  }

  const initialTotals = getCheckoutTotals();

  checkoutRoot.innerHTML = `
    <div class="two-col-layout">
      <form class="panel" id="checkoutForm">
        <h2 class="panel-title">Delivery Address &amp; Payment</h2>
        <div id="checkoutError" style="display: none;"></div>

        <div class="form-grid-2">
          <div class="form-group">
            <label for="fullName">Recipient Full Name</label>
            <input type="text" id="fullName" class="form-control" value="${FreshMart.escapeHtml(userProfile.name || '')}" required />
          </div>
          <div class="form-group">
            <label for="phone">Phone Number</label>
            <input type="tel" id="phone" class="form-control" value="${FreshMart.escapeHtml(userProfile.phone || '')}" placeholder="e.g. 9876543210" required minlength="7" />
          </div>
        </div>

        <div class="form-group">
          <label for="address">Street Address</label>
          <input type="text" id="address" class="form-control" value="${FreshMart.escapeHtml(userProfile.defaultAddress || '')}" placeholder="Flat / Street / Locality" required minlength="5" />
        </div>

        <div class="form-grid-2">
          <div class="form-group">
            <label for="city">City</label>
            <input type="text" id="city" class="form-control" value="${FreshMart.escapeHtml(userProfile.city || '')}" placeholder="Bengaluru" required />
          </div>
          <div class="form-group">
            <label for="postalCode">Postal / PIN Code</label>
            <input type="text" id="postalCode" class="form-control" value="${FreshMart.escapeHtml(userProfile.postalCode || '')}" placeholder="560001" required />
          </div>
        </div>

        <div class="form-group" style="margin-top: 1.25rem;">
          <label>Select Payment Method</label>
          <div class="payment-options" id="paymentOptions">
            <label class="payment-option selected">
              <input type="radio" name="paymentMethod" value="Cash on Delivery" checked />
              <div>
                <div class="payment-option-title">Cash on Delivery (Recommended)</div>
                <div class="payment-option-desc">Pay conveniently in cash or mobile UPI when your fresh groceries arrive at your door. No extra COD fee.</div>
              </div>
            </label>

            <label class="payment-option">
              <input type="radio" name="paymentMethod" value="Card" />
              <div>
                <div class="payment-option-title">Credit / Debit Card</div>
                <div class="payment-option-desc">Fast, secure card checkout for instant order confirmation.</div>
              </div>
            </label>

            <label class="payment-option">
              <input type="radio" name="paymentMethod" value="UPI / Digital Wallet" />
              <div>
                <div class="payment-option-title">Digital Wallet / UPI</div>
                <div class="payment-option-desc">Pay smoothly with your preferred mobile wallet.</div>
              </div>
            </label>
          </div>
          <div class="cod-note" id="codNote">
            Cash on Delivery selected: Please keep <strong id="codNoteAmount">${FreshMart.formatPrice(initialTotals.finalTotal)}</strong> ready at delivery, or pay via mobile scan at your doorstep.
          </div>
        </div>

        <button type="submit" class="btn btn-primary btn-lg" id="placeOrderBtn" style="width: 100%; margin-top: 0.75rem;">
          Place Order (${FreshMart.formatPrice(initialTotals.finalTotal)})
        </button>
      </form>

      <aside class="panel">
        <h2 class="panel-title">Order Summary (${cart.itemCount} items)</h2>
        <div style="display: flex; flex-direction: column; gap: 0.85rem; margin-bottom: 1.25rem;">
          ${cart.items
            .map(
              (item) => `
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; font-size: 0.94rem;">
              <div style="display: flex; align-items: center; gap: 0.65rem;">
                ${
                  item.image
                    ? `<img src="${FreshMart.escapeHtml(item.image)}" alt="${FreshMart.escapeHtml(item.name)}" style="width: 44px; height: 44px; object-fit: cover; border-radius: 6px; border: 1px solid var(--border-light);" onerror="this.style.display='none'" />`
                    : `<div style="width: 44px; height: 44px; border-radius: 6px; background: var(--bg-subtle); border: 1px solid var(--border-light);"></div>`
                }
                <div>
                  <div style="font-weight: 600; color: var(--text-dark);">${item.quantity} × ${FreshMart.escapeHtml(item.name)}</div>
                  <div style="font-size: 0.8rem; color: var(--text-muted);">${FreshMart.escapeHtml(item.unit)}</div>
                </div>
              </div>
              <strong style="color: var(--text-dark);">${FreshMart.formatPrice(item.lineTotal)}</strong>
            </div>
          `
            )
            .join('')}
        </div>

        <div class="coupon-box">
          <label for="checkoutCouponInput" style="display: block; font-size: 0.84rem; font-weight: 700; margin-bottom: 0.4rem;">
            Promo Coupon
          </label>
          <div class="coupon-input-row">
            <input type="text" id="checkoutCouponInput" class="form-control" placeholder="e.g. FRESH10" value="${FreshMart.escapeHtml(appliedCoupon ? appliedCoupon.code : '')}" />
            <button type="button" class="btn btn-primary btn-sm" id="checkoutApplyCouponBtn">Apply</button>
            <button type="button" class="btn btn-outline btn-sm" id="checkoutClearCouponBtn" style="display: ${appliedCoupon ? 'inline-flex' : 'none'};">Clear</button>
          </div>
          <div id="checkoutCouponMsg" style="font-size: 0.82rem; margin-top: 0.4rem; display: none;"></div>
        </div>

        <div class="summary-row">
          <span>Subtotal</span>
          <strong>${FreshMart.formatPrice(cart.subtotal)}</strong>
        </div>
        <div class="summary-row" id="checkoutDiscountRow" style="color: var(--green-primary); display: ${appliedCoupon ? 'flex' : 'none'};">
          <span>Coupon (${FreshMart.escapeHtml(appliedCoupon ? appliedCoupon.code : '')})</span>
          <strong id="checkoutDiscountVal">-${FreshMart.formatPrice(initialTotals.discountAmount)}</strong>
        </div>
        <div class="summary-row">
          <span>Delivery Fee</span>
          <strong id="checkoutDeliveryVal">${initialTotals.deliveryFee === 0 ? 'FREE' : FreshMart.formatPrice(initialTotals.deliveryFee)}</strong>
        </div>

        <div class="total-highlight">
          <span>Total Payable</span>
          <strong id="checkoutTotalVal">${FreshMart.formatPrice(initialTotals.finalTotal)}</strong>
        </div>
      </aside>
    </div>
  `;

  const couponMsg = document.getElementById('checkoutCouponMsg');
  const clearBtn = document.getElementById('checkoutClearCouponBtn');

  document.getElementById('checkoutApplyCouponBtn')?.addEventListener('click', async () => {
    const code = document.getElementById('checkoutCouponInput').value.trim();
    couponMsg.style.display = 'none';
    try {
      appliedCoupon = await FreshMart.request('/api/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code, subtotal: cart.subtotal })
      });
      FreshMart.setAppliedCouponCode(appliedCoupon.code);
      clearBtn.style.display = 'inline-flex';
      couponMsg.style.display = 'block';
      couponMsg.style.color = 'var(--green-primary)';
      couponMsg.textContent = `Applied ${appliedCoupon.code}: ${appliedCoupon.description}`;
      refreshSummaryUI();
    } catch (err) {
      couponMsg.style.display = 'block';
      couponMsg.style.color = 'var(--danger)';
      couponMsg.textContent = err.message;
    }
  });

  clearBtn?.addEventListener('click', () => {
    appliedCoupon = null;
    FreshMart.setAppliedCouponCode('');
    document.getElementById('checkoutCouponInput').value = '';
    clearBtn.style.display = 'none';
    couponMsg.style.display = 'none';
    refreshSummaryUI();
  });

  const paymentOptions = document.getElementById('paymentOptions');
  const codNote = document.getElementById('codNote');
  paymentOptions.addEventListener('change', (e) => {
    paymentOptions.querySelectorAll('.payment-option').forEach((opt) => {
      opt.classList.toggle('selected', opt.contains(e.target));
    });
    if (codNote) {
      codNote.style.display = e.target.value === 'Cash on Delivery' ? 'block' : 'none';
    }
  });

  const checkoutForm = document.getElementById('checkoutForm');
  const checkoutError = document.getElementById('checkoutError');
  const placeOrderBtn = document.getElementById('placeOrderBtn');

  checkoutForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    checkoutError.style.display = 'none';
    placeOrderBtn.disabled = true;
    placeOrderBtn.textContent = 'Processing Order...';

    const paymentMethod = checkoutForm.querySelector('input[name="paymentMethod"]:checked')?.value || 'Cash on Delivery';

    try {
      const result = await FreshMart.request('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          fullName: document.getElementById('fullName').value.trim(),
          phone: document.getElementById('phone').value.trim(),
          address: document.getElementById('address').value.trim(),
          city: document.getElementById('city').value.trim(),
          postalCode: document.getElementById('postalCode').value.trim(),
          paymentMethod,
          couponCode: appliedCoupon ? appliedCoupon.code : '',
          idempotencyKey: orderIdempotencyKey
        })
      });

      FreshMart.setAppliedCouponCode('');
      FreshMart.updateCartBadge(0);
      FreshMart.showToast(`Order #${result.order.id} placed successfully`);

      checkoutRoot.innerHTML = `
        <div class="panel confirmation-card" style="text-align: center;">
          <div class="confirmation-check" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20 6 9 17l-5-5"/>
            </svg>
          </div>
          <h2 style="font-size: 1.9rem; color: var(--green-primary); margin-bottom: 0.45rem;">
            Order Confirmed!
          </h2>
          <p style="color: var(--text-body); margin-bottom: 1.75rem;">
            Thank you, <strong>${FreshMart.escapeHtml(result.order.fullName)}</strong>! Your FreshMart order
            <strong>#${result.order.id}</strong> (Tracking: <strong>${FreshMart.escapeHtml(result.order.trackingNumber)}</strong>) has been confirmed.
          </p>

          <div style="text-align: left; background: var(--bg-cream); border: 1px solid var(--border-light); border-radius: var(--radius-md); padding: 1.35rem; margin-bottom: 1.5rem;">
            <div class="summary-row">
              <span>Order / Tracking ID</span>
              <strong>#${result.order.id} · ${FreshMart.escapeHtml(result.order.trackingNumber)}</strong>
            </div>
            <div class="summary-row">
              <span>Order Status</span>
              <span class="status-pill">${FreshMart.escapeHtml(result.order.status)}</span>
            </div>
            <div class="summary-row">
              <span>Payment Method</span>
              <strong>${FreshMart.escapeHtml(result.order.paymentMethod)}</strong>
            </div>
            <div class="summary-row">
              <span>Delivery Address</span>
              <strong>${FreshMart.escapeHtml(result.order.address)}, ${FreshMart.escapeHtml(result.order.city)} ${FreshMart.escapeHtml(result.order.postalCode)}</strong>
            </div>
            ${
              result.order.couponCode
                ? `<div class="summary-row" style="color: var(--green-primary);">
                     <span>Promo Coupon (${FreshMart.escapeHtml(result.order.couponCode)})</span>
                     <strong>-${FreshMart.formatPrice(result.order.discountAmount)}</strong>
                   </div>`
                : ''
            }
            <div style="border-top: 1px solid var(--border-light); margin: 0.85rem 0; padding-top: 0.85rem;">
              <div style="font-weight: 700; font-size: 0.9rem; margin-bottom: 0.5rem; color: var(--text-dark);">Items Ordered</div>
              ${result.order.items
                .map(
                  (item) => `
                <div style="display: flex; justify-content: space-between; font-size: 0.9rem; margin-bottom: 0.35rem; color: var(--text-body);">
                  <span>${item.quantity} × ${FreshMart.escapeHtml(item.name)} (${FreshMart.escapeHtml(item.unit)})</span>
                  <strong>${FreshMart.formatPrice(item.lineTotal ?? item.price * item.quantity)}</strong>
                </div>
              `
                )
                .join('')}
            </div>
            <div class="total-highlight" style="margin-bottom: 0;">
              <span>Total Amount</span>
              <strong>${FreshMart.formatPrice(result.order.total)}</strong>
            </div>
          </div>

          <div style="display: flex; justify-content: center; gap: 0.9rem; flex-wrap: wrap;">
            <a href="/orders.html" class="btn btn-primary btn-lg">Track My Order</a>
            <a href="/index.html" class="btn btn-outline btn-lg">Continue Shopping</a>
          </div>
        </div>
      `;
    } catch (err) {
      checkoutError.className = 'alert alert-error';
      checkoutError.textContent = err.message;
      checkoutError.style.display = 'block';
      placeOrderBtn.disabled = false;
      refreshSummaryUI();
    }
  });
});
