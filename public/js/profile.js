/**
 * FreshMart User Profile Controller
 */

document.addEventListener('DOMContentLoaded', async () => {
  const profileRoot = document.getElementById('profileRoot');

  if (!FreshMart.isLoggedIn()) {
    profileRoot.innerHTML = `
      <div class="empty-state">
        <h2>Sign in to manage your profile</h2>
        <p>Save your phone number and delivery address for faster checkout.</p>
        <a href="/auth.html?redirect=/profile.html" class="btn btn-primary btn-lg">Sign In</a>
      </div>
    `;
    return;
  }

  try {
    const profile = await FreshMart.request('/api/profile');

    profileRoot.innerHTML = `
      <div class="two-col-layout">
        <form class="panel" id="profileForm">
          <h2 class="panel-title">Personal &amp; Delivery Information</h2>
          <div id="profileMsg" style="display: none;"></div>

          <div class="form-grid-2">
            <div class="form-group">
              <label for="profName">Full Name</label>
              <input type="text" id="profName" class="form-control" value="${FreshMart.escapeHtml(profile.name)}" required minlength="2" />
            </div>
            <div class="form-group">
              <label for="profEmail">Email Address</label>
              <input type="email" id="profEmail" class="form-control" value="${FreshMart.escapeHtml(profile.email)}" disabled />
            </div>
          </div>

          <div class="form-grid-2">
            <div class="form-group">
              <label for="profPhone">Phone Number</label>
              <input type="tel" id="profPhone" class="form-control" value="${FreshMart.escapeHtml(profile.phone || '')}" placeholder="e.g. 9876543210" />
            </div>
            <div class="form-group">
              <label for="profCity">City</label>
              <input type="text" id="profCity" class="form-control" value="${FreshMart.escapeHtml(profile.city || '')}" placeholder="e.g. Bengaluru" />
            </div>
          </div>

          <div class="form-group">
            <label for="profAddress">Default Street Address</label>
            <input type="text" id="profAddress" class="form-control" value="${FreshMart.escapeHtml(profile.defaultAddress || '')}" placeholder="Flat / Street / Area" />
          </div>

          <div class="form-group">
            <label for="profPostal">Postal / PIN Code</label>
            <input type="text" id="profPostal" class="form-control" value="${FreshMart.escapeHtml(profile.postalCode || '')}" placeholder="e.g. 560001" />
          </div>

          <button type="submit" class="btn btn-primary" id="saveProfileBtn">Save Profile</button>
        </form>

        <div class="panel">
          <h2 class="panel-title">Account Security</h2>
          <div style="margin-bottom: 1rem; font-size: 0.9rem; color: var(--text-muted);">
            Account Role: <span class="status-pill">${FreshMart.escapeHtml(profile.role)}</span><br/>
            Member Since: <strong>${new Date(profile.createdAt).toLocaleDateString()}</strong>
          </div>

          <form id="passwordForm">
            <div id="passMsg" style="display: none;"></div>
            <div class="form-group">
              <label for="currPass">Current Password</label>
              <input type="password" id="currPass" class="form-control" required />
            </div>
            <div class="form-group">
              <label for="newPass">New Password</label>
              <input type="password" id="newPass" class="form-control" required minlength="6" />
            </div>
            <button type="submit" class="btn btn-outline">Update Password</button>
          </form>
        </div>
      </div>
    `;

    document.getElementById('profileForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('profileMsg');
      msg.style.display = 'none';
      try {
        const updated = await FreshMart.request('/api/profile', {
          method: 'PUT',
          body: JSON.stringify({
            name: document.getElementById('profName').value.trim(),
            phone: document.getElementById('profPhone').value.trim(),
            defaultAddress: document.getElementById('profAddress').value.trim(),
            city: document.getElementById('profCity').value.trim(),
            postalCode: document.getElementById('profPostal').value.trim()
          })
        });
        const stored = FreshMart.getUser();
        if (stored) {
          FreshMart.setSession(FreshMart.getToken(), { ...stored, name: updated.name });
        }
        msg.className = 'alert alert-success';
        msg.textContent = 'Profile updated successfully.';
        msg.style.display = 'block';
        FreshMart.showToast('Profile saved');
      } catch (err) {
        msg.className = 'alert alert-error';
        msg.textContent = err.message;
        msg.style.display = 'block';
      }
    });

    document.getElementById('passwordForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('passMsg');
      msg.style.display = 'none';
      try {
        await FreshMart.request('/api/profile/password', {
          method: 'PUT',
          body: JSON.stringify({
            currentPassword: document.getElementById('currPass').value,
            newPassword: document.getElementById('newPass').value
          })
        });
        document.getElementById('passwordForm').reset();
        msg.className = 'alert alert-success';
        msg.textContent = 'Password updated securely.';
        msg.style.display = 'block';
        FreshMart.showToast('Password updated');
      } catch (err) {
        msg.className = 'alert alert-error';
        msg.textContent = err.message;
        msg.style.display = 'block';
      }
    });
  } catch (err) {
    profileRoot.innerHTML = `<div class="alert alert-error">${FreshMart.escapeHtml(err.message)}</div>`;
  }
});
