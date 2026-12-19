/**
 * FreshMart Wishlist Page Controller
 */

document.addEventListener('DOMContentLoaded', async () => {
  const wishlistRoot = document.getElementById('wishlistRoot');

  async function renderWishlist() {
    try {
      const items = await FreshMart.getWishlist();
      if (!items || items.length === 0) {
        wishlistRoot.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon-circle" aria-hidden="true">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
            </div>
            <h2>Your Wishlist is empty</h2>
            <p>Tap the heart icon on any grocery item to save it here for quick reordering.</p>
            <a href="/index.html" class="btn btn-primary btn-lg">Explore FreshMart</a>
          </div>
        `;
        return;
      }

      wishlistRoot.innerHTML = `
        <div class="product-grid" style="margin-bottom: 2.5rem;">
          ${items.map((p) => FreshMart.renderProductCard(p)).join('')}
        </div>
      `;

      FreshMart.bindAddToCartButtons(wishlistRoot, {
        onWishlistChange: async () => {
          await renderWishlist();
        }
      });
    } catch (err) {
      wishlistRoot.innerHTML = `<div class="alert alert-error">${FreshMart.escapeHtml(err.message)}</div>`;
    }
  }

  await renderWishlist();
});
