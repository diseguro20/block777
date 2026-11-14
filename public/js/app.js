const blockerinoSharedHost = location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.hostname.endsWith('.vercel.app');
const blockerinoRequestedTenant = new URLSearchParams(location.search).get('tenant');
const blockerinoInitialTenant = blockerinoSharedHost
  ? String(blockerinoRequestedTenant || 'blockerino').toLowerCase().replace(/[^a-z0-9-]/g, '')
  : '';

const app = {
  tenantSlug: blockerinoInitialTenant,
  token: null,
  user: null,

  sessionScope(tenantSlug = this.tenantSlug) {
    return blockerinoSharedHost ? (tenantSlug || 'blockerino') : `host:${location.hostname.toLowerCase()}`;
  },

  init() {
    const sessionScope = this.sessionScope();
    this.token = localStorage.getItem(`token:${sessionScope}`) || (blockerinoSharedHost && this.tenantSlug === 'blockerino' ? localStorage.getItem('token') : null);
    this.syncViewport();
    window.addEventListener('resize', () => this.syncViewport(), { passive: true });
    window.addEventListener('orientationchange', () => window.setTimeout(() => this.syncViewport(), 120), { passive: true });
    window.visualViewport?.addEventListener('resize', () => this.syncViewport(), { passive: true });
    window.visualViewport?.addEventListener('scroll', () => this.syncViewport(), { passive: true });
    this.captureRef();
    this.preserveTenantLinks();
    this.bindForms();
    this.loadPublicPromotion();
    const registerButton = document.getElementById('landing-register-btn');
    if (registerButton) registerButton.hidden = Boolean(this.token);
    if (location.protocol === 'file:') {
      fetch('http://localhost:3001/api/health')
        .then(response => {
          if (response.ok) location.replace('http://localhost:3001/');
          else throw new Error();
        })
        .catch(() => this.showToast('Visual carregado. Inicie o servidor local para usar login, apostas e painéis.'));
    }
    if (!document.getElementById('landing-screen')) {
      if (this.token) {
        this.fetchUserDataOnly();
        this.startRealtimeSync();
      }
      return;
    }
    document.getElementById('nav-actions').style.display = this.token ? '' : 'none';
    if (this.token) this.loadUserData();
    else this.showScreen('landing-screen');
  },

  preserveTenantLinks() {
    if (!this.tenantSlug || this.tenantSlug === 'blockerino') return;
    document.querySelectorAll('a[href^="./"],a[href^="/"]').forEach(link => {
      const url = new URL(link.getAttribute('href'), location.origin);
      if (url.origin !== location.origin) return;
      url.searchParams.set('tenant', this.tenantSlug);
      link.href = `${url.pathname}${url.search}${url.hash}`;
    });
  },

  syncViewport() {
    const viewport = window.visualViewport;
    const height = Math.round(viewport?.height || window.innerHeight || document.documentElement.clientHeight);
    const offsetTop = Math.round(viewport?.offsetTop || 0);
    document.documentElement.style.setProperty('--app-height', `${height}px`);
    document.documentElement.style.setProperty('--viewport-offset-top', `${offsetTop}px`);
  },

  captureRef() {
    const params = new URLSearchParams(location.search);
    const refCode = String(params.get('ref') || '').trim().toLowerCase().slice(0, 100);
    const managerCode = String(params.get('manager') || '').trim().toLowerCase().slice(0, 100);
    this.attributionCapturePromise = Promise.resolve(null);
    if (refCode || managerCode) {
      try {
        localStorage.setItem(`attribution:${this.sessionScope()}`, JSON.stringify({ refCode: refCode || null, managerCode: managerCode || null, capturedAt: Date.now(), landingPath: `${location.pathname}${location.search}`.slice(0, 500) }));
      } catch (_) {}
      this.attributionCapturePromise = fetch('/api/auth/capture-attribution', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': this.tenantSlug },
        body: JSON.stringify({ ref: refCode || null, manager: managerCode || null })
      }).then(response => {
        if (!response.ok) throw new Error('Attribution capture failed');
        return response.json();
      }).catch(() => null);
    }
    try {
      localStorage.removeItem('ref');
      localStorage.removeItem('manager_code');
    } catch (_) {}
    const impersonateToken = params.get('impersonate_token') || params.get('auth_token');
    if (impersonateToken) {
      localStorage.setItem(`token:${this.sessionScope()}`, impersonateToken);
      if (blockerinoSharedHost && this.tenantSlug === 'blockerino') localStorage.setItem('token', impersonateToken);
      this.token = impersonateToken;
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  },

  getAttribution() {
    const key = `attribution:${this.sessionScope()}`;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      const maxAge = 30 * 24 * 60 * 60 * 1000;
      if (!saved?.capturedAt || Date.now() - Number(saved.capturedAt) > maxAge) { localStorage.removeItem(key); return {}; }
      return saved;
    } catch (_) { return {}; }
  },

  clearAttribution() {
    try { localStorage.removeItem(`attribution:${this.sessionScope()}`); } catch (_) {}
  },

  async loadPublicPromotion() {
    try {
      const tenantQuery = blockerinoSharedHost && this.tenantSlug ? `?tenant=${encodeURIComponent(this.tenantSlug)}` : '';
      const response = await fetch(`/api/wallet/promotion${tenantQuery}`, { cache: 'no-store', headers: { 'X-Tenant-Slug': this.tenantSlug } });
      if (!response.ok) return;
      const promo = await response.json();
      if (window.wallet) {
        wallet.promotion = { ...wallet.promotion, ...promo };
        wallet.updatePromoPreview();
      }
      if (!promo.promoEnabled) return;

      const percent = Number(promo.bonusPercent || 0);
      const minimum = Number(promo.bonusMinDeposit || 0);
      const bonus = Math.floor(minimum * percent / 100);
      const total = minimum + bonus;
      const minLabel = this.formatBRL(minimum);
      const bonusLabel = this.formatBRL(bonus);
      const totalLabel = this.formatBRL(total);
      const rollover = Number(promo.rolloverMultiplier || 1);

      const setText = (id, text) => {
        const element = document.getElementById(id);
        if (element) element.textContent = text;
      };
      setText('hero-promo-eyebrow', `OFERTA ATIVA · ${percent}% DE BÔNUS`);
      const title = document.getElementById('hero-promo-title');
      if (title) title.innerHTML = `Deposite<br><em>${minLabel}.</em><br>Jogue com ${totalLabel}.`;
      setText('hero-promo-copy', `O depósito mínimo continua em R$ 20,00. A partir de ${minLabel}, receba ${percent}% de bônus automático e entre no Blockerino com mais saldo para jogar.`);
      setText('hero-promo-terms', `Bônus promocional sujeito a rollover de ${rollover}x sobre o valor do bônus. Saques ficam indisponíveis até a conclusão do requisito. Consulte as regras na carteira.`);
      const cta = document.getElementById('hero-promo-cta');
      if (cta) cta.innerHTML = percent === 100
        ? 'Quero dobrar meu depósito <span>→</span>'
        : `Quero meus ${percent}% <span>→</span>`;
      const trust = document.getElementById('hero-promo-trust');
      if (trust) trust.innerHTML = `<b>+${percent}%</b> a partir de ${minLabel}`;
      setText('hero-example-deposit', minLabel);
      setText('hero-example-bonus', bonusLabel);
      setText('hero-example-total', `= ${totalLabel} PARA JOGAR`);
      setText('dashboard-promo-title', `${percent}% de bônus em depósitos a partir de ${minLabel}`);
      setText('dashboard-promo-copy', `${minLabel} viram ${totalLabel} para jogar. O progresso do rollover aparece na sua carteira.`);
      setText('deposit-promo-legal', `Oferta para depósitos a partir de ${minLabel}. Bônus de ${percent}% sujeito a rollover de ${rollover}x sobre o bônus. Saques permanecem bloqueados enquanto houver requisito pendente. Valores abaixo de ${minLabel} não recebem bônus.`);
    } catch (_) {}
  },

  formatPhone(value) {
    const digits = String(value || '').replace(/\D/g, '').slice(0, 11);
    if (!digits) return '';
    if (digits.length <= 2) return `(${digits}`;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
  },

  bindForms() {
    const login = document.getElementById('login-form');
    const register = document.getElementById('register-form');
    const resetRequest = document.getElementById('password-reset-request-form');
    const resetConfirm = document.getElementById('password-reset-confirm-form');
    const changePassword = document.getElementById('change-password-form');
    const phoneInput = document.getElementById('reg-phone-input');
    if (phoneInput) {
      phoneInput.addEventListener('input', (e) => {
        e.target.value = this.formatPhone(e.target.value);
      });
    }

    if (login) login.onsubmit = async (event) => {
      event.preventDefault();
      const form = new FormData(login);
      const btn = login.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Entrando...'; }
      try {
        const payload = Object.fromEntries(form);
        const data = await this.fetchAPI('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) });
        this.setSession(data);
        this.showToast('Login realizado com sucesso!');
      } catch (e) {
        this.showToast(e.message || 'Falha ao entrar.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Entrar'; }
      }
    };
    if (register) register.onsubmit = async (event) => {
      event.preventDefault();
      await this.attributionCapturePromise;
      const payload = Object.fromEntries(new FormData(register));
      const btn = register.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Criando conta...'; }
      const attribution = this.getAttribution();
      payload.referred_by = attribution.refCode || null;
      payload.manager_code = attribution.managerCode || null;
      if (payload.phone) {
        payload.phone = String(payload.phone).trim();
      }
      try {
        const data = await this.fetchAPI('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) });
        this.setSession(data);
        this.clearAttribution();
        this.showToast('Conta criada com sucesso! Faça seu primeiro depósito e aproveite.');
        this.openDepositModal(20);
      } catch (e) {
        this.showToast(e.message || 'Falha ao criar conta.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Criar minha conta'; }
      }
    };
    if (resetRequest) resetRequest.onsubmit = async event => {
      event.preventDefault();
      const payload = Object.fromEntries(new FormData(resetRequest));
      const confirmInput = document.getElementById('password-reset-confirmation');
      if (confirmInput && payload.newPassword !== confirmInput.value) {
        return this.showToast('As senhas não coincidem.');
      }
      if (!payload.newPassword || payload.newPassword.length < 6) {
        return this.showToast('A nova senha deve ter no mínimo 6 caracteres.');
      }
      const button = resetRequest.querySelector('button[type="submit"]');
      if (button) { button.disabled = true; button.textContent = 'Enviando...'; }
      try {
        const data = await this.fetchAPI('/api/auth/password-reset/request', { method: 'POST', body: JSON.stringify(payload) });
        resetRequest.reset();
        resetRequest.style.display = 'none';
        const successBox = document.getElementById('password-reset-success-box');
        if (successBox) successBox.style.display = 'block';
        this.showToast(data.message || 'Solicitação enviada com sucesso!');
      } catch (error) { this.showToast(error.message); }
      finally { if (button) { button.disabled = false; button.textContent = 'Solicitar alteração de senha'; } }
    };
    if (changePassword) changePassword.onsubmit = async event => {
      event.preventDefault();
      const payload = Object.fromEntries(new FormData(changePassword));
      if (payload.newPassword !== document.getElementById('change-password-confirmation').value) return this.showToast('As senhas não coincidem.');
      const button = changePassword.querySelector('button[type="submit"]');
      if (button) { button.disabled = true; button.textContent = 'Salvando...'; }
      try {
        const data = await this.fetchAPI('/api/auth/change-password', { method: 'POST', body: JSON.stringify(payload) });
        changePassword.reset(); this.closeModal('change-password-modal'); this.showToast(data.message);
      } catch (error) { this.showToast(error.message); }
      finally { if (button) { button.disabled = false; button.textContent = 'Salvar nova senha'; } }
    };
  },

  persistSession(data) {
    const responseTenant = String(data.user?.tenant_id || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (this.tenantSlug && responseTenant && responseTenant !== this.tenantSlug) {
      throw new Error('A sessão recebida pertence a outra operação.');
    }
    if (!this.tenantSlug && responseTenant) this.tenantSlug = responseTenant;
    this.token = data.token;
    this.user = data.user;
    localStorage.setItem(`token:${this.sessionScope()}`, data.token);
    if (blockerinoSharedHost && this.tenantSlug === 'blockerino') localStorage.setItem('token', data.token);
  },

  setSession(data) {
    this.persistSession(data);
    this.closeModal('auth-modal');
    this.loadUserData();
  },

  async fetchAPI(url, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(this.tenantSlug ? { 'X-Tenant-Slug': this.tenantSlug } : {}), ...(options.headers || {}) };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    try {
      const response = await fetch(url, { ...options, headers });
      const text = await response.text();
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch (_) { throw new Error('Resposta inválida do servidor.'); }
      if (!response.ok) throw new Error(data.error || 'Não foi possível concluir esta ação.');
      return data;
    } catch (error) {
      this.showToast(error.message || 'Falha de conexão.');
      throw error;
    }
  },

  async fetchUserDataOnly() {
    try { this.user = await this.fetchAPI('/api/auth/me'); this.updateBalanceDisplays(); } catch (_) {}
  },

  startRealtimeSync() {
    if (this.syncTimer) clearInterval(this.syncTimer);
    const sync = async () => {
      if (!this.token) return;
      try {
        const freshUser = await this.fetchAPI('/api/auth/me');
        if (freshUser && (freshUser.uid || freshUser.id)) {
          const oldBalance = this.user ? Number(this.user.balance || 0) : null;
          const newBalance = Number(freshUser.balance || 0);
          this.user = { ...(this.user || {}), ...freshUser };
          this.updateBalanceDisplays();
          if (oldBalance !== null && newBalance > oldBalance) {
            const diff = newBalance - oldBalance;
            this.showToast(`🎉 Saldo atualizado: +${this.formatBRL(diff)}!`);
          }
        }
      } catch (_) {}
    };
    this.syncTimer = setInterval(sync, 4000);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') sync();
    });
  },

  async loadUserData(navigate = true) {
    try {
      this.user = await this.fetchAPI('/api/auth/me');
      this.updateBalanceDisplays();
      this.startRealtimeSync();
      const adminLink = document.getElementById('btn-admin-link');
      if (adminLink) adminLink.style.display = ['admin', 'super_admin', 'tenant_admin'].includes(this.user.role) ? '' : 'none';
      const managerLink = document.getElementById('btn-manager-link');
      if (managerLink) managerLink.style.display = this.user.role === 'manager' ? '' : 'none';
      const registerButton = document.getElementById('landing-register-btn');
      if (registerButton) registerButton.hidden = true;
      document.getElementById('nav-actions').style.display = '';
      if (navigate) this.showScreen('menu-screen');
      await this.loadDashboard();
    } catch (_) { this.logout(false); }
  },

  async loadDashboard() {
    if (!this.user || !document.getElementById('dashboard-name')) return;
    document.getElementById('dashboard-name').textContent = this.user.username || 'jogador';
    try {
      const data = await this.fetchAPI('/api/dashboard');
      document.getElementById('dashboard-return').textContent = this.formatBRL(data.totalPayouts || 0);
      document.getElementById('dashboard-games').textContent = data.totalGames || 0;
      document.getElementById('dashboard-best').textContent = `${Number(data.bestMultiplier || 1).toFixed(2)}x`;
      this.renderRecent(data.recent || []);
    } catch (_) {
      this.renderRecent([]);
    }
  },

  renderRecent(items) {
    const root = document.getElementById('recent-activity');
    if (!root) return;
    if (!items.length) {
      root.innerHTML = '<div class="empty-state">Sua primeira partida está a um clique de distância.</div>';
      return;
    }
    root.innerHTML = items.slice(0, 6).map(tx => {
      const positive = Number(tx.amount) > 0;
      const label = ({ bet: 'Aposta', win: 'Resgate', deposit: 'Depósito', deposit_bonus: 'Bônus promocional', bonus_unlock: 'Bônus liberado', withdraw: 'Saque', affiliate_redeem: 'Comissão' })[tx.type] || 'Movimentação';
      return `<div class="activity-item"><span class="activity-icon">${positive ? '↗' : '↙'}</span><div><b>${label}</b><span>${this.formatDate(tx.created_at)}</span></div><strong class="activity-amount" style="color:${positive ? 'var(--success)' : 'var(--text)'}">${positive ? '+' : ''}${this.formatBRL(tx.amount)}</strong></div>`;
    }).join('');
  },

  showScreen(id) {
    document.querySelectorAll('.screen').forEach(screen => screen.classList.remove('active'));
    const target = document.getElementById(id);
    if (target) target.classList.add('active');
    document.body.classList.toggle('game-active', id === 'game-screen');
    this.syncPlayerChrome(id);
    if (id === 'landing-screen' && window.game) setTimeout(() => game.initLandingDemo(), 50);
    if (id === 'game-screen' && window.game) setTimeout(() => game.init(), 20);
    if (id === 'wallet-screen' && window.wallet) wallet.loadWallet();
    const behavior = id === 'game-screen' ? 'auto' : 'smooth';
    window.scrollTo({ top: 0, left: 0, behavior });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  },

  goHome() { this.showScreen(this.token ? 'menu-screen' : 'landing-screen'); },
  syncPlayerChrome(screenId) {
    const nav = document.getElementById('player-bottom-nav');
    if (!nav) return;
    nav.hidden = !this.token || screenId === 'landing-screen' || screenId === 'game-screen';
    nav.querySelectorAll('[data-player-tab]').forEach(item => item.classList.remove('active'));
    const active = screenId === 'wallet-screen' ? 'wallet' : screenId === 'menu-screen' ? 'play' : '';
    if (active) nav.querySelector(`[data-player-tab="${active}"]`)?.classList.add('active');
  },
  openWalletTab(tab = 'deposit') {
    if (tab === 'deposit') {
      this.openDepositModal(20);
      return;
    }
    this.showScreen('wallet-screen');
    window.setTimeout(() => {
      window.wallet?.toggleTab(tab);
      const nav = document.getElementById('player-bottom-nav');
      nav?.querySelectorAll('[data-player-tab]').forEach(item => item.classList.remove('active'));
      nav?.querySelector(`[data-player-tab="${tab === 'withdraw' ? 'withdraw' : 'wallet'}"]`)?.classList.add('active');
    }, 30);
  },
  openDepositModal(defaultAmount = 20) {
    if (!this.token) {
      this.openAuth('register');
      return;
    }
    this.closeModal('profile-modal');
    this.closeModal('auth-modal');
    const modal = document.getElementById('deposit-modal');
    if (modal) {
      modal.classList.add('active');
      window.wallet?.initDepositModal(defaultAmount);
    }
  },
  closeDepositModal() {
    this.closeModal('deposit-modal');
    window.wallet?.stopDepositModalPolling();
  },
  showPlayerProfile() {
    this.showScreen('menu-screen');
    this.loadDashboard();
    document.getElementById('profile-modal')?.classList.add('active');
    const nav = document.getElementById('player-bottom-nav');
    nav?.querySelectorAll('[data-player-tab]').forEach(item => item.classList.remove('active'));
    nav?.querySelector('[data-player-tab="profile"]')?.classList.add('active');
  },
  closePlayerProfile() {
    this.closeModal('profile-modal');
    this.syncPlayerChrome('menu-screen');
  },
  toggleMobileMenu() { document.getElementById('nav-actions')?.classList.toggle('open'); },
  openAuth(tab = 'login') { this.toggleAuthTab(tab); document.getElementById('auth-modal')?.classList.add('active'); },
  openPasswordRecovery() {
    this.closeModal('auth-modal');
    const request = document.getElementById('password-reset-request-form');
    const confirm = document.getElementById('password-reset-confirm-form');
    if (request) request.hidden = false;
    if (confirm) confirm.hidden = true;
    document.getElementById('password-recovery-modal')?.classList.add('active');
  },
  openChangePassword() { this.closePlayerProfile(); document.getElementById('change-password-modal')?.classList.add('active'); },
  closeModal(id) { document.getElementById(id)?.classList.remove('active'); },

  toggleAuthTab(tab) {
    const isLogin = tab === 'login';
    const login = document.getElementById('login-form');
    const register = document.getElementById('register-form');
    if (login) login.hidden = !isLogin;
    if (register) register.hidden = isLogin;
    document.getElementById('tab-login-btn')?.classList.toggle('active', isLogin);
    document.getElementById('tab-reg-btn')?.classList.toggle('active', !isLogin);
  },

  updateBalanceDisplays() {
    if (!this.user) return;
    ['nav-balance', 'wallet-balance-val', 'dashboard-balance', 'profile-balance-value', 'game-balance'].forEach(id => {
      const element = document.getElementById(id);
      if (element) element.textContent = this.formatBRL(this.user.balance || 0);
    });
    const avatar = document.querySelector('.avatar');
    const initial = String(this.user.username || 'J').trim().charAt(0).toUpperCase();
    if (avatar) avatar.textContent = initial;
    const profileAvatar = document.getElementById('profile-avatar');
    if (profileAvatar) profileAvatar.textContent = initial;
  },

  logout(showMessage = true) {
    if (this.syncTimer) { clearInterval(this.syncTimer); this.syncTimer = null; }
    this.token = null; this.user = null; localStorage.removeItem(`token:${this.sessionScope()}`);
    if (blockerinoSharedHost && this.tenantSlug === 'blockerino') localStorage.removeItem('token');
    const nav = document.getElementById('nav-actions');
    if (nav) nav.style.display = 'none';
    const registerButton = document.getElementById('landing-register-btn');
    if (registerButton) registerButton.hidden = false;
    if (document.getElementById('landing-screen')) this.showScreen('landing-screen');
    if (showMessage) this.showToast('Sessão encerrada.');
  },

  formatBRL(cents = 0) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(cents) / 100);
  },
  formatDate(value) {
    if (value === null || value === undefined || value === '') return 'Data não informada';

    let timestamp = value;
    if (typeof value?.toDate === 'function') timestamp = value.toDate();
    else {
      const seconds = Number(value?.seconds ?? value?._seconds);
      const nanoseconds = Number(value?.nanoseconds ?? value?._nanoseconds ?? 0);
      if (Number.isFinite(seconds)) timestamp = (seconds * 1000) + (Number.isFinite(nanoseconds) ? nanoseconds / 1e6 : 0);
      else if (typeof value === 'number') timestamp = value < 1e12 ? value * 1000 : value;
      else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
        const numeric = Number(value);
        timestamp = numeric < 1e12 ? numeric * 1000 : numeric;
      }
    }

    const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return 'Data não informada';
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(date).replace(',', '');
  },
  showToast(message) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div'); toast.className = 'toast'; toast.textContent = message;
    container.appendChild(toast); setTimeout(() => toast.remove(), 4200);
  }
};
document.addEventListener('DOMContentLoaded', () => app.init());
