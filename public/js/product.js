/**
 * FreshMart Product Details, Wishlist & Reviews Controller
 */

document.addEventListener('DOMContentLoaded', async () => {
  const container = document.getElementById('productDetailContainer');
  const breadcrumbCategory = document.getElementById('breadcrumbCategory');
  const breadcrumbName = document.getElementById('breadcrumbName');
  const reviewsSection = document.getElementById('reviewsSection');
  const reviewsContainer = document.getElementById('reviewsContainer');
  const relatedSection = document.getElementById('relatedSection');
  const relatedGrid = document.getElementById('relatedGrid');

  const params = new URLSearchParams(window.location.search);
  const productId = Number(params.get('id'));

  if (!productId) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>Product not specified</h2>
        <p>Choose any grocery item from our catalog to view its full details.</p>
        <a href="/index.html" class="btn btn-primary">Back to Shop</a>
      </div>
    `;
    return;
  }

  await FreshMart.refreshWishlistState();

  function renderStars(count) {
    const rounded = Math.round(Number(count) || 0);
    return '★'.repeat(rounded) + '☆'.repeat(Math.max(0, 5 - rounded));
  }

  async function loadAndRenderReviews(currentProduct) {
    try {
      const data = await FreshMart.request(`/api/products/${productId}/reviews`);
      reviewsSection.style.display = 'block';

      const distribution = data.distribution || { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
      const total = data.totalReviews || 0;
      const avg = Number(data.averageRating || currentProduct.rating || 4.8).toFixed(1);

      const ratingEl = document.getElementById('detailRatingValue');
      if (ratingEl) {
        ratingEl.textContent = `★ ${avg} (${total} review${total === 1 ? '' : 's'})`;
      }

      const barsHtml = [5, 4, 3, 2, 1]
        .map((star) => {
          const count = distribution[star] || 0;
          const pct = total > 0 ? Math.round((count / total) * 100) : 0;
          return `
            <div class="star-bar-row">
              <span>${star} ★</span>
              <div class="star-bar-track"><div class="star-bar-fill" style="width: ${pct}%;"></div></div>
              <span style="color: var(--text-muted); text-align: right;">${count}</span>
            </div>
          `;
        })
        .join('');

      const formHtml = FreshMart.isLoggedIn()
        ? `
          <form id="reviewForm" style="margin-top: 1.25rem; padding-top: 1.15rem; border-top: 1px solid var(--border-light);">
            <h3 style="font-size: 1.02rem; font-weight: 700; margin-bottom: 0.5rem;">Write a Review</h3>
            <div id="reviewFormAlert" style="display: none;"></div>
            <div class="form-group">
              <label>Your Rating</label>
              <div class="star-picker" id="starPicker" role="radiogroup" aria-label="Star rating">
                ${[1, 2, 3, 4, 5]
                  .map(
                    (n) =>
                      `<button type="button" class="star-pick-btn active" data-star="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`
                  )
                  .join('')}
              </div>
              <input type="hidden" id="reviewRatingInput" value="5" />
            </div>
            <div class="form-group">
              <label for="reviewCommentInput">Your Review</label>
              <textarea id="reviewCommentInput" class="form-control" rows="3" placeholder="Share freshness, taste, or packaging feedback..." required minlength="3"></textarea>
            </div>
            <button type="submit" class="btn btn-primary btn-sm" id="submitReviewBtn">Submit Review</button>
          </form>
        `
        : `
          <div class="alert alert-info" style="margin-top: 1.25rem;">
            Want to review this item? <a href="/auth.html?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}" style="text-decoration: underline; font-weight: 700;">Sign in</a> to leave a rating.
          </div>
        `;

      const listHtml =
        data.reviews.length === 0
          ? `<div class="empty-state" style="padding: 2rem;">
               <p style="margin: 0;">No customer reviews yet. Be the first to share your experience!</p>
             </div>`
          : data.reviews
              .map(
                (rev) => `
              <div class="review-card">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.35rem;">
                  <strong style="color: var(--text-dark);">${FreshMart.escapeHtml(rev.userName)}</strong>
                  <span style="font-size: 0.8rem; color: var(--text-muted);">${new Date(rev.createdAt).toLocaleDateString()}</span>
                </div>
                <div class="rating" style="font-size: 0.95rem; margin-bottom: 0.35rem;">${renderStars(rev.rating)}</div>
                <p style="color: var(--text-body); font-size: 0.93rem;">${FreshMart.escapeHtml(rev.comment)}</p>
              </div>
            `
              )
              .join('');

      reviewsContainer.innerHTML = `
        <div class="panel">
          <div style="display: flex; align-items: center; gap: 1rem; margin-bottom: 1.25rem;">
            <div class="rating-big">${avg}</div>
            <div>
              <div class="rating" style="font-size: 1.1rem;">${renderStars(avg)}</div>
              <div style="font-size: 0.85rem; color: var(--text-muted);">Based on ${total} customer review${total === 1 ? '' : 's'}</div>
            </div>
          </div>
          ${barsHtml}
          ${formHtml}
        </div>

        <div class="panel">
          <h3 class="panel-title">Recent Reviews</h3>
          ${listHtml}
        </div>
      `;

      const starPicker = document.getElementById('starPicker');
      const ratingInput = document.getElementById('reviewRatingInput');
      if (starPicker && ratingInput) {
        starPicker.addEventListener('click', (e) => {
          const btn = e.target.closest('.star-pick-btn');
          if (!btn) return;
          const val = Number(btn.dataset.star);
          ratingInput.value = String(val);
          starPicker.querySelectorAll('.star-pick-btn').forEach((b) => {
            b.classList.toggle('active', Number(b.dataset.star) <= val);
          });
        });
      }

      const reviewForm = document.getElementById('reviewForm');
      if (reviewForm) {
        reviewForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const submitBtn = document.getElementById('submitReviewBtn');
          const alertBox = document.getElementById('reviewFormAlert');
          submitBtn.disabled = true;
          submitBtn.textContent = 'Saving...';
          alertBox.style.display = 'none';

          try {
            await FreshMart.request(`/api/products/${productId}/reviews`, {
              method: 'POST',
              body: JSON.stringify({
                rating: Number(ratingInput.value),
                comment: document.getElementById('reviewCommentInput').value.trim()
              })
            });
            FreshMart.showToast('Thank you! Your review has been published.');
            await loadAndRenderReviews(currentProduct);
          } catch (err) {
            alertBox.className = 'alert alert-error';
            alertBox.textContent = err.message;
            alertBox.style.display = 'block';
            submitBtn.disabled = false;
            submitBtn.textContent = 'Submit Review';
          }
        });
      }
    } catch {
      reviewsSection.style.display = 'none';
    }
  }

  try {
    const product = await FreshMart.request(`/api/products/${productId}`);
    document.title = `${product.name} - FreshMart`;

    breadcrumbCategory.textContent = product.category;
    breadcrumbCategory.href = `/index.html?category=${encodeURIComponent(product.category)}#catalog`;
    breadcrumbName.textContent = product.name;

    const outOfStock = product.stock <= 0;
    const promo = FreshMart.getPromoMeta(product);
    const compareAtPrice = promo.discountPercent
      ? (product.price / (1 - promo.discountPercent / 100)).toFixed(2)
      : null;
    const isSaved = FreshMart.wishlistIds.has(product.id);
    const detailMediaHtml = product.image
      ? `<img src="${FreshMart.escapeHtml(product.image)}" alt="${FreshMart.escapeHtml(product.name)}" onerror="FreshMart.handleImgError(this)" />`
      : FreshMart.renderUnavailablePlaceholder(product.name);
    let selectedQty = 1;

    container.innerHTML = `
      <div class="detail-card">
        <div class="detail-image-box">
          ${detailMediaHtml}
        </div>

        <div class="detail-info">
          <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
            <span class="badge">${FreshMart.escapeHtml(product.category)}</span>
            ${promo.discountPercent ? `<span class="discount-badge">${promo.discountPercent}% OFF</span>` : ''}
          </div>
          <h1>${FreshMart.escapeHtml(product.name)}</h1>
          <div style="display: flex; align-items: center; gap: 1rem; flex-wrap: wrap;">
            <span class="rating" id="detailRatingValue">★ ${Number(product.rating).toFixed(1)} Customer Rating</span>
            <span class="detail-stock ${outOfStock ? 'out' : ''}">
              ${outOfStock ? 'Out of Stock' : `In Stock (${product.stock} available)`}
            </span>
          </div>

          <div class="detail-price-row">
            <span class="detail-price">${FreshMart.formatPrice(product.price)}</span>
            ${compareAtPrice ? `<span class="product-old-price" style="font-size: 1.1rem;">₹${compareAtPrice}</span>` : ''}
            <span style="color: var(--text-muted); font-weight: 600;">per ${FreshMart.escapeHtml(product.unit)}</span>
          </div>

          <p class="detail-description">${FreshMart.escapeHtml(product.description)}</p>

          <div class="detail-specs">
            <div class="spec-box">
              <div class="spec-label">Brand</div>
              <div class="spec-value">${FreshMart.escapeHtml(product.brand || 'FreshMart Select')}</div>
            </div>
            <div class="spec-box">
              <div class="spec-label">Origin / Farm</div>
              <div class="spec-value">${FreshMart.escapeHtml(product.origin)}</div>
            </div>
            <div class="spec-box">
              <div class="spec-label">Pack Size</div>
              <div class="spec-value">${FreshMart.escapeHtml(product.unit)}</div>
            </div>
            <div class="spec-box">
              <div class="spec-label">Delivery</div>
              <div class="spec-value">Same-Day &amp; COD Eligible</div>
            </div>
          </div>

          <div class="detail-actions">
            <div class="qty-control" aria-label="Quantity selector">
              <button type="button" id="qtyDecBtn" aria-label="Decrease quantity">-</button>
              <span id="qtyValue">1</span>
              <button type="button" id="qtyIncBtn" aria-label="Increase quantity">+</button>
            </div>

            <button
              type="button"
              class="btn btn-primary btn-lg"
              id="detailAddToCartBtn"
              ${outOfStock ? 'disabled' : ''}
            >
              ${outOfStock ? 'Currently Sold Out' : 'Add to Cart'}
            </button>

            <button
              type="button"
              class="btn btn-outline btn-lg wishlist-detail-btn ${isSaved ? 'saved' : ''}"
              id="detailWishlistBtn"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.1">
                <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>
              </svg>
              <span id="detailWishlistLabel">${isSaved ? 'Saved' : 'Wishlist'}</span>
            </button>

            <a href="/cart.html" class="btn btn-outline btn-lg">View Cart</a>
          </div>
        </div>
      </div>
    `;

    const qtyValueEl = document.getElementById('qtyValue');
    document.getElementById('qtyDecBtn')?.addEventListener('click', () => {
      if (selectedQty > 1) {
        selectedQty -= 1;
        qtyValueEl.textContent = String(selectedQty);
      }
    });

    document.getElementById('qtyIncBtn')?.addEventListener('click', () => {
      if (selectedQty < product.stock) {
        selectedQty += 1;
        qtyValueEl.textContent = String(selectedQty);
      }
    });

    const addBtn = document.getElementById('detailAddToCartBtn');
    addBtn?.addEventListener('click', async () => {
      addBtn.disabled = true;
      addBtn.textContent = 'Adding...';
      try {
        await FreshMart.addToCart(product.id, selectedQty);
        FreshMart.showToast(`Added ${selectedQty} × ${product.name} to cart`);
        addBtn.textContent = 'Added to Cart';
        setTimeout(() => {
          addBtn.textContent = 'Add to Cart';
          addBtn.disabled = false;
        }, 900);
      } catch (err) {
        FreshMart.showToast(err.message, 'error');
        addBtn.textContent = 'Add to Cart';
        addBtn.disabled = false;
      }
    });

    const wishBtn = document.getElementById('detailWishlistBtn');
    wishBtn?.addEventListener('click', async () => {
      try {
        const res = await FreshMart.toggleWishlist(product.id);
        wishBtn.classList.toggle('saved', res.saved);
        const svg = wishBtn.querySelector('svg');
        if (svg) svg.setAttribute('fill', res.saved ? 'currentColor' : 'none');
        document.getElementById('detailWishlistLabel').textContent = res.saved ? 'Saved' : 'Wishlist';
        FreshMart.showToast(res.saved ? `Saved "${product.name}" to Wishlist` : `Removed from Wishlist`);
      } catch (err) {
        FreshMart.showToast(err.message, 'error');
      }
    });

    await loadAndRenderReviews(product);

    const categoryItems = await FreshMart.request(
      `/api/products?category=${encodeURIComponent(product.category)}`
    );
    const related = categoryItems.filter((item) => item.id !== product.id).slice(0, 4);
    if (related.length > 0) {
      relatedSection.style.display = 'block';
      relatedGrid.innerHTML = related.map((item) => FreshMart.renderProductCard(item)).join('');
      FreshMart.bindAddToCartButtons(relatedGrid);
    }
  } catch (err) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>Product not found</h2>
        <p>${FreshMart.escapeHtml(err.message)}</p>
        <a href="/index.html" class="btn btn-primary">Browse All Groceries</a>
      </div>
    `;
  }
});
