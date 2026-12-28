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
  state.appUnlocked = false;
  state.appUnlockPending = false;
  state.screen = 'app-login';
  state.tab = 'drinks';
  state.adminTab = 'menu';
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
  const url = String(state.paypalUrl || '').trim();

  if (!url) {
    showToast('PayPal-Link ist noch nicht eingerichtet');
    return;
  }

  window.open(
    url,
    '_blank',
    'noopener,noreferrer'
  );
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
  if (
    !booking.created_at ||
    booking.cancelled_at
  ) {
    return false;
  }

  return (
    Date.now() -
    new Date(booking.created_at).getTime()
  ) <= 1 * 60 * 1000;
}

async function undoBooking(id) {
  if (!online) {
    const booking = state.bookings.find(
      item => String(item.id) === String(id)
    );

    if (booking) {
      booking.cancelled_at =
        new Date().toISOString();
    }

    showToast('Buchung storniert');
    return;
  }

  const { error } = await db
    .from('bookings')
    .update({
      cancelled_at: new Date().toISOString()
    })
    .eq('id', id);

  if (error) {
    console.error(error);
    showToast('Stornierung fehlgeschlagen');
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

  state.admin = true;
  state.screen = 'admin';
  state.adminTab = 'menu';

  await Promise.all([
    loadUsers(),
    loadDrinks(),
    loadSettings(),
    loadAdminData()
  ]);

  render();
}

function leaveAdmin() {
  state.admin = false;
  state.screen = 'users';
  render();
}
/* =========================
   ADMIN HAUPTBEREICH
========================= */

const ADMIN_SECTIONS = [
  ['payments', 'Zahlungen', '€'],
  ['drinks', 'Getränke', '🥤'],
  ['users', 'Benutzer', '👥'],
  ['settings', 'Einstellungen', '⚙']
];

function adminScreen() {
  const isMenu = state.adminTab === 'menu';
  const section = ADMIN_SECTIONS.find(item => item[0] === state.adminTab);
  const title = isMenu ? 'Admin-Bereich' : section?.[1] || 'Admin-Bereich';
  const menu = ADMIN_SECTIONS.map(([id, label, icon]) => `
    <button class="person-card admin-menu-card" onclick="setAdminTab('${id}')">
      <span class="person-initials admin-menu-icon" aria-hidden="true">${icon}</span>
      <span class="person-name">${label}</span>
    </button>
  `).join('');
  return `
    <section class="admin-page">
      <div class="app-topline">
        <button class="back-button" onclick="${isMenu ? 'leaveAdmin()' : "setAdminTab('menu')"}">← ${isMenu ? 'Startseite' : 'Admin-Menü'}</button>
        <strong>Admin</strong>
      </div>
      <div class="section-heading">
        <h1>${title}</h1>
        <div class="yellow-line"></div>
      </div>
      ${isMenu
        ? `<div class="person-grid admin-menu-grid">${menu}</div>`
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
  state.adminTab = tab;
  render();
}

function adminTabContent() {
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
    return adminUsers();
  }

  return adminSettings();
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
