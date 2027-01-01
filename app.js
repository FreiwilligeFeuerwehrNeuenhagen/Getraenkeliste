const FALLBACK_DRINKS = [
  ['Alkoholfreies Bier', 1, '🍺'],
  ['Budweiser', 1, '🍺'],
  ['Dose', .6, '🥫'],
  ['Krombacher', 1, '🍺'],
  ['Paulaner Spezi', 1, '🥤'],
  ['Porter', 1, '🍺'],
  ['Radeberger', 1, '🍺'],
  ['Radler', 1, '🍺'],
  ['Wasser', .5, '💧']
];

const cfg = window.APP_CONFIG || {};

const online = !!(
  cfg.SUPABASE_URL &&
  cfg.SUPABASE_ANON_KEY &&
  window.supabase
);

const db = online
  ? window.supabase.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_ANON_KEY
    )
  : null;

let state = {
  screen: 'app-login',
  appUnlocked: false,
  appUnlockPending: false,
  tab: 'drinks',
  adminTab: 'menu',
  cashbook: null,
  fridge: null,
  fridgeBusy: false,
  fridgeError: '',
  fridgeView: 'stock',
  fridgeHistoryLimit: 25,
  fridgeGeneration: 0,
  cashbookToken: null,
  cashbookError: '',
  cashbookBusy: false,
  cashbookGeneration: 0,
  cashbookHistoryLimit: 50,
  adminProfileId: null,
  adminBookingLimit: 30,
  adminProfileLoading: false,

  users: [],
  drinks: [],
  bookings: [],
  settlements: [],

  adminBookings: [],
  adminSettlements: [],
  corrections: [],
  adminCorrections: [],
  adminDataReady: false,

  user: null,
  pinSet: false,
  admin: false,

  paypalUrl: ''
};

let modal = null;
let toast = '';
let toastTimer = null;
let adminDialogResolve = null;

/* =========================
   HILFSFUNKTIONEN
========================= */

const euro = value =>
  Number(value || 0).toLocaleString('de-DE', {
    style: 'currency',
    currency: 'EUR'
  });

const esc = value =>
  String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);

function firstName(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)[0] || '';
}

function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!parts.length) return '?';

  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }

  return (
    parts[0].charAt(0) +
    parts[parts.length - 1].charAt(0)
  ).toUpperCase();
}

function formatDate(value) {
  if (!value) return '';

  return new Date(value).toLocaleString('de-DE', {
    dateStyle: 'short',
    timeStyle: 'short'
  });
}

async function hashPin(pin) {
  const data = new TextEncoder().encode(pin);
  const buffer = await crypto.subtle.digest(
    'SHA-256',
    data
  );

  return [...new Uint8Array(buffer)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function showToast(text) {
  toast = text;
  render();

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast = '';
    document.querySelector('.toast')?.remove();
  }, 1800);
}

/* =========================
   DATEN LADEN
========================= */

// Vor der Anmeldung keine personenbezogenen Daten abrufen.
function init() {
  render();
}

function validAccessPassword(value) {
  // 6–12 Zeichen, Groß-/Kleinschreibung bleibt erhalten.
  const length = Array.from(value).length;
  return length >= 6 && length <= 12 && !/[\s\p{Cc}]/u.test(value);
}

async function checkAppPin(event) {
  event?.preventDefault();
  if (state.appUnlocked || state.appUnlockPending) return;
  const field = document.querySelector('#appPin');
  const errorEl = document.querySelector('#appLoginError');
  const submit = document.querySelector('#appLoginSubmit');
  if (!field || !errorEl || !submit) return;
  const pin = field.value;
  if (!validAccessPassword(pin)) {
    errorEl.textContent = 'Bitte ein Passwort mit 6 bis 12 Zeichen ohne Leerzeichen eingeben.';
    return;
  }
  if (!online) {
    errorEl.textContent = 'Keine Datenbankverbindung. Bitte versuche es später erneut.';
    return;
  }
  state.appUnlockPending = true;
  field.disabled = true;
  submit.disabled = true;
  submit.textContent = 'Anmelden …';
  errorEl.textContent = '';
  try {
    const { data, error } = await db.rpc('check_app_pin', { p_pin: pin });
    if (error) throw error;
    if (data !== 'ok') {
      errorEl.textContent = data === 'blocked'
        ? 'Zu viele Fehlversuche. Bitte warte zwei Minuten.'
        : data === 'not_configured'
          ? 'Der App-Zugang wurde noch nicht eingerichtet. Bitte wende dich an den Admin.'
          : 'Das Passwort ist falsch. Bitte erneut versuchen.';
      field.value = '';
      return;
    }
    await Promise.all([loadUsers(), loadDrinks(), loadSettings()]);
    state.appUnlocked = true;
    state.screen = 'users';
    field.value = '';
    render();
  } catch (error) {
    console.error('App-Anmeldung fehlgeschlagen');
    errorEl.textContent = 'Anmeldung nicht möglich. Bitte versuche es später erneut.';
  } finally {
    state.appUnlockPending = false;
    field.disabled = false;
    submit.disabled = false;
    submit.textContent = 'Anmelden';
    if (!state.appUnlocked) field.focus();
  }
}

function lockApp() {
  clearFridge();
  endCashbookSession();
  clearCashbook();
  state.appUnlocked = false;
  state.appUnlockPending = false;
  state.screen = 'app-login';
  state.tab = 'drinks';
  state.adminTab = 'menu';
  state.adminProfileId = null;
  state.adminProfileLoading = false;
  state.admin = false;
  state.user = null;
  state.pinSet = false;
  state.users = [];
  state.drinks = [];
  state.bookings = [];
  state.settlements = [];
  state.corrections = [];
  state.adminBookings = [];
  state.adminSettlements = [];
  state.adminCorrections = [];
  state.userAccountReady = false;
  state.adminDataReady = false;
  state.paypalUrl = '';
  modal = null;
  toast = '';
  window.__pinCallback = null;
  render();
}

function appLoginScreen() {
  return `
    <section class="app-login">
      <div class="app-login-card">
        <div class="app-login-mark" aria-hidden="true">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="10" width="16" height="11" rx="2"/>
            <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>
          </svg>
        </div>
        <div class="section-heading">
          <h1>Willkommen</h1>
          <div class="yellow-line"></div>
        </div>
        <form onsubmit="checkAppPin(event)">
          <label for="appPin" class="field-label">Passwort</label>
          <input id="appPin" class="pin-input" type="password" inputmode="text"
                 autocapitalize="off" spellcheck="false" autocomplete="current-password" placeholder="••••••" required>
          <p id="appLoginError" role="alert" class="app-login-error"></p>
          <button id="appLoginSubmit" class="primary-button" type="submit">Anmelden</button>
        </form>
      </div>
    </section>
  `;
}

async function loadUsers() {
  const { data, error } = await db
    .from('users')
    .select('*')
    .order('name');

  if (error) {
    console.error(error);
    return;
  }

  state.users = data || [];
}

async function loadDrinks() {
  const { data, error } = await db
    .from('drinks')
    .select('*')
    .order('name');

  if (error) {
    console.error(error);
    return;
  }

  state.drinks = data || [];
}

async function loadSettings() {
  const { data, error } = await db
    .from('admin_settings')
    .select('paypal_url')
    .eq('id', 1)
    .maybeSingle();

  if (error) {
    console.error(error);
    return;
  }

  state.paypalUrl = data?.paypal_url || '';
}

// Alle Zeilen abrufen, auch bei mehr als 1000 Buchungen.
async function readAll(table, order, userId) {
  const size = 500;
  const rows = [];
  for (let start = 0; ; start += size) {
    let query = db.from(table).select('*');
    if (userId != null) query = query.eq('user_id', userId);
    const { data, error } = await query.order(order, { ascending: false })
      .order('id', { ascending: false }).range(start, start + size - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < size) return rows;
  }
}

async function loadUserAccount() {
  if (!state.user || !online) return;
  const id = state.user.id;
  try {
    const [bookings, settlements, corrections] = await Promise.all([
      readAll('bookings', 'created_at', id),
      readAll('settlements', 'settled_at', id),
      readAll('account_corrections', 'created_at', id)
    ]);
    if (state.user?.id !== id) return;
    Object.assign(state, { bookings, settlements, corrections });
    state.userAccountReady = true;
  } catch (error) {
    console.error(error);
    state.userAccountReady = false;
  }
}

async function loadAdminData() {
  state.adminDataReady = false;
  try {
    const [adminBookings, adminSettlements, adminCorrections] = await Promise.all([
      readAll('bookings', 'created_at'),
      readAll('settlements', 'settled_at'),
      readAll('account_corrections', 'created_at')
    ]);
    Object.assign(state, { adminBookings, adminSettlements, adminCorrections });
    state.adminDataReady = true;
  } catch (error) {
    console.error(error);
  }
}

/* =========================
   BERECHNUNGEN
========================= */

function bookingTotal(bookings) {
  return (bookings || [])
    .filter(booking => !booking.cancelled_at)
    .reduce(
      (sum, booking) =>
        sum + Number(booking.price || 0),
      0
    );
}

function paymentTotal(payments) {
  return (payments || []).reduce(
    (sum, payment) =>
      sum + Number(payment.total || 0),
    0
  );
}

function correctionTotal(rows) {
  return (rows || []).reduce((sum, row) => sum + Number(row.delta), 0);
}

function netBalance(bookings, payments, corrections) {
  return Math.round((bookingTotal(bookings) - paymentTotal(payments) +
    correctionTotal(corrections)) * 100) / 100;
}

function userBalance() {
  return netBalance(state.bookings, state.settlements, state.corrections);
}

function adminBalance(userId) {
  const belongs = row => String(row.user_id) === String(userId);
  return netBalance(state.adminBookings.filter(belongs),
    state.adminSettlements.filter(belongs),
    state.adminCorrections.filter(belongs));
}

function balanceLabel(balance) {
  if (balance < 0) return euro(Math.abs(balance)) + ' Guthaben';
  if (balance > 0) return euro(balance) + ' offen';
  return '0,00 € · Ausgeglichen';
}

/* =========================
   GRUNDLAYOUT
========================= */

function appShell(content) {
  return `
    <main class="shell">

      <header class="main-header">
        <div class="main-title">
          GETRÄNKE<span>LISTE</span>
        </div>

        <div class="main-subtitle">
          Freiwillige Feuerwehr Neuenhagen
          ${
            online && state.appUnlocked
              ? '<span class="online">● synchronisiert</span>'
              : ''
          }
        </div>
      </header>

      ${content}

      ${
        toast
          ? `<div class="toast">${esc(toast)}</div>`
          : ''
      }

      ${modal || ''}

    </main>
  `;
}

function render() {
  const root = document.querySelector('#app');

  if (!root) return;

  if (!state.appUnlocked || state.screen === 'app-login') {
    root.innerHTML = appShell(appLoginScreen());
    return;
  }

  if (state.screen === 'users') {
    root.innerHTML = appShell(userScreen());
    return;
  }

  if (state.screen === 'admin-login') {
    root.innerHTML = appShell(adminLoginScreen());
    return;
  }

  if (state.screen === 'admin') {
    root.innerHTML = appShell(adminScreen());
    return;
  }

  root.innerHTML = appShell(accountApp());
}

/* =========================
   NAMENSAUSWAHL
========================= */

function userScreen() {
  const users = [...state.users]
    .sort((a, b) =>
      String(a.name).localeCompare(
        String(b.name),
        'de'
      )
    )
    .map(user => `
      <button
        class="person-card"
        data-name="${esc(
          String(user.name).toLowerCase()
        )}"
        onclick="selectUser('${user.id}')"
      >
        <span class="person-initials">
          ${esc(initials(user.name))}
        </span>

        <span class="person-name">
          ${esc(user.name)}
        </span>
      </button>
    `)
    .join('');

  return `
    <section class="user-select">

      <div class="section-heading">
        <h1>Wer bist du?</h1>
        <div class="yellow-line"></div>
      </div>

      <input
        id="userSearch"
        class="user-search"
        type="search"
        placeholder="Name suchen …"
        autocomplete="off"
        oninput="filterUsers(this.value)"
      >

      <div class="person-grid">
        ${
          users ||
          '<p class="muted">Keine Benutzer gefunden.</p>'
        }
      </div>

      <button
        class="admin-entry"
        onclick="openAdminLogin()"
      >
        ⚙️ Admin
      </button>
      <button class="app-logout" onclick="lockApp()">Abmelden</button>

    </section>
  `;
}

function filterUsers(value) {
  const query = String(value || '')
    .toLowerCase()
    .trim();

  document
    .querySelectorAll('.person-card')
    .forEach(card => {
      const name = card.dataset.name || '';

      card.style.display =
        name.includes(query) ? '' : 'none';
    });
}

/* =========================
   BENUTZER ÖFFNEN
========================= */

async function selectUser(id) {
  if (!state.appUnlocked) return;
  const user = state.users.find(
    item => String(item.id) === String(id)
  );

  if (!user) return;

  state.user = user;
  state.pinSet = !!user.pin_hash;

  if (state.pinSet) {
    pinDialog(
      'PIN eingeben',
      'Deine vierstellige PIN',
      async pin => {
        const hash = await hashPin(pin);

        if (hash !== user.pin_hash) {
          showToast('PIN ist falsch');
          return false;
        }

        await enterUser();
        return true;
      }
    );

    return;
  }

  await enterUser();
}

async function enterUser() {
  state.screen = 'app';
  state.tab = 'drinks';
  modal = null;

  await loadUserAccount();
  render();
}

function backToUsers() {
  state.screen = 'users';
  state.tab = 'drinks';
  state.user = null;
  state.bookings = [];
  state.settlements = [];
  state.corrections = [];
  state.userAccountReady = false;
  modal = null;

  render();
}
/* =========================
   GETRÄNKE + KONTO
========================= */

function accountApp() {
  const total = userBalance();

  const drinks = state.drinks
    .filter(drink => drink.active !== false)
    .map(drink => `
      <button
        class="drink"
        onclick="book('${drink.id}')"
      >
        ${
  drink.image_url
    ? `
      <img
        class="drink-image"
        src="${esc(drink.image_url)}"
        alt="${esc(drink.name)}"
      >
    `
    : `
      <span class="drink-icon">
        ${esc(drink.icon || '🥤')}
      </span>
    `
}


        <strong>${esc(drink.name)}</strong>
        <b>${euro(drink.price)}</b>
      </button>
    `)
    .join('');

  const bookingRows = state.bookings
    .filter(booking => !booking.cancelled_at)
    .map(booking => `
      <div class="booking-row">
        <div>
          <strong>
            ${esc(booking.drink_name || 'Getränk')}
          </strong>

          <small>
            ${formatDate(booking.created_at)}
          </small>
        </div>

        <div class="booking-price">
          ${euro(booking.price)}

          ${
            canUndo(booking)
              ? `
                <button
                  class="undo-button"
                  onclick="undoBooking('${booking.id}')"
                  title="Stornieren"
                >
                  ↶
                </button>
              `
              : ''
          }
        </div>
      </div>
    `)
    .join('');

  const paymentRows = state.settlements
    .map(payment => `
      <div class="payment-row">
        <div>
          <strong>Zahlung</strong>

          <small>
            ${formatDate(payment.settled_at)}
            ${
              payment.payment_method
                ? ` · ${esc(payment.payment_method)}`
                : ''
            }
          </small>
        </div>

        <strong>
          − ${euro(payment.total)}
        </strong>
      </div>
    `)
    .join('');

  const correctionRows = state.corrections.map(row => `
    <div class="payment-row">
      <div>
        <strong>Kontokorrektur</strong>
        <small>${formatDate(row.created_at)} · Neuer Stand: ${esc(balanceLabel(Number(row.new_balance)))}</small>
      </div>
      <strong>${Number(row.delta) >= 0 ? '+' : '−'} ${euro(Math.abs(row.delta))}</strong>
    </div>
  `).join('');

  const drinksView = `
    <section class="app-content">

      <div class="app-topline">
        <button
          class="back-button"
          onclick="backToUsers()"
        >
          ← Zurück
        </button>

        <span class="current-user">
          ${esc(state.user?.name)}
        </span>
      </div>

      <h2>
        Hallo ${esc(firstName(state.user?.name))} 👋
      </h2>

      <p class="muted">
        Was möchtest du buchen?
      </p>

      <div class="drink-grid">
        ${drinks}
      </div>

    </section>
  `;

  const accountView = `
    <section class="app-content">

      <div class="app-topline">
        <button
          class="back-button"
          onclick="backToUsers()"
        >
          ← Zurück
        </button>

        <span class="current-user">
          ${esc(state.user?.name)}
        </span>
      </div>

      <h2>Dein Konto</h2>
      ${online && !state.userAccountReady ? '<p class="muted">Kontostand konnte nicht geladen werden. Bitte erneut öffnen.</p>' : ''}
      ${online && !state.userAccountReady ? '<div hidden>' : ''}

     <div class="balance-card ${total < 0 ? 'credit' : ''}">
  <small>
    ${total < 0 ? 'Dein Guthaben' : 'Offener Betrag'}
  </small>

  <strong>
    ${total < 0 ? '+ ' + euro(Math.abs(total)) : euro(total)}
  </strong>
</div>

    ${
  total > 0
    ? `
      <button
        class="paypal-button"
        onclick="openPaypal()"
      >
        <span>Mit PayPal bezahlen</span>
        <strong>${euro(total)}</strong>
      </button>

      <p class="payment-note">
        Auch Teilzahlungen sind möglich.
        Der Admin verbucht die Zahlung anschließend.
      </p>
    `
    : total < 0
      ? `
        <div class="paid-up">
          ✓ Dein Guthaben wird automatisch mit
          zukünftigen Getränken verrechnet.
        </div>
      `
      : `
        <div class="paid-up">
          ✓ Aktuell ist nichts offen.
        </div>
      `
}

      ${online && !state.userAccountReady ? '</div>' : ''}
      <div class="account-actions">
        ${
          state.pinSet
            ? `
              <button onclick="changePin()">
                PIN ändern
              </button>

              <button onclick="removePin()">
                PIN entfernen
              </button>
            `
            : `
              <button onclick="setPin()">
                PIN festlegen
              </button>
            `
        }
      </div>

      ${online && !state.userAccountReady ? '<div hidden>' : ''}
      <h3>Buchungen</h3>

      <div class="booking-list">
        ${
          bookingRows ||
          '<p class="muted">Noch keine Buchungen.</p>'
        }
      </div>

      ${correctionRows ? `<h3>Kontokorrekturen</h3><div class="payment-list">${correctionRows}</div>` : ''}
      ${ 
        paymentRows
          ? `
            <h3>Zahlungen</h3>
            <div class="payment-list">
              ${paymentRows}
            </div>
          `
          : ''
      }
      ${online && !state.userAccountReady ? '</div>' : ''}

    </section>
  `;

  return `
    ${
      state.tab === 'drinks'
        ? drinksView
        : accountView
    }

    <nav class="bottom-nav">

      <button
        class="${state.tab === 'drinks' ? 'active' : ''}"
        onclick="setTab('drinks')"
      >
        <b>🥤</b>
        <span>Getränke</span>
      </button>

      <button
        class="${state.tab === 'account' ? 'active' : ''}"
        onclick="setTab('account')"
      >
        <b>👤</b>
        <span>Konto</span>
      </button>

    </nav>
  `;
}

function setTab(tab) {
  state.tab = tab;
  render();
}

/* =========================
   PAYPAL
========================= */

function openPaypal() {
  if (!state.appUnlocked || state.screen !== 'app' || !state.user) return;
  const url = String(state.paypalUrl || '').trim();
  if (!url) {
    showToast('PayPal-Link ist noch nicht eingerichtet');
    return;
  }
  if (!/^https?:\/\//i.test(url)) {
    showToast('PayPal-Link ist ungültig');
    return;
  }

  modal = `
    <div class="modal-wrap">
      <div class="modal paypal-hint" role="dialog" aria-modal="true" aria-labelledby="paypalHintTitle">
        <h3 id="paypalHintTitle">Hinweis zur PayPal-Zahlung</h3>
        <p>Bitte gib bei PayPal deinen vollständigen Namen als Verwendungszweck (Notiz zur Zahlung) an, damit wir deine Zahlung zuordnen können.</p>
        <div class="paypal-reference">
          <small>Dein Verwendungszweck</small>
          <strong>${esc(state.user.name)}</strong>
        </div>
        <div class="modal-actions">
          <button type="button" class="secondary" onclick="closeModal()">Abbrechen</button>
          <button type="button" onclick="continuePaypal()">Weiter zu PayPal</button>
        </div>
      </div>
    </div>
  `;
  render();
}

function continuePaypal() {
  if (!state.appUnlocked || state.screen !== 'app' || !state.user ||
      !modal || !modal.includes('paypal-hint')) return;
  const url = String(state.paypalUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    closeModal();
    showToast('PayPal-Link ist ungültig oder nicht eingerichtet');
    return;
  }
  closeModal();
  window.open(url, '_blank', 'noopener,noreferrer');
}

/* =========================
   GETRÄNK BUCHEN
========================= */

function book(id) {
  if (!state.user) return;
  const drink = state.drinks.find(
    item => String(item.id) === String(id)
  );
  if (!drink) return;
  modal = `
    <div class="modal-wrap">
      <div class="modal booking-confirm">
        <div class="confirm-icon">
          ${esc(drink.icon || '🥤')}
        </div>
        <h3>${esc(drink.name)} buchen?</h3>
        <div class="confirm-price">
          ${euro(drink.price)}
        </div>
        <p>
          Möchtest du dieses Getränk wirklich buchen?
        </p>
        <div class="modal-actions">
          <button
            class="secondary"
            onclick="closeModal()"
          >
            Abbrechen
          </button>
          <button
            onclick="confirmBooking('${drink.id}')"
          >
            Buchen
          </button>
        </div>
      </div>
    </div>
  `;
  render();
}
async function confirmBooking(id) {
  if (!state.user) return;
  const drink = state.drinks.find(
    item => String(item.id) === String(id)
  );
  if (!drink) return;
  modal = null;
  if (!online) {
    state.bookings.unshift({
      id: crypto.randomUUID(),
      user_id: state.user.id,
      user_name: state.user.name,
      drink_id: drink.id,
      drink_name: drink.name,
      price: drink.price,
      created_at: new Date().toISOString(),
      cancelled_at: null
    });
    showToast(`${drink.name} gebucht`);
    return;
  }
  const { error } = await db
    .from('bookings')
    .insert({
      user_id: state.user.id,
      drink_id: drink.id,
      drink_name: drink.name,
      price: drink.price
    });
  if (error) {
    console.error(error);
    showToast('Buchung fehlgeschlagen');
    return;
  }
  await loadUserAccount();
  showToast(`${drink.name} gebucht`);
}
function canUndo(booking) {
  if (!booking?.created_at || booking.cancelled_at) return false;
  const age = Date.now() - new Date(booking.created_at).getTime();
  return Number.isFinite(age) && age >= 0 && age <= 60 * 1000;
}

async function undoBooking(id) {
  if (!state.appUnlocked || !state.user) return;
  const booking = state.bookings.find(item =>
    String(item.id) === String(id) && String(item.user_id) === String(state.user.id));
  if (!canUndo(booking)) {
    showToast('Die Stornofrist von einer Minute ist abgelaufen');
    return;
  }
  if (!online) {
    booking.cancelled_at = new Date().toISOString();
    showToast('Buchung storniert');
    return;
  }

  const { data, error } = await db
    .from('bookings')
    .update({ cancelled_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', state.user.id)
    .select('id,cancelled_at')
    .maybeSingle();

  if (error || !data?.cancelled_at) {
    if (error) console.error(error);
    await loadUserAccount();
    showToast('Stornierung nicht möglich – bitte an den Admin wenden');
    return;
  }

  await loadUserAccount();
  showToast('Buchung storniert');
}

/* =========================
   BENUTZER-PIN
========================= */

function validPin(pin) {
  return /^\d{4}$/.test(pin);
}

function pinDialog(title, label, callback) {
  window.__pinCallback = callback;

  modal = `
    <div class="modal-wrap">
      <div class="modal">

        <h3>${esc(title)}</h3>
        <p>${esc(label)}</p>

        <input
          id="pinInput"
          class="pin-input"
          type="password"
          inputmode="numeric"
          maxlength="4"
          autocomplete="off"
          placeholder="••••"
        >

        <div class="modal-actions">

          <button
            class="secondary"
            onclick="closeModal()"
          >
            Abbrechen
          </button>

          <button onclick="submitPin()">
            OK
          </button>

        </div>
      </div>
    </div>
  `;

  render();

  setTimeout(() => {
    document.querySelector('#pinInput')?.focus();
  }, 50);
}

async function submitPin() {
  const pin =
    document.querySelector('#pinInput')?.value || '';

  if (!validPin(pin)) {
    showToast('Bitte vier Ziffern eingeben');
    return;
  }

  if (window.__pinCallback) {
    const close =
      await window.__pinCallback(pin);

    if (close !== false) {
      modal = null;
      window.__pinCallback = null;
      render();
    }
  }
}

function closeModal() {
  if (adminDialogResolve) {
    finishAdminDialog(false);
    return;
  }
  modal = null;
  window.__pinCallback = null;
  render();
}

function setPin() {
  if (!online) {
    showToast('PIN ist offline nicht verfügbar');
    return;
  }

  pinDialog(
    'PIN festlegen',
    'Neue vierstellige PIN',
    async pin => {
      const pin_hash = await hashPin(pin);

      const { error } = await db
        .from('users')
        .update({ pin_hash })
        .eq('id', state.user.id);

      if (error) {
        console.error(error);
        showToast('PIN konnte nicht gespeichert werden');
        return false;
      }

      state.user.pin_hash = pin_hash;
      state.pinSet = true;

      showToast('PIN gespeichert');
      return true;
    }
  );
}

function changePin() {
  setPin();
}

function removePin() {
  modal = `
    <div class="modal-wrap">
      <div class="modal">

        <h3>PIN entfernen?</h3>

        <p>
          Das Konto ist danach wieder ohne PIN zugänglich.
        </p>

        <div class="modal-actions">

          <button
            class="secondary"
            onclick="closeModal()"
          >
            Abbrechen
          </button>

          <button onclick="confirmRemovePin()">
            PIN entfernen
          </button>

        </div>
      </div>
    </div>
  `;

  render();
}

async function confirmRemovePin() {
  const { error } = await db
    .from('users')
    .update({ pin_hash: null })
    .eq('id', state.user.id);

  if (error) {
    console.error(error);
    showToast('PIN konnte nicht entfernt werden');
    return;
  }

  state.user.pin_hash = null;
  state.pinSet = false;
  modal = null;

  showToast('PIN entfernt');
}

/* =========================
   ADMIN LOGIN
========================= */

function openAdminLogin() {
  if (!state.appUnlocked) return;
  state.screen = 'admin-login';
  render();
}

function adminLoginScreen() {
  return `
    <section class="admin-login">

      <button
        class="back-button"
        onclick="backToUsers()"
      >
        ← Zurück
      </button>

      <div class="section-heading">
        <h1>Admin</h1>
        <div class="yellow-line"></div>
      </div>

      <p class="muted">
        Admin-PIN eingeben
      </p>

      <input
        id="adminPin"
        class="pin-input"
        type="password"
        inputmode="numeric"
        maxlength="12"
        autocomplete="off"
        placeholder="PIN"
      >

      <button
        class="primary-button"
        onclick="checkAdminPin()"
      >
        Anmelden
      </button>

    </section>
  `;
}

async function checkAdminPin() {
  const pin =
    document.querySelector('#adminPin')?.value || '';

  if (!pin) {
    showToast('PIN eingeben');
    return;
  }

  const { data, error } = await db.rpc(
    'check_admin_pin',
    { p_pin: pin }
  );

  if (error) {
    console.error(error);
    showToast('Admin-Anmeldung fehlgeschlagen');
    return;
  }

  if (!data) {
    showToast('Admin-PIN ist falsch');
    return;
  }

  let cashbookToken=null;
  try {
    const {data:session,error:sessionError}=await db.rpc('open_cashbook_session',{p_pin:pin});
    if(!sessionError && session?.status==='ok' && cashbookReceiptId(session.token)) cashbookToken=session.token;
  } catch { /* Andere Admin-Funktionen bleiben bei fehlender Kassenmigration nutzbar. */ }
  if(!state.appUnlocked || state.screen!=='admin-login'){
    if(cashbookToken) revokeCashbookToken(cashbookToken);
    return;
  }
  endCashbookSession();
  state.cashbookToken=cashbookToken;
  state.admin = true;
  state.screen = 'admin';
  state.adminTab = 'menu';
  state.adminProfileId = null;
  state.adminProfileLoading = false;

  await Promise.all([
    loadUsers(),
    loadDrinks(),
    loadSettings(),
    loadAdminData()
  ]);

  render();
}

function leaveAdmin() {
  clearFridge();
  endCashbookSession();
  clearCashbook();
  state.adminProfileId = null;
  state.adminProfileLoading = false;
  state.admin = false;
  state.screen = 'users';
  render();
}
/* =========================
   ADMIN HAUPTBEREICH
========================= */

const ADMIN_SECTIONS = [
  ['payments', 'Zahlungen', '€'],
  ['cashbook', 'Kassenbuch', '📒'],
  ['drinks', 'Getränke', '🥤'],
  ['fridge', 'Kühlschrank', '❄'],
  ['users', 'Benutzer', '👥'],
  ['settings', 'Einstellungen', '⚙']
];

function adminScreen() {
  const isMenu = state.adminTab === 'menu';
  const section = ADMIN_SECTIONS.find(item => item[0] === state.adminTab);
  const isProfile = state.adminTab === 'users' && state.adminProfileId !== null;
  const title = isMenu ? 'Admin-Bereich' : isProfile ? 'Buchungsverlauf' : section?.[1] || 'Admin-Bereich';
  const menu = ADMIN_SECTIONS.map(([id, label, icon]) => `
    <button class="person-card admin-menu-card" onclick="setAdminTab('${id}')">
      <span class="person-initials admin-menu-icon" aria-hidden="true">${icon}</span>
      <span class="person-name">${label}</span>
    </button>
  `).join('');
  return `
    <section class="admin-page">
      <div class="app-topline">
        <button class="back-button" onclick="${isMenu ? 'leaveAdmin()' : isProfile ? "setAdminTab('users')" : "setAdminTab('menu')"}">← ${isMenu ? 'Startseite' : isProfile ? 'Benutzer' : 'Admin-Menü'}</button>
        <strong>Admin</strong>
      </div>
      <div class="section-heading">
        <h1>${title}</h1>
        <div class="yellow-line"></div>
      </div>
      ${isMenu
        ? `<div class="person-grid admin-menu-grid">${menu}</div>`
        : isProfile && state.adminProfileLoading
          ? '<div class="settings-card"><p class="muted" role="status">Buchungen werden geladen …</p></div>'
          : !state.adminDataReady && ['payments','users'].includes(state.adminTab)
            ? '<div class="settings-card"><p>Kontodaten konnten nicht geladen werden.</p><button class="primary-button" onclick="reloadAdminAccounts()">Erneut laden</button></div>'
            : adminTabContent()}
    </section>
  `;
}

async function reloadAdminAccounts() {
  await loadAdminData();
  render();
}

function setAdminTab(tab) {
  if (!state.admin) return;
  if (state.adminTab !== tab) {clearCashbook();clearFridge();}
  state.adminTab = tab;
  state.adminProfileId = null;
  state.adminProfileLoading = false;
  render();
  if(tab==='cashbook') return loadCashbook();
  if(tab==='fridge'){scheduleFridgeRefresh();return loadFridge();}
}

function adminTabContent() {
  if (state.adminTab === 'cashbook') return adminCashbook();
  if (state.adminTab === 'fridge') return adminFridge();
  if (state.adminTab === 'payments') {
    return `
      ${adminAccounts()}
      <details class="admin-payment-history">
        <summary>Zahlungsverlauf ansehen</summary>
        <div class="admin-history-content">${adminPayments()}</div>
      </details>
    `;
  }

  if (state.adminTab === 'drinks') {
    return adminDrinks();
  }

  if (state.adminTab === 'users') {
    return state.adminProfileId !== null ? adminUserBookings() : adminUsers();
  }

  return adminSettings();
}

/* =========================
   ADMIN KÜHLSCHRANK
========================= */

let fridgeTimer=null;
function clearFridge(){
  clearTimeout(fridgeTimer);
  fridgeTimer=null;
  state.fridge=null;
  state.fridgeBusy=false;
  state.fridgeError='';
  state.fridgeView='stock';
  state.fridgeHistoryLimit=25;
  state.fridgeGeneration++;
  if(modal && modal.includes('fridge-modal'))modal=null;
}

function fridgeSessionExpired(){
  endCashbookSession();
  clearFridge();
  state.fridgeError='Die Admin-Sitzung ist abgelaufen. Bitte erneut anmelden.';
  render();
}

function scheduleFridgeRefresh(){
  clearTimeout(fridgeTimer);
  if(!state.admin || state.adminTab!=='fridge' || !state.cashbookToken)return;
  fridgeTimer=setTimeout(async()=>{
    if(!modal && !state.fridgeBusy && state.admin && state.adminTab==='fridge')await loadFridge(true);
    scheduleFridgeRefresh();
  },20000);
}

function fridgeStatus(item){
  if(item.quantity===null || item.quantity===undefined)return ['Noch nicht gezählt','unknown'];
  const n=Number(item.quantity);
  if(n<0)return ['Bestand prüfen','empty'];
  if(n===0)return ['Leer','empty'];
  if(n<=Number(item.minimum))return ['Nachfüllen','low'];
  return ['Ausreichend','good'];
}

function setFridgeView(view){
  if(!state.admin || state.adminTab!=='fridge' || !['stock','history'].includes(view) || modal)return;
  state.fridgeView=view;
  render();
}

function fridgeTabs(){
  return `<div class="fridge-tabs" role="group" aria-label="Kühlschrankansicht">
    <button type="button" class="${state.fridgeView==='stock'?'active':''}" aria-pressed="${state.fridgeView==='stock'}" onclick="setFridgeView('stock')">Bestand</button>
    <button type="button" class="${state.fridgeView==='history'?'active':''}" aria-pressed="${state.fridgeView==='history'}" onclick="setFridgeView('history')">Auffüllhistorie</button>
  </div>`;
}

function formatFridgeDate(value){
  if(!value)return '';
  return new Date(value).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'})+' Uhr';
}

function showMoreFridgeHistory(){
  if(!state.admin || state.adminTab!=='fridge' || state.fridgeView!=='history')return;
  state.fridgeHistoryLimit+=25;
  render();
}

function fridgeHistoryView(data){
  const history=data.history||[];
  const rows=history.slice(0,state.fridgeHistoryLimit).map(entry=>`<div class="fridge-card">
    <div class="fridge-row"><span class="fridge-icon" aria-hidden="true">${esc(entry.icon||'🥤')}</span>
      <div class="fridge-name"><strong>${esc(entry.name||'Entferntes Getränk')}</strong><small>${esc(formatFridgeDate(entry.created_at))}</small></div>
      <div class="fridge-count"><strong>+${Number(entry.quantity)} Stück</strong><small class="fridge-status good">Aufgefüllt</small></div>
    </div>
  </div>`).join('');
  return `${fridgeTabs()}
    ${state.fridgeError?`<p class="muted" role="status">${esc(state.fridgeError)}</p>`:''}
    <div class="admin-section-head"><h3>Auffüllhistorie</h3><button onclick="loadFridge()">Aktualisieren</button></div>
    <div class="admin-list">${rows||'<p class="muted">Noch keine Auffüllungen erfasst.</p>'}</div>
    ${history.length>state.fridgeHistoryLimit?`<button class="primary-button fridge-more" onclick="showMoreFridgeHistory()">Weitere Einträge anzeigen</button>`:''}
    <p class="muted fridge-note">Hier werden alle gespeicherten Auffüllungen angezeigt, neueste zuerst. Startbestände und Änderungen des Mindestbestands sind keine Auffüllungen.</p>`;
}

function adminFridge(){
  const data=state.fridge;
  if(!data)return `<div class="settings-card">
    ${state.fridgeBusy?'<p role="status">Kühlschrankbestand wird geladen …</p>':
      state.cashbookToken?`<p>${esc(state.fridgeError || 'Kühlschrank konnte nicht geladen werden.')}</p><button class="primary-button" onclick="loadFridge()">Erneut laden</button>`:
      `<p>${esc(state.fridgeError || 'Keine gültige Admin-Sitzung. Bitte erneut anmelden.')}</p><button class="primary-button" onclick="cashbookReLogin()">Erneut anmelden</button>`}
    </div>`;
  const items=data.items||[];
  if(state.fridgeView==='history')return fridgeHistoryView(data);
  const known=items.filter(x=>x.quantity!==null && x.quantity!==undefined);
  const low=known.filter(x=>Number(x.quantity)<=Number(x.minimum));
  const unknown=items.length-known.length;
  const total=known.reduce((sum,x)=>sum+Math.max(0,Number(x.quantity)),0);
  const sorted=[...items].sort((a,b)=>{
    const rank=x=>{const type=fridgeStatus(x)[1];return {empty:0,low:1,unknown:2,good:3}[type];};
    return rank(a)-rank(b)||String(a.name).localeCompare(String(b.name),'de');
  });
  const rows=sorted.map(item=>{
    const [label,kind]=fridgeStatus(item),counted=kind!=='unknown';
    const value=counted?`${Number(item.quantity)} Stück`:'–';
    const id=String(item.id);
    // IDs werden nicht in HTML-JavaScript eingebettet. Index der geprüften Liste genügt.
    const index=items.findIndex(x=>String(x.id)===id);
    return `<div class="fridge-card">
      <div class="fridge-row"><span class="fridge-icon" aria-hidden="true">${esc(item.icon||'🥤')}</span>
        <div class="fridge-name"><strong>${esc(item.name)}</strong>${item.active===false?'<small>Inaktiv</small>':''}<small>Mindestbestand: ${Number(item.minimum)} Stück</small><small>${item.last_refill_at?'Zuletzt aufgefüllt: '+esc(formatFridgeDate(item.last_refill_at)):'Noch keine Auffüllung erfasst'}</small></div>
        <div class="fridge-count"><strong>${value}</strong><small class="fridge-status ${kind}">${label}</small></div></div>
      <div class="fridge-actions">
        ${counted?`<button type="button" onclick="openFridgeEdit(${index},'refill')">＋ Auffüllen</button>`:`<button type="button" onclick="openFridgeEdit(${index},'count')">Startbestand eintragen</button>`}
        <button type="button" class="fridge-secondary" onclick="openFridgeEdit(${index},'minimum')">Mindestbestand</button>
      </div>
    </div>`;
  }).join('');
  return `${fridgeTabs()}<div class="admin-summary fridge-summary"><small>Erfasster Bestand im Kühlschrank</small><strong>${total} Stück</strong>
    <div class="fridge-summary-meta"><span class="${low.length?'fridge-status low':''}">${low.length} ${low.length===1?'Sorte nachfüllen / prüfen':'Sorten nachfüllen / prüfen'}</span>
    ${unknown?`<span>${unknown} noch nicht gezählt</span>`:''}</div></div>
    ${state.fridgeError?`<p class="muted" role="status">${esc(state.fridgeError)}</p>`:''}
    <div class="admin-section-head"><h3>Getränkebestand</h3><button onclick="loadFridge()">Aktualisieren</button></div>
    <div class="admin-list">${rows||'<p class="muted">Noch keine Getränke angelegt.</p>'}</div>
    <p class="muted fridge-note">Automatischer Abzug pro Buchung: 1 Stück. Bei ungebuchten Entnahmen kann der Stand abweichen. Anzeige aktualisiert sich etwa alle 20 Sekunden.</p>`;
}

async function loadFridge(silent=false){
  if(!state.admin || state.adminTab!=='fridge' || !state.cashbookToken || state.fridgeBusy || modal)return;
  const token=state.cashbookToken,generation=state.fridgeGeneration;
  state.fridgeBusy=true;
  if(!silent)render();
  try{
    const {data,error}=await db.rpc('get_fridge',{p_token:token});
    if(generation!==state.fridgeGeneration)return;
    if(data?.status==='session_expired'){fridgeSessionExpired();return;}
    if(error || data?.status!=='ok')throw new Error('Bestand nicht verfügbar');
    state.fridge=data;
    state.fridgeError='';
  }catch{
    if(generation===state.fridgeGeneration)state.fridgeError='Bestand konnte nicht aktualisiert werden. Datenbank-Erweiterung prüfen.';
  }finally{
    if(generation===state.fridgeGeneration){state.fridgeBusy=false;render();}
  }
}

function openFridgeEdit(index,mode){
  if(!state.admin || state.adminTab!=='fridge' || !state.cashbookToken || state.fridgeBusy)return;
  const item=state.fridge?.items?.[index];
  if(!item || !['count','refill','minimum'].includes(mode))return;
  const counted=item.quantity!==null && item.quantity!==undefined, refill=mode==='refill', minimum=mode==='minimum';
  if((refill && !counted) || (mode==='count' && counted))return;
  const entryId=crypto.randomUUID();
  modal=`<div class="modal-wrap"><div class="modal admin-modal fridge-modal" role="dialog" aria-modal="true" aria-labelledby="fridgeTitle">
    <h3 id="fridgeTitle">${minimum?'Mindestbestand ändern':refill?'Kühlschrank auffüllen':'Startbestand eintragen'}</h3>
    <div class="payment-open"><span>${esc(item.name)}</span><strong>${minimum?Number(item.minimum)+' Stück':counted?Number(item.quantity)+' Stück':'Noch nicht erfasst'}</strong></div>
    <form onsubmit="saveFridgeEdit(event,${index},'${mode}','${entryId}')">
      <label class="field-label" for="fridgeQuantity">${minimum?'Warnung ab (Stück)':refill?'Neu hinzugefügte Stückzahl':'Tatsächlich vorhandene Stückzahl'}</label>
      <input id="fridgeQuantity" class="admin-input" type="number" step="1" min="${refill?1:0}" max="100000" inputmode="numeric" value="${minimum?Number(item.minimum):''}" ${refill?`oninput="updateFridgeRefillPreview(${index})"`:''} required>
      ${minimum?'<p class="muted">Der Warnwert gilt nur für diese Sorte. Der aktuelle Bestand bleibt unverändert.</p>':refill?`
        <p class="muted">Die eingegebene Anzahl wird zum Bestand hinzugezählt.</p>
        <div class="fridge-projection">Voraussichtlicher neuer Bestand <strong id="fridgeProjected">${Number(item.quantity)} Stück</strong></div>`:
        '<p class="muted">Der Startbestand wird einmalig erfasst. Künftige Entnahmen werden automatisch abgezogen.</p>'}
      <p id="fridgeEditError" role="alert"></p>
      <div class="modal-actions"><button type="button" class="secondary" id="fridgeCancel" onclick="closeModal()">Abbrechen</button><button type="submit" id="fridgeSave">Speichern</button></div>
    </form></div></div>`;
  render();
}

function updateFridgeRefillPreview(index){
  const item=state.fridge?.items?.[index],field=document.querySelector('#fridgeProjected');
  const qty=fridgeInteger(document.querySelector('#fridgeQuantity')?.value);
  if(item && field)field.textContent=(Number(item.quantity)+(qty??0))+' Stück';
}

function fridgeInteger(value){
  const str=String(value??'').trim();
  if(!/^\d{1,6}$/.test(str))return null;
  const n=Number(str);
  return n<=100000?n:null;
}
async function saveFridgeEdit(event,index,mode,operationId){
  event?.preventDefault();
  if(!state.admin || state.adminTab!=='fridge' || state.fridgeBusy || !state.fridge || !state.cashbookToken)return;
  const item=state.fridge.items[index],refill=mode==='refill';
  if(!item || !['count','refill','minimum'].includes(mode))return;
  if(mode==='count' && item.quantity!==null && item.quantity!==undefined)return;
  const qty=fridgeInteger(document.querySelector('#fridgeQuantity')?.value);
  const err=document.querySelector('#fridgeEditError');
  const fail=text=>{if(err)err.textContent=text;};
  if(qty===null || (refill && qty===0))return fail('Bitte eine gültige ganze Stückzahl eingeben.');
  const generation=state.fridgeGeneration,token=state.cashbookToken;
  state.fridgeBusy=true;
  const save=document.querySelector('#fridgeSave'),cancel=document.querySelector('#fridgeCancel');
  if(save)save.disabled=true;if(cancel)cancel.disabled=true;
  if(err)err.textContent='';
  try{
    const {data,error}=await db.rpc('change_fridge_stock',{p_token:token,p_drink_id:item.id,p_mode:mode,p_quantity:qty,p_minimum:null,p_expected_revision:item.revision??null,p_operation_id:operationId});
    if(generation!==state.fridgeGeneration)return;
    if(data?.status==='session_expired'){fridgeSessionExpired();return;}
    if(data?.status==='conflict' || data?.status==='already_counted'){
      state.fridgeBusy=false;modal=null;
      await loadFridge();
      return showToast('Startbestand wurde bereits erfasst.');
    }
    if(error || data?.status!=='ok')return fail('Speichern fehlgeschlagen. Bitte erneut versuchen.');
    state.fridge=data;
    state.fridgeError='';
    modal=null;
    showToast(mode==='minimum'?'Mindestbestand gespeichert':refill?'Kühlschrank aufgefüllt':'Startbestand gespeichert');
  }catch{if(generation===state.fridgeGeneration)fail('Speichern fehlgeschlagen. Bitte erneut versuchen.');}
  finally{
    if(generation===state.fridgeGeneration)state.fridgeBusy=false;
    if(save)save.disabled=false;if(cancel)cancel.disabled=false;
  }
}


/* =========================
   ADMIN KASSENBUCH
========================= */

function revokeCashbookToken(token) {
  if(!token || !db)return;
  // Lokales Abmelden ist sofort wirksam; serverseitiger Widerruf nach Möglichkeit.
  try{Promise.resolve(db.rpc('close_cashbook_session',{p_token:token})).catch(()=>{});}catch{}
}
function endCashbookSession() {
  const token=state.cashbookToken;
  state.cashbookToken=null;
  revokeCashbookToken(token);
}
function cashbookSessionExpired() {
  endCashbookSession();
  clearCashbook();
  modal=null;
  state.cashbookError='Die Admin-Sitzung ist abgelaufen. Bitte melde dich erneut als Admin an.';
  render();
}
function cashbookReLogin() {
  leaveAdmin();
  openAdminLogin();
}

function clearCashbook() {
  state.cashbook = null;
  state.cashbookBusy = false;
  state.cashbookGeneration++;
  state.cashbookHistoryLimit=50;
  state.cashbookError='';
  if(modal && (modal.includes("receipt-modal") || modal.includes("cashbook-entry-modal"))) modal=null;
}

function cashbookOpenAccounts() {
  const values = state.users.map(user => adminBalance(user.id)).filter(value => value > 0);
  return { count: values.length, total: Math.round(values.reduce((sum,value) => sum + value,0)*100)/100 };
}

function adminCashbook() {
  const book = state.cashbook;
  if (!book) return `
    <div class="settings-card cashbook-unlock">
      ${state.cashbookBusy?'<p role="status">Kassenbuch wird geladen …</p>':
        state.cashbookToken?`<p>${esc(state.cashbookError || 'Kassenbuch konnte nicht geladen werden.')}</p><button class="primary-button" onclick="loadCashbook()">Erneut laden</button>`:
        `<p>${esc(state.cashbookError || 'Keine gültige Kassensitzung. Bitte melde dich erneut als Admin an. Falls das Problem bleibt, aktualisiere die Kassenbuch-Datenbank.')}</p><button class="primary-button" onclick="cashbookReLogin()">Erneut anmelden</button>`}
    </div>`;
  const open = cashbookOpenAccounts();
  const accounts = state.adminDataReady
    ? `<strong>${euro(open.total)}</strong><small>${open.count} ${open.count===1?'Person':'Personen'} mit offenen Beträgen</small>`
    : '<small>Kontodaten konnten nicht geladen werden.</small>';
  const openCard = `<div class="cashbook-metric"><span>Offene Zahlungen</span>${accounts}</div>`;
  if (!book.opening) return `
    <div class="cashbook-grid">${openCard}</div>
    <div class="settings-card cashbook-setup">
      <h3>Kasse einrichten</h3>
      <p>Trage einmal ein, wie viel Geld aktuell insgesamt verfügbar ist (Bar, PayPal, Überweisung usw.).</p>
      <p class="muted">Erst danach verbuchte Zahlungen werden als neue Einnahmen gezählt. Frühere Zahlungen bleiben im Zahlungsverlauf erhalten.</p>
      <button class="primary-button" onclick="openCashbookEntry('opening')">Startbestand eintragen</button>
    </div>`;
  const rows = (book.history || []).slice(0,state.cashbookHistoryLimit).map(row => `
    <div class="admin-payment-row cashbook-row">
      <div><strong>${esc(row.description)}</strong><small>${esc(formatDate(row.at))}${row.kind==='income' && row.method?' · '+esc(row.method):''} · ${row.kind==='income'?'Einnahme':'Ausgabe'}</small>
        ${row.kind==='expense'?(row.has_receipt && cashbookReceiptId(row.entry_id)?`<button class="receipt-link" type="button" onclick="openCashbookReceipt('${row.entry_id}')">▤ Kassenzettel ansehen</button>`:'<small>Altbestand · kein Beleg hinterlegt</small>'):''}
      </div>
      <strong class="${row.kind==='income'?'cashbook-income':'cashbook-expense'}">${row.kind==='income'?'+':'−'} ${euro(row.amount)}</strong>
    </div>`).join('');
  return `
    <div class="admin-summary cashbook-balance">
      <small>Aktuell verfügbar · alle Zahlungsarten</small>
      <strong>${euro(book.balance)}</strong>
      <small>Startbestand: ${euro(book.opening.amount)} · seit ${esc(formatDate(book.opening.opened_at))}</small>
    </div>
    <div class="cashbook-grid">
      <div class="cashbook-metric"><span>Einnahmen seit Start</span><strong class="cashbook-income">${euro(book.income)}</strong></div>
      <div class="cashbook-metric"><span>Ausgaben seit Start</span><strong class="cashbook-expense">${euro(book.expenses)}</strong></div>
      ${openCard}
    </div>
    <button class="primary-button cashbook-add" onclick="openCashbookEntry('expense')">＋ Ausgabe eintragen</button>
    <div class="admin-section-head"><h3>Kassenverlauf</h3><button onclick="refreshCashbook()">Aktualisieren</button></div>
    <div class="admin-list">${rows || '<p class="muted">Noch keine Einnahmen oder Ausgaben seit Einrichtung.</p>'}</div>
    ${(book.history||[]).length>state.cashbookHistoryLimit?`<button class="primary-button" onclick="state.cashbookHistoryLimit+=50;render()">Weitere Einträge anzeigen</button>`:''}
    <p class="muted cashbook-note">Offene Beträge sind kein verfügbares Geld. Kein automatischer Bank- oder PayPal-Abgleich.</p>`;
}

function refreshCashbook(){
  clearCashbook();
  return loadCashbook();
}
async function loadCashbook() {
  if(!state.admin || state.adminTab!=='cashbook' || state.cashbookBusy || !state.cashbookToken)return;
  const token=state.cashbookToken,generation=state.cashbookGeneration;
  state.cashbookBusy=true;
  state.cashbookError='';
  render();
  try{
    const {data,error}=await db.rpc('get_cashbook',{p_token:token});
    if(generation!==state.cashbookGeneration)return;
    if(data?.status==='session_expired'){cashbookSessionExpired();return;}
    if(error || data?.status!=='ok')throw new Error('Kassenbuch nicht verfügbar');
    await Promise.all([loadUsers(),loadAdminData()]);
    if(generation!==state.cashbookGeneration || !state.admin || state.adminTab!=='cashbook')return;
    state.cashbook=data;
  }catch{
    if(generation===state.cashbookGeneration)state.cashbookError='Kassenbuch konnte nicht geladen werden. Bitte erneut versuchen.';
  }finally{
    if(generation===state.cashbookGeneration){state.cashbookBusy=false;render();}
  }
}

function openCashbookEntry(kind) {
  if (!state.admin || !state.cashbookToken || !state.cashbook || state.cashbookBusy) return;
  const opening=kind==='opening';
  if (opening===!!state.cashbook.opening) return;
  const entryId=opening?'':crypto.randomUUID();
  modal=`
    <div class="modal-wrap"><div class="modal admin-modal cashbook-entry-modal">
      <h3>${opening?'Startbestand eintragen':'Ausgabe eintragen'}</h3>
      <form onsubmit="saveCashbookEntry(event,'${kind}','${entryId}')">
        <label class="field-label" for="cashEntryAmount">Betrag in Euro</label>
        <input class="admin-input" id="cashEntryAmount" inputmode="decimal" placeholder="0,00" required>
        ${opening?'<p class="muted">Der Startbestand wird einmalig festgelegt.</p>':`
        <label class="field-label" for="cashEntryDescription">Verwendungszweck</label>
        <input class="admin-input" id="cashEntryDescription" maxlength="200" value="Getränkeeinkauf" required>
        <label class="field-label" for="cashEntryReceipt">Kassenzettel (Pflichtfeld)</label>
        <input class="admin-input receipt-file" id="cashEntryReceipt" type="file" accept="image/*" required>
        <p class="receipt-help">Foto aufnehmen oder aus der Galerie auswählen. Max. 25 MB.</p>`}
        <p id="cashEntryError" role="alert" class="form-error"></p>
        <div class="modal-actions"><button type="button" class="secondary" id="cashEntryCancel" onclick="closeModal()">Abbrechen</button><button type="submit" id="cashEntrySave">Speichern</button></div>
      </form>
    </div></div>`;
  render();
}

async function saveCashbookEntry(event,kind,entryId) {
  event?.preventDefault();
  if (!state.admin || state.adminTab!=='cashbook' || !state.cashbook || state.cashbookBusy) return;
  const value=id=>document.querySelector('#'+id)?.value || '';
  const amount=parseAmountCents(value('cashEntryAmount'));
  const opening=kind==='opening';
  const description=value('cashEntryDescription').trim();
  const token=state.cashbookToken;
  const err=document.querySelector('#cashEntryError');
  const fail=text=>{if(err)err.textContent=text;else showToast(text);};
  if(amount===null || (!opening && amount===0)) return fail('Bitte einen gültigen Betrag eingeben.');
  if(!opening && (!description || description.length>200)) return fail('Bitte einen Verwendungszweck eingeben.');
  const receiptField=document.querySelector('#cashEntryReceipt');
  const receiptFile=receiptField?.files?.[0];
  if(!opening && !receiptFile) return fail('Bitte ein Foto des Kassenzettels anhängen.');
  if(!token) return cashbookSessionExpired();
  const generation=state.cashbookGeneration;
  state.cashbookBusy=true;
  const save=document.querySelector('#cashEntrySave'), cancel=document.querySelector('#cashEntryCancel');
  if(save)save.disabled=true;
  if(cancel)cancel.disabled=true;
  if(receiptField)receiptField.disabled=true;
  if(err)err.textContent='';
  try{
    let receiptBase64=null;
    if(!opening){
      try{receiptBase64=await encodeReceiptImage(receiptFile);}
      catch(error){return fail(error?.message || 'Kassenzettel konnte nicht verarbeitet werden.');}
    }
    if(generation!==state.cashbookGeneration)return;
    const {data,error}=await db.rpc(opening?'set_cashbook_opening':'add_cashbook_expense',opening?
      {p_amount:amount/100,p_token:token}:
      {p_amount:amount/100,p_description:description,p_method:'Sonstiges',p_entry_id:entryId,p_token:token,p_receipt_base64:receiptBase64});
    if(generation!==state.cashbookGeneration)return;
    if(data?.status==='session_expired')return cashbookSessionExpired();
    if (error || data?.status!=='ok') {
      if(data?.status==='already_open'){
        modal=null;await refreshCashbook();return showToast('Kasse bereits eingerichtet.');
      }
      return fail(['receipt_required','invalid_receipt'].includes(data?.status)?'Ein gültiges Kassenzettel-Foto ist erforderlich.':'Speichern fehlgeschlagen. Bitte erneut versuchen.');
    }
    state.cashbook=data;
    modal=null;
    render();
    showToast(opening?'Startbestand gespeichert':'Ausgabe gespeichert');
  }catch{if(generation===state.cashbookGeneration)fail('Speichern fehlgeschlagen. Bitte erneut versuchen.');}
  finally{
    if(generation===state.cashbookGeneration)state.cashbookBusy=false;
    if(save)save.disabled=false;
    if(cancel)cancel.disabled=false;
    if(receiptField)receiptField.disabled=false;
  }
}

/* Kassenzettel werden als JPEG ohne Metadaten auf eine handliche Größe gebracht. */
async function encodeReceiptImage(file) {
  if (!file || !file.size || file.size > 25 * 1024 * 1024) throw new Error('Bitte ein Bild mit höchstens 25 MB auswählen.');
  const url=URL.createObjectURL(file);
  try {
    const image=new Image();
    await new Promise((resolve,reject)=>{
      image.onload=resolve;
      image.onerror=()=>reject(new Error('Das Bild konnte nicht geöffnet werden. Bitte JPG oder PNG auswählen.'));
      image.src=url;
    });
    if(!image.naturalWidth || !image.naturalHeight) throw new Error('Ungültiges Bild.');
    const ratio=Math.min(1,3600/Math.max(image.naturalWidth,image.naturalHeight),
      Math.sqrt(10000000/(image.naturalWidth*image.naturalHeight)));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
    const context=canvas.getContext('2d');
    if(!context)throw new Error('Bildverarbeitung nicht verfügbar.');
    context.fillStyle='#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [.92,.85,.75,.65,.55]){
      const data=canvas.toDataURL('image/jpeg',quality);
      if(data.startsWith('data:image/jpeg;base64,') && data.length-23<=4194304)
        return data.slice(23);
    }
    throw new Error('Das Bild ist zu groß. Bitte ein kleineres Foto auswählen.');
  }finally{URL.revokeObjectURL(url);}
}

function cashbookReceiptId(id) {
  return typeof id==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

async function openCashbookReceipt(id) {
  if(!state.admin || state.adminTab!=='cashbook' || state.cashbookBusy || !cashbookReceiptId(id))return;
  const row=state.cashbook?.history?.find(x=>x.entry_id===id && x.has_receipt);
  if(!row)return;
  const token=state.cashbookToken;
  if(!token)return cashbookSessionExpired();
  const generation=state.cashbookGeneration;
  state.cashbookBusy=true;
  modal=`<div class="modal-wrap"><div class="modal admin-modal receipt-modal">
    <h3>Kassenzettel</h3><div class="payment-open"><span>${esc(row.description)}</span><strong>${euro(row.amount)}</strong></div>
    <p role="status">Kassenzettel wird geladen …</p>
    <div class="modal-actions"><button class="secondary" type="button" onclick="closeModal()">Schließen</button></div>
    </div></div>`;
  const originalModal=modal;
  render();
  try{
    const {data,error}=await db.rpc('get_cashbook_receipt',{p_entry_id:id,p_token:token});
    if(generation!==state.cashbookGeneration || modal!==originalModal)return;
    if(data?.status==='session_expired'){cashbookSessionExpired();return;}
    if(error || data?.status!=='ok')throw new Error('Beleg nicht verfügbar');
    const base64=data.receipt_base64;
    if(typeof base64!=='string' || base64.length>4194304 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || !base64.startsWith('/9j/')){
      throw new Error('Ungültige Bilddatei.');
    }
    modal=`<div class="modal-wrap"><div class="modal admin-modal receipt-modal">
      <h3>Kassenzettel</h3><div class="payment-open"><span>${esc(row.description)}</span><strong>${euro(row.amount)}</strong></div>
      <p class="muted">${esc(formatDate(row.at))}</p>
      <div class="receipt-image-wrap" id="receiptImageWrap"><img src="data:image/jpeg;base64,${base64}" alt="Kassenzettel für ${esc(row.description)}"></div>
      <div class="modal-actions"><button class="secondary" type="button" id="receiptZoomButton" onclick="toggleReceiptZoom()">Vergrößern</button><button type="button" onclick="closeModal()">Schließen</button></div>
    </div></div>`;
    render();
  }catch{if(generation===state.cashbookGeneration && modal===originalModal){modal=null;showToast('Beleg konnte nicht geladen werden.');}}
  finally{
    if(generation===state.cashbookGeneration)state.cashbookBusy=false;
  }
}

function toggleReceiptZoom() {
  const box=document.querySelector('#receiptImageWrap'),button=document.querySelector('#receiptZoomButton');
  if(box && button)button.textContent=box.classList.toggle('receipt-zoom')?'Verkleinern':'Vergrößern';
}


/* =========================
   ADMIN KONTEN
========================= */

function adminAccounts() {
  const rows = state.users
    .map(user => {
      const open = adminBalance(user.id);

      if (Math.abs(open) < 0.001) {
        return '';
      }

      return `
        <div class="admin-account-card">

          <div>
            <strong>
              ${esc(user.name)}
            </strong>

            <small>
              ${open < 0 ? 'Guthaben' : 'Offener Betrag'}
            </small>
          </div>

          <div class="admin-account-right">

            <strong>
              ${open < 0 ? '+ ' + euro(Math.abs(open)) : euro(open)}
            </strong>
${
  open > 0
    ? `
      <button
        onclick="openPayment('${user.id}')"
      >
        Zahlung
      </button>
    `
    : `
      <span class="credit-label">
        Guthaben
      </span>
    `
}

          </div>

        </div>
      `;
    })
    .join('');

  const total = state.users.reduce(
  (sum, user) => {
    const balance = adminBalance(user.id);
    return sum + Math.max(0, balance);
  },
  0
);

  return `
    <div class="admin-summary">

      <small>
        Insgesamt offen
      </small>

      <strong>
        ${euro(total)}
      </strong>

    </div>

    <div class="admin-list">
      ${
        rows ||
        '<p class="muted">Keine offenen Beträge.</p>'
      }
    </div>
  `;
}

/* =========================
   ZAHLUNG / TEILZAHLUNG
========================= */

function openPayment(userId) {
  const user = state.users.find(
    item =>
      String(item.id) ===
      String(userId)
  );

  if (!user) return;

  const open = adminBalance(userId);

  modal = `
    <div class="modal-wrap">

      <div class="modal admin-modal">

        <h3>Zahlung erfassen</h3>

        <p>
          ${esc(user.name)}
        </p>

        <div class="payment-open">
          Offen:
          <strong>${euro(open)}</strong>
        </div>

        <label class="field-label">
          Gezahlter Betrag
        </label>

        <input
          id="paymentAmount"
          class="admin-input"
          type="text"
          inputmode="decimal"
          value="${open.toFixed(2).replace('.', ',')}"
        >

        <label class="field-label">
          Zahlungsart
        </label>

        <select
          id="paymentMethod"
          class="admin-input"
        >
          <option value="PayPal">
            PayPal
          </option>

          <option value="Bar">
            Bar
          </option>

          <option value="Überweisung">
            Überweisung
          </option>

          <option value="Sonstiges">
            Sonstiges
          </option>
        </select>

        <label class="field-label">
          Notiz – optional
        </label>

        <input
          id="paymentNote"
          class="admin-input"
          type="text"
          placeholder="z. B. Teilzahlung"
        >

        <div class="modal-actions">

          <button
            class="secondary"
            onclick="closeModal()"
          >
            Abbrechen
          </button>

          <button
            onclick="savePayment('${userId}')"
          >
            Verbuchen
          </button>

        </div>

      </div>

    </div>
  `;

  render();
}

async function savePayment(userId) {
  const amountText =
    document.querySelector('#paymentAmount')?.value || '';

  const amount = Number(
    amountText
      .replace(',', '.')
      .trim()
  );

  const method =
    document.querySelector('#paymentMethod')?.value ||
    'Sonstiges';

  const note =
    document.querySelector('#paymentNote')?.value?.trim() ||
    null;

  const open = adminBalance(userId);

  if (
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    showToast('Bitte einen gültigen Betrag eingeben');
    return;
  }

  const user = state.users.find(
  item => String(item.id) === String(userId)
);
const { error } = await db
  .from('settlements')
  .insert({
    user_id: userId,
    user_name: user?.name || null,
    total: amount,
    payment_method: method,
    note
  });


  if (error) {
    console.error(error);
    showToast('Zahlung konnte nicht gespeichert werden');
    return;
  }

  modal = null;

  await loadAdminData();

  if (
    state.user &&
    String(state.user.id) === String(userId)
  ) {
    await loadUserAccount();
  }

  showToast(
    amount < open - 0.001
      ? 'Teilzahlung verbucht'
      : 'Vollständig bezahlt'
  );
}

/* =========================
   ZAHLUNGSHISTORIE
========================= */

function adminPayments() {
  if (!state.adminSettlements.length) {
    return `
      <p class="muted">
        Noch keine Zahlungen vorhanden.
      </p>
    `;
  }

  const total = state.adminSettlements.reduce(
    (sum, payment) =>
      sum + Number(payment.total || 0),
    0
  );

  const rows = state.adminSettlements
    .map(payment => {
      const user = state.users.find(
        item =>
          String(item.id) ===
          String(payment.user_id)
      );

      return `
        <div class="admin-payment-row">

          <div>
            <strong>
  ${esc(user?.name || payment.user_name || 'Gelöschter Benutzer')}
</strong>

            <small>
              ${formatDate(payment.settled_at)}
              ·
              ${esc(payment.payment_method || 'Sonstiges')}
            </small>

            ${
              payment.note
                ? `
                  <small>
                    ${esc(payment.note)}
                  </small>
                `
                : ''
            }
          </div>

          <strong>
            ${euro(payment.total)}
          </strong>

        </div>
      `;
    })
    .join('');

  return `
    <div class="admin-summary">
      <small>
        Erfasste Zahlungen
      </small>

      <strong>
        ${euro(total)}
      </strong>
    </div>

    <div class="admin-list">
      ${rows}
    </div>
  `;
}

/* =========================
   ADMIN GETRÄNKE
========================= */

function adminDrinks() {
  const rows = state.drinks
    .map(drink => `
      <div class="admin-row">

        <div>
          <strong>
            ${esc(drink.icon || '🥤')}
            ${esc(drink.name)}
          </strong>

          <small>
            ${euro(drink.price)}
            ·
            ${
              drink.active === false
                ? 'inaktiv'
                : 'aktiv'
            }
          </small>
        </div>

        <div class="admin-row-actions">

          <button
            onclick="editDrink('${drink.id}')"
            title="Getränk bearbeiten"
            aria-label="Getränk bearbeiten"
          >
            ✏️
          </button>

          <button
            class="drink-price-button"
            onclick="openDrinkPrice('${drink.id}')"
            title="Preis ändern"
          >
            € Preis
          </button>

          <button
  onclick="deleteDrink('${drink.id}')"
  title="Getränk löschen"
>
  🗑️
</button>

        </div>

      </div>
    `)
    .join('');

  return `
    <div class="admin-section-head">

      <h3>Getränke</h3>

      <button onclick="addDrink()">
        + Getränk
      </button>

    </div>

    <div class="admin-list">
      ${rows}
    </div>
  `;
}

function openAdminDialog(message, initial, confirmation) {
  return new Promise(resolve => {
    adminDialogResolve = { resolve, confirmation };
    modal = `
      <div class="modal-wrap">
        <div class="modal admin-modal" role="dialog" aria-modal="true" aria-labelledby="adminDialogTitle">
          <h3 id="adminDialogTitle">${esc(message)}</h3>
          ${confirmation ? '' : `<input id="adminDialogValue" class="admin-input" value="${esc(initial)}"
            onkeydown="if(event.key==='Enter'){event.preventDefault();finishAdminDialog(true)}">`}
          <div class="modal-actions">
            <button class="secondary" onclick="finishAdminDialog(false)">Abbrechen</button>
            <button onclick="finishAdminDialog(true)">${confirmation ? 'Bestätigen' : 'Weiter'}</button>
          </div>
        </div>
      </div>`;
    render();
    document.querySelector('#adminDialogValue')?.focus();
  });
}

function adminPrompt(message, initial = '') {
  return openAdminDialog(message, initial, false);
}

function adminConfirm(message) {
  return openAdminDialog(message, '', true);
}

function finishAdminDialog(accepted) {
  if (!adminDialogResolve) return;
  const { resolve, confirmation } = adminDialogResolve;
  const value = confirmation ? accepted : accepted
    ? document.querySelector('#adminDialogValue')?.value ?? ''
    : null;
  adminDialogResolve = null;
  modal = null;
  render();
  resolve(value);
}

async function addDrink() {
  const name = await adminPrompt(
    'Name des Getränks:'
  );

  if (!name?.trim()) return;

  const priceText = await adminPrompt(
    'Preis, z. B. 1,00:'
  );

  if (!priceText) return;

  const price = Number(
    priceText.replace(',', '.')
  );

  if (!Number.isFinite(price)) {
    showToast('Ungültiger Preis');
    return;
  }

  const icon =
    await adminPrompt('Emoji:', '🥤') || '🥤';
  const imageUrl = await adminPrompt(
  'Bild-URL (optional):',
  ''
);

if (imageUrl === null) return;

  const { error } = await db
    .from('drinks')
    .insert({
  name: name.trim(),
  price,
  icon,
  image_url: imageUrl.trim() || null,
  active: true
});


  if (error) {
    console.error(error);
    showToast('Getränk konnte nicht angelegt werden');
    return;
  }

  await loadDrinks();

  showToast('Getränk angelegt');
}

function openDrinkPrice(id) {
  if (!state.admin) return;
  const drink = state.drinks.find(item => String(item.id) === String(id));
  if (!drink) return;
  modal = `
    <div class="modal-wrap">
      <div class="modal admin-modal price-modal" role="dialog" aria-modal="true" aria-labelledby="priceTitle">
        <h3 id="priceTitle">Preis ändern</h3>
        <div class="yellow-line"></div>
        <p>${esc(drink.name)}</p>
        <div class="payment-open">Aktueller Preis: <strong>${euro(drink.price)}</strong></div>
        <label class="field-label" for="drinkPriceAmount">Neuer Preis (€)</label>
        <input id="drinkPriceAmount" class="admin-input" type="text" inputmode="decimal"
          autocomplete="off" value="${Number(drink.price).toFixed(2).replace('.', ',')}"
          onkeydown="if(event.key==='Enter'){event.preventDefault();saveDrinkPrice('${drink.id}')}">
        <p id="drinkPriceError" class="price-error" role="alert"></p>
        <div class="modal-actions">
          <button id="drinkPriceCancel" class="secondary" onclick="closeModal()">Abbrechen</button>
          <button id="drinkPriceSave" onclick="saveDrinkPrice('${drink.id}')">Speichern</button>
        </div>
      </div>
    </div>`;
  render();
  const field = document.querySelector('#drinkPriceAmount');
  field?.focus();
  field?.select();
}

async function saveDrinkPrice(id) {
  if (!state.admin) return;
  const drink = state.drinks.find(item => String(item.id) === String(id));
  const button = document.querySelector('#drinkPriceSave');
  const cancel = document.querySelector('#drinkPriceCancel');
  const errorEl = document.querySelector('#drinkPriceError');
  if (!drink || !button || !errorEl || button.disabled) return;
  const cents = parseAmountCents(document.querySelector('#drinkPriceAmount')?.value || '');
  if (cents === null) {
    errorEl.textContent = 'Bitte einen gültigen Preis (0,00 € oder mehr) mit höchstens zwei Nachkommastellen eingeben.';
    return;
  }
  const input = document.querySelector('#drinkPriceAmount');
  button.disabled = true;
  if (cancel) cancel.disabled = true;
  if (input) input.disabled = true;
  errorEl.textContent = '';
  try {
    const { data, error } = await db.from('drinks').update({ price: cents / 100 }).eq('id', id)
      .select('id,price').maybeSingle();
    if (error || !data || Math.round(Number(data.price) * 100) !== cents) {
      throw error || new Error('Preisänderung nicht bestätigt');
    }
    drink.price = Number(data.price);
    modal = null;
    await loadDrinks();
    showToast('Preis gespeichert');
  } catch (error) {
    console.error(error);
    errorEl.textContent = 'Preis konnte nicht gespeichert werden. Bitte erneut versuchen.';
    button.disabled = false;
    if (cancel) cancel.disabled = false;
    if (input) input.disabled = false;
  }
}

async function editDrink(id) {
  const drink = state.drinks.find(
    item =>
      String(item.id) === String(id)
  );

  if (!drink) return;

  const name = await adminPrompt(
    'Getränkename:',
    drink.name
  );

  if (!name?.trim()) return;

  const icon =
    await adminPrompt(
      'Emoji:',
      drink.icon || '🥤'
    ) || '🥤';
  const imageUrl = await adminPrompt(
  'Bild-URL (optional):',
  drink.image_url || ''
);
if (imageUrl === null) return;

  const { error } = await db
    .from('drinks')
    .update({
  name: name.trim(),
  icon,
  image_url: imageUrl.trim() || null
})

    .eq('id', id);

  if (error) {
    console.error(error);
    showToast('Getränk konnte nicht geändert werden');
    return;
  }

  await loadDrinks();

  showToast('Getränk geändert');
}
async function deleteDrink(id) {
  const drink = state.drinks.find(
    item => String(item.id) === String(id)
  );

  if (!drink) return;

  const confirmed = await adminConfirm(
    `${drink.name} wirklich löschen?\n\n` +
    `Frühere Buchungen bleiben in der Historie erhalten.`
  );

  if (!confirmed) return;

  const { error } = await db
    .from('drinks')
    .delete()
    .eq('id', id);

  if (error) {
    console.error(error);
    showToast('Getränk konnte nicht gelöscht werden');
    return;
  }

  await loadDrinks();

  showToast(`${drink.name} gelöscht`);
}

/* =========================
   ADMIN BENUTZER
========================= */

function adminUsers() {
  const rows = state.users
    .map(user => `
      <div class="admin-row admin-user-row">

        <div>
          <strong>
            ${esc(user.name)}
          </strong>

          <small>
            ${
              user.pin_hash
                ? 'PIN eingerichtet'
                : 'Keine PIN'
            }
          </small>
          <small class="admin-user-balance">${esc(balanceLabel(adminBalance(user.id)))}</small>
        </div>

        <div class="admin-row-actions">
          <button class="booking-history-button" onclick="openAdminUserBookings('${user.id}')">
            ☷ <span>Buchungen</span>
          </button>
          <button class="balance-edit-button" onclick="openBalanceCorrection('${user.id}')">
            € <span>Kontostand ändern</span>
          </button>

          <button
            onclick="renameUser('${user.id}')"
            title="Name ändern"
          >
            ✏️
          </button>

          <button
            onclick="resetUserPin('${user.id}')"
            title="PIN entfernen"
          >
            🔑
          </button>
          
          <button
  onclick="deleteUser('${user.id}')"
  title="Benutzer löschen"
>
  🗑️
</button>

        </div>

      </div>
    `)
    .join('');

  return `
    <div class="admin-section-head">

      <h3>Benutzer</h3>

      <button onclick="addUser()">
        + Benutzer
      </button>

    </div>

    <div class="admin-list">
      ${rows}
    </div>
  `;
}

async function openAdminUserBookings(userId) {
  if (!state.appUnlocked || !state.admin) return;
  if (!state.users.some(user => String(user.id) === String(userId))) return;
  state.adminTab = 'users';
  state.adminProfileId = userId;
  state.adminBookingLimit = 30;
  state.adminProfileLoading = true;
  render();
  await loadAdminData();
  if (String(state.adminProfileId) !== String(userId)) return;
  state.adminProfileLoading = false;
  render();
}

function adminUserBookings() {
  const user = state.users.find(item => String(item.id) === String(state.adminProfileId));
  if (!user) return '<p class="muted">Benutzer nicht gefunden.</p>';
  const all = state.adminBookings.filter(booking => String(booking.user_id) === String(user.id));
  const rows = all.slice(0, state.adminBookingLimit).map(booking => `
    <div class="admin-account-card admin-history-booking ${booking.cancelled_at ? 'cancelled-booking' : ''}">
      <div>
        <strong>${esc(booking.drink_name || 'Getränk')}</strong>
        <small>${esc(formatDate(booking.created_at))}</small>
        ${booking.cancelled_at ? `<small class="cancelled-label">Storniert · ${esc(formatDate(booking.cancelled_at))}</small>` : ''}
      </div>
      <div class="admin-account-right">
        <strong>${euro(booking.price)}</strong>
        ${booking.cancelled_at ? '' : `<button class="admin-cancel-booking" onclick="openAdminBookingCancellation('${user.id}','${booking.id}')">Stornieren</button>`}
      </div>
    </div>`).join('');

  return `
    <div class="admin-summary">
      <small>${esc(user.name)}</small>
      <strong class="profile-balance">${esc(balanceLabel(adminBalance(user.id)))}</strong>
    </div>
    <div class="admin-section-head">
      <h3>Getränkebuchungen (${all.length})</h3>
      <button onclick="openAdminUserBookings('${user.id}')">Aktualisieren</button>
    </div>
    <div class="admin-list">${rows || '<p class="muted">Noch keine Getränkebuchungen vorhanden.</p>'}</div>
    ${all.length > state.adminBookingLimit ? '<button class="primary-button" onclick="showMoreAdminBookings()">Weitere Buchungen anzeigen</button>' : ''}
  `;
}

function showMoreAdminBookings() {
  if (!state.admin || state.adminProfileId === null) return;
  state.adminBookingLimit += 30;
  render();
}

function openAdminBookingCancellation(userId, bookingId) {
  if (!state.appUnlocked || !state.admin || !state.adminDataReady ||
      String(state.adminProfileId) !== String(userId)) return;
  const user = state.users.find(item => String(item.id) === String(userId));
  const booking = state.adminBookings.find(item =>
    String(item.id) === String(bookingId) && String(item.user_id) === String(userId));
  if (!user || !booking || booking.cancelled_at) return;
  modal = `
    <div class="modal-wrap">
      <div class="modal admin-modal cancel-booking-modal" role="dialog" aria-modal="true" aria-labelledby="adminCancelTitle">
        <h3 id="adminCancelTitle">Buchung stornieren</h3>
        <div class="yellow-line"></div>
        <p>${esc(user.name)} · ${esc(booking.drink_name || 'Getränk')}<br>${esc(formatDate(booking.created_at))}</p>
        <div class="payment-open">Buchungsbetrag: <strong>${euro(booking.price)}</strong></div>
        <p class="muted">Der Betrag wird automatisch vom offenen Saldo abgezogen. Die Buchung bleibt als storniert vermerkt.</p>
        <form onsubmit="saveAdminBookingCancellation(event,'${user.id}','${booking.id}')">
          <label class="field-label" for="adminCancelPin">Admin-PIN bestätigen</label>
          <input id="adminCancelPin" class="admin-input" type="password" inputmode="numeric" autocomplete="off" required>
          <p id="adminCancelError" role="alert" class="admin-cancel-error"></p>
          <div class="modal-actions">
            <button type="button" class="secondary" id="adminCancelBack" onclick="closeModal()">Abbrechen</button>
            <button type="submit" id="adminCancelSave">Stornieren</button>
          </div>
        </form>
      </div>
    </div>`;
  render();
}

async function saveAdminBookingCancellation(event, userId, bookingId) {
  event?.preventDefault();
  if (!state.appUnlocked || !state.admin || String(state.adminProfileId) !== String(userId)) return;
  const field = document.querySelector('#adminCancelPin');
  const message = document.querySelector('#adminCancelError');
  const button = document.querySelector('#adminCancelSave');
  const back = document.querySelector('#adminCancelBack');
  if (!field || !message || !button || button.disabled) return;
  const pin = field.value;
  if (!pin) {
    message.textContent = 'Bitte die Admin-PIN bestätigen.';
    return;
  }
  field.disabled = button.disabled = true;
  if (back) back.disabled = true;
  message.textContent = '';
  try {
    const { data, error } = await db.rpc('admin_cancel_booking', {
      p_user_id: userId, p_booking_id: bookingId, p_admin_pin: pin
    });
    if (error) throw error;
    if (data === 'wrong_admin') {
      message.textContent = 'Die Admin-PIN ist falsch.';
      field.value = '';
      return;
    }
    if (!['ok','already_cancelled','not_found'].includes(data)) {
      message.textContent = 'Buchung konnte nicht storniert werden.';
      return;
    }
    field.value = '';
    modal = null;
    await loadAdminData();
    if (String(state.user?.id) === String(userId)) await loadUserAccount();
    showToast(data === 'ok' ? (state.adminDataReady ? 'Buchung storniert' : 'Storniert – Kontodaten bitte neu laden')
      : data === 'already_cancelled' ? 'Buchung wurde bereits storniert' : 'Buchung nicht gefunden');
  } catch {
    message.textContent = 'Stornierung fehlgeschlagen. Bitte erneut versuchen.';
    field.value = '';
  } finally {
    field.disabled = button.disabled = false;
    if (back) back.disabled = false;
  }
}

function openBalanceCorrection(userId) {
  if (!state.admin || !state.adminDataReady) return;
  const user = state.users.find(item => String(item.id) === String(userId));
  if (!user) return;
  const current = adminBalance(userId);
  modal = `
    <div class="modal-wrap">
      <div class="modal admin-modal balance-modal" role="dialog" aria-modal="true" aria-labelledby="balanceTitle">
        <h3 id="balanceTitle">Kontostand ändern</h3>
        <div class="yellow-line"></div>
        <p>${esc(user.name)}</p>
        <div class="payment-open">Aktuell: <strong>${esc(balanceLabel(current))}</strong></div>
        <div class="field-label">Art des Kontostands</div>
        <div class="balance-options">
          <label class="balance-option">
            <input type="radio" name="balanceKind" value="open" ${current >= 0 ? 'checked' : ''}>
            <span>€</span><strong>Offener Betrag</strong>
          </label>
          <label class="balance-option">
            <input type="radio" name="balanceKind" value="credit" ${current < 0 ? 'checked' : ''}>
            <span>+</span><strong>Guthaben</strong>
          </label>
        </div>
        <label class="field-label" for="balanceAmount">Neuer Kontostand (€)</label>
        <input id="balanceAmount" class="admin-input" type="text" inputmode="decimal"
          value="${Math.abs(current).toFixed(2).replace('.', ',')}">
        <label class="field-label" for="balancePin">Admin-PIN bestätigen</label>
        <input id="balancePin" class="admin-input" type="password" inputmode="numeric" autocomplete="off">
        <p class="balance-help">Die Differenz wird als Kontokorrektur gespeichert, nicht als Zahlung.</p>
        <p id="balanceError" class="balance-error" role="alert"></p>
        <div class="modal-actions">
          <button id="balanceCancel" class="secondary" onclick="closeModal()">Abbrechen</button>
          <button id="balanceSave" onclick="saveBalanceCorrection('${user.id}')">Speichern</button>
        </div>
      </div>
    </div>`;
  render();
}

function parseAmountCents(input) {
  const str = String(input).trim();
  if (!/^\d{1,8}(?:[.,]\d{1,2})?$/.test(str)) return null;
  const [whole, fraction = ''] = str.replace(',', '.').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

async function saveBalanceCorrection(userId) {
  if (!state.admin) return;
  const button = document.querySelector('#balanceSave');
  const errorEl = document.querySelector('#balanceError');
  if (!button || button.disabled) return;
  const cents = parseAmountCents(document.querySelector('#balanceAmount')?.value || '');
  const kind = document.querySelector('input[name="balanceKind"]:checked')?.value;
  const pin = document.querySelector('#balancePin')?.value || '';
  if (cents === null || !kind) {
    errorEl.textContent = 'Bitte einen gültigen Betrag mit höchstens zwei Nachkommastellen eingeben.';
    return;
  }
  if (!pin) {
    errorEl.textContent = 'Bitte die Admin-PIN eingeben.';
    return;
  }
  button.disabled = true;
  const cancel = document.querySelector('#balanceCancel');
  if (cancel) cancel.disabled = true;
  errorEl.textContent = '';
  try {
    const { error } = await db.rpc('set_account_balance', {
      p_user_id: userId,
      p_target: (kind === 'credit' ? -cents : cents) / 100,
      p_pin: pin
    });
    if (error) throw error;
    modal = null;
    await loadAdminData();
    if (state.user?.id === userId) await loadUserAccount();
    showToast(state.adminDataReady ? 'Kontostand gespeichert' : 'Gespeichert – Kontodaten bitte neu laden');
  } catch (error) {
    console.error(error);
    errorEl.textContent = error?.code === '42501'
      ? 'Admin-PIN falsch oder keine Berechtigung.'
      : 'Kontostand konnte nicht gespeichert werden. Bitte erneut versuchen.';
    button.disabled = false;
    if (cancel) cancel.disabled = false;
  }
}

async function addUser() {
  const name = await adminPrompt(
    'Name des neuen Benutzers:'
  );

  if (!name?.trim()) return;

  const { error } = await db
    .from('users')
    .insert({
      name: name.trim()
    });

  if (error) {
    console.error(error);
    showToast('Benutzer konnte nicht angelegt werden');
    return;
  }

  await loadUsers();

  showToast('Benutzer angelegt');
}

async function renameUser(id) {
  const user = state.users.find(
    item =>
      String(item.id) === String(id)
  );

  if (!user) return;

  const name = await adminPrompt(
    'Name ändern:',
    user.name
  );

  if (!name?.trim()) return;

  const { error } = await db
    .from('users')
    .update({
      name: name.trim()
    })
    .eq('id', id);

  if (error) {
    console.error(error);
    showToast('Name konnte nicht geändert werden');
    return;
  }

  await loadUsers();

  showToast('Name geändert');
}

async function resetUserPin(id) {
  if (
    !await adminConfirm(
      'PIN dieses Benutzers wirklich entfernen?'
    )
  ) {
    return;
  }

  const { error } = await db
    .from('users')
    .update({
      pin_hash: null
    })
    .eq('id', id);

  if (error) {
    console.error(error);
    showToast('PIN konnte nicht entfernt werden');
    return;
  }

  await loadUsers();

  showToast('PIN entfernt');
}
async function deleteUser(id) {
  const user = state.users.find(
    item => String(item.id) === String(id)
  );

  if (!user) return;

  // Kontostand inklusive Kontokorrekturen direkt aus der Datenbank.
  let balance;
  try {
    const [bookings, payments, corrections] = await Promise.all([
      readAll('bookings', 'created_at', id),
      readAll('settlements', 'settled_at', id),
      readAll('account_corrections', 'created_at', id)
    ]);
    balance = netBalance(bookings, payments, corrections);
  } catch (error) {
    console.error(error);
    showToast('Kontostand konnte nicht geprüft werden');
    return;
  }

  // Weder Schulden noch Guthaben dürfen vorhanden sein
  if (Math.abs(balance) >= 0.001) {
    if (balance > 0) {
      showToast(
        `Löschen nicht möglich: ${euro(balance)} offen`
      );
    } else {
      showToast(
        `Löschen nicht möglich: ${euro(Math.abs(balance))} Guthaben`
      );
    }

    return;
  }

  const confirmed = await adminConfirm(
    `${user.name} wirklich löschen?\n\n` +
    `Der Kontostand beträgt 0,00 €.`
  );

  if (!confirmed) return;

  const { error } = await db
    .from('users')
    .delete()
    .eq('id', id);

  if (error) {
    console.error(error);
    showToast('Benutzer konnte nicht gelöscht werden');
    return;
  }

  await Promise.all([
  loadUsers(),
  loadAdminData()
]);
showToast(`${user.name} gelöscht`);

}

/* =========================
   ADMIN EINSTELLUNGEN
========================= */

function adminSettings() {
  return `
    <div class="settings-card">

      <h3>PayPal</h3>

      <p class="muted">
        Hier kannst du den PayPal-Zahlungslink
        für alle Benutzer ändern.
      </p>

      <label class="field-label">
        PayPal-Zahlungslink
      </label>

      <input
        id="paypalUrl"
        class="admin-input"
        type="url"
        placeholder="https://..."
        value="${esc(state.paypalUrl)}"
      >

      <button
        class="primary-button"
        onclick="savePaypalUrl()"
      >
        PayPal-Link speichern
      </button>

    </div>

    <div class="settings-card app-pin-settings">
      <h3>Zugangspasswort ändern</h3>

      <form onsubmit="saveAppAccessPin(event)" autocomplete="off">
        <label class="field-label" for="newAppPin">Neues Passwort (6–12 Zeichen)</label>
        <input id="newAppPin" class="admin-input pin-input app-pin-setting-input"
          type="password" inputmode="text" autocapitalize="off" spellcheck="false" autocomplete="new-password" required>

        <label class="field-label" for="repeatAppPin">Neues Passwort wiederholen</label>
        <input id="repeatAppPin" class="admin-input pin-input app-pin-setting-input"
          type="password" inputmode="text" autocapitalize="off" spellcheck="false" autocomplete="new-password" required>

        <label class="field-label" for="confirmAdminPin">Admin-PIN bestätigen</label>
        <input id="confirmAdminPin" class="admin-input pin-input app-pin-setting-input"
          type="password" inputmode="numeric" maxlength="12" autocomplete="off" required>

        <p id="appPinChangeError" class="app-pin-change-error" role="alert"></p>
        <button id="saveAppPinSubmit" type="submit" class="primary-button">Passwort speichern</button>
      </form>
    </div>
  `;
}

async function saveAppAccessPin(event) {
  event?.preventDefault();
  if (!state.appUnlocked || !state.admin || state.adminTab !== 'settings') return;
  const newField = document.querySelector('#newAppPin');
  const repeatField = document.querySelector('#repeatAppPin');
  const adminField = document.querySelector('#confirmAdminPin');
  const button = document.querySelector('#saveAppPinSubmit');
  const message = document.querySelector('#appPinChangeError');
  if (!newField || !repeatField || !adminField || !button || !message || button.disabled) return;
  const newPin = newField.value;
  const repeatedPin = repeatField.value;
  const adminPin = adminField.value;

  if (!validAccessPassword(newPin)) {
    message.textContent = 'Das neue Passwort muss 6 bis 12 Zeichen ohne Leerzeichen enthalten.';
    return;
  }
  if (newPin !== repeatedPin) {
    message.textContent = 'Die neuen Passwörter stimmen nicht überein.';
    return;
  }
  if (!adminPin) {
    message.textContent = 'Bitte die Admin-PIN bestätigen.';
    return;
  }
  if (newPin === adminPin) {
    message.textContent = 'Bitte ein anderes Passwort als die Admin-PIN wählen.';
    return;
  }

  button.disabled = true;
  button.textContent = 'Speichern …';
  newField.disabled = repeatField.disabled = adminField.disabled = true;
  message.textContent = '';
  try {
    const { data, error } = await db.rpc('change_app_pin', {
      p_admin_pin: adminPin, p_new_pin: newPin
    });
    if (error) throw error;
    if (data !== 'ok') {
      message.textContent = data === 'wrong_admin'
        ? 'Die Admin-PIN ist falsch.'
        : data === 'invalid_pin'
          ? 'Bitte ein gültiges, von der Admin-PIN verschiedenes Passwort wählen.'
          : 'Passwort konnte nicht gespeichert werden.';
      adminField.value = '';
      return;
    }
    newField.value = repeatField.value = adminField.value = '';
    showToast('Passwort geändert');
  } catch {
    message.textContent = 'Passwort konnte nicht gespeichert werden. Bitte erneut versuchen.';
    adminField.value = '';
  } finally {
    button.disabled = false;
    button.textContent = 'Passwort speichern';
    newField.disabled = repeatField.disabled = adminField.disabled = false;
  }
}

async function savePaypalUrl() {
  const url =
    document.querySelector('#paypalUrl')
      ?.value
      ?.trim() || '';

  if (
    url &&
    !/^https?:\/\//i.test(url)
  ) {
    showToast(
      'Bitte einen vollständigen Link eingeben'
    );
    return;
  }

  const { error } = await db
    .from('admin_settings')
    .update({
      paypal_url: url || null,
      updated_at: new Date().toISOString()
    })
    .eq('id', 1);

  if (error) {
    console.error(error);
    showToast('PayPal-Link konnte nicht gespeichert werden');
    return;
  }

  state.paypalUrl = url;

  showToast('PayPal-Link gespeichert');
}

/* =========================
   START
========================= */

init();
