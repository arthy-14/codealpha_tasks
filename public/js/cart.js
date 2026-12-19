/**
 * FreshMart Shopping Cart & Coupon Controller
 */

document.addEventListener('DOMContentLoaded', async () => {
  const cartContent = document.getElementById('cartContent');
  let availableCoupons = [];
  let appliedCoupon = null;

  try {
    availableCoupons = await FreshMart.request('/api/coupons');
  } catch {
    availableCoupons = [];
  }

  async function validateStoredCoupon(subtotal) {
    const code = FreshMart.getAppliedCouponCode();
    if (!code || subtotal <= 0) {
      appliedCoupon = null;
      return;
    }
    try {
      appliedCoupon = await FreshMart.request('/api/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code, subtotal })
      });
    } catch {
      appliedCoupon = null;
      FreshMart.setAppliedCouponCode('');
    }
  }

  function renderCart(cart) {
    FreshMart.updateCartBadge(cart.itemCount);

    if (!cart.items || cart.items.length === 0) {
      FreshMart.setAppliedCouponCode('');
      appliedCoupon = null;
      cartContent.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon-circle" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>
          </div>
          <h2>Your FreshMart cart is empty</h2>
          <p>Add fresh fruits, vegetables, dairy products, rice, snacks, or household essentials to get started.</p>
          <a href="/index.html" class="btn btn-primary btn-lg">Start Shopping</a>
        </div>
      `;
      return;
    }

    const threshold = cart.freeDeliveryThreshold || 499;
    const stdFee = cart.standardDeliveryFee || 40;
    const discountAmount = appliedCoupon ? appliedCoupon.discountAmount : 0;
    const discountedSubtotal = Math.max(0, Math.round((cart.subtotal - discountAmount) * 100) / 100);
    const deliveryFee = discountedSubtotal >= threshold ? 0 : stdFee;
    const finalTotal = Math.round((discountedSubtotal + deliveryFee) * 100) / 100;
    const remaining = Math.max(0, threshold - discountedSubtotal);
    const progressPercent = Math.min(100, Math.round((discountedSubtotal / threshold) * 100));

    const itemsHtml = cart.items
      .map(
        (item) => `
      <div class="cart-item">
        <a href="/product.html?id=${item.productId}" class="cart-item-img">
          ${
            item.image
              ? `<img src="${FreshMart.escapeHtml(item.image)}" alt="${FreshMart.escapeHtml(item.name)}" onerror="FreshMart.handleImgError(this)" />`
              : FreshMart.renderUnavailablePlaceholder(item.name)
          }
        </a>
        <div>
          <span class="badge">${FreshMart.escapeHtml(item.category)}</span>
          <h3 style="margin: 0.32rem 0 0.15rem; font-size: 1.05rem;">
            <a href="/product.html?id=${item.productId}">${FreshMart.escapeHtml(item.name)}</a>
          </h3>
          <div style="color: var(--text-muted); font-size: 0.88rem;">
            ${FreshMart.formatPrice(item.price)} / ${FreshMart.escapeHtml(item.unit)}
          </div>
        </div>
        <div class="cart-item-actions">
          <div style="font-weight: 800; font-size: 1.12rem; color: var(--green-primary);">
            ${FreshMart.formatPrice(item.lineTotal)}
          </div>
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <div class="qty-control">
              <button type="button" class="qty-dec" data-id="${item.productId}" data-qty="${item.quantity}" aria-label="Decrease quantity">-</button>
              <span>${item.quantity}</span>
              <button type="button" class="qty-inc" data-id="${item.productId}" data-qty="${item.quantity}" aria-label="Increase quantity">+</button>
            </div>
            <button type="button" class="btn btn-danger btn-sm remove-item-btn" data-id="${item.productId}">
              Remove
            </button>
          </div>
        </div>
      </div>
    `
      )
      .join('');

    const couponChipsHtml =
      availableCoupons.length > 0
        ? `<div class="coupon-chips">
             ${availableCoupons
               .map(
                 (c) =>
                   `<button type="button" class="coupon-chip" data-code="${FreshMart.escapeHtml(c.code)}" title="${FreshMart.escapeHtml(c.description)}">
                      ${FreshMart.escapeHtml(c.code)} (${c.discountType === 'percent' ? `${c.discountValue}% off` : `₹${c.discountValue} off`})
                    </button>`
               )
               .join('')}
           </div>`
        : '';

    const checkoutHint = FreshMart.isLoggedIn()
      ? ''
      : `<div class="alert alert-info" style="margin-top: 1rem;">
           You will be asked to sign in or register on the next step before placing your order.
         </div>`;

    cartContent.innerHTML = `
      <div class="two-col-layout">
        <section class="panel">
          <h2 class="panel-title">Cart Items (${cart.itemCount})</h2>
          ${itemsHtml}
        </section>

        <aside class="panel">
          <h2 class="panel-title">Order Summary</h2>

          <div class="delivery-progress">
            ${
              remaining > 0
                ? `Add <strong>${FreshMart.formatPrice(remaining)}</strong> more to unlock <strong>FREE delivery</strong>!`
                : `Your order qualifies for <strong>FREE doorstep delivery</strong>.`
            }
            <div class="progress-track">
              <div class="progress-fill" style="width: ${progressPercent}%;"></div>
            </div>
          </div>

          <div class="coupon-box">
            <label for="couponInput" style="display: block; font-size: 0.84rem; font-weight: 700; margin-bottom: 0.4rem;">
              Have a Promo Coupon?
            </label>
            <div class="coupon-input-row">
              <input type="text" id="couponInput" class="form-control" placeholder="e.g. FRESH10" value="${FreshMart.escapeHtml(appliedCoupon ? appliedCoupon.code : '')}" />
              <button type="button" class="btn btn-primary btn-sm" id="applyCouponBtn">Apply</button>
            </div>
            <div id="couponFeedback" style="font-size: 0.82rem; margin-top: 0.4rem; display: none;"></div>
            ${
              appliedCoupon
                ? `<div class="coupon-applied-pill">
                     <span>Applied: ${FreshMart.escapeHtml(appliedCoupon.code)} (-${FreshMart.formatPrice(appliedCoupon.discountAmount)})</span>
                     <button type="button" id="removeCouponBtn" style="background: none; border: none; color: var(--danger); font-weight: 700; cursor: pointer;">Remove</button>
                   </div>`
                : couponChipsHtml
            }
          </div>

          <div class="summary-row">
            <span>Subtotal</span>
            <strong>${FreshMart.formatPrice(cart.subtotal)}</strong>
          </div>
          ${
            appliedCoupon
              ? `<div class="summary-row" style="color: var(--green-primary);">
                   <span>Coupon Discount (${FreshMart.escapeHtml(appliedCoupon.code)})</span>
                   <strong>-${FreshMart.formatPrice(discountAmount)}</strong>
                 </div>`
              : ''
          }
          <div class="summary-row">
            <span>Delivery Fee</span>
            <strong>${deliveryFee === 0 ? 'FREE' : FreshMart.formatPrice(deliveryFee)}</strong>
          </div>

          <div class="total-highlight">
            <span>Total Amount</span>
            <strong>${FreshMart.formatPrice(finalTotal)}</strong>
          </div>

          <a href="/checkout.html" class="btn btn-primary btn-lg" style="width: 100%; margin-top: 0.25rem;">
            Proceed to Checkout →
          </a>
          <a href="/index.html" class="btn btn-outline" style="width: 100%; margin-top: 0.65rem;">
            Continue Shopping
          </a>
          ${checkoutHint}
        </aside>
      </div>
    `;

    const applyCode = async (codeToApply) => {
      const feedback = document.getElementById('couponFeedback');
      try {
        const coupon = await FreshMart.request('/api/coupons/validate', {
          method: 'POST',
          body: JSON.stringify({ code: codeToApply, subtotal: cart.subtotal })
        });
        appliedCoupon = coupon;
        FreshMart.setAppliedCouponCode(coupon.code);
        FreshMart.showToast(`Coupon ${coupon.code} applied!`);
        renderCart(cart);
      } catch (err) {
        if (feedback) {
          feedback.style.display = 'block';
          feedback.style.color = 'var(--danger)';
          feedback.textContent = err.message;
        }
      }
    };

    document.getElementById('applyCouponBtn')?.addEventListener('click', () => {
      const code = document.getElementById('couponInput').value.trim();
      applyCode(code);
    });

    document.getElementById('removeCouponBtn')?.addEventListener('click', () => {
      appliedCoupon = null;
      FreshMart.setAppliedCouponCode('');
      FreshMart.showToast('Coupon removed');
      renderCart(cart);
    });

    cartContent.querySelectorAll('.coupon-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        applyCode(chip.dataset.code);
      });
    });

    cartContent.querySelectorAll('.qty-dec').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const nextQty = Number(btn.dataset.qty) - 1;
        const updated = await FreshMart.updateCartQuantity(id, nextQty);
        await validateStoredCoupon(updated.subtotal);
        renderCart(updated);
      });
    });

    cartContent.querySelectorAll('.qty-inc').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const nextQty = Number(btn.dataset.qty) + 1;
        try {
          const updated = await FreshMart.updateCartQuantity(id, nextQty);
          await validateStoredCoupon(updated.subtotal);
          renderCart(updated);
        } catch (err) {
          FreshMart.showToast(err.message, 'error');
        }
      });
    });

    cartContent.querySelectorAll('.remove-item-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const updated = await FreshMart.removeFromCart(id);
        await validateStoredCoupon(updated.subtotal);
        FreshMart.showToast('Item removed from cart');
        renderCart(updated);
      });
    });
  }

  try {
    const cart = await FreshMart.getCart();
    await validateStoredCoupon(cart.subtotal);
    renderCart(cart);
  } catch (err) {
    cartContent.innerHTML = `<div class="alert alert-error">${FreshMart.escapeHtml(err.message)}</div>`;
  }
});
