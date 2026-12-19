/**
 * FreshMart Home Page Controller
 * Handles dynamic categories, Smart Universal Search, multi-filters, and Load More pagination.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const productGrid = document.getElementById('productGrid');
  const specialOffersGrid = document.getElementById('specialOffersGrid');
  const bestSellersGrid = document.getElementById('bestSellersGrid');
  const categoryBar = document.getElementById('categoryBar');
  const categoryCardsGrid = document.getElementById('categoryCardsGrid');
  const headerCategoryNav = document.getElementById('headerCategoryNav');
  const resultsCount = document.getElementById('resultsCount');
  const sortSelect = document.getElementById('sortSelect');
  const priceFilterSelect = document.getElementById('priceFilterSelect');
  const ratingFilterSelect = document.getElementById('ratingFilterSelect');
  const inStockOnlyCheckbox = document.getElementById('inStockOnlyCheckbox');
  const clearFiltersBtn = document.getElementById('clearFiltersBtn');
  const searchForm = document.getElementById('searchForm');
  const searchInput = document.getElementById('searchInput');
  const loadMoreWrap = document.getElementById('loadMoreWrap');
  const loadMoreBtn = document.getElementById('loadMoreBtn');
  const loadMoreMeta = document.getElementById('loadMoreMeta');

  const PAGE_SIZE = 24;
  const params = new URLSearchParams(window.location.search);
  let activeCategory = params.get('category') || 'All';
  let activeSearch = params.get('search') || '';
  let currentPage = 1;
  let totalMatching = 0;
  let loadedItems = [];

  if (activeSearch && searchInput) {
    searchInput.value = activeSearch;
  }

  function syncCategoryActiveStates() {
    categoryBar?.querySelectorAll('.category-pill').forEach((pill) => {
      pill.classList.toggle('active', pill.dataset.category === activeCategory);
    });
    categoryCardsGrid?.querySelectorAll('.category-card').forEach((card) => {
      card.classList.toggle('active', card.dataset.category === activeCategory);
    });
    headerCategoryNav?.querySelectorAll('.category-nav-item').forEach((item) => {
      item.classList.toggle('active', item.dataset.category === activeCategory);
    });
  }

  async function syncDynamicCategoriesFromDb() {
    try {
      const dbCats = await FreshMart.request('/api/categories');
      if (!categoryBar || !Array.isArray(dbCats)) return;
      const existingSet = new Set(
        [...categoryBar.querySelectorAll('.category-pill')].map((el) => el.dataset.category)
      );
      for (const row of dbCats) {
        if (!existingSet.has(row.category)) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'category-pill';
          btn.dataset.category = row.category;
          btn.textContent = row.category;
          categoryBar.appendChild(btn);
        }
      }
      syncCategoryActiveStates();
    } catch {
      // Keep default pills if categories call fails
    }
  }

  function resetAllFilters() {
    activeCategory = 'All';
    activeSearch = '';
    if (searchInput) searchInput.value = '';
    if (priceFilterSelect) priceFilterSelect.value = '';
    if (ratingFilterSelect) ratingFilterSelect.value = '';
    if (inStockOnlyCheckbox) inStockOnlyCheckbox.checked = false;
    if (sortSelect) sortSelect.value = 'featured';
    syncCategoryActiveStates();
    loadCatalogProducts(true);
  }

  function renderCatalogProducts(hasMore) {
    if (loadedItems.length === 0) {
      resultsCount.textContent = 'No matching products found in our catalogue';
      loadMoreWrap.style.display = 'none';
      const detail = activeSearch ? ` for "${FreshMart.escapeHtml(activeSearch)}"` : '';
      productGrid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon-circle" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          </div>
          <h2>No matching products found</h2>
          <p>We could not find any active products${detail} matching your selected filters.</p>
          <button type="button" class="btn btn-primary" id="resetFiltersEmptyBtn">Reset Search &amp; Filters</button>
        </div>
      `;
      document.getElementById('resetFiltersEmptyBtn')?.addEventListener('click', resetAllFilters);
      return;
    }

    const label = activeCategory === 'All' ? 'all categories' : activeCategory;
    const searchLabel = activeSearch ? ` matching "${activeSearch}"` : '';
    resultsCount.textContent = `Showing ${loadedItems.length} of ${totalMatching} product${totalMatching === 1 ? '' : 's'} in ${label}${searchLabel}`;

    productGrid.innerHTML = loadedItems.map((p) => FreshMart.renderProductCard(p)).join('');
    FreshMart.bindAddToCartButtons(productGrid);

    if (hasMore) {
      loadMoreWrap.style.display = 'flex';
      loadMoreMeta.textContent = `Showing ${loadedItems.length} of ${totalMatching} products`;
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = 'Load More Products';
    } else if (totalMatching > PAGE_SIZE) {
      loadMoreWrap.style.display = 'flex';
      loadMoreMeta.textContent = `All ${totalMatching} matching products displayed`;
      loadMoreBtn.style.display = 'none';
    } else {
      loadMoreWrap.style.display = 'none';
    }
    if (hasMore) {
      loadMoreBtn.style.display = 'inline-flex';
    }
  }

  async function loadCatalogProducts(resetPage = true) {
    if (resetPage) {
      currentPage = 1;
      loadedItems = [];
      resultsCount.textContent = 'Searching FreshMart database...';
    } else {
      loadMoreBtn.disabled = true;
      loadMoreBtn.textContent = 'Loading...';
    }

    try {
      const query = new URLSearchParams();
      query.set('page', String(currentPage));
      query.set('limit', String(PAGE_SIZE));

      if (activeCategory && activeCategory !== 'All') {
        query.set('category', activeCategory);
      }
      if (activeSearch) {
        query.set('search', activeSearch);
      }
      if (priceFilterSelect && priceFilterSelect.value) {
        const [minP, maxP] = priceFilterSelect.value.split('-');
        if (minP !== '') query.set('minPrice', minP);
        if (maxP !== '') query.set('maxPrice', maxP);
      }
      if (ratingFilterSelect && ratingFilterSelect.value) {
        query.set('minRating', ratingFilterSelect.value);
      }
      if (inStockOnlyCheckbox && inStockOnlyCheckbox.checked) {
        query.set('inStock', 'true');
      }
      if (sortSelect && sortSelect.value !== 'featured') {
        query.set('sort', sortSelect.value);
      }

      const data = await FreshMart.request(`/api/products?${query.toString()}`);
      totalMatching = data.total;
      loadedItems = resetPage ? data.items : [...loadedItems, ...data.items];
      renderCatalogProducts(data.hasMore);
    } catch (err) {
      resultsCount.textContent = 'Failed to load products';
      productGrid.innerHTML = `
        <div class="alert alert-error" style="grid-column: 1 / -1;">
          ${FreshMart.escapeHtml(err.message)}
        </div>
      `;
    }
  }

  async function loadShowcaseSections() {
    try {
      const allItems = await FreshMart.request('/api/products');

      if (specialOffersGrid) {
        const offers = allItems
          .filter((item) => FreshMart.getPromoMeta(item).discountPercent)
          .slice(0, 4);
        specialOffersGrid.innerHTML = offers.map((p) => FreshMart.renderProductCard(p)).join('');
        FreshMart.bindAddToCartButtons(specialOffersGrid);
      }

      if (bestSellersGrid) {
        const bestSellers = allItems
          .filter((item) => FreshMart.getPromoMeta(item).bestSeller)
          .slice(0, 4);
        bestSellersGrid.innerHTML = bestSellers.map((p) => FreshMart.renderProductCard(p)).join('');
        FreshMart.bindAddToCartButtons(bestSellersGrid);
      }
    } catch {
      // Showcase fails silently if catalog handles error
    }
  }

  function applyCategorySelection(category, scrollToCatalog = false) {
    activeCategory = category;
    syncCategoryActiveStates();
    loadCatalogProducts(true);
    if (scrollToCatalog) {
      document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
    }
  }

  categoryBar?.addEventListener('click', (e) => {
    const pill = e.target.closest('.category-pill');
    if (!pill) return;
    applyCategorySelection(pill.dataset.category, false);
  });

  categoryCardsGrid?.addEventListener('click', (e) => {
    const card = e.target.closest('.category-card');
    if (!card) return;
    applyCategorySelection(card.dataset.category, true);
  });

  headerCategoryNav?.addEventListener('click', (e) => {
    const link = e.target.closest('.category-nav-item');
    if (!link) return;
    e.preventDefault();
    applyCategorySelection(link.dataset.category, true);
  });

  document.querySelectorAll('.promo-filter-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      applyCategorySelection(link.dataset.category, true);
    });
  });

  sortSelect?.addEventListener('change', () => loadCatalogProducts(true));
  priceFilterSelect?.addEventListener('change', () => loadCatalogProducts(true));
  ratingFilterSelect?.addEventListener('change', () => loadCatalogProducts(true));
  inStockOnlyCheckbox?.addEventListener('change', () => loadCatalogProducts(true));
  clearFiltersBtn?.addEventListener('click', resetAllFilters);

  loadMoreBtn?.addEventListener('click', () => {
    currentPage += 1;
    loadCatalogProducts(false);
  });

  if (searchForm) {
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      activeSearch = searchInput.value.trim();
      loadCatalogProducts(true);
      document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
    });
  }

  syncCategoryActiveStates();
  await FreshMart.refreshWishlistState();
  await Promise.all([
    syncDynamicCategoriesFromDb(),
    loadShowcaseSections(),
    loadCatalogProducts(true)
  ]);
});
