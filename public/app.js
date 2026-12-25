const state = {
  config: null,
  selectedExperienceId: null,
  selectedOccasionId: null,
  appliedDiscount: null,
  appliedGiftCard: null,
  employeeDiscount: null,
  employeeGiftCard: null,
  adminBookings: [],
  adminCustomers: [],
  employeeDay: null,
  squareCard: null,
  squareCardPaymentId: null
};

const dollars = cents => new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: Number(cents || 0) % 100 === 0 ? 0 : 2,
  maximumFractionDigits: Number(cents || 0) % 100 === 0 ? 0 : 2
}).format((Number(cents) || 0) / 100);

const shortDateTime = iso => new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit"
}).format(new Date(iso));

const shortTime = iso => new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit"
}).format(new Date(iso));

const el = id => document.getElementById(id);
const escapeAttr = value => String(value || "")
  .replaceAll("&", "&amp;")
  .replaceAll("\"", "&quot;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;");
const escapeHtml = value => String(value || "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll("\"", "&quot;")
  .replaceAll("'", "&#039;");
const selectorEscape = value => window.CSS?.escape ? CSS.escape(value) : String(value || "").replaceAll("\"", "\\\"");

// Static card imagery comes from each experience's DAM-backed imageUrl in store.json.
// Hover footage is optional until matching experience-specific clips are added.
const EXPERIENCE_HOVER_VIDEO_URLS = Object.freeze({});

const heroActionWords = [
  { label: "Pour", color: "#f6c445" },
  { label: "Spin", color: "#16a3a8" },
  { label: "Splatter", color: "#f04f7f" }
];

const occasionOptions = [
  {
    id: "just-for-fun",
    label: "Just something fun to do",
    summary: "A bright, low-pressure outing when you want plans that feel different."
  },
  {
    id: "date-night",
    label: "Date night",
    summary: "Make something together, laugh through the messy part, and leave with a story."
  },
  {
    id: "anniversary",
    label: "Anniversary",
    summary: "A colorful way to celebrate without doing the same dinner reservation again."
  },
  {
    id: "birthday",
    label: "Birthday",
    summary: "Built for photos, friends, family, and a take-home piece made by the guest of honor."
  },
  {
    id: "corporate-team",
    label: "Corporate event / team building",
    summary: "A hosted creative session for coworkers, teams, schools, clubs, and groups."
  }
];

const weekdayOptions = [
  ["0", "Sun"],
  ["1", "Mon"],
  ["2", "Tue"],
  ["3", "Wed"],
  ["4", "Thu"],
  ["5", "Fri"],
  ["6", "Sat"]
];

const defaultChoiceRewards = [
  {
    id: "reward-reservation-10",
    type: "discount",
    value: "10%",
    frequency: 15,
    sliceId: "",
    description: "10% off your reservation fee when staff verifies this spin."
  },
  {
    id: "reward-free-addon",
    type: "addon",
    value: "staff pick",
    frequency: 14,
    sliceId: "",
    description: "Free staff-picked add-on with this booking."
  }
];

const coreChoiceExperienceIds = new Set(["spin", "pour-art", "splatter", "tumblers"]);

const PUBLIC_BOOKING_PROVIDER = "resova";
const RESOVA_AVAILABILITY_URL = "https://spinartnationraleigh.resova.us/items/availability";
const RESOVA_EXPERIENCE_URLS = Object.freeze({
  splatter: "https://spinartnationraleigh.resova.us/items/view/4",
  spin: "https://spinartnationraleigh.resova.us/items/view/2",
  "pour-art": "https://spinartnationraleigh.resova.us/items/view/3",
  tumblers: "https://spinartnationraleigh.resova.us/items/view/14",
  "private-events": "https://spinartnationraleigh.resova.us/items/view/9"
});

function bookingUrlForExperience(experienceId) {
  return RESOVA_EXPERIENCE_URLS[String(experienceId || "")] || RESOVA_AVAILABILITY_URL;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const payload = await response.json();
  if (response.status === 401 && !path.startsWith("/api/auth")) {
    window.location.href = `/login.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    return new Promise(() => {});
  }
  if (!response.ok) throw new Error(payload.error || "Request failed");
  return payload;
}

function squareScriptUrl() {
  const provider = state.config?.settings?.paymentProvider;
  const square = state.config?.settings?.square;
  if (provider !== "square" || !square?.isEmbeddedConfigured) return "";
  return square.environment === "production"
    ? "https://web.squarecdn.com/v1/square.js"
    : "https://sandbox.web.squarecdn.com/v1/square.js";
}

function loadScriptOnce(src) {
  if (!src) return Promise.reject(new Error("Script URL is missing."));
  const existing = document.querySelector(`script[src="${src}"]`);
  if (existing) {
    return existing.dataset.loaded === "true"
      ? Promise.resolve()
      : new Promise((resolve, reject) => {
          existing.addEventListener("load", resolve, { once: true });
          existing.addEventListener("error", reject, { once: true });
        });
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.loaded = "false";
    script.addEventListener("load", () => {
      script.dataset.loaded = "true";
      resolve();
    }, { once: true });
    script.addEventListener("error", reject, { once: true });
    document.head.append(script);
  });
}

async function initAuth() {
  const params = new URLSearchParams(window.location.search);
  const next = params.get("next") || "/employee.html";
  const status = el("authStatus");
  const me = await api("/api/auth/me");
  const isBootstrap = Boolean(me.needsBootstrap);

  if (me.user) {
    window.location.href = next;
    return;
  }

  el("authNameLabel").hidden = !isBootstrap;
  el("authEyebrow").textContent = isBootstrap ? "Create owner account" : "Staff login";
  el("authTitle").textContent = isBootstrap ? "Set up staff access" : "Sign in";
  el("authCopy").textContent = isBootstrap
    ? "Create the first owner account for the booking app. This setup option disappears after the first account exists."
    : "Use your staff account to access the employee calendar or admin console.";
  el("authSubmit").textContent = isBootstrap ? "Create owner account" : "Sign in";

  el("authForm").addEventListener("submit", async event => {
    event.preventDefault();
    status.textContent = isBootstrap ? "Creating account..." : "Signing in...";
    try {
      const endpoint = isBootstrap ? "/api/auth/bootstrap" : "/api/auth/login";
      const result = await api(endpoint, {
        method: "POST",
        body: JSON.stringify({
          name: el("authName")?.value || "Owner",
          email: el("authEmail").value,
          password: el("authPassword").value
        })
      });
      window.location.href = params.get("next") || result.redirectTo || "/employee.html";
    } catch (error) {
      status.textContent = error.message;
    }
  });
}

function initLogout() {
  el("logoutButton")?.addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST" });
    window.location.href = "/login.html";
  });
}

function choiceGameConfig() {
  state.config.site.choiceGame = state.config.site.choiceGame || {};
  state.config.site.choiceGame.seasonalItems = Array.isArray(state.config.site.choiceGame.seasonalItems)
    ? state.config.site.choiceGame.seasonalItems
    : [];
  state.config.site.choiceGame.rewards = Array.isArray(state.config.site.choiceGame.rewards)
    ? state.config.site.choiceGame.rewards
    : defaultChoiceRewards;
  return state.config.site.choiceGame;
}

function choiceSlices() {
  const seasonal = choiceGameConfig().seasonalItems.map(item => ({
    id: item.id,
    type: "seasonal",
    name: item.name,
    imageUrl: item.imageUrl || state.config.site.hero.imageUrl,
    bookingUrl: item.bookingUrl || RESOVA_AVAILABILITY_URL,
    weight: Math.max(1, Number(item.weight || 1))
  }));
  const experiences = state.config.experiences
    .filter(experience => experience.isPublic !== false && coreChoiceExperienceIds.has(experience.id))
    .map(experience => ({
      id: experience.id,
      type: "experience",
      name: experience.name,
      imageUrl: experience.imageUrl,
      bookingUrl: bookingUrlForExperience(experience.id),
      experience,
      weight: Math.max(1, Number(experience.choiceWeight || 1))
    }));
  return [...experiences, ...seasonal];
}

function weightedChoice(items) {
  const total = items.reduce((sum, item) => sum + Math.max(1, Number(item.weight || 1)), 0);
  let cursor = Math.random() * total;
  for (const item of items) {
    cursor -= Math.max(1, Number(item.weight || 1));
    if (cursor <= 0) return item;
  }
  return items[items.length - 1];
}

function choiceRewardForSlice(slice) {
  const rewards = choiceGameConfig().rewards.filter(reward => (
    reward.isActive !== false &&
    (!reward.sliceId || reward.sliceId === slice.id)
  ));
  for (const reward of rewards) {
    if (Math.random() * 100 < Math.max(0, Number(reward.frequency || 0))) {
      return {
        type: reward.type,
        title: "Surprise reward",
        value: reward.value || "",
        rewardId: reward.id,
        description: reward.description || "Show this reward to staff when you arrive."
      };
    }
  }
  return {
    type: "none",
    title: "Your pick",
    description: "No bonus this spin, but the wheel has excellent taste."
  };
}

function saveChoiceReward(slice, reward) {
  const linkedExperienceId = slice.type === "experience"
    ? slice.id
    : experienceIdFromBookingUrl(slice.bookingUrl);
  const payload = {
    experienceId: linkedExperienceId,
    sliceId: slice.id,
    experienceName: slice.name,
    bookingUrl: slice.bookingUrl,
    reward,
    createdAt: new Date().toISOString()
  };
  sessionStorage.setItem("spinArtChoiceReward", JSON.stringify(payload));
}

function experienceIdFromBookingUrl(url) {
  try {
    const parsed = new URL(url || "", window.location.origin);
    return parsed.searchParams.get("experience") || "";
  } catch {
    return "";
  }
}

function loadChoiceReward() {
  try {
    const raw = sessionStorage.getItem("spinArtChoiceReward");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function selectedExperience() {
  return state.config.experiences.find(experience => experience.id === state.selectedExperienceId);
}

function selectedOccasion() {
  return occasionOptions.find(occasion => occasion.id === state.selectedOccasionId);
}

function shouldShowOccasionBanner(occasion) {
  return Boolean(occasion && !["", "just-for-fun"].includes(occasion.id));
}

function selectedAddOns() {
  return [...document.querySelectorAll("[data-addon]:checked")].map(input => input.value);
}

function selectedProject() {
  const input = document.querySelector("[data-project]:checked");
  return input ? input.value : "";
}

function addOnsForExperience(experience) {
  return state.config.addOns.filter(addOn => experience.addOnIds.includes(addOn.id));
}

function isPerGuest(experience) {
  return experience.pricingType === "per_guest";
}

function resourceForExperience(experience) {
  return state.config.resources.find(resource => resource.id === experience.resourceId);
}

function capacityUnitsForExperience(experience, guestCount) {
  const resource = resourceForExperience(experience);
  const unitGuestCapacity = Number(resource?.unitGuestCapacity || 0);
  if (unitGuestCapacity > 0) return Math.max(1, Math.ceil(Number(guestCount || 0) / unitGuestCapacity));
  return 1;
}

function billableGuestCount(experience, guestCount) {
  const resource = resourceForExperience(experience);
  if (experience.minimumBillableGuestsPerResourceUnit && resource?.unitGuestCapacity) {
    return Math.max(
      Number(guestCount || 0),
      capacityUnitsForExperience(experience, guestCount) * Number(experience.minimumBillableGuestsPerResourceUnit)
    );
  }
  return Number(guestCount || 0);
}

function usesGroupWaiver(experience) {
  return ["group-events", "private-events"].includes(experience.id);
}

function setText(id, value) {
  const node = el(id);
  if (node) node.textContent = value;
}

function setValue(id, value) {
  const node = el(id);
  if (node) node.value = value;
}

function renderHeroCopy(copy, occasions = []) {
  const target = el("heroText");
  if (!target) return;

  target.innerHTML = `
    <strong class="hero-promise">${copy}</strong>
  `;
}

function syncLandingHeaderDimensions() {
  const header = document.querySelector(".topbar");
  const ticker = el("occasionTickerSticky");
  if (!header || !ticker) return;
  const update = () => {
    document.body.style.setProperty("--landing-nav-height", `${header.getBoundingClientRect().height}px`);
    document.body.style.setProperty("--occasion-strip-height", `${ticker.getBoundingClientRect().height}px`);
  };
  update();
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(update);
    observer.observe(header);
    observer.observe(ticker);
  } else {
    window.addEventListener("resize", update);
  }
}

function renderOccasionTicker(occasions = []) {
  const target = el("occasionTickerSticky");
  if (!target) return;

  const occasionItems = occasions.map(item => item.trim()).filter(Boolean);
  const labels = occasionItems.length ? occasionItems : ["Date nights", "Birthdays", "Team building"];
  const group = labels.map(item => `<span>${escapeHtml(item)}</span>`).join("");
  target.innerHTML = `
    <div class="occasion-track">
      <div>${group}</div>
    </div>
  `;
}

function renderSharedBrand() {
  const logoUrl = state.config.site.hero.logoUrl || "/assets/spin-art-logo.png";
  if (el("navLogo")) el("navLogo").src = logoUrl;
}

function activeSitePopups() {
  const now = Date.now();
  return (state.config?.site?.popups || []).filter(popup => {
    if (popup.isActive === false) return false;
    if (popup.startsAt && new Date(popup.startsAt).getTime() > now) return false;
    if (popup.endsAt && new Date(popup.endsAt).getTime() < now) return false;
    if (localStorage.getItem(`spinart-popup-dismissed-${popup.id}`)) return false;
    return true;
  });
}

function renderSitePopup() {
  if (["admin", "employee", "login"].includes(document.body.dataset.page)) return;
  const popup = activeSitePopups()[0];
  if (!popup) return;
  const modal = document.createElement("div");
  modal.className = "site-popup";
  modal.innerHTML = `
    <div class="site-popup-card" role="dialog" aria-modal="true" aria-label="${escapeAttr(popup.title || "Announcement")}">
      <button type="button" class="site-popup-close" aria-label="Close announcement">&times;</button>
      <p class="eyebrow">${escapeHtml(String(popup.type || "Announcement").replaceAll("-", " "))}</p>
      <h2>${escapeHtml(popup.title || "Spin Art Raleigh update")}</h2>
      <p>${escapeHtml(popup.body || "")}</p>
      ${popup.ctaUrl && popup.ctaLabel ? `<a class="button-link" href="${escapeAttr(popup.ctaUrl)}">${escapeHtml(popup.ctaLabel)}</a>` : ""}
    </div>
  `;
  const close = () => {
    localStorage.setItem(`spinart-popup-dismissed-${popup.id}`, new Date().toISOString());
    modal.remove();
  };
  modal.querySelector(".site-popup-close")?.addEventListener("click", close);
  modal.addEventListener("click", event => {
    if (event.target === modal) close();
  });
  document.body.appendChild(modal);
}

function renderLandingBrand() {
  const { site } = state.config;
  setText("heroHeadline", site.hero.headline);
  renderHeroCopy(site.hero.copy, site.hero.occasions || []);
  renderOccasionTicker(site.hero.occasions || []);

  if (el("heroLogo")) el("heroLogo").src = site.hero.logoUrl || "/assets/spin-art-logo.png";
  initHeroMediaRotator();

  const firstExperience = state.config.experiences[0];
  if (firstExperience) {
    setText("heroBookingTitle", firstExperience.name);
    setText(
      "heroBookingMeta",
      `${firstExperience.durationMinutes} minutes | ${firstExperience.minGuests}-${firstExperience.maxGuests} guests | from ${dollars(firstExperience.basePriceCents)}`
    );
  }
}

function heroMediaItems() {
  const { site } = state.config;
  const items = [
    { type: "image", url: site.hero.imageUrl, title: "Hero image" },
    ...(site.media || [])
  ].filter(item => (
    item.url &&
    item.type !== "video" &&
    item.id !== "tumbler-process" &&
    item.url !== "/assets/spin-art-gallery-extra-01-web.jpg"
  ));

  return items.filter((item, index, all) => (
    all.findIndex(candidate => candidate.url === item.url) === index
  ));
}

function showHeroMedia(item) {
  const heroMedia = el("heroMedia");
  const heroVideo = el("heroVideo");
  if (!heroMedia || !heroVideo || !item) return;

  if (item.type === "video") {
    if (heroVideo.getAttribute("src") !== item.url) {
      heroVideo.src = item.url;
    }
    heroVideo.hidden = false;
    heroVideo.play().catch(() => {});
    heroMedia.style.opacity = 0;
    return;
  }

  heroMedia.style.backgroundImage = `url("${item.url}")`;
  heroMedia.style.opacity = 1;
  heroVideo.pause();
  heroVideo.hidden = true;
}

function initHeroMediaRotator() {
  const items = heroMediaItems();
  if (!items.length) return;

  let index = 0;
  showHeroMedia(items[index]);

  if (items.length < 2) return;
  window.setInterval(() => {
    index = (index + 1) % items.length;
    showHeroMedia(items[index]);
  }, 5200);
}

function initHeroActionWord() {
  const target = el("heroActionWord");
  if (!target) return;

  let index = 0;
  const updateWord = () => {
    const word = heroActionWords[index % heroActionWords.length];
    target.textContent = word.label;
    target.style.color = word.color;
    index += 1;
  };

  updateWord();
  window.setInterval(updateWord, 1700);
}

function renderMediaStrip() {
  const target = el("mediaStrip");
  if (!target) return;

  const media = state.config.site.media || [];
  const expandedMedia = [...media, ...media].slice(0, 6);
  target.innerHTML = expandedMedia.map(item => {
    const mediaEl = item.type === "video"
      ? `<video src="${item.url}" autoplay muted loop playsinline></video>`
      : `<img src="${item.url}" alt="">`;
    return `
      <article class="media-tile">
        ${mediaEl}
        <span>${item.title}</span>
      </article>
    `;
  }).join("");
}

function renderExperienceCards() {
  const target = el("experienceCards");
  if (!target) return;

  target.innerHTML = state.config.experiences.map(experience => {
    const finalImageUrl = experience.imageUrl;
    const hoverVideoUrl = EXPERIENCE_HOVER_VIDEO_URLS[experience.id];
    const cardClass = hoverVideoUrl ? "experience-card has-hover-media" : "experience-card";
    const bookingUrl = experience.id === "group-events" ? "mailto:info@spincary.com?subject=Corporate%20or%20Group%20Art%20Event" : bookingUrlForExperience(experience.id);
    const bookingLabel = experience.id === "group-events" ? "Inquire" : "Book this";
    const cardKicker = experience.id === "group-events" ? "Group events by inquiry" : experience.id === "private-events" ? "90 min | Private party" : `${experience.durationMinutes} min session`;
    const cardGuests = experience.id === "group-events" ? "Flexible group size" : experience.id === "private-events" ? "10–15 participants" : `${experience.minGuests}-${experience.maxGuests} guests`;
    const detailUrl = {"splatter":"/splatter","spin":"/spin-art","pour-art":"/pour-art","tumblers":"/tumblers","private-events":"/birthday-party","group-events":"/corporate-events"}[experience.id] || "";
    const wrapper = detailUrl
      ? `<article class="${cardClass} has-detail-page" style="--experience-image: url('${experience.imageUrl}')">`
      : `<a class="${cardClass}" href="${bookingUrl}" style="--experience-image: url('${experience.imageUrl}')" aria-label="Book ${experience.name}">`;
    return `
    ${wrapper}
      <img class="experience-card-final" src="${finalImageUrl}" alt="">
      ${hoverVideoUrl ? `<video class="experience-card-hover" src="${hoverVideoUrl}" autoplay muted loop playsinline aria-hidden="true"></video>` : ""}
      <div>
        <span class="ticket-kicker">${cardKicker}</span>
        <h3>${experience.name}</h3>
        <p>${experience.summary}</p>
        <div class="ticket-footer">
          <strong>${cardGuests}</strong>
          ${detailUrl ? `<span class="experience-card-actions"><a class="experience-learn-link" href="${detailUrl}" aria-label="Learn more about ${experience.name}">Details</a><a class="tile-cue experience-book-link" href="${bookingUrl}" aria-label="${bookingLabel} ${experience.name}">${bookingLabel}</a></span>` : `<span class="tile-cue">Book this</span>`}
        </div>
      </div>
    ${detailUrl ? "</article>" : "</a>"}
  `;
  }).join("");
}

function polarToCartesian(cx, cy, radius, angleDegrees) {
  const angleRadians = (angleDegrees - 90) * Math.PI / 180;
  return {
    x: cx + radius * Math.cos(angleRadians),
    y: cy + radius * Math.sin(angleRadians)
  };
}

function slicePath(startAngle, endAngle) {
  const start = polarToCartesian(50, 50, 49, endAngle);
  const end = polarToCartesian(50, 50, 49, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? 0 : 1;
  return `M 50 50 L ${start.x.toFixed(3)} ${start.y.toFixed(3)} A 49 49 0 ${largeArc} 0 ${end.x.toFixed(3)} ${end.y.toFixed(3)} Z`;
}

function renderChoiceWheel(slices) {
  const wheel = el("choiceWheel");
  if (!wheel || !slices.length) return;

  const slice = 360 / slices.length;
  const defs = slices.map((item, index) => `
    <pattern id="choicePattern${index}" patternUnits="objectBoundingBox" width="1" height="1">
      <image href="${item.imageUrl}" width="100" height="100" preserveAspectRatio="xMidYMid slice"></image>
    </pattern>
  `).join("");
  const paths = slices.map((item, index) => {
    const start = index * slice;
    const end = (index + 1) * slice;
    const labelPoint = polarToCartesian(50, 50, 32, start + slice / 2);
    return `
      <path d="${slicePath(start, end)}" fill="url(#choicePattern${index})"></path>
      <path d="${slicePath(start, end)}" class="choice-wheel-shade"></path>
      <text x="${labelPoint.x.toFixed(2)}" y="${labelPoint.y.toFixed(2)}" transform="rotate(${(start + slice / 2).toFixed(2)} ${labelPoint.x.toFixed(2)} ${labelPoint.y.toFixed(2)})">${item.name}</text>
    `;
  }).join("");

  wheel.innerHTML = `
    <svg viewBox="0 0 100 100" role="img" aria-label="Experience picker wheel">
      <defs>${defs}</defs>
      ${paths}
      <circle cx="50" cy="50" r="10" class="choice-wheel-hub"></circle>
    </svg>
  `;
}

function initChoiceGame() {
  const button = el("helpChooseButton");
  const modal = el("choiceGameModal");
  const close = el("choiceGameClose");
  const spin = el("spinChoiceButton");
  const result = el("choiceGameResult");
  const bookLink = el("choiceGameBookLink");
  const wheel = el("choiceWheel");
  if (!button || !modal || !spin || !wheel || !result || !bookLink) return;

  const slices = choiceSlices();
  renderChoiceWheel(slices);
  let rotation = 0;
  let spinning = false;

  button.addEventListener("click", () => {
    if (typeof modal.showModal === "function") modal.showModal();
    else modal.setAttribute("open", "");
  });

  close?.addEventListener("click", () => modal.close());
  modal.addEventListener("click", event => {
    if (event.target === modal) modal.close();
  });

  spin.addEventListener("click", () => {
    if (spinning || !slices.length) return;
    spinning = true;
    spin.disabled = true;
    bookLink.hidden = true;
    result.innerHTML = `<strong>Spinning...</strong><span>Color is making an executive decision.</span>`;

    const selected = weightedChoice(slices);
    const index = slices.findIndex(item => item.id === selected.id);
    const slice = 360 / slices.length;
    const margin = Math.min(10, slice * 0.22);
    const randomInsideSlice = margin + Math.random() * Math.max(1, slice - margin * 2);
    const targetAngle = index * slice + randomInsideSlice;
    const pointerAngle = 270;
    rotation += 1440 + pointerAngle - targetAngle;
    wheel.style.transform = `rotate(${rotation}deg)`;

    window.setTimeout(() => {
      const reward = choiceRewardForSlice(selected);
      saveChoiceReward(selected, reward);
      result.innerHTML = `
        <strong>${selected.name}</strong>
        <span>${reward.description}</span>
      `;
      bookLink.href = selected.bookingUrl;
      bookLink.hidden = false;
      spin.disabled = false;
      spin.textContent = "Spin again";
      spinning = false;
    }, 2300);
  });
}

function renderOccasionPage() {
  const experience = selectedExperience();
  const target = el("occasionOptions");
  if (!experience || !target) return;

  setText("occasionExperienceName", experience.name);
  setText("occasionExperienceSummary", experience.summary);
  setText("occasionExperienceMeta", `${experience.durationMinutes} min | ${isPerGuest(experience) ? `${dollars(experience.basePriceCents)} / guest` : `${dollars(experience.basePriceCents)} base`}`);

  const visual = el("occasionVisual");
  if (visual) visual.style.backgroundImage = `url("${experience.imageUrl}")`;

  target.innerHTML = occasionOptions.map(occasion => `
    <a class="occasion-card" href="${bookingUrlForExperience(experience.id)}">
      <strong>${occasion.label}</strong>
    </a>
  `).join("");
}

function renderContentSections() {
  const faq = el("faqList");

  if (faq) {
    faq.innerHTML = (state.config.site.faqs || []).map(item => `
      <details class="faq-item">
        <summary>
          <span>${escapeHtml(item.question)}</span>
          <span class="faq-caret" aria-hidden="true"></span>
        </summary>
        <p>${escapeHtml(item.answer)}</p>
      </details>
    `).join("");
  }
}

function calculateTotal() {
  const experience = selectedExperience();
  const guestInput = el("guestInput");
  const guests = Number(guestInput ? guestInput.value : 0);
  if (!experience) return 0;

  const addOnTotal = selectedAddOns().reduce((sum, addOnId) => {
    const addOn = state.config.addOns.find(item => item.id === addOnId);
    return sum + (addOn ? addOn.priceCents : 0);
  }, 0);

  const projectId = selectedProject();
  const project = (experience.projectOptions || []).find(item => item.id === projectId);
  const projectTotal = project ? Number(project.priceCents || 0) : 0;
  const capacityUnits = capacityUnitsForExperience(experience, guests);
  const billableGuests = billableGuestCount(experience, guests);
  const projectMultiplier = project?.pricingScope === "per_station" ? capacityUnits : guests;
  const base = isPerGuest(experience)
    ? experience.basePriceCents * billableGuests
    : experience.basePriceCents;
  return base + (projectTotal * projectMultiplier) + (addOnTotal * guests);
}

function calculateTax(subtotalCents) {
  const rate = Number(state.config?.settings?.taxRateBps || 0);
  return Math.round((Number(subtotalCents) || 0) * rate / 10000);
}

function discountAmountForSubtotal(discount, subtotalCents) {
  if (!discount) return 0;
  const subtotal = Number(subtotalCents || 0);
  if (discount.type === "percent") {
    return Math.min(subtotal, Math.round(subtotal * Number(discount.valuePercent || 0) / 100));
  }
  return Math.min(subtotal, Number(discount.valueCents || 0));
}

function pricingBreakdown() {
  const subtotal = calculateTotal();
  const discount = discountAmountForSubtotal(state.appliedDiscount, subtotal);
  const discountedSubtotal = Math.max(0, subtotal - discount);
  const tax = calculateTax(discountedSubtotal);
  const total = discountedSubtotal + tax;
  const dueNowSubtotal = amountDueNowSubtotal();
  const dueNowTax = calculateTax(dueNowSubtotal);
  const dueNow = dueNowSubtotal + dueNowTax;
  const giftCard = Math.min(Number(state.appliedGiftCard?.balanceCents || 0), dueNow);
  const paymentDue = Math.max(0, dueNow - giftCard);
  return {
    subtotal,
    discount,
    discountedSubtotal,
    tax,
    total,
    dueNowSubtotal,
    dueNowTax,
    dueNow,
    giftCard,
    paymentDue,
    balance: Math.max(0, total - dueNow)
  };
}

function reservationFeeTotal() {
  const experience = selectedExperience();
  const guestInput = el("guestInput");
  const guests = Number(guestInput ? guestInput.value : 0);
  if (!experience) return 0;
  const billableGuests = billableGuestCount(experience, guests);
  return isPerGuest(experience)
    ? experience.depositCents * billableGuests
    : experience.depositCents;
}

function amountDueNowSubtotal() {
  const subtotal = calculateTotal();
  const discount = discountAmountForSubtotal(state.appliedDiscount, subtotal);
  const discountedSubtotal = Math.max(0, subtotal - discount);
  return el("paymentMode")?.value === "pay_full"
    ? discountedSubtotal
    : Math.min(reservationFeeTotal(), discountedSubtotal);
}

function updatePrice() {
  const pricePill = el("pricePill");
  if (!pricePill || !selectedExperience()) return;
  const breakdown = pricingBreakdown();
  pricePill.textContent = `${dollars(breakdown.paymentDue)} due now incl. tax | ${dollars(breakdown.total)} total${breakdown.discount ? ` | ${dollars(breakdown.discount)} discount` : ""}${breakdown.giftCard ? ` | ${dollars(breakdown.giftCard)} gift card` : ""}`;
}

async function applyDiscountCode() {
  clearAppliedGiftCard();
  const input = el("discountCodeInput");
  const code = input?.value.trim();
  if (!code) {
    state.appliedDiscount = null;
    setText("discountStatus", "");
    updatePrice();
    return;
  }

  const experience = selectedExperience();
  try {
    const result = await api("/api/discounts/preview", {
      method: "POST",
      body: JSON.stringify({
        discountCode: code,
        experienceId: experience.id,
        guestCount: Number(el("guestInput").value),
        addOnIds: selectedAddOns(),
        projectId: selectedProject(),
        paymentMode: el("paymentMode").value
      })
    });
    state.appliedDiscount = result.discount;
    setText("discountStatus", `${result.discount.code} applied: ${dollars(result.breakdown.discountCents)} off.`);
    updatePrice();
  } catch (error) {
    state.appliedDiscount = null;
    setText("discountStatus", error.message);
    updatePrice();
  }
}

function clearAppliedDiscount() {
  if (!state.appliedDiscount) return;
  state.appliedDiscount = null;
  setText("discountStatus", "");
  updatePrice();
}

async function applyGiftCardCode() {
  const input = el("giftCardCodeInput");
  const code = input?.value.trim();
  if (!code) {
    state.appliedGiftCard = null;
    setText("giftCardStatus", "");
    updatePrice();
    return;
  }

  try {
    const breakdown = pricingBreakdown();
    const result = await api("/api/gift-cards/preview", {
      method: "POST",
      body: JSON.stringify({
        code,
        amountCents: breakdown.dueNow
      })
    });
    state.appliedGiftCard = result.giftCard;
    setText("giftCardStatus", `${result.giftCard.code} applied: ${dollars(result.giftCardCents)} toward today's payment. ${dollars(result.giftCard.balanceCents)} available.`);
    updatePrice();
  } catch (error) {
    state.appliedGiftCard = null;
    setText("giftCardStatus", error.message);
    updatePrice();
  }
}

function clearAppliedGiftCard() {
  if (!state.appliedGiftCard) return;
  state.appliedGiftCard = null;
  setText("giftCardStatus", "");
  updatePrice();
}

function renderExperiencePicker() {
  const target = el("experienceList");
  if (!target) return;

  target.innerHTML = state.config.experiences.map(experience => `
    <button type="button" class="experience-option ${experience.id === state.selectedExperienceId ? "active" : ""}" data-experience-id="${experience.id}">
      <img src="${experience.imageUrl}" alt="">
      <span class="experience-option-copy">
        <strong>${experience.name}</strong>
        <span>${experience.summary}</span>
        <span>${experience.durationMinutes} min | reservation fee ${dollars(experience.depositCents)}${isPerGuest(experience) ? " per guest" : ""}</span>
      </span>
    </button>
  `).join("");

  document.querySelectorAll("[data-experience-id]").forEach(button => {
    button.addEventListener("click", async () => {
      state.selectedExperienceId = button.dataset.experienceId;
      renderExperiencePicker();
      renderOccasionField();
      renderProjectOptions();
      renderAddOns();
      renderWaiverFields();
      renderBookingIntro();
      renderChoiceRewardBanner();
      syncGuestBounds();
      clearAppliedDiscount();
      clearAppliedGiftCard();
      await loadAvailability();
      updatePrice();
    });
  });
}

function renderBookingIntro() {
  const experience = selectedExperience();
  if (!experience) return;

  const occasion = selectedOccasion();
  const occasionBanner = el("bookingOccasionBanner");
  setText("bookingIntroTitle", experience.name);
  setText(
    "bookingIntroCopy",
    `${occasion ? `${occasion.label}: ` : ""}${experience.summary} ${experience.durationMinutes} minutes | ${experience.minGuests}-${experience.maxGuests} guests | reservation fee ${dollars(experience.depositCents)}.`
  );
  if (occasionBanner) {
    occasionBanner.hidden = !shouldShowOccasionBanner(occasion);
    occasionBanner.innerHTML = shouldShowOccasionBanner(occasion)
      ? `<span>Occasion</span><strong>${occasion.label}</strong>`
      : "";
  }
  const bookingNote = el("bookingIntroNote");
  if (bookingNote) {
    bookingNote.hidden = !experience.bookingNote;
    bookingNote.textContent = experience.bookingNote || "";
  }

  const image = el("bookingIntroImage");
  if (image) image.src = experience.imageUrl;
}

function renderChoiceRewardBanner() {
  const target = el("choiceRewardBanner");
  if (!target) return;
  const reward = loadChoiceReward();
  const experience = selectedExperience();
  const isCurrentExperience = reward?.experienceId && experience?.id === reward.experienceId;
  target.hidden = !isCurrentExperience;
  target.innerHTML = isCurrentExperience ? `
    <span>Help me choose result</span>
    <strong>${reward.experienceName}</strong>
    <p>${reward.reward.description}</p>
  ` : "";
}

function renderOccasionField() {
  const target = el("occasionInput");
  if (!target) return;

  target.innerHTML = [
    `<option value="">Select occasion</option>`,
    ...occasionOptions.map(occasion => `<option value="${occasion.id}">${occasion.label}</option>`),
    `<option value="other">Other</option>`
  ].join("");
  target.value = state.selectedOccasionId || "";
}

function renderProjectOptions() {
  const target = el("projectList");
  const experience = selectedExperience();
  if (!target || !experience) return;

  const projects = experience.projectOptions || [];
  target.innerHTML = projects.length ? projects.map((project, index) => `
    <label class="choice-card">
      <input type="radio" name="projectOption" data-project value="${project.id}" ${index === 0 ? "checked" : ""}>
      <span>
        <strong>${project.name}</strong>
        <small>${project.description}${project.priceCents ? ` | +${dollars(project.priceCents)}${project.pricingScope === "per_station" ? " per station" : ""}` : ""}</small>
      </span>
    </label>
  `).join("") : "<p>Project options will be confirmed with the studio.</p>";

  document.querySelectorAll("[data-project]").forEach(input => {
    input.addEventListener("change", () => {
      clearAppliedDiscount();
      clearAppliedGiftCard();
      updatePrice();
    });
  });
}

function renderAddOns() {
  const target = el("addonList");
  if (!target) return;

  const experience = selectedExperience();
  const addOns = addOnsForExperience(experience);
  target.innerHTML = addOns.length ? addOns.map(addOn => `
    <label class="addon choice-card">
      <input type="checkbox" data-addon value="${addOn.id}">
      <span><strong>${addOn.name} | ${dollars(addOn.priceCents)}</strong><br>${addOn.description}</span>
    </label>
  `).join("") : "<p>No add-ons for this experience.</p>";

  document.querySelectorAll("[data-addon]").forEach(input => {
    input.addEventListener("change", () => {
      clearAppliedDiscount();
      clearAppliedGiftCard();
      updatePrice();
    });
  });
}

function renderWaiverFields() {
  const target = el("waiverFields");
  const experience = selectedExperience();
  if (!target || !experience) return;

  if (usesGroupWaiver(experience)) {
    target.innerHTML = `
      <label class="waiver-check">
        <input type="checkbox" id="waiverInput" required>
        <span>I understand every participant must complete a waiver before the experience. A parent or guardian must sign for minors.</span>
      </label>
    `;
    return;
  }

  const guestCount = Math.max(1, Number(el("guestInput")?.value || experience.minGuests || 1));
  const bookingName = el("nameInput")?.value.trim() || "";
  const bookingNameAttr = escapeAttr(bookingName);
  const participantRows = Array.from({ length: guestCount }, (_, index) => {
    const number = index + 1;
    const prefillName = index === 0 ? bookingNameAttr : "";
    return `
      <article class="participant-row" data-participant-row="${index}">
        <strong>${number}</strong>
        <label>
          Participant name
          <input type="text" data-participant-field="name" data-autofill-booking-name="${index === 0 ? "true" : "false"}" data-last-autofill="${index === 0 ? bookingNameAttr : ""}" autocomplete="name" value="${prefillName}" placeholder="${index === 0 ? "Uses booking name" : "Guest name"}" required>
        </label>
        <label>
          Type
          <select data-participant-field="participantType" required>
            <option value="adult">Adult</option>
            <option value="minor">Minor</option>
          </select>
        </label>
        <div class="waiver-guardian-fields" data-guardian-fields hidden>
          <label>
            Parent/guardian name for minor
            <input type="text" data-participant-field="guardianName" autocomplete="name">
          </label>
        </div>
      </article>
    `;
  }).join("");

  target.innerHTML = `
    <div class="waiver-copy">
      <p>I understand this is a hands-on paint experience with wet paint, splatter, movement, tools, and studio surfaces that may be slippery or messy.</p>
      <p>I agree that the listed participants will follow staff instructions, wear provided protective gear when required, and accept responsibility for personal belongings and clothing.</p>
    </div>
    <div class="participant-list">
      ${participantRows}
    </div>
    <label class="waiver-signature-field">
      Type full name as signature
      <input type="text" id="waiverSignatureInput" autocomplete="name" data-autofill-booking-name="true" data-last-autofill="${bookingNameAttr}" value="${bookingNameAttr}" required>
    </label>
    <label class="waiver-check">
      <input type="checkbox" id="waiverRiskInput" required>
      <span>I acknowledge the activity risks and agree for myself and/or the listed participants to participate safely.</span>
    </label>
    <label class="waiver-check waiver-check-optional">
      <input type="checkbox" id="waiverPhotoInput">
      <span><strong>Optional photo release.</strong> Spin Art Raleigh may use photos or videos from this visit for marketing. Leave unchecked if you do not want this.</span>
    </label>
  `;

  document.querySelectorAll("[data-participant-row]").forEach(card => {
    const participantType = card.querySelector("[data-participant-field='participantType']");
    const guardianFields = card.querySelector("[data-guardian-fields]");
    const syncGuardianFields = () => {
      const isMinor = participantType.value === "minor";
      guardianFields.hidden = !isMinor;
      guardianFields.querySelectorAll("input").forEach(input => {
        input.required = isMinor;
      });
    };
    participantType.addEventListener("change", syncGuardianFields);
    syncGuardianFields();
  });
}

function syncWaiverNamesFromBooking() {
  const bookingName = el("nameInput")?.value.trim() || "";
  if (!bookingName) return;
  document.querySelectorAll("[data-autofill-booking-name='true']").forEach(input => {
    if (!input.value.trim() || input.dataset.lastAutofill === input.value) {
      input.value = bookingName;
      input.dataset.lastAutofill = bookingName;
    }
  });
}

function goToConfirmation(bookingId) {
  if (!bookingId) return;
  window.location.href = `/confirmation.html?booking=${encodeURIComponent(bookingId)}`;
}

function participantWaivers() {
  const participants = [...document.querySelectorAll("[data-participant-row]")].map(card => {
    const value = field => card.querySelector(`[data-participant-field='${field}']`)?.value.trim() || "";
    return {
      name: value("name"),
      participantType: value("participantType") || "adult",
      guardianName: value("guardianName")
    };
  });

  return {
    type: "participant_list",
    signerName: el("waiverSignatureInput")?.value.trim() || el("nameInput")?.value.trim() || "",
    signature: el("waiverSignatureInput")?.value.trim() || "",
    riskAccepted: Boolean(el("waiverRiskInput")?.checked),
    photoReleaseAccepted: Boolean(el("waiverPhotoInput")?.checked),
    participants
  };
}

function syncGuestBounds() {
  const experience = selectedExperience();
  const guestInput = el("guestInput");
  if (!experience || !guestInput) return;

  guestInput.min = experience.minGuests;
  guestInput.max = experience.maxGuests;
  guestInput.value = Math.max(experience.minGuests, Number(guestInput.value || experience.minGuests));
}

async function loadAvailability() {
  const dateInput = el("dateInput");
  const timeInput = el("timeInput");
  const experience = selectedExperience();
  if (!dateInput || !timeInput || !dateInput.value || !experience) return;

  const payload = await api(`/api/availability?experienceId=${encodeURIComponent(experience.id)}&date=${encodeURIComponent(dateInput.value)}`);
  const available = payload.slots.filter(slot => slot.isAvailable);
  const resource = state.config.resources.find(item => item.id === experience.resourceId);
  const unit = resource ? resourceCapacityUnit(resource) : "spots";
  timeInput.innerHTML = available.length
    ? available.map(slot => `<option value="${slot.time}">${slot.time} | ${slot.remaining} ${unit}</option>`).join("")
    : "<option value=\"\">No available times</option>";
}

async function submitBooking(event) {
  event.preventDefault();
  const experience = selectedExperience();
  setText("bookingStatus", "Reserving...");
  renderPaymentPanel(null, null);

  try {
    const waiverData = usesGroupWaiver(experience) ? null : participantWaivers();
    const payload = {
      experienceId: experience.id,
      date: el("dateInput").value,
      time: el("timeInput").value,
      guestCount: Number(el("guestInput").value),
      addOnIds: selectedAddOns(),
      projectId: selectedProject(),
      discountCode: state.appliedDiscount?.code || el("discountCodeInput")?.value.trim() || "",
      giftCardCode: state.appliedGiftCard?.code || el("giftCardCodeInput")?.value.trim() || "",
      projectName: document.querySelector("[data-project]:checked")?.closest("label")?.querySelector("strong")?.textContent || "",
      occasion: selectedOccasion()?.label || (el("occasionInput")?.value === "other" ? "Other" : ""),
      occasionId: state.selectedOccasionId || el("occasionInput")?.value || "",
      waiverAccepted: usesGroupWaiver(experience)
        ? Boolean(el("waiverInput")?.checked)
        : waiverData.riskAccepted && Boolean(waiverData.signature),
      waiver: usesGroupWaiver(experience) ? {
        type: "group_acknowledgement",
        accepted: Boolean(el("waiverInput")?.checked)
      } : waiverData,
      waivers: [],
      paymentMode: el("paymentMode").value,
      customer: {
        name: el("nameInput").value,
        email: el("emailInput").value,
        phone: el("phoneInput").value
      },
      notes: el("notesInput").value
    };
    const choiceReward = loadChoiceReward();
    if (choiceReward?.experienceId === experience.id) {
      const rewardNote = `Help me choose reward: ${choiceReward.reward.description}`;
      payload.notes = payload.notes ? `${payload.notes}\n${rewardNote}` : rewardNote;
    }

    const result = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    if (result.payment?.status === "pending") {
      setText(
        "bookingStatus",
        `Almost there. Complete payment to confirm ${result.booking.experienceName} for ${shortDateTime(result.booking.startsAt)}.`
      );
      renderPaymentPanel(result.payment, result.booking);
    } else {
      setText(
        "bookingStatus",
        `Confirmed ${result.booking.experienceName} for ${shortDateTime(result.booking.startsAt)}.`
      );
      goToConfirmation(result.booking.id);
    }
    event.target.reset();
    setDefaultDate();
    syncGuestBounds();
    renderProjectOptions();
    renderAddOns();
    state.appliedDiscount = null;
    state.appliedGiftCard = null;
    if (el("discountCodeInput")) el("discountCodeInput").value = "";
    if (el("giftCardCodeInput")) el("giftCardCodeInput").value = "";
    setText("discountStatus", "");
    setText("giftCardStatus", "");
    renderWaiverFields();
    renderChoiceRewardBanner();
    await loadAvailability();
  } catch (error) {
    setText("bookingStatus", error.message);
  }
}

function renderPaymentPanel(payment, booking) {
  const target = el("paymentPanel");
  if (!target) return;

  if (!payment || !booking) {
    target.hidden = true;
    target.innerHTML = "";
    state.squareCard = null;
    state.squareCardPaymentId = null;
    return;
  }

  const isMock = payment.provider === "mock";
  const isEmbeddedSquare = payment.provider === "square" && payment.checkoutMode === "embedded";
  const isHostedSquare = payment.provider === "square" && payment.checkoutUrl;
  target.hidden = false;
  target.innerHTML = `
    <div>
      <p class="eyebrow">Checkout</p>
      <h3>${dollars(payment.amountCents)} due now</h3>
      <p>${dollars(payment.subtotalCents)} subtotal + ${dollars(payment.taxCents)} tax. ${booking.discount ? `${booking.discount.code} saved ${dollars(booking.discountCents || booking.discount.discountCents || 0)}. ` : ""}${booking.balanceCents ? `${dollars(booking.balanceCents)} remaining balance can be paid in store.` : "Paid in full after checkout."}</p>
      ${booking.giftCardCents ? `<p>Gift card covered ${dollars(booking.giftCardCents)} of today's payment.</p>` : ""}
    </div>
    ${isMock
      ? `<button type="button" data-mock-pay="${payment.id}">Complete mock payment</button>`
      : isEmbeddedSquare
        ? `<div class="square-checkout">
            <div id="squareCardContainer" class="square-card-container"></div>
            <button type="button" id="squarePayButton">Pay ${dollars(payment.amountCents)}</button>
            <p class="status" id="squarePaymentStatus" role="status">Enter card details to finish your reservation.</p>
          </div>`
        : isHostedSquare
          ? `<a class="button-link" href="${payment.checkoutUrl}">Continue to Square</a>`
          : `<p class="status">Square checkout is not configured yet.</p>`}
  `;

  target.querySelector("[data-mock-pay]")?.addEventListener("click", async buttonEvent => {
    const button = buttonEvent.currentTarget;
    button.disabled = true;
    button.textContent = "Processing...";
    try {
      const result = await api(`/api/payments/${button.dataset.mockPay}/mock-confirm`, { method: "POST" });
      setText(
        "bookingStatus",
        `Payment complete. ${result.booking.experienceName} is confirmed for ${shortDateTime(result.booking.startsAt)}.`
      );
      goToConfirmation(result.booking.id);
      renderPaymentPanel(null, null);
      await loadAvailability();
    } catch (error) {
      button.disabled = false;
      button.textContent = "Complete mock payment";
      setText("bookingStatus", error.message);
    }
  });

  if (isEmbeddedSquare) {
    initSquareCheckout(payment, booking);
  }
}

async function initSquareCheckout(payment, booking) {
  const square = state.config?.settings?.square || {};
  const button = el("squarePayButton");
  const status = el("squarePaymentStatus");
  const container = el("squareCardContainer");
  if (!button || !status || !container) return;

  if (!window.isSecureContext) {
    container.hidden = true;
    button.hidden = true;
    status.innerHTML = `
      Square embedded checkout needs HTTPS. For local testing, open this same page at
      <a href="http://localhost:4280/book.html">http://localhost:4280/book.html</a>
      or use the temporary Square checkout link below.
      ${payment.checkoutUrl ? `<br><a class="button-link" href="${payment.checkoutUrl}">Continue with Square hosted checkout</a>` : ""}
    `;
    return;
  }

  button.disabled = true;
  status.textContent = "Loading secure card form...";

  try {
    await loadScriptOnce(squareScriptUrl());
    if (!window.Square) throw new Error("Square payment form could not load.");
    if (state.squareCard && state.squareCardPaymentId !== payment.id) {
      await state.squareCard.destroy?.();
      state.squareCard = null;
    }

    const payments = window.Square.payments(square.appId, square.locationId);
    const card = await payments.card();
    await card.attach("#squareCardContainer");
    state.squareCard = card;
    state.squareCardPaymentId = payment.id;
    button.disabled = false;
    status.textContent = "Card details stay secure with Square. We only save the booking payment status.";

    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Processing...";
      status.textContent = "Authorizing payment...";
      try {
        const [givenName, ...lastParts] = String(booking.customer?.name || "").trim().split(/\s+/);
        const tokenResult = await card.tokenize({
          amount: (Number(payment.amountCents || 0) / 100).toFixed(2),
          currencyCode: payment.currency || "USD",
          intent: "CHARGE",
          customerInitiated: true,
          sellerKeyedIn: false,
          billingContact: {
            givenName: givenName || undefined,
            familyName: lastParts.join(" ") || undefined,
            email: booking.customer?.email || undefined,
            phone: booking.customer?.phone || undefined
          }
        });
        if (tokenResult.status !== "OK") {
          const message = tokenResult.errors?.map(item => item.message).join(" ") || "Square could not tokenize this card.";
          throw new Error(message);
        }

        const result = await api(`/api/payments/${payment.id}/square-card`, {
          method: "POST",
          body: JSON.stringify({ sourceId: tokenResult.token })
        });
        setText(
          "bookingStatus",
          `Payment complete. ${result.booking.experienceName} is confirmed for ${shortDateTime(result.booking.startsAt)}.`
        );
        goToConfirmation(result.booking.id);
        renderPaymentPanel(null, null);
        await loadAvailability();
      } catch (error) {
        button.disabled = false;
        button.textContent = `Pay ${dollars(payment.amountCents)}`;
        status.textContent = error.message;
      }
    });
  } catch (error) {
    button.disabled = true;
    status.textContent = error.message;
  }
}

function selectedGiftCardAmountCents() {
  return Math.round(Number(el("giftCardAmount")?.value || 0) * 100);
}

function updateGiftCardPreview() {
  const amount = selectedGiftCardAmountCents();
  setText("giftCardPreviewAmount", dollars(amount));
  document.querySelectorAll("[data-gift-amount]").forEach(button => {
    button.classList.toggle("active", Number(button.dataset.giftAmount) * 100 === amount);
  });
}

function giftCardSuccessMessage(giftCard) {
  if (!giftCard) return "";
  return `Gift card ${giftCard.code} is active with a ${dollars(giftCard.balanceCents)} balance.`;
}

function renderGiftCardPaymentPanel(payment, giftCard) {
  const target = el("giftCardPaymentPanel");
  if (!target) return;
  if (!payment || !giftCard) {
    target.hidden = true;
    target.innerHTML = "";
    return;
  }
  target.hidden = false;
  if (payment.status === "paid" || giftCard.status === "active") {
    target.innerHTML = `
      <p class="eyebrow">Gift card ready</p>
      <h3>${dollars(giftCard.balanceCents || giftCard.originalBalanceCents)} activated</h3>
      <p>${giftCardSuccessMessage(giftCard)} Share this code with the recipient and keep it somewhere safe.</p>
      <div class="gift-card-code">${escapeHtml(giftCard.code)}</div>
      <a class="button-link" href="${RESOVA_AVAILABILITY_URL}">Book an experience</a>
    `;
    return;
  }
  const isMock = payment.provider === "mock";
  const isEmbeddedSquare = payment.provider === "square" && payment.checkoutMode === "embedded";
  const isHostedSquare = payment.provider === "square" && payment.checkoutUrl;
  target.innerHTML = `
    <p class="eyebrow">Checkout</p>
    <h3>${dollars(payment.amountCents)} gift card</h3>
    <p>Gift cards are activated after payment. No sales tax is charged on gift-card purchases.</p>
    ${isMock ? `<button type="button" data-gift-mock-pay="${payment.id}">Complete mock payment</button>` : ""}
    ${isEmbeddedSquare
      ? `<div class="square-card-shell">
          <div id="giftCardSquareCard"></div>
          <button type="button" id="giftCardSquarePayButton">Pay ${dollars(payment.amountCents)}</button>
          <p class="status" id="giftCardSquareStatus"></p>
        </div>`
      : ""}
    ${isHostedSquare ? `<a class="button-link" href="${payment.checkoutUrl}">Continue to Square</a>` : ""}
  `;
  const mockButton = target.querySelector("[data-gift-mock-pay]");
  if (mockButton) {
    mockButton.addEventListener("click", async () => {
      mockButton.textContent = "Completing...";
      const result = await api(`/api/payments/${mockButton.dataset.giftMockPay}/mock-confirm`, { method: "POST" });
      renderGiftCardPaymentPanel(result.payment, result.giftCard);
      setText("giftCardPurchaseStatus", giftCardSuccessMessage(result.giftCard));
    });
  }
  if (isEmbeddedSquare) initGiftCardSquareCheckout(payment);
}

async function initGiftCardSquareCheckout(payment) {
  const square = state.config?.settings?.square || {};
  const button = el("giftCardSquarePayButton");
  const status = el("giftCardSquareStatus");
  const container = el("giftCardSquareCard");
  if (!button || !status || !container) return;

  if (!window.isSecureContext) {
    container.hidden = true;
    button.hidden = true;
    status.innerHTML = `
      Square embedded checkout needs HTTPS. For local testing, open this same page at
      <a href="http://localhost:4280/gift-card.html">http://localhost:4280/gift-card.html</a>
      ${payment.checkoutUrl ? `<br><a class="button-link" href="${payment.checkoutUrl}">Continue with Square hosted checkout</a>` : ""}
    `;
    return;
  }

  button.disabled = true;
  status.textContent = "Loading secure card form...";

  try {
    await loadScriptOnce(squareScriptUrl());
    if (!window.Square) throw new Error("Square payment form could not load.");
    if (state.squareCard && state.squareCardPaymentId !== payment.id) {
      await state.squareCard.destroy?.();
      state.squareCard = null;
    }

    const payments = window.Square.payments(square.appId, square.locationId);
    const card = await payments.card();
    await card.attach("#giftCardSquareCard");
    state.squareCard = card;
    state.squareCardPaymentId = payment.id;
    button.disabled = false;
    status.textContent = "Card details stay secure with Square.";

    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Processing...";
      status.textContent = "Authorizing payment...";
      try {
        const tokenResult = await card.tokenize({
          amount: (Number(payment.amountCents || 0) / 100).toFixed(2),
          currencyCode: payment.currency || "USD",
          intent: "CHARGE",
          customerInitiated: true,
          sellerKeyedIn: false
        });
        if (tokenResult.status !== "OK") {
          const message = tokenResult.errors?.map(item => item.message).join(" ") || "Square could not tokenize this card.";
          throw new Error(message);
        }
        const result = await api(`/api/payments/${payment.id}/square-card`, {
          method: "POST",
          body: JSON.stringify({ sourceId: tokenResult.token })
        });
        renderGiftCardPaymentPanel(result.payment, result.giftCard);
        setText("giftCardPurchaseStatus", giftCardSuccessMessage(result.giftCard));
      } catch (error) {
        button.disabled = false;
        button.textContent = `Pay ${dollars(payment.amountCents)}`;
        status.textContent = error.message;
      }
    });
  } catch (error) {
    button.disabled = true;
    status.textContent = error.message;
  }
}

async function startGiftCardPurchase(event) {
  event.preventDefault();
  setText("giftCardPurchaseStatus", "Starting checkout...");
  const payload = {
    amountCents: selectedGiftCardAmountCents(),
    buyerName: el("giftBuyerName").value.trim(),
    buyerEmail: el("giftBuyerEmail").value.trim(),
    recipientName: el("giftRecipientName").value.trim(),
    recipientEmail: el("giftRecipientEmail").value.trim(),
    message: el("giftMessage").value.trim()
  };
  try {
    const result = await api("/api/gift-card-purchases", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    setText("giftCardPurchaseStatus", `Almost there. Complete payment to activate gift card ${result.giftCard.code}.`);
    renderGiftCardPaymentPanel(result.payment, result.giftCard);
  } catch (error) {
    setText("giftCardPurchaseStatus", error.message);
  }
}

async function initGiftCardPage() {
  document.querySelectorAll("[data-gift-amount]").forEach(button => {
    button.addEventListener("click", () => {
      el("giftCardAmount").value = button.dataset.giftAmount;
      updateGiftCardPreview();
    });
  });
  el("giftCardAmount")?.addEventListener("input", updateGiftCardPreview);
  el("giftCardPurchaseForm")?.addEventListener("submit", startGiftCardPurchase);
  updateGiftCardPreview();

  const params = new URLSearchParams(window.location.search);
  const purchaseId = params.get("purchase");
  if (purchaseId) {
    try {
      const result = await api(`/api/gift-card-purchases/${encodeURIComponent(purchaseId)}`);
      renderGiftCardPaymentPanel(result.payment, result.giftCard);
      setText("giftCardPurchaseStatus", result.payment?.status === "paid" ? giftCardSuccessMessage(result.giftCard) : "Complete payment to activate this gift card.");
    } catch (error) {
      setText("giftCardPurchaseStatus", error.message);
    }
  }
}

function dateInputValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function localDateFromInput(value) {
  const [year, month, day] = String(value || "").split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

function addCalendarDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function calendarMonthLabel(startDate, endDate) {
  const monthFormatter = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" });
  const startLabel = monthFormatter.format(startDate);
  const endLabel = monthFormatter.format(endDate);
  return startLabel === endLabel ? startLabel : `${startLabel} - ${endLabel}`;
}

function renderBookingCalendar() {
  const calendar = el("bookingCalendar");
  const dateInput = el("dateInput");
  if (!calendar || !dateInput) return;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const selectedDate = localDateFromInput(dateInput.value) || addCalendarDays(today, 1);
  selectedDate.setHours(0, 0, 0, 0);
  const earliestStart = new Date(Math.min(today.getTime(), selectedDate.getTime()));
  const startDate = state.bookingCalendarStart
    ? localDateFromInput(state.bookingCalendarStart) || earliestStart
    : addCalendarDays(selectedDate, -selectedDate.getDay());
  startDate.setHours(0, 0, 0, 0);
  if (startDate < today) startDate.setTime(today.getTime());
  const endDate = addCalendarDays(startDate, 13);
  const selectedValue = dateInputValue(selectedDate);
  const weekdayFormatter = new Intl.DateTimeFormat("en-US", { weekday: "short" });
  const monthFormatter = new Intl.DateTimeFormat("en-US", { month: "short" });

  calendar.innerHTML = `
    <div class="mini-calendar-header">
      <button type="button" data-calendar-move="-14" aria-label="Show previous dates">&lsaquo;</button>
      <strong>${calendarMonthLabel(startDate, endDate)}</strong>
      <button type="button" data-calendar-move="14" aria-label="Show later dates">&rsaquo;</button>
    </div>
    <div class="mini-calendar-grid">
      ${Array.from({ length: 14 }, (_, index) => {
        const day = addCalendarDays(startDate, index);
        const value = dateInputValue(day);
        const isSelected = value === selectedValue;
        const isToday = value === dateInputValue(today);
        return `
          <button type="button" class="mini-calendar-day${isSelected ? " active" : ""}" data-booking-date="${value}" aria-pressed="${isSelected}">
            <span>${weekdayFormatter.format(day)}</span>
            <strong>${day.getDate()}</strong>
            <small>${isToday ? "Today" : monthFormatter.format(day)}</small>
          </button>
        `;
      }).join("")}
    </div>
  `;

  calendar.querySelectorAll("[data-calendar-move]").forEach(button => {
    button.addEventListener("click", () => {
      const nextStart = addCalendarDays(startDate, Number(button.dataset.calendarMove || 0));
      if (nextStart < today) nextStart.setTime(today.getTime());
      state.bookingCalendarStart = dateInputValue(nextStart);
      renderBookingCalendar();
    });
  });

  calendar.querySelectorAll("[data-booking-date]").forEach(button => {
    button.addEventListener("click", async () => {
      dateInput.value = button.dataset.bookingDate;
      renderBookingCalendar();
      await loadAvailability();
    });
  });
}

function setDefaultDate() {
  const dateInput = el("dateInput");
  if (!dateInput) return;
  const date = new Date();
  date.setDate(date.getDate() + 1);
  dateInput.value = dateInputValue(date);
  state.bookingCalendarStart = "";
  renderBookingCalendar();
}

function hydrateAdminContentFields() {
  const { site } = state.config;
  setValue("editHeadline", site.hero.headline);
  setValue("editCopy", site.hero.copy);
  setValue("editImage", site.hero.imageUrl);
  setValue("editVideo", site.hero.videoUrl || "");
  setValue("editLogo", site.hero.logoUrl || "");
  renderFaqAdmin();
}

function defaultCustomerFaqs() {
  return [
    {
      question: "Will the paint stain my clothes?",
      answer: "We provide protective gear, but paint can still find its way onto clothing, shoes, phones, and bags. Please wear clothes and shoes you do not mind getting messy."
    },
    {
      question: "Can I take my art home right away?",
      answer: "Most splatter and spin canvas pieces can go home the same day. Pour art, bears, tumblers, and heavier paint projects may need drying time, and we will let you know when they are ready for pickup."
    },
    {
      question: "What age is this best for?",
      answer: "Spin Art is fun for kids, teens, and adults. Younger artists may need adult help, and a parent or guardian must sign the waiver for minors."
    },
    {
      question: "How many people can you accommodate at once?",
      answer: "Capacity depends on the experience. Spin stations, tumblers, splatter, birthdays, and private events each use different studio resources, so the booking calendar will show what is available for your group size."
    },
    {
      question: "Is alcohol allowed?",
      answer: "Alcohol is not included with your booking. For private events or adult groups, please contact the studio before bringing anything so staff can confirm what is allowed for your specific reservation."
    },
    {
      question: "How early should we arrive?",
      answer: "Please arrive about 15 minutes early so everyone can check in, complete waivers, choose projects or add-ons, and suit up before your start time."
    },
    {
      question: "Do we need a waiver?",
      answer: "Yes. Every participant needs a waiver before painting. For minors, a parent or legal guardian must complete it."
    },
    {
      question: "Can we book birthdays, date nights, or corporate events?",
      answer: "Yes. We host birthdays, date nights, family outings, girls' nights, corporate events, team building, and private bookings. Larger private bookings may have minimum guest requirements."
    },
    {
      question: "Can we take photos and videos?",
      answer: "Absolutely. The studio is built for colorful photos and videos. Just keep devices protected from paint and be mindful of other guests."
    },
    {
      question: "Are reservations refundable?",
      answer: "Reservations and experience purchases are non-refundable. Booking insurance, when purchased, allows up to two date or time changes before the reservation time and remains valid for 6 months."
    }
  ];
}

function renderFaqAdmin() {
  const target = el("faqAdminList");
  if (!target) return;
  state.config.site.faqs = Array.isArray(state.config.site.faqs) && state.config.site.faqs.length
    ? state.config.site.faqs
    : defaultCustomerFaqs();
  target.innerHTML = state.config.site.faqs.map((item, index) => `
    <article class="admin-edit-card" data-faq-editor="${index}">
      <header>
        <strong>FAQ ${index + 1}</strong>
        <button type="button" data-delete-faq="${index}">Delete</button>
      </header>
      <label>
        Question
        <input type="text" data-faq-field="question" value="${escapeAttr(item.question || "")}">
      </label>
      <label>
        Answer
        <textarea rows="3" data-faq-field="answer">${escapeHtml(item.answer || "")}</textarea>
      </label>
    </article>
  `).join("");
  target.querySelectorAll("[data-delete-faq]").forEach(button => {
    button.addEventListener("click", () => {
      state.config.site.faqs.splice(Number(button.dataset.deleteFaq), 1);
      renderFaqAdmin();
    });
  });
}

function collectFaqAdmin() {
  return [...document.querySelectorAll("[data-faq-editor]")]
    .map(card => ({
      question: card.querySelector("[data-faq-field='question']")?.value.trim() || "",
      answer: card.querySelector("[data-faq-field='answer']")?.value.trim() || ""
    }))
    .filter(item => item.question && item.answer);
}

function addFaqAdminItem() {
  state.config.site.faqs = Array.isArray(state.config.site.faqs) ? state.config.site.faqs : [];
  state.config.site.faqs.push({
    question: "New question",
    answer: "Add the customer-facing answer here."
  });
  renderFaqAdmin();
}

function normalizeCustomerKey(booking) {
  const customer = booking.customer || {};
  const customerId = booking.customerId || customer.id;
  if (customerId) return `id:${customerId}`;
  const email = String(customer.email || "").trim().toLowerCase();
  const phone = String(customer.phone || "").replace(/\D/g, "");
  const name = String(customer.name || "Guest").trim().toLowerCase();
  return email || phone || `${name}-${booking.id}`;
}

function occasionLabel(occasionId) {
  if (!occasionId) return "";
  return occasionOptions.find(option => option.id === occasionId)?.label || occasionId.replaceAll("-", " ");
}

function customerStatusLabel(customer) {
  if (customer.nextBooking) return `Next: ${shortDateTime(customer.nextBooking.startsAt)}`;
  if (customer.lastBooking) return `Last: ${shortDateTime(customer.lastBooking.startsAt)}`;
  return "No visits scheduled";
}

function waiverSummary(booking) {
  const waivers = Array.isArray(booking.waivers) ? booking.waivers : [];
  const participants = Array.isArray(booking.participants) ? booking.participants : [];
  const status = String(booking.waiverStatus || "not_sent").replaceAll("_", " ");
  const signedCount = waivers.filter(waiver => waiver.riskAccepted || waiver.acceptedTerms || waiver.type === "staff_verified").length;
  const participantCount = participants.length || waivers.reduce((count, waiver) => {
    const names = Array.isArray(waiver.participantNames) ? waiver.participantNames : [];
    const waiverParticipants = Array.isArray(waiver.participants) ? waiver.participants : [];
    return Math.max(count, names.length, waiverParticipants.length);
  }, 0);
  const signedAt = waivers.find(waiver => waiver.signedAt || waiver.acceptedAt)?.signedAt || waivers.find(waiver => waiver.signedAt || waiver.acceptedAt)?.acceptedAt;
  return [
    status,
    signedCount ? `${signedCount} waiver${signedCount === 1 ? "" : "s"} attached` : "no waiver record",
    participantCount ? `${participantCount} participant${participantCount === 1 ? "" : "s"}` : "",
    signedAt ? `signed ${shortDateTime(signedAt)}` : ""
  ].filter(Boolean).join(" | ");
}

function waiverDetailRows(booking) {
  const waivers = Array.isArray(booking.waivers) ? booking.waivers : [];
  return waivers.map(waiver => {
    const participantNames = Array.isArray(waiver.participantNames) && waiver.participantNames.length
      ? waiver.participantNames
      : Array.isArray(waiver.participants)
        ? waiver.participants.map(participant => participant.name).filter(Boolean)
        : [];
    const signedAt = waiver.signedAt || waiver.acceptedAt;
    return `
      <div class="customer-waiver-row">
        <strong>${escapeHtml(waiver.signerName || "Signer not captured")}</strong>
        <span>${participantNames.length ? `${participantNames.map(escapeHtml).join(", ")}` : "No participant names"}${signedAt ? ` | ${shortDateTime(signedAt)}` : ""}</span>
      </div>
    `;
  }).join("");
}

function participantWaiverNames(waiver) {
  if (Array.isArray(waiver.participantNames) && waiver.participantNames.length) return waiver.participantNames;
  if (Array.isArray(waiver.participants)) return waiver.participants.map(participant => participant.name).filter(Boolean);
  return [];
}

function ensureWaiverDialog() {
  let dialog = el("waiverDetailDialog");
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.id = "waiverDetailDialog";
  dialog.className = "waiver-detail-dialog";
  dialog.setAttribute("aria-label", "Waiver details");
  dialog.innerHTML = `
    <section class="waiver-detail-card">
      <div class="waiver-detail-header">
        <div>
          <p class="eyebrow">Booking waiver</p>
          <h2 id="waiverDetailTitle">Waiver details</h2>
        </div>
        <button type="button" class="employee-modal-close" id="closeWaiverDetail">Close</button>
      </div>
      <div id="waiverDetailContent"></div>
    </section>
  `;
  document.body.appendChild(dialog);
  el("closeWaiverDetail")?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
  return dialog;
}

function openWaiverDetail(booking) {
  const dialog = ensureWaiverDialog();
  const title = el("waiverDetailTitle");
  const content = el("waiverDetailContent");
  const waivers = Array.isArray(booking?.waivers) ? booking.waivers : [];
  const participants = Array.isArray(booking?.participants) ? booking.participants : [];
  if (title) title.textContent = booking ? `${booking.customer?.name || "Guest"} | ${booking.experienceName || experienceName(booking.experienceId)}` : "Waiver details";
  if (!content) return;

  content.innerHTML = booking ? `
    <div class="waiver-detail-summary">
      <div><span>Status</span><strong>${escapeHtml(String(booking.waiverStatus || "not_sent").replaceAll("_", " "))}</strong></div>
      <div><span>Booking</span><strong>${escapeHtml(shortDateTime(booking.startsAt))}</strong></div>
      <div><span>Participants</span><strong>${participants.length || waivers.reduce((count, waiver) => Math.max(count, participantWaiverNames(waiver).length), 0)}</strong></div>
      <div><span>Records</span><strong>${waivers.length}</strong></div>
    </div>
    ${waivers.length ? waivers.map(waiver => {
      const names = participantWaiverNames(waiver);
      const signedAt = waiver.signedAt || waiver.acceptedAt;
      return `
        <article class="waiver-record">
          <header>
            <div>
              <strong>${escapeHtml(waiver.signerName || "Signer not captured")}</strong>
              <span>${escapeHtml(waiver.signerEmail || booking.customer?.email || "No email")} ${waiver.signerPhone || booking.customer?.phone ? `| ${escapeHtml(waiver.signerPhone || booking.customer?.phone)}` : ""}</span>
            </div>
            <span class="waiver-version">${escapeHtml(waiver.version || "v1")}</span>
          </header>
          <dl class="waiver-facts">
            <div><dt>Signed</dt><dd>${signedAt ? escapeHtml(shortDateTime(signedAt)) : "Not captured"}</dd></div>
            <div><dt>Risk terms</dt><dd>${waiver.riskAccepted || waiver.acceptedTerms ? "Accepted" : "Not accepted"}</dd></div>
            <div><dt>Photo release</dt><dd>${waiver.photoReleaseAccepted || waiver.photoRelease ? "Accepted" : "Declined / not selected"}</dd></div>
            <div><dt>Type</dt><dd>${escapeHtml(waiver.type || "Customer waiver")}</dd></div>
          </dl>
          <div class="waiver-participants">
            <span>Participants covered</span>
            ${names.length ? `<ul>${names.map(name => `<li>${escapeHtml(name)}</li>`).join("")}</ul>` : "<p>No participant names recorded.</p>"}
          </div>
        </article>
      `;
    }).join("") : `
      <article class="waiver-record">
        <strong>No waiver record attached</strong>
        <p>This booking has waiver status "${escapeHtml(String(booking.waiverStatus || "not_sent").replaceAll("_", " "))}", but no detailed waiver submission is attached yet.</p>
      </article>
    `}
  ` : "<p>No booking selected.</p>";

  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function bindWaiverDetailButtons(root, bookings = []) {
  if (!root) return;
  root.querySelectorAll("[data-waiver-booking]").forEach(button => {
    button.addEventListener("click", () => {
      const booking = bookings.find(item => item.id === button.dataset.waiverBooking);
      if (booking) openWaiverDetail(booking);
    });
  });
}

function buildCustomerRecords(bookings = [], profiles = []) {
  const customers = new Map();
  const now = Date.now();

  profiles.forEach(profile => {
    const key = profile.id ? `id:${profile.id}` : normalizeCustomerKey({ customer: profile });
    customers.set(key, {
      key,
      id: profile.id || "",
      name: profile.name || "Guest",
      email: profile.email || "",
      phone: profile.phone || "",
      address: profile.address || "",
      notes: profile.notes || "",
      profileTags: Array.isArray(profile.tags) ? profile.tags : [],
      bookings: [],
      totalCents: 0,
      paidCents: 0,
      tags: new Set(Array.isArray(profile.tags) ? profile.tags : []),
      occasions: new Set(),
      nextBooking: null,
      lastBooking: null
    });
  });

  bookings.forEach(booking => {
    const customerInfo = booking.customer || {};
    const key = normalizeCustomerKey(booking);
    if (!customers.has(key)) {
      customers.set(key, {
        key,
        id: booking.customerId || customerInfo.id || "",
        name: customerInfo.name || "Guest",
        email: customerInfo.email || "",
        phone: customerInfo.phone || "",
        address: "",
        notes: "",
        profileTags: [],
        bookings: [],
        totalCents: 0,
        paidCents: 0,
        tags: new Set(),
        occasions: new Set(),
        nextBooking: null,
        lastBooking: null
      });
    }

    const customer = customers.get(key);
    customer.name = customer.name === "Guest" && customerInfo.name ? customerInfo.name : customer.name;
    customer.email = customer.email || customerInfo.email || "";
    customer.phone = customer.phone || customerInfo.phone || "";
    customer.bookings.push(booking);
    customer.totalCents += Number(booking.totalCents || 0);
    if (["paid", "checked_in", "completed", "confirmed"].includes(booking.status)) {
      customer.paidCents += Number(booking.amountDueNowCents || booking.depositCents || 0);
    }
    if (booking.occasion) customer.occasions.add(occasionLabel(booking.occasion));
    if (booking.occasion && booking.occasion !== "just-for-fun") customer.tags.add(occasionLabel(booking.occasion));
    if (booking.giftCard) customer.tags.add("Gift card");
    if (booking.discount) customer.tags.add("Discount");
    if (booking.status === "no_show") customer.tags.add("No-show");
    if (booking.paymentStatus && booking.paymentStatus !== "paid") customer.tags.add("Balance");
    if (Array.isArray(booking.waivers) && booking.waivers.length) customer.tags.add("Waiver on file");
    else if (booking.waiverStatus && booking.waiverStatus !== "not_sent") customer.tags.add("Waiver needs review");

    const startsAt = new Date(booking.startsAt).getTime();
    if (startsAt >= now && (!customer.nextBooking || startsAt < new Date(customer.nextBooking.startsAt).getTime())) {
      customer.nextBooking = booking;
    }
    if (startsAt < now && (!customer.lastBooking || startsAt > new Date(customer.lastBooking.startsAt).getTime())) {
      customer.lastBooking = booking;
    }
  });

  return [...customers.values()]
    .map(customer => ({
      ...customer,
      bookings: customer.bookings.sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt)),
      tags: [...customer.tags],
      occasions: [...customer.occasions]
    }))
    .sort((a, b) => {
      const aTime = new Date(a.nextBooking?.startsAt || a.lastBooking?.startsAt || 0).getTime();
      const bTime = new Date(b.nextBooking?.startsAt || b.lastBooking?.startsAt || 0).getTime();
      return bTime - aTime;
    });
}

function renderAdminCustomers() {
  const target = el("adminCustomers");
  const summaryTarget = el("customerSummary");
  if (!target || !summaryTarget) return;

  const search = String(el("customerSearch")?.value || "").trim().toLowerCase();
  const customers = buildCustomerRecords(state.adminBookings || [], state.adminCustomers || []);
  const filtered = customers.filter(customer => {
    const haystack = [
      customer.name,
      customer.email,
      customer.phone,
      ...customer.tags,
      ...customer.occasions,
      customer.notes,
      ...customer.bookings.map(booking => `${booking.experienceName || experienceName(booking.experienceId)} ${booking.projectName || ""}`)
    ].join(" ").toLowerCase();
    return !search || haystack.includes(search);
  });

  const repeatCustomers = customers.filter(customer => customer.bookings.length > 1).length;
  const upcomingCustomers = customers.filter(customer => customer.nextBooking).length;
  const balanceCustomers = customers.filter(customer => customer.tags.includes("Balance")).length;
  const waiverCustomers = customers.filter(customer => customer.tags.includes("Waiver on file")).length;
  summaryTarget.innerHTML = `
    <div class="customer-summary"><strong>${customers.length}</strong><span>Total customers</span></div>
    <div class="customer-summary"><strong>${repeatCustomers}</strong><span>Repeat guests</span></div>
    <div class="customer-summary"><strong>${upcomingCustomers}</strong><span>Upcoming visits</span></div>
    <div class="customer-summary"><strong>${balanceCustomers}</strong><span>Open balances</span></div>
    <div class="customer-summary"><strong>${waiverCustomers}</strong><span>With waivers</span></div>
  `;

  target.innerHTML = filtered.length ? filtered.map(customer => `
    <details class="customer-row">
      <summary>
        <div class="customer-avatar">${escapeHtml(customer.name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase() || "G")}</div>
        <div>
          <strong>${escapeHtml(customer.name)}</strong>
          <span>${escapeHtml(customer.email || "No email")} ${customer.phone ? `| ${escapeHtml(customer.phone)}` : ""}</span>
          <small>${customerStatusLabel(customer)}</small>
        </div>
        <div class="customer-metrics">
          <strong>${customer.bookings.length}</strong>
          <span>booking${customer.bookings.length === 1 ? "" : "s"}</span>
        </div>
        <div class="customer-metrics">
          <strong>${dollars(customer.totalCents)}</strong>
          <span>total</span>
        </div>
      </summary>
      <div class="customer-detail">
        <div class="customer-tags">
          ${customer.tags.length ? customer.tags.map(tag => `<span>${escapeHtml(tag)}</span>`).join("") : "<span>No tags yet</span>"}
        </div>
        <div class="customer-crm-fields">
          <label>
            CRM tags
            <input type="text" data-customer-tags="${escapeAttr(customer.id)}" value="${escapeAttr(customer.profileTags.join(", "))}" placeholder="date night, repeat guest, VIP">
          </label>
          <label>
            Staff notes
            <textarea rows="3" data-customer-notes="${escapeAttr(customer.id)}" placeholder="Preferences, follow-up notes, accessibility needs, event context">${escapeHtml(customer.notes)}</textarea>
          </label>
          ${customer.id
            ? `<button type="button" data-save-customer="${escapeAttr(customer.id)}">Save customer</button>`
            : `<small>This profile needs email/phone on a future booking before it can be saved as a CRM record.</small>`}
        </div>
        <div class="customer-bookings">
          ${customer.bookings.map(booking => `
            <article>
              <strong>${escapeHtml(booking.experienceName || experienceName(booking.experienceId))}</strong>
              <span>${shortDateTime(booking.startsAt)} | ${booking.guestCount} guest${Number(booking.guestCount || 0) === 1 ? "" : "s"} | ${escapeHtml((booking.status || "").replaceAll("_", " "))}</span>
              <small>${booking.projectName ? `Project: ${escapeHtml(booking.projectName)} | ` : ""}${booking.occasion ? `Occasion: ${escapeHtml(occasionLabel(booking.occasion))} | ` : ""}Balance: ${dollars(booking.balanceCents || 0)}</small>
              <small>Waiver: ${escapeHtml(waiverSummary(booking))}</small>
              <button type="button" class="waiver-detail-button" data-waiver-booking="${booking.id}">View waiver</button>
              ${Array.isArray(booking.waivers) && booking.waivers.length
                ? `<div class="customer-waiver-list">${waiverDetailRows(booking)}</div>`
                : ""}
            </article>
          `).join("")}
        </div>
      </div>
    </details>
  `).join("") : "<p>No customers match that search.</p>";
  bindWaiverDetailButtons(target, state.adminBookings || []);
  target.querySelectorAll("[data-save-customer]").forEach(button => {
    button.addEventListener("click", async () => {
      const customerId = button.dataset.saveCustomer;
      const tagsInput = target.querySelector(`[data-customer-tags="${selectorEscape(customerId)}"]`);
      const notesInput = target.querySelector(`[data-customer-notes="${selectorEscape(customerId)}"]`);
      button.textContent = "Saving...";
      const result = await api(`/api/admin/customers/${encodeURIComponent(customerId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          tags: String(tagsInput?.value || "").split(",").map(tag => tag.trim()).filter(Boolean),
          notes: notesInput?.value || ""
        })
      });
      state.adminCustomers = state.adminCustomers.map(customer => customer.id === result.customer.id ? result.customer : customer);
      renderAdminCustomers();
    });
  });
}

function csvCell(value) {
  return `"${String(value ?? "").replaceAll("\"", "\"\"")}"`;
}

function downloadTextFile(filename, text, mimeType = "text/plain") {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportAdminBookingsCsv() {
  const headers = [
    "Booking ID",
    "Status",
    "Payment Status",
    "Customer",
    "Email",
    "Phone",
    "Experience",
    "Starts At",
    "Ends At",
    "Guests",
    "Project",
    "Add-ons",
    "Occasion",
    "Subtotal",
    "Tax",
    "Total",
    "Paid/Due Now",
    "Balance",
    "Discount",
    "Gift Card",
    "Waiver",
    "Notes"
  ];
  const rows = (state.adminBookings || []).map(booking => {
    const addOns = (booking.addOnItems?.length ? booking.addOnItems : (booking.addOnIds || []).map(id => ({ id, quantity: 1 })))
      .map(item => {
        const addOn = state.config.addOns.find(addOnItem => addOnItem.id === item.id);
        return addOn ? `${item.quantity || 1}x ${addOn.name}` : "";
      })
      .filter(Boolean)
      .join("; ");
    return [
      booking.id,
      booking.status,
      booking.paymentStatus,
      booking.customer?.name,
      booking.customer?.email,
      booking.customer?.phone,
      booking.experienceName,
      booking.startsAt,
      booking.endsAt,
      booking.guestCount,
      booking.projectName,
      addOns,
      booking.occasion,
      dollars(booking.subtotalCents || 0),
      dollars(booking.taxCents || 0),
      dollars(booking.totalCents || 0),
      dollars(booking.amountDueNowCents || booking.depositCents || 0),
      dollars(booking.balanceCents || 0),
      booking.discount?.code || "",
      booking.giftCard?.code || "",
      waiverSummary(booking),
      booking.notes || ""
    ];
  });
  const csv = [headers, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
  const today = new Date().toISOString().slice(0, 10);
  downloadTextFile(`spin-art-bookings-${today}.csv`, csv, "text/csv;charset=utf-8");
}

async function loadAdmin() {
  const admin = await api("/api/admin");
  state.config = {
    ...state.config,
    business: admin.business || state.config.business,
    settings: admin.settings || state.config.settings,
    site: admin.site || state.config.site,
    resources: admin.resources || state.config.resources,
    schedule: admin.schedule || state.config.schedule,
    experiences: admin.experiences || state.config.experiences,
    addOns: admin.addOns || state.config.addOns,
    policies: admin.policies || state.config.policies
  };
  state.config.discounts = admin.discounts || [];
  state.config.giftCards = admin.giftCards || [];
  state.adminCustomers = admin.customers || [];
  state.staffUsers = admin.staffUsers || [];
  const bookings = admin.bookings;
  const payments = admin.payments || [];
  state.adminBookings = bookings || [];
  const target = el("adminBookings");
  if (!target) return;

  const confirmed = bookings.filter(booking => !["cancelled", "failed"].includes(booking.status)).length;
  const unsigned = bookings.filter(booking => booking.waiverStatus !== "signed" && booking.status !== "cancelled").length;
  const revenue = bookings
    .filter(booking => ["paid", "checked_in", "completed", "confirmed"].includes(booking.status))
    .reduce((sum, booking) => sum + Number(booking.amountDueNowCents || booking.depositCents || 0), 0);
  const pendingPayments = payments.filter(payment => payment.status === "pending").length;

  if (el("adminStats")) {
    el("adminStats").innerHTML = `
      <div class="admin-stat"><strong>${confirmed}</strong><span>active bookings</span></div>
      <div class="admin-stat"><strong>${pendingPayments}</strong><span>pending payments</span></div>
      <div class="admin-stat"><strong>${unsigned}</strong><span>waivers to review</span></div>
      <div class="admin-stat"><strong>${dollars(revenue)}</strong><span>paid online</span></div>
    `;
  }

  target.innerHTML = bookings.length ? bookings.map(booking => `
    <article class="booking-row">
      <header>
        <strong>${booking.customer.name}</strong>
        <small>${booking.status.replaceAll("_", " ")}</small>
      </header>
      <div>
        ${booking.experienceName}<br>
        <small>${shortDateTime(booking.startsAt)} | ${booking.guestCount} guests | ${dollars(booking.totalCents)} total</small><br>
        ${booking.projectName ? `<small>Project: ${booking.projectName}</small><br>` : ""}
        ${booking.occasion ? `<small>Occasion: ${booking.occasion}</small><br>` : ""}
        ${booking.discount ? `<small>Discount: ${booking.discount.code} (${dollars(booking.discountCents || booking.discount.discountCents || 0)})</small><br>` : ""}
        ${booking.giftCard ? `<small>Gift card: ${booking.giftCard.code} (${dollars(booking.giftCardCents || booking.giftCard.amountCents || 0)})</small><br>` : ""}
        <small>Payment: ${(booking.paymentStatus || booking.status).replaceAll("_", " ")} | Due now: ${dollars(booking.amountDueNowCents || booking.depositCents)} | Tax: ${dollars(booking.taxCents || 0)} | Balance: ${dollars(booking.balanceCents)}</small><br>
        <small>Waiver: ${waiverSummary(booking)}</small>
      </div>
      <div class="booking-actions">
        <button type="button" data-booking="${booking.id}" data-status="checked_in">Check in</button>
        <button type="button" data-booking="${booking.id}" data-waiver="signed">Mark waiver signed</button>
        <button type="button" data-waiver-booking="${booking.id}">View waiver</button>
        <button type="button" data-booking="${booking.id}" data-status="cancelled">Cancel</button>
      </div>
    </article>
  `).join("") : "<p>No bookings yet.</p>";

  document.querySelectorAll("[data-booking]").forEach(button => {
    button.addEventListener("click", async () => {
      const body = button.dataset.status
        ? { status: button.dataset.status }
        : { waiverStatus: button.dataset.waiver };
      await api(`/api/bookings/${button.dataset.booking}`, {
        method: "PATCH",
        body: JSON.stringify(body)
      });
      await loadAdmin();
    });
  });
  bindWaiverDetailButtons(target, bookings);
  renderDiscountAdmin();
  renderGiftCardAdmin();
  renderChoiceGameAdmin();
  renderReportsAdmin();
  renderExperienceAdmin();
  renderAddOnAdmin();
  renderPopupAdmin();
  renderStaffAdmin(state.staffUsers);
  renderAdminCustomers();
  bindWaiverDetailButtons(el("adminCustomers"), state.adminBookings || []);
  if (el("exportBookingsCsv")) el("exportBookingsCsv").onclick = exportAdminBookingsCsv;
  if (el("exportReportCsv")) el("exportReportCsv").onclick = exportReportCsv;
}

function hydrateDiscountForm() {
  const target = el("discountExperience");
  if (!target) return;
  target.innerHTML = [
    `<option value="">All experiences</option>`,
    ...state.config.experiences.map(experience => `<option value="${experience.id}">${experience.name}</option>`)
  ].join("");
}

function discountValueLabel(discount) {
  return discount.type === "percent"
    ? `${Number(discount.valuePercent || 0)}% off`
    : `${dollars(discount.valueCents)} off`;
}

function renderDiscountAdmin() {
  const target = el("discountList");
  if (!target) return;
  const discounts = state.config.discounts || [];
  target.innerHTML = discounts.length ? discounts.map(discount => `
    <article class="schedule-row">
      <div>
        <strong>${discount.code} | ${discount.name}</strong>
        <span>${discountValueLabel(discount)} | ${discount.isActive === false ? "inactive" : "active"} | used ${Number(discount.usedCount || 0)}${discount.maxRedemptions ? `/${discount.maxRedemptions}` : ""}${discount.expiresAt ? ` | expires ${discount.expiresAt.slice(0, 10)}` : ""}${discount.experienceIds?.length ? ` | ${discount.experienceIds.map(experienceName).join(", ")}` : " | all experiences"}</span>
      </div>
      <button type="button" data-delete-discount="${discount.id}">Delete</button>
    </article>
  `).join("") : "<p>No discounts yet.</p>";

  target.querySelectorAll("[data-delete-discount]").forEach(button => {
    button.addEventListener("click", async () => {
      state.config.discounts = state.config.discounts.filter(discount => discount.id !== button.dataset.deleteDiscount);
      await saveDiscounts();
    });
  });
}

function mediaPreview(item) {
  if (!item?.url) return "";
  return item.type === "video"
    ? `<video src="${item.url}" muted playsinline></video>`
    : `<img src="${item.url}" alt="">`;
}

function renderAdminMedia() {
  const heroTarget = el("adminHeroMedia");
  const galleryTarget = el("adminGalleryMedia");
  if (!heroTarget || !galleryTarget) return;

  const hero = state.config.site?.hero || {};
  const heroItems = [
    hero.imageUrl ? { type: "image", title: "Hero image", url: hero.imageUrl } : null,
    hero.videoUrl ? { type: "video", title: "Hero video", url: hero.videoUrl } : null,
    hero.logoUrl ? { type: "image", title: "Logo", url: hero.logoUrl } : null
  ].filter(Boolean);

  heroTarget.innerHTML = heroItems.length ? heroItems.map(item => `
    <article class="admin-media-tile">
      ${mediaPreview(item)}
      <div>
        <strong>${item.title}</strong>
        <span>${item.url}</span>
      </div>
    </article>
  `).join("") : "<p>No hero media configured.</p>";

  const gallery = state.config.site?.media || [];
  galleryTarget.innerHTML = gallery.length ? gallery.map(item => `
    <article class="admin-media-tile">
      ${mediaPreview(item)}
      <div>
        <strong>${item.title || item.id}</strong>
        <span>${item.type} | ${item.url}</span>
      </div>
    </article>
  `).join("") : "<p>No gallery media configured.</p>";
}

function initAdminTabs() {
  const tabs = [...document.querySelectorAll("[data-admin-tab]")];
  const panels = [...document.querySelectorAll("[data-admin-panel]")];
  if (!tabs.length || !panels.length) return;

  const activate = (id) => {
    tabs.forEach(tab => {
      const active = tab.dataset.adminTab === id;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });
    panels.forEach(panel => {
      panel.classList.toggle("active", panel.dataset.adminPanel === id);
    });
  };

  tabs.forEach(tab => {
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", tab.classList.contains("active") ? "true" : "false");
    tab.addEventListener("click", () => activate(tab.dataset.adminTab));
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(new Error("Could not read the selected file.")));
    reader.readAsDataURL(file);
  });
}

async function uploadAdminMedia(event) {
  event.preventDefault();
  const fileInput = el("mediaUploadFile");
  const file = fileInput?.files?.[0];
  if (!file) {
    setText("mediaUploadStatus", "Choose a media file first.");
    return;
  }

  if (file.size > 18_000_000) {
    setText("mediaUploadStatus", "Media must be 18 MB or smaller.");
    return;
  }

  setText("mediaUploadStatus", "Uploading...");
  try {
    const dataUrl = await readFileAsDataUrl(file);
    const result = await api("/api/admin/media", {
      method: "POST",
      body: JSON.stringify({
        title: el("mediaUploadTitle").value.trim(),
        placement: el("mediaUploadPlacement").value,
        dataUrl
      })
    });
    state.config = result.config;
    hydrateAdminContentFields();
    renderSharedBrand();
    renderAdminMedia();
    event.target.reset();
    setText("mediaUploadStatus", `${result.media.title} uploaded.`);
  } catch (error) {
    setText("mediaUploadStatus", error.message);
  }
}

async function saveDiscounts() {
  state.config = await api("/api/config", {
    method: "PUT",
    body: JSON.stringify({ discounts: state.config.discounts || [] })
  });
  await loadAdmin();
  setText("discountAdminStatus", "Discounts saved.");
}

async function addDiscount(event) {
  event.preventDefault();
  const type = el("discountType").value;
  const amount = Number(el("discountAmount").value || 0);
  const experienceId = el("discountExperience").value;
  state.config.discounts = state.config.discounts || [];
  state.config.discounts.push({
    id: `discount-${Date.now()}`,
    code: el("discountCode").value.trim().toUpperCase().replace(/\s+/g, ""),
    name: el("discountName").value.trim(),
    type,
    valuePercent: type === "percent" ? amount : 0,
    valueCents: type === "fixed" ? Math.round(amount * 100) : 0,
    minimumSubtotalCents: Math.round(Number(el("discountMinimum").value || 0) * 100),
    maxRedemptions: Number(el("discountMaxUses").value || 0) || null,
    usedCount: 0,
    expiresAt: el("discountExpires").value ? `${el("discountExpires").value}T23:59:59` : "",
    experienceIds: experienceId ? [experienceId] : [],
    isActive: true,
    createdAt: new Date().toISOString()
  });
  event.target.reset();
  hydrateDiscountForm();
  await saveDiscounts();
}

function renderGiftCardAdmin() {
  const target = el("giftCardList");
  if (!target) return;
  const giftCards = state.config.giftCards || [];
  target.innerHTML = giftCards.length ? giftCards.map(card => `
    <article class="schedule-row">
      <div>
        <strong>${card.code} | ${dollars(card.balanceCents)} remaining</strong>
        <span>${card.holderName || "No holder"}${card.holderEmail ? ` | ${card.holderEmail}` : ""} | issued ${dollars(card.originalBalanceCents)} | ${card.status || "active"}${card.expiresAt ? ` | expires ${card.expiresAt.slice(0, 10)}` : ""}</span>
        ${card.transactions?.length ? `<span>${card.transactions.length} transaction${card.transactions.length === 1 ? "" : "s"} | last ${card.transactions[card.transactions.length - 1].type}</span>` : ""}
      </div>
    </article>
  `).join("") : "<p>No gift cards yet.</p>";
}

async function addGiftCard(event) {
  event.preventDefault();
  setText("giftCardAdminStatus", "Saving gift card...");
  try {
    await api("/api/admin/gift-cards", {
      method: "POST",
      body: JSON.stringify({
        code: el("giftCardCode").value,
        balance: Number(el("giftCardBalance").value || 0),
        holderName: el("giftCardHolderName").value,
        holderEmail: el("giftCardHolderEmail").value,
        holderPhone: el("giftCardHolderPhone").value,
        expiresAt: el("giftCardExpires").value ? `${el("giftCardExpires").value}T23:59:59` : "",
        note: el("giftCardNote").value
      })
    });
    event.target.reset();
    await loadAdmin();
    setText("giftCardAdminStatus", "Gift card added.");
  } catch (error) {
    setText("giftCardAdminStatus", error.message);
  }
}

async function importGiftCards(event) {
  event.preventDefault();
  setText("giftCardAdminStatus", "Importing gift cards...");
  try {
    const result = await api("/api/admin/gift-cards/import", {
      method: "POST",
      body: JSON.stringify({ csv: el("giftCardImportCsv").value })
    });
    await loadAdmin();
    setText("giftCardAdminStatus", `Imported ${result.created.length} gift card${result.created.length === 1 ? "" : "s"}. ${result.skipped.length ? `${result.skipped.length} skipped.` : ""}`);
  } catch (error) {
    setText("giftCardAdminStatus", error.message);
  }
}

function hydrateChoiceGameAdmin() {
  const target = el("gameRewardSlice");
  if (!target) return;
  const slices = choiceSlices();
  target.innerHTML = [
    `<option value="">Any slice</option>`,
    ...slices.map(slice => `<option value="${slice.id}">${slice.name}</option>`)
  ].join("");
}

function renderChoiceGameAdmin() {
  const seasonalTarget = el("gameSeasonalList");
  const rewardTarget = el("gameRewardList");
  if (!seasonalTarget || !rewardTarget) return;
  const config = choiceGameConfig();
  seasonalTarget.innerHTML = config.seasonalItems.length ? config.seasonalItems.map(item => `
    <article class="schedule-row">
      <div>
        <strong>${item.name}</strong>
        <span>${item.imageUrl} | weight ${Number(item.weight || 1)}</span>
      </div>
      <button type="button" data-delete-seasonal="${item.id}">Delete</button>
    </article>
  `).join("") : "<p>No seasonal slices yet.</p>";

  rewardTarget.innerHTML = config.rewards.length ? config.rewards.map(reward => `
    <article class="schedule-row">
      <div>
        <strong>${reward.description}</strong>
        <span>${reward.type}${reward.value ? ` | ${reward.value}` : ""} | ${Number(reward.frequency || 0)}% chance${reward.sliceId ? ` | ${choiceSlices().find(slice => slice.id === reward.sliceId)?.name || reward.sliceId}` : " | any slice"}</span>
      </div>
      <button type="button" data-delete-reward="${reward.id}">Delete</button>
    </article>
  `).join("") : "<p>No rewards configured.</p>";

  seasonalTarget.querySelectorAll("[data-delete-seasonal]").forEach(button => {
    button.addEventListener("click", async () => {
      config.seasonalItems = config.seasonalItems.filter(item => item.id !== button.dataset.deleteSeasonal);
      await saveChoiceGameConfig();
    });
  });
  rewardTarget.querySelectorAll("[data-delete-reward]").forEach(button => {
    button.addEventListener("click", async () => {
      config.rewards = config.rewards.filter(item => item.id !== button.dataset.deleteReward);
      await saveChoiceGameConfig();
    });
  });
  hydrateChoiceGameAdmin();
}

async function saveChoiceGameConfig() {
  state.config = await api("/api/config", {
    method: "PUT",
    body: JSON.stringify({ site: state.config.site })
  });
  renderChoiceGameAdmin();
  setText("gameAdminStatus", "Game settings saved.");
}

async function addSeasonalChoiceItem(event) {
  event.preventDefault();
  const config = choiceGameConfig();
  config.seasonalItems.push({
    id: `seasonal-${Date.now()}`,
    name: el("gameSeasonalName").value.trim(),
    imageUrl: el("gameSeasonalImage").value.trim(),
    bookingUrl: el("gameSeasonalUrl").value.trim() || RESOVA_AVAILABILITY_URL,
    weight: Number(el("gameSeasonalWeight").value || 1),
    isActive: true
  });
  event.target.reset();
  await saveChoiceGameConfig();
}

async function addChoiceReward(event) {
  event.preventDefault();
  const config = choiceGameConfig();
  config.rewards.push({
    id: `reward-${Date.now()}`,
    sliceId: el("gameRewardSlice").value,
    type: el("gameRewardType").value,
    value: el("gameRewardValue").value.trim(),
    frequency: Number(el("gameRewardFrequency").value || 0),
    description: el("gameRewardDescription").value.trim(),
    isActive: true
  });
  event.target.reset();
  hydrateChoiceGameAdmin();
  await saveChoiceGameConfig();
}

function centsFromDollars(value) {
  return Math.round(Number(value || 0) * 100);
}

function mediaOptions(selectedUrl = "") {
  const items = [
    { title: "Hero image", url: state.config.site.hero.imageUrl },
    ...(state.config.site.media || [])
  ].filter(item => item.url && item.type !== "video");
  return [
    `<option value="">No image change</option>`,
    ...items.map(item => `<option value="${escapeAttr(item.url)}" ${item.url === selectedUrl ? "selected" : ""}>${escapeHtml(item.title || item.url)}</option>`)
  ].join("");
}

function renderReportsAdmin() {
  const target = el("adminReports");
  if (!target) return;
  const bookings = state.adminBookings || [];
  const activeBookings = bookings.filter(booking => !["cancelled", "failed", "no_show"].includes(booking.status));
  const paidBookings = bookings.filter(booking => ["paid", "confirmed", "checked_in", "in_progress", "drying", "ready_for_pickup", "completed"].includes(booking.status) || booking.paymentStatus === "paid");
  const revenueCents = paidBookings.reduce((sum, booking) => sum + Number(booking.amountDueNowCents || booking.depositCents || 0), 0);
  const balanceCents = activeBookings.reduce((sum, booking) => sum + Number(booking.balanceCents || 0), 0);
  const giftCardLiability = (state.config.giftCards || []).reduce((sum, card) => sum + Number(card.balanceCents || 0), 0);
  const discountCents = bookings.reduce((sum, booking) => sum + Number(booking.discountCents || booking.discount?.discountCents || 0), 0);
  const addOnCounts = {};
  bookings.forEach(booking => {
    (booking.addOnItems?.length ? booking.addOnItems : (booking.addOnIds || []).map(id => ({ id, quantity: 1 }))).forEach(item => {
      addOnCounts[item.id] = (addOnCounts[item.id] || 0) + Number(item.quantity || 1);
    });
  });
  const addOnBookingCount = activeBookings.filter(booking => (
    booking.addOnItems?.length || booking.addOnIds?.length
  )).length;
  const experienceCounts = activeBookings.reduce((counts, booking) => {
    counts[booking.experienceName || booking.experienceId] = (counts[booking.experienceName || booking.experienceId] || 0) + 1;
    return counts;
  }, {});
  const rows = [
    { label: "Active bookings", value: activeBookings.length },
    { label: "Paid online/POS", value: dollars(revenueCents) },
    { label: "Open balances", value: dollars(balanceCents) },
    { label: "Discounts given", value: dollars(discountCents) },
    { label: "Gift-card liability", value: dollars(giftCardLiability) },
    { label: "Add-on attach rate", value: `${activeBookings.length ? Math.round(addOnBookingCount / activeBookings.length * 100) : 0}%` }
  ];
  target.innerHTML = `
    ${rows.map(row => `<article class="report-card"><span>${row.label}</span><strong>${row.value}</strong></article>`).join("")}
    <article class="report-card report-card-wide">
      <span>Bookings by experience</span>
      ${Object.entries(experienceCounts).length ? Object.entries(experienceCounts).map(([name, count]) => `<p><b>${escapeHtml(name)}</b> ${count}</p>`).join("") : "<p>No active bookings yet.</p>"}
    </article>
    <article class="report-card report-card-wide">
      <span>Add-on usage</span>
      ${Object.entries(addOnCounts).length ? Object.entries(addOnCounts).map(([id, count]) => `<p><b>${escapeHtml(state.config.addOns.find(addOn => addOn.id === id)?.name || id)}</b> ${count}</p>`).join("") : "<p>No add-ons selected yet.</p>"}
    </article>
  `;
}

function exportReportCsv() {
  const bookings = state.adminBookings || [];
  const rows = [["Metric", "Value"]];
  rows.push(["Active bookings", bookings.filter(booking => !["cancelled", "failed", "no_show"].includes(booking.status)).length]);
  rows.push(["Open balance cents", bookings.reduce((sum, booking) => sum + Number(booking.balanceCents || 0), 0)]);
  rows.push(["Gift card liability cents", (state.config.giftCards || []).reduce((sum, card) => sum + Number(card.balanceCents || 0), 0)]);
  rows.push(["Discount cents", bookings.reduce((sum, booking) => sum + Number(booking.discountCents || booking.discount?.discountCents || 0), 0)]);
  downloadTextFile(`spin-art-report-${new Date().toISOString().slice(0, 10)}.csv`, rows.map(row => row.map(csvCell).join(",")).join("\r\n"), "text/csv;charset=utf-8");
}

function renderExperienceAdmin() {
  const target = el("experienceAdminList");
  if (!target) return;
  target.innerHTML = state.config.experiences.map(experience => `
    <article class="admin-edit-card" data-experience-editor="${experience.id}">
      <header>
        <strong>${escapeHtml(experience.name)}</strong>
        <label class="inline-toggle"><input type="checkbox" data-exp-field="isPublic" ${experience.isPublic !== false ? "checked" : ""}> Public</label>
      </header>
      <div class="field-grid">
        <label>Name<input type="text" data-exp-field="name" value="${escapeAttr(experience.name)}"></label>
        <label>Display order<input type="number" data-exp-field="displayOrder" value="${Number(experience.displayOrder || 0)}"></label>
        <label>Reservation fee<input type="number" step="0.01" data-exp-field="basePriceCents" value="${(Number(experience.basePriceCents || 0) / 100).toFixed(2)}"></label>
        <label>Min guests<input type="number" data-exp-field="minGuests" value="${Number(experience.minGuests || 1)}"></label>
        <label>Max guests<input type="number" data-exp-field="maxGuests" value="${Number(experience.maxGuests || 1)}"></label>
        <label>Image library<select data-exp-field="imageSelect">${mediaOptions(experience.imageUrl)}</select></label>
      </div>
      <label>Description<textarea rows="3" data-exp-field="description">${escapeHtml(experience.description || "")}</textarea></label>
      <label>Image URL<input type="text" data-exp-field="imageUrl" value="${escapeAttr(experience.imageUrl || "")}"></label>
      <details>
        <summary>Project pricing</summary>
        <div class="admin-project-list">
          ${(experience.projectOptions || []).map(project => `
            <div class="admin-project-row" data-project-editor="${project.id}">
              <input type="text" data-project-field="name" value="${escapeAttr(project.name || "")}" aria-label="Project name">
              <input type="number" step="0.01" data-project-field="priceCents" value="${(Number(project.priceCents || 0) / 100).toFixed(2)}" aria-label="Project price">
            </div>
          `).join("") || "<p>No project options.</p>"}
        </div>
      </details>
    </article>
  `).join("");
  target.querySelectorAll("[data-exp-field='imageSelect']").forEach(select => {
    select.addEventListener("change", () => {
      const card = select.closest("[data-experience-editor]");
      const imageInput = card?.querySelector("[data-exp-field='imageUrl']");
      if (imageInput && select.value) imageInput.value = select.value;
    });
  });
}

function collectExperienceAdmin() {
  return state.config.experiences.map(experience => {
    const card = document.querySelector(`[data-experience-editor="${selectorEscape(experience.id)}"]`);
    if (!card) return experience;
    const next = { ...experience };
    next.name = card.querySelector("[data-exp-field='name']")?.value.trim() || experience.name;
    next.description = card.querySelector("[data-exp-field='description']")?.value.trim() || "";
    next.imageUrl = card.querySelector("[data-exp-field='imageUrl']")?.value.trim() || "";
    next.displayOrder = Number(card.querySelector("[data-exp-field='displayOrder']")?.value || 0);
    next.basePriceCents = centsFromDollars(card.querySelector("[data-exp-field='basePriceCents']")?.value);
    next.minGuests = Number(card.querySelector("[data-exp-field='minGuests']")?.value || 1);
    next.maxGuests = Number(card.querySelector("[data-exp-field='maxGuests']")?.value || next.minGuests);
    next.isPublic = Boolean(card.querySelector("[data-exp-field='isPublic']")?.checked);
    next.projectOptions = (experience.projectOptions || []).map(project => {
      const projectRow = card.querySelector(`[data-project-editor="${selectorEscape(project.id)}"]`);
      if (!projectRow) return project;
      return {
        ...project,
        name: projectRow.querySelector("[data-project-field='name']")?.value.trim() || project.name,
        priceCents: centsFromDollars(projectRow.querySelector("[data-project-field='priceCents']")?.value)
      };
    });
    return next;
  });
}

async function saveExperienceAdmin() {
  setText("experienceAdminStatus", "Saving experiences...");
  await api("/api/config", {
    method: "PUT",
    body: JSON.stringify({ experiences: collectExperienceAdmin() })
  });
  await loadAdmin();
  hydrateDiscountForm();
  hydrateScheduleForms();
  setText("experienceAdminStatus", "Experiences saved.");
}

function renderAddOnAdmin() {
  const target = el("addOnAdminList");
  if (!target) return;
  target.innerHTML = state.config.addOns.map(addOn => `
    <article class="admin-edit-card" data-addon-editor="${addOn.id}">
      <header>
        <strong>${escapeHtml(addOn.name)}</strong>
        <label class="inline-toggle"><input type="checkbox" data-addon-field="isActive" ${addOn.isActive !== false ? "checked" : ""}> Active</label>
      </header>
      <div class="field-grid">
        <label>Name<input type="text" data-addon-field="name" value="${escapeAttr(addOn.name)}"></label>
        <label>Price<input type="number" step="0.01" data-addon-field="priceCents" value="${(Number(addOn.priceCents || 0) / 100).toFixed(2)}"></label>
      </div>
      <label>Description<input type="text" data-addon-field="description" value="${escapeAttr(addOn.description || "")}"></label>
      <fieldset>
        <legend>Eligible experiences</legend>
        <div class="weekday-list">
          ${state.config.experiences.map(experience => `<label class="weekday-choice"><input type="checkbox" value="${experience.id}" data-addon-experience ${experience.addOnIds?.includes(addOn.id) ? "checked" : ""}><span>${escapeHtml(experience.name)}</span></label>`).join("")}
        </div>
      </fieldset>
    </article>
  `).join("");
}

function collectAddOnAdmin() {
  const addOns = state.config.addOns.map(addOn => {
    const card = document.querySelector(`[data-addon-editor="${selectorEscape(addOn.id)}"]`);
    if (!card) return addOn;
    return {
      ...addOn,
      name: card.querySelector("[data-addon-field='name']")?.value.trim() || addOn.name,
      description: card.querySelector("[data-addon-field='description']")?.value.trim() || "",
      priceCents: centsFromDollars(card.querySelector("[data-addon-field='priceCents']")?.value),
      isActive: Boolean(card.querySelector("[data-addon-field='isActive']")?.checked)
    };
  });
  const experiences = state.config.experiences.map(experience => {
    const enabledAddOns = [];
    addOns.forEach(addOn => {
      const card = document.querySelector(`[data-addon-editor="${selectorEscape(addOn.id)}"]`);
      const checkbox = card?.querySelector(`[data-addon-experience][value="${selectorEscape(experience.id)}"]`);
      if (checkbox?.checked) enabledAddOns.push(addOn.id);
    });
    return { ...experience, addOnIds: enabledAddOns };
  });
  return { addOns, experiences };
}

async function saveAddOnAdmin() {
  setText("addOnAdminStatus", "Saving add-ons...");
  const payload = collectAddOnAdmin();
  await api("/api/config", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
  await loadAdmin();
  setText("addOnAdminStatus", "Add-ons saved.");
}

async function addAdminAddOn(event) {
  event.preventDefault();
  state.config.addOns.push({
    id: `addon-${Date.now()}`,
    name: el("newAddOnName").value.trim(),
    description: el("newAddOnDescription").value.trim(),
    priceCents: centsFromDollars(el("newAddOnPrice").value),
    isActive: true
  });
  event.target.reset();
  renderAddOnAdmin();
  await saveAddOnAdmin();
}

function popupConfig() {
  state.config.site.popups = Array.isArray(state.config.site.popups) ? state.config.site.popups : [];
  return state.config.site.popups;
}

function renderPopupAdmin() {
  const target = el("popupAdminList");
  if (!target) return;
  const popups = popupConfig();
  target.innerHTML = popups.length ? popups.map(popup => `
    <article class="admin-edit-card" data-popup-editor="${popup.id}">
      <header>
        <strong>${escapeHtml(popup.title || "Popup")}</strong>
        <label class="inline-toggle"><input type="checkbox" data-popup-field="isActive" ${popup.isActive !== false ? "checked" : ""}> Active</label>
      </header>
      <div class="field-grid">
        <label>Title<input type="text" data-popup-field="title" value="${escapeAttr(popup.title || "")}"></label>
        <label>Type
          <select data-popup-field="type">
            ${["special", "announcement", "holiday-hours", "new-product"].map(type => `<option value="${type}" ${popup.type === type ? "selected" : ""}>${type.replaceAll("-", " ")}</option>`).join("")}
          </select>
        </label>
        <label>CTA label<input type="text" data-popup-field="ctaLabel" value="${escapeAttr(popup.ctaLabel || "")}"></label>
        <label>CTA URL<input type="text" data-popup-field="ctaUrl" value="${escapeAttr(popup.ctaUrl || "")}"></label>
        <label>Starts<input type="datetime-local" data-popup-field="startsAt" value="${escapeAttr(popup.startsAt || "")}"></label>
        <label>Ends<input type="datetime-local" data-popup-field="endsAt" value="${escapeAttr(popup.endsAt || "")}"></label>
      </div>
      <label>Message<textarea data-popup-field="body" rows="3">${escapeHtml(popup.body || "")}</textarea></label>
      <button type="button" data-delete-popup="${popup.id}">Delete</button>
    </article>
  `).join("") : "<p>No popups configured.</p>";
  target.querySelectorAll("[data-delete-popup]").forEach(button => {
    button.addEventListener("click", () => {
      state.config.site.popups = popups.filter(item => item.id !== button.dataset.deletePopup);
      renderPopupAdmin();
    });
  });
}

async function addPopupAdmin(event) {
  event.preventDefault();
  popupConfig().push({
    id: `popup-${Date.now()}`,
    title: el("popupTitle").value.trim(),
    type: el("popupType").value,
    body: el("popupBody").value.trim(),
    ctaLabel: el("popupCtaLabel").value.trim(),
    ctaUrl: el("popupCtaUrl").value.trim(),
    startsAt: el("popupStarts").value,
    endsAt: el("popupEnds").value,
    isActive: true,
    createdAt: new Date().toISOString()
  });
  event.target.reset();
  renderPopupAdmin();
  await savePopupAdmin();
}

async function savePopupAdmin() {
  setText("popupAdminStatus", "Saving popups...");
  state.config.site.popups = popupConfig().map(popup => {
    const card = document.querySelector(`[data-popup-editor="${selectorEscape(popup.id)}"]`);
    if (!card) return popup;
    return {
      ...popup,
      title: card.querySelector("[data-popup-field='title']")?.value.trim() || popup.title,
      type: card.querySelector("[data-popup-field='type']")?.value || popup.type,
      body: card.querySelector("[data-popup-field='body']")?.value.trim() || "",
      ctaLabel: card.querySelector("[data-popup-field='ctaLabel']")?.value.trim() || "",
      ctaUrl: card.querySelector("[data-popup-field='ctaUrl']")?.value.trim() || "",
      startsAt: card.querySelector("[data-popup-field='startsAt']")?.value || "",
      endsAt: card.querySelector("[data-popup-field='endsAt']")?.value || "",
      isActive: Boolean(card.querySelector("[data-popup-field='isActive']")?.checked)
    };
  });
  state.config = await api("/api/config", {
    method: "PUT",
    body: JSON.stringify({ site: state.config.site })
  });
  renderPopupAdmin();
  setText("popupAdminStatus", "Popups saved.");
}

function renderStaffAdmin(staffUsers = []) {
  const target = el("staffAdminList");
  if (!target) return;
  target.innerHTML = staffUsers.length ? staffUsers.map(user => `
    <article class="schedule-row" data-staff-editor="${user.id}">
      <div>
        <strong>${escapeHtml(user.name || user.email)}</strong>
        <span>${escapeHtml(user.email)} | ${escapeHtml(user.role)} | ${user.isActive ? "active" : "inactive"}</span>
      </div>
      <select data-staff-role="${user.id}">
        ${["owner", "admin", "employee"].map(role => `<option value="${role.toUpperCase()}" ${user.role === role ? "selected" : ""}>${role}</option>`).join("")}
      </select>
      <label class="inline-toggle"><input type="checkbox" data-staff-active="${user.id}" ${user.isActive ? "checked" : ""}> Active</label>
      <button type="button" data-save-staff="${user.id}">Save</button>
    </article>
  `).join("") : "<p>No staff users returned.</p>";
  target.querySelectorAll("[data-save-staff]").forEach(button => {
    button.addEventListener("click", async () => {
      const id = button.dataset.saveStaff;
      button.textContent = "Saving...";
      const result = await api(`/api/admin/staff/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          role: target.querySelector(`[data-staff-role="${selectorEscape(id)}"]`)?.value,
          isActive: Boolean(target.querySelector(`[data-staff-active="${selectorEscape(id)}"]`)?.checked)
        })
      });
      const users = (state.staffUsers || []).map(user => user.id === result.user.id ? result.user : user);
      state.staffUsers = users;
      renderStaffAdmin(users);
      setText("staffAdminStatus", "Staff user saved.");
    });
  });
}

async function addStaffAdmin(event) {
  event.preventDefault();
  setText("staffAdminStatus", "Creating staff user...");
  const result = await api("/api/admin/staff", {
    method: "POST",
    body: JSON.stringify({
      name: el("staffName").value,
      email: el("staffEmail").value,
      role: el("staffRole").value,
      password: el("staffPassword").value
    })
  });
  state.staffUsers = [...(state.staffUsers || []), result.user];
  event.target.reset();
  renderStaffAdmin(state.staffUsers);
  setText("staffAdminStatus", "Staff user created.");
}

async function saveContent() {
  setText("contentStatus", "Saving...");
  const updatedSite = {
    ...state.config.site,
    hero: {
      ...state.config.site.hero,
      headline: el("editHeadline").value,
      copy: el("editCopy").value,
      imageUrl: el("editImage").value,
      videoUrl: el("editVideo").value,
      logoUrl: el("editLogo").value
    },
    faqs: collectFaqAdmin()
  };

  state.config = await api("/api/config", {
    method: "PUT",
    body: JSON.stringify({ site: updatedSite })
  });

  renderSharedBrand();
  hydrateAdminContentFields();
  renderAdminMedia();
  setText("contentStatus", "Saved.");
}

async function saveSchedule() {
  state.config = await api("/api/config", {
    method: "PUT",
    body: JSON.stringify({
      resources: state.config.resources,
      schedule: state.config.schedule
    })
  });
  setText("scheduleStatus", "Schedule saved.");
}

function hydrateScheduleForms() {
  state.config.schedule = state.config.schedule || { minNoticeMinutes: 60, availabilityRules: [], blackouts: [] };
  const resourceOptions = state.config.resources.map(resource => `<option value="${resource.id}">${resource.name}</option>`).join("");
  const experienceOptions = state.config.experiences.map(experience => `<option value="${experience.id}">${experience.name}</option>`).join("");
  if (el("ruleResource")) el("ruleResource").innerHTML = resourceOptions;
  if (el("blackoutResource")) el("blackoutResource").innerHTML = resourceOptions;
  if (el("ruleExperience")) el("ruleExperience").innerHTML = experienceOptions;
  if (el("scheduleMinNotice")) el("scheduleMinNotice").value = Number(state.config.schedule.minNoticeMinutes ?? 60);
  if (el("ruleDays")) {
    el("ruleDays").innerHTML = weekdayOptions.map(([value, label]) => `
      <label class="weekday-choice">
        <input type="checkbox" value="${value}" ${["0", "1", "2", "3", "4", "5", "6"].includes(value) ? "checked" : ""}>
        <span>${label}</span>
      </label>
    `).join("");
  }
}

function renderScheduleAdmin() {
  if (!el("resourceList")) return;
  const schedule = state.config.schedule || { minNoticeMinutes: 60, availabilityRules: [], blackouts: [] };

  el("resourceList").innerHTML = state.config.resources.map(resource => `
    <article class="schedule-row">
      <div>
        <strong>${resource.name}</strong>
        <span>${resource.capacity} capacity | ${resource.isExclusive ? "exclusive" : "shared"} | ${resource.experienceIds.map(id => state.config.experiences.find(exp => exp.id === id)?.name || id).join(", ")}</span>
      </div>
    </article>
  `).join("");

  el("availabilityRuleList").innerHTML = (schedule.availabilityRules || []).map(rule => `
    <article class="schedule-row">
      <div>
        <strong>${rule.name}</strong>
        <span>${resourceName(rule.resourceId)} | ${(rule.experienceIds || []).map(experienceName).join(", ")} | ${daysLabel(rule.daysOfWeek)} | ${rule.startTime}-${rule.endTime} | every ${rule.slotIntervalMinutes} min | online cutoff ${Number(schedule.minNoticeMinutes ?? 60)} min</span>
      </div>
      <button type="button" data-delete-rule="${rule.id}">Delete</button>
    </article>
  `).join("") || "<p>No availability rules yet.</p>";

  el("blackoutList").innerHTML = (schedule.blackouts || []).map(blackout => `
    <article class="schedule-row">
      <div>
        <strong>${blackout.date} | ${blackout.startTime}-${blackout.endTime}</strong>
        <span>${resourceName(blackout.resourceId)}${blackout.reason ? ` | ${blackout.reason}` : ""}</span>
      </div>
      <button type="button" data-delete-blackout="${blackout.id}">Delete</button>
    </article>
  `).join("") || "<p>No blackouts yet.</p>";

  document.querySelectorAll("[data-delete-rule]").forEach(button => {
    button.addEventListener("click", async () => {
      state.config.schedule.availabilityRules = state.config.schedule.availabilityRules.filter(rule => rule.id !== button.dataset.deleteRule);
      await saveSchedule();
      renderScheduleAdmin();
    });
  });

  document.querySelectorAll("[data-delete-blackout]").forEach(button => {
    button.addEventListener("click", async () => {
      state.config.schedule.blackouts = state.config.schedule.blackouts.filter(blackout => blackout.id !== button.dataset.deleteBlackout);
      await saveSchedule();
      renderScheduleAdmin();
    });
  });
}

async function saveScheduleSettings() {
  state.config.schedule = state.config.schedule || { availabilityRules: [], blackouts: [] };
  state.config.schedule.minNoticeMinutes = Number(el("scheduleMinNotice")?.value || 0);
  await saveSchedule();
  renderScheduleAdmin();
}

function resourceName(resourceId) {
  return state.config.resources.find(resource => resource.id === resourceId)?.name || resourceId;
}

function experienceName(experienceId) {
  return state.config.experiences.find(experience => experience.id === experienceId)?.name || experienceId;
}

function daysLabel(days = []) {
  return days.map(day => weekdayOptions.find(([value]) => Number(value) === Number(day))?.[1] || day).join(", ");
}

function setDefaultEmployeeDate() {
  const dateInput = el("employeeDate");
  const appointmentDate = el("employeeAppointmentDate");
  const today = new Date().toISOString().slice(0, 10);
  if (dateInput) dateInput.value = today;
  if (appointmentDate) appointmentDate.value = today;
}

function openEmployeeBookingDialog() {
  const dialog = el("employeeBookingDialog");
  if (!dialog) return;
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function closeEmployeeBookingDialog() {
  const dialog = el("employeeBookingDialog");
  if (!dialog) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

function employeeFormExperience() {
  const experienceId = el("employeeExperienceInput")?.value;
  return state.config.experiences.find(experience => experience.id === experienceId);
}

function selectedEmployeeAddOnItems() {
  return [...document.querySelectorAll("[data-employee-addon-qty]")]
    .map(input => ({
      id: input.dataset.employeeAddonQty,
      quantity: Math.max(0, Number(input.value || 0))
    }))
    .filter(item => item.id && item.quantity > 0);
}

function employeeEstimateBreakdown() {
  const experience = employeeFormExperience();
  const guests = Number(el("employeeGuestInput")?.value || 0);
  const paymentChoice = el("employeePaymentInput")?.value || "";
  if (!experience) return { subtotal: 0, tax: 0, total: 0, dueNow: 0, giftCard: 0, paymentDue: 0, balance: 0 };

  const capacityUnits = capacityUnitsForExperience(experience, guests);
  const billableGuests = billableGuestCount(experience, guests);
  const project = (experience.projectOptions || [])[0];
  const projectTotal = Number(project?.priceCents || 0);
  const projectMultiplier = project?.pricingScope === "per_station" ? capacityUnits : guests;
  const base = isPerGuest(experience)
    ? Number(experience.basePriceCents || 0) * billableGuests
    : Number(experience.basePriceCents || 0);
  const addOnTotal = selectedEmployeeAddOnItems().reduce((sum, item) => {
    const addOn = state.config.addOns.find(addOnItem => addOnItem.id === item.id);
    return sum + (addOn ? Number(addOn.priceCents || 0) * item.quantity : 0);
  }, 0);
  const subtotal = base + (projectTotal * projectMultiplier) + addOnTotal;
  const discount = discountAmountForSubtotal(state.employeeDiscount, subtotal);
  const discountedSubtotal = Math.max(0, subtotal - discount);
  const tax = calculateTax(discountedSubtotal);
  const total = discountedSubtotal + tax;
  const reservationSubtotal = isPerGuest(experience)
    ? Number(experience.depositCents || 0) * billableGuests
    : Number(experience.depositCents || 0);
  const dueNowSubtotal = paymentChoice === "pay_full"
    ? discountedSubtotal
    : paymentChoice === "reservation_fee"
      ? Math.min(reservationSubtotal, discountedSubtotal)
      : 0;
  const dueNowTax = calculateTax(dueNowSubtotal);
  const dueNow = dueNowSubtotal + dueNowTax;
  const giftCard = Math.min(Number(state.employeeGiftCard?.balanceCents || 0), dueNow);
  return {
    subtotal,
    discount,
    discountedSubtotal,
    tax,
    total,
    reservationSubtotal,
    dueNowSubtotal,
    dueNowTax,
    dueNow,
    giftCard,
    paymentDue: Math.max(0, dueNow - giftCard),
    balance: Math.max(0, total - dueNow)
  };
}

function updateEmployeePaymentSummary() {
  const target = el("employeePaymentSummary");
  const submitButton = el("employeeSubmitButton");
  const paymentInput = el("employeePaymentInput");
  if (!target || !submitButton || !paymentInput) return;

  const breakdown = employeeEstimateBreakdown();
  const addOnCount = selectedEmployeeAddOnItems().reduce((sum, item) => sum + item.quantity, 0);
  const paymentChoice = paymentInput.value;
  const paymentLabel = paymentChoice === "reservation_fee"
    ? "reservation fee"
    : paymentChoice === "pay_full"
      ? "full balance"
      : paymentChoice === "walk_in_end"
        ? "walk-in pay at end"
        : "payment option";
  target.innerHTML = `
    <strong>${dollars(breakdown.paymentDue)} to collect now</strong>
    <span>${dollars(breakdown.subtotal)} subtotal${breakdown.discount ? ` - ${dollars(breakdown.discount)} discount` : ""} + ${dollars(breakdown.tax)} tax${breakdown.giftCard ? ` - ${dollars(breakdown.giftCard)} gift card` : ""}${addOnCount ? ` | ${addOnCount} add-on${addOnCount === 1 ? "" : "s"}` : ""}</span>
    <span>${paymentChoice ? `${paymentLabel} selected. ${dollars(breakdown.balance)} balance remains after scheduling.` : "Choose how payment will be handled before scheduling."}</span>
  `;
  submitButton.textContent = paymentChoice === "walk_in_end"
    ? "Schedule"
    : paymentChoice
      ? `Schedule + collect ${dollars(breakdown.paymentDue)}`
      : "Schedule";
}

async function applyEmployeeDiscountCode() {
  const input = el("employeeDiscountCodeInput");
  const code = input?.value.trim();
  if (!code) {
    state.employeeDiscount = null;
    setText("employeeDiscountStatus", "");
    updateEmployeePaymentSummary();
    return;
  }

  const experience = employeeFormExperience();
  try {
    const result = await api("/api/discounts/preview", {
      method: "POST",
      body: JSON.stringify({
        discountCode: code,
        experienceId: experience.id,
        guestCount: Number(el("employeeGuestInput").value),
        addOnItems: selectedEmployeeAddOnItems(),
        projectId: (experience.projectOptions || [])[0]?.id || "",
        paymentMode: el("employeePaymentInput")?.value === "pay_full" ? "pay_full" : "reservation_fee"
      })
    });
    state.employeeDiscount = result.discount;
    setText("employeeDiscountStatus", `${result.discount.code} applied: ${dollars(result.breakdown.discountCents)} off.`);
    updateEmployeePaymentSummary();
  } catch (error) {
    state.employeeDiscount = null;
    setText("employeeDiscountStatus", error.message);
    updateEmployeePaymentSummary();
  }
}

function clearEmployeeDiscount() {
  if (!state.employeeDiscount) return;
  state.employeeDiscount = null;
  setText("employeeDiscountStatus", "");
  updateEmployeePaymentSummary();
}

async function applyEmployeeGiftCardCode() {
  const input = el("employeeGiftCardCodeInput");
  const code = input?.value.trim();
  if (!code) {
    state.employeeGiftCard = null;
    setText("employeeGiftCardStatus", "");
    updateEmployeePaymentSummary();
    return;
  }

  const breakdown = employeeEstimateBreakdown();
  if (breakdown.dueNow <= 0) {
    state.employeeGiftCard = null;
    setText("employeeGiftCardStatus", "Gift cards can be applied when collecting the reservation fee or full balance.");
    updateEmployeePaymentSummary();
    return;
  }
  try {
    const result = await api("/api/gift-cards/preview", {
      method: "POST",
      body: JSON.stringify({
        code,
        amountCents: breakdown.dueNow
      })
    });
    state.employeeGiftCard = result.giftCard;
    setText("employeeGiftCardStatus", `${result.giftCard.code} applied: ${dollars(result.giftCardCents)} available for this booking.`);
    updateEmployeePaymentSummary();
  } catch (error) {
    state.employeeGiftCard = null;
    setText("employeeGiftCardStatus", error.message);
    updateEmployeePaymentSummary();
  }
}

function clearEmployeeGiftCard() {
  if (!state.employeeGiftCard) return;
  state.employeeGiftCard = null;
  setText("employeeGiftCardStatus", "");
  updateEmployeePaymentSummary();
}

function renderEmployeeAddOns() {
  const target = el("employeeAddonList");
  const summary = el("employeeAddonSummary");
  const experience = employeeFormExperience();
  if (!target || !experience) return;

  const addOns = addOnsForExperience(experience);
  target.innerHTML = addOns.length ? addOns.map(addOn => `
    <label class="employee-addon-row">
      <span>
        <strong>${addOn.name}</strong>
        <small>${dollars(addOn.priceCents)} each</small>
      </span>
      <input type="number" min="0" step="1" value="0" inputmode="numeric" data-employee-addon-qty="${addOn.id}" aria-label="${addOn.name} quantity">
    </label>
  `).join("") : "<p>No add-ons for this experience.</p>";

  target.querySelectorAll("[data-employee-addon-qty]").forEach(input => {
    input.addEventListener("input", () => {
      clearEmployeeDiscount();
      clearEmployeeGiftCard();
      const count = selectedEmployeeAddOnItems().reduce((sum, item) => sum + item.quantity, 0);
      if (summary) summary.textContent = count ? `${count} selected` : "None selected";
      updateEmployeePaymentSummary();
    });
  });
  if (summary) summary.textContent = "None selected";
  updateEmployeePaymentSummary();
}

function hydrateEmployeeBookingForm() {
  const experienceInput = el("employeeExperienceInput");
  if (!experienceInput) return;

  experienceInput.innerHTML = state.config.experiences.map(experience => `
    <option value="${experience.id}">${experience.name}</option>
  `).join("");
  syncEmployeeGuestBounds();
  renderEmployeeAddOns();
  updateEmployeePaymentSummary();
}

function syncEmployeeGuestBounds() {
  const experience = employeeFormExperience();
  const guestInput = el("employeeGuestInput");
  if (!experience || !guestInput) return;
  guestInput.min = experience.minGuests;
  guestInput.max = experience.maxGuests;
  guestInput.value = Math.min(
    experience.maxGuests,
    Math.max(experience.minGuests, Number(guestInput.value || experience.minGuests))
  );
  updateEmployeePaymentSummary();
}

function resourceCapacityLabel(resource) {
  return `${resource.calendarLabel || resource.name} (${resource.capacity})`;
}

function resourceCapacityUnit(resource) {
  return resource.capacityUnit || (resource.capacityMode === "bookings" ? "bookings" : "spots");
}

function activeCellClass(cell) {
  if (cell.booked <= 0) return "is-open";
  if (cell.available <= 0) return "is-full";
  return "is-partial";
}

function bookingStatusLabel(status) {
  return String(status || "confirmed").replaceAll("_", " ");
}

function employeeStatusActions(booking) {
  const status = String(booking.status || "");
  const terminalStatuses = ["completed", "cancelled", "no_show", "failed"];
  if (terminalStatuses.includes(status)) {
    return status === "no_show" ? "<span>No show</span>" : `<span>${bookingStatusLabel(status)}</span>`;
  }

  const actions = [];
  if (!["checked_in", "in_progress", "drying", "ready_for_pickup"].includes(status)) {
    actions.push({ status: "checked_in", label: "Check in" });
  }
  if (["checked_in", "paid", "confirmed"].includes(status)) {
    actions.push({ status: "in_progress", label: "Start" });
  }
  if (["checked_in", "in_progress", "paid", "confirmed"].includes(status)) {
    actions.push({ status: "drying", label: "Drying" });
  }
  if (status === "drying") {
    actions.push({ status: "ready_for_pickup", label: "Ready" });
  }
  if (["ready_for_pickup", "drying", "in_progress", "checked_in"].includes(status)) {
    actions.push({ status: "completed", label: "Complete" });
  }
  if (!["checked_in", "in_progress", "drying", "ready_for_pickup"].includes(status)) {
    actions.push({ status: "no_show", label: "No show", danger: true });
  }

  return actions.map(action => `
    <button type="button" class="${action.danger ? "employee-danger-action" : ""}" data-employee-status="${booking.id}" data-status-value="${action.status}">${action.label}</button>
  `).join("");
}

function bookingSearchText(booking) {
  return [
    booking.id,
    booking.customer?.name,
    booking.customer?.email,
    booking.customer?.phone,
    booking.experienceName,
    booking.projectName,
    booking.occasion,
    booking.status,
    booking.notes
  ].join(" ").toLowerCase();
}

function findEmployeeBookingContext(bookingId) {
  const day = state.employeeDay;
  if (!day) return null;
  for (const row of day.rows || []) {
    for (const cell of row.cells || []) {
      const booking = (cell.bookings || []).find(item => item.id === bookingId);
      if (booking) {
        const resource = (day.resources || []).find(item => item.id === cell.resourceId);
        return { day, row, cell, resource, booking };
      }
    }
  }
  return null;
}

function renderEmployeeSearchResults() {
  const target = el("employeeSearchResults");
  const query = String(el("employeeSearch")?.value || "").trim().toLowerCase();
  if (!target) return;
  if (!query || query.length < 2 || !state.employeeDay) {
    target.hidden = true;
    target.innerHTML = "";
    return;
  }

  const bookings = [];
  (state.employeeDay.rows || []).forEach(row => {
    (row.cells || []).forEach(cell => {
      (cell.bookings || []).forEach(booking => {
        if (!bookings.some(item => item.id === booking.id) && bookingSearchText(booking).includes(query)) {
          bookings.push(booking);
        }
      });
    });
  });

  target.hidden = false;
  target.innerHTML = `
    <div class="employee-search-header">
      <strong>${bookings.length} match${bookings.length === 1 ? "" : "es"}</strong>
      <span>Search results for "${escapeHtml(query)}"</span>
    </div>
    <div class="employee-search-list">
      ${bookings.length ? bookings.map(booking => `
        <button type="button" data-employee-search-booking="${booking.id}">
          <strong>${escapeHtml(booking.customer?.name || "Guest")}</strong>
          <span>${escapeHtml(booking.experienceName || "")} | ${shortDateTime(booking.startsAt)} | ${bookingStatusLabel(booking.status)}</span>
        </button>
      `).join("") : "<p>No matching bookings on this date.</p>"}
    </div>
  `;

  target.querySelectorAll("[data-employee-search-booking]").forEach(button => {
    button.addEventListener("click", () => {
      const context = findEmployeeBookingContext(button.dataset.employeeSearchBooking);
      if (context?.booking && context?.row && context?.resource && context?.cell) {
        renderEmployeeBookingDetail(context.day.date, context.row, context.resource, context.cell, context.booking);
      }
    });
  });
}

async function loadEmployeeDay() {
  const date = el("employeeDate")?.value || new Date().toISOString().slice(0, 10);
  const payload = await api(`/api/employee/day?date=${encodeURIComponent(date)}`);
  state.employeeDay = payload;
  renderEmployeeCalendar(payload);
  renderEmployeeSearchResults();
}

async function loadEmployeeAppointmentAvailability() {
  const experience = employeeFormExperience();
  const date = el("employeeAppointmentDate")?.value;
  const timeInput = el("employeeAppointmentTime");
  if (!experience || !date || !timeInput) return;

  const payload = await api(`/api/availability?experienceId=${encodeURIComponent(experience.id)}&date=${encodeURIComponent(date)}&staff=1`);
  const available = payload.slots.filter(slot => slot.isAvailable);
  const resource = state.config.resources.find(item => item.id === experience.resourceId);
  const unit = resource ? resourceCapacityUnit(resource) : "slots";
  timeInput.innerHTML = available.length
    ? available.map(slot => `<option value="${slot.time}">${slot.time} | ${slot.remaining} ${unit} available</option>`).join("")
    : "<option value=\"\">No available times</option>";
}

function experienceForResource(resourceId) {
  const priority = ["spin", "tumblers", "splatter", "private-events", "group-events", "pour-art"];
  return priority
    .map(id => state.config.experiences.find(experience => experience.id === id))
    .find(experience => experience?.resourceId === resourceId) ||
    state.config.experiences.find(experience => experience.resourceId === resourceId);
}

function renderEmployeeCalendar(day) {
  const target = el("employeeCalendar");
  if (!target) return;

  target.style.setProperty("--resource-count", String(day.resources.length || 1));
  target.innerHTML = `
    <div class="employee-calendar-corner">Time</div>
    ${day.resources.map(resource => `
      <div class="employee-calendar-head">
        <strong>${resourceCapacityLabel(resource)}</strong>
        <span>${resourceCapacityUnit(resource)}</span>
      </div>
    `).join("")}
    ${day.rows.map(row => `
      <div class="employee-time">${row.time}</div>
      ${row.cells.map(cell => `
        <button type="button" class="employee-cell ${activeCellClass(cell)}" data-time="${row.time}" data-resource="${cell.resourceId}">
          <strong>${cell.booked}/${cell.capacity}</strong>
          <span>${cell.available} available</span>
        </button>
      `).join("")}
    `).join("")}
  `;

  target.querySelectorAll("[data-resource]").forEach(button => {
    button.addEventListener("click", () => {
      const row = day.rows.find(item => item.time === button.dataset.time);
      const resource = day.resources.find(item => item.id === button.dataset.resource);
      const cell = row?.cells.find(item => item.resourceId === button.dataset.resource);
      const experience = experienceForResource(button.dataset.resource);
      if (el("employeeAppointmentDate")) el("employeeAppointmentDate").value = day.date;
      if (experience && el("employeeExperienceInput")) {
        el("employeeExperienceInput").value = experience.id;
        openEmployeeBookingDialog();
        syncEmployeeGuestBounds();
        loadEmployeeAppointmentAvailability().then(() => {
          if (el("employeeAppointmentTime")) el("employeeAppointmentTime").value = button.dataset.time;
        }).catch(error => setText("employeeBookingStatus", error.message));
      }
      renderEmployeeDetail(day.date, row, resource, cell);
    });
  });
}

function renderEmployeeDetail(date, row, resource, cell) {
  const target = el("employeeDetail");
  if (!target || !row || !resource || !cell) return;

  const needsPayment = booking => Number(booking.balanceCents || 0) > 0 && booking.paymentStatus !== "paid";
  const paymentClass = booking => needsPayment(booking) ? "has-balance" : "is-paid";
  const paymentLabel = booking => needsPayment(booking) ? `Balance ${dollars(booking.balanceCents)}` : "Paid";

  target.innerHTML = `
    <p class="eyebrow">${date} at ${row.time}</p>
    <h2>${resourceCapacityLabel(resource)}</h2>
    <div class="employee-detail-metric">
      <strong>${cell.booked}/${cell.capacity}</strong>
      <span>${cell.available} ${resourceCapacityUnit(resource)} available</span>
    </div>
    <div class="employee-detail-bookings">
      ${cell.bookings.length ? cell.bookings.map(booking => `
        <article>
          <header>
            <strong>${booking.customer.name}</strong>
            <small>${booking.status.replaceAll("_", " ")}</small>
          </header>
          <p>${booking.experienceName} | ${booking.guestCount} guests</p>
          ${booking.projectName ? `<p>Project: ${booking.projectName}</p>` : ""}
          ${booking.occasion ? `<p>Occasion: ${booking.occasion}</p>` : ""}
          <div class="payment-pill ${paymentClass(booking)}">${paymentLabel(booking)}</div>
          <p>Payment: ${(booking.paymentStatus || booking.status).replaceAll("_", " ")} | Waiver: ${waiverSummary(booking)}</p>
          <div class="employee-booking-actions">
            <button type="button" data-employee-detail="${booking.id}">View details</button>
            <button type="button" data-waiver-booking="${booking.id}">View waiver</button>
            ${employeeStatusActions(booking)}
            ${needsPayment(booking)
              ? `<button type="button" data-employee-payment="${booking.id}">Take payment</button>`
              : `<span>Paid</span>`}
            ${booking.waiverStatus !== "signed"
              ? `<button type="button" data-employee-waiver="${booking.id}">Mark waiver signed</button>`
              : `<span>Waiver signed</span>`}
          </div>
        </article>
      `).join("") : "<p>No bookings in this period.</p>"}
    </div>
  `;

  target.querySelectorAll("[data-employee-detail]").forEach(button => {
    button.addEventListener("click", () => {
      const booking = cell.bookings.find(item => item.id === button.dataset.employeeDetail);
      if (booking) renderEmployeeBookingDetail(date, row, resource, cell, booking);
    });
  });
  bindWaiverDetailButtons(target, cell.bookings);

  target.querySelectorAll("[data-employee-status]").forEach(button => {
    button.addEventListener("click", async () => {
      await api(`/api/bookings/${button.dataset.employeeStatus}`, {
        method: "PATCH",
        body: JSON.stringify({ status: button.dataset.statusValue })
      });
      await loadEmployeeDay();
      const label = button.dataset.statusValue === "checked_in" ? "Guest checked in" : "Marked no show";
      target.innerHTML = `<p class="eyebrow">Updated</p><h2>${label}</h2><p>The calendar has been refreshed.</p>`;
    });
  });

  target.querySelectorAll("[data-employee-payment]").forEach(button => {
    button.addEventListener("click", async () => {
      await api(`/api/bookings/${button.dataset.employeePayment}`, {
        method: "PATCH",
        body: JSON.stringify({ paymentStatus: "paid" })
      });
      await loadEmployeeDay();
      target.innerHTML = "<p class=\"eyebrow\">Updated</p><h2>Payment recorded</h2><p>The POS payment has been recorded against this booking.</p>";
    });
  });

  target.querySelectorAll("[data-employee-waiver]").forEach(button => {
    button.addEventListener("click", async () => {
      await api(`/api/bookings/${button.dataset.employeeWaiver}`, {
        method: "PATCH",
        body: JSON.stringify({ waiverStatus: "signed" })
      });
      await loadEmployeeDay();
      target.innerHTML = "<p class=\"eyebrow\">Updated</p><h2>Waiver marked signed</h2><p>Select the time slot again to view refreshed details.</p>";
    });
  });
}

function renderEmployeeBookingDetail(date, row, resource, cell, booking) {
  const target = el("employeeDetail");
  if (!target || !booking) return;

  const initials = String(booking.customer?.name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase())
    .join("") || "?";
  const balance = Number(booking.balanceCents || 0);
  const total = Number(booking.totalCents || 0);
  const tax = Number(booking.taxCents || 0);
  const subtotal = Number(booking.subtotalCents || Math.max(0, total - tax));
  const paid = Math.max(0, total - balance);
  const addons = (booking.addOnItems?.length ? booking.addOnItems : (booking.addOnIds || []).map(id => ({ id, quantity: 1 })))
    .map(item => {
      const addOn = state.config.addOns.find(addOnItem => addOnItem.id === item.id);
      return addOn ? `${item.quantity || 1}x ${addOn.name}` : "";
    })
    .filter(Boolean);
  const notifications = Array.isArray(booking.notificationLog) ? booking.notificationLog : [];

  target.innerHTML = `
    <button type="button" class="employee-back-button" id="employeeBackToSlot">Back to ${row.time}</button>
    <div class="employee-customer-card">
      <div class="employee-avatar">${initials}</div>
      <div>
        <p class="eyebrow">Booking</p>
        <h2>${booking.customer.name}</h2>
        <p>${booking.customer.phone || "No phone"}${booking.customer.email ? ` | ${booking.customer.email}` : ""}</p>
      </div>
    </div>

    <div class="employee-detail-tabs">
      <span>Purchases</span>
      <span>Customer</span>
      <span>Payments</span>
      <span>Notes</span>
    </div>

    <article class="employee-booking-summary">
      <header>
        <div>
          <strong>${booking.experienceName}</strong>
          <p>${shortDateTime(booking.startsAt)}-${shortTime(booking.endsAt)} | ${resourceCapacityLabel(resource)}</p>
        </div>
        <span>${booking.guestCount} guests</span>
      </header>
      ${booking.projectName ? `<p><b>Project:</b> ${booking.projectName}</p>` : ""}
      ${addons.length ? `<p><b>Add-ons:</b> ${addons.join(", ")}</p>` : ""}
      ${booking.occasion ? `<p><b>Occasion:</b> ${booking.occasion}</p>` : ""}
    </article>

    <div class="employee-total-grid">
      <div><span>Subtotal</span><strong>${dollars(subtotal)}</strong></div>
      ${booking.discount ? `<div><span>Discount</span><strong>-${dollars(booking.discountCents || booking.discount.discountCents || 0)}</strong></div>` : ""}
      ${booking.giftCard ? `<div><span>Gift card</span><strong>-${dollars(booking.giftCardCents || booking.giftCard.amountCents || 0)}</strong></div>` : ""}
      <div><span>Tax</span><strong>${dollars(tax)}</strong></div>
      <div><span>Total</span><strong>${dollars(total)}</strong></div>
      <div><span>Paid</span><strong>${dollars(paid)}</strong></div>
      <div><span>Balance</span><strong>${dollars(balance)}</strong></div>
    </div>

    <div class="employee-booking-actions">
      ${employeeStatusActions(booking)}
      ${balance > 0 && booking.paymentStatus !== "paid"
        ? `<button type="button" data-employee-payment="${booking.id}">Take payment</button>`
        : `<span>Paid</span>`}
      ${booking.waiverStatus !== "signed"
        ? `<button type="button" data-employee-waiver="${booking.id}">Mark waiver signed</button>`
        : `<span>Waiver signed</span>`}
      <button type="button" data-waiver-booking="${booking.id}">View waiver</button>
    </div>

    <section class="employee-notes-card">
      <strong>Notes</strong>
      <p>${booking.notes || "No notes have been created yet."}</p>
    </section>
    <section class="employee-activity-card">
      <strong>Activity</strong>
      <p>${booking.source === "employee" ? "Staff created this booking" : "Customer created this booking"} on ${shortDateTime(booking.createdAt)}.</p>
      ${booking.paidAt ? `<p>Payment recorded ${shortDateTime(booking.paidAt)}.</p>` : ""}
      ${notifications.length ? notifications.map(item => `<p>${item.audience === "staff" ? "Staff alert" : "Customer confirmation"} ${item.status} ${item.createdAt ? `on ${shortDateTime(item.createdAt)}` : ""}.</p>`).join("") : ""}
    </section>
  `;

  el("employeeBackToSlot")?.addEventListener("click", () => renderEmployeeDetail(date, row, resource, cell));
  bindWaiverDetailButtons(target, [booking]);
  target.querySelectorAll("[data-employee-status]").forEach(button => {
    button.addEventListener("click", async () => {
      const result = await api(`/api/bookings/${button.dataset.employeeStatus}`, {
        method: "PATCH",
        body: JSON.stringify({ status: button.dataset.statusValue })
      });
      cell.bookings = cell.bookings.map(item => item.id === result.booking.id ? result.booking : item);
      if (button.dataset.statusValue === "no_show") {
        await loadEmployeeDay();
        renderEmployeeBookingDetail(date, row, resource, cell, result.booking);
        return;
      }
      renderEmployeeBookingDetail(date, row, resource, cell, result.booking);
      await loadEmployeeDay();
    });
  });
  target.querySelectorAll("[data-employee-payment]").forEach(button => {
    button.addEventListener("click", async () => {
      const result = await api(`/api/bookings/${button.dataset.employeePayment}`, {
        method: "PATCH",
        body: JSON.stringify({ paymentStatus: "paid" })
      });
      cell.bookings = cell.bookings.map(item => item.id === result.booking.id ? result.booking : item);
      renderEmployeeBookingDetail(date, row, resource, cell, result.booking);
      await loadEmployeeDay();
    });
  });
  target.querySelectorAll("[data-employee-waiver]").forEach(button => {
    button.addEventListener("click", async () => {
      const result = await api(`/api/bookings/${button.dataset.employeeWaiver}`, {
        method: "PATCH",
        body: JSON.stringify({ waiverStatus: "signed" })
      });
      cell.bookings = cell.bookings.map(item => item.id === result.booking.id ? result.booking : item);
      renderEmployeeBookingDetail(date, row, resource, cell, result.booking);
      await loadEmployeeDay();
    });
  });
}

async function submitEmployeeAppointment(event) {
  event.preventDefault();
  const experience = employeeFormExperience();
  setText("employeeBookingStatus", "Adding appointment...");

  try {
    const paymentChoice = el("employeePaymentInput")?.value;
    if (!paymentChoice) {
      setText("employeeBookingStatus", "Choose reservation fee, full balance, or walk-in pay at end before scheduling.");
      return;
    }
    const payload = {
      experienceId: experience.id,
      date: el("employeeAppointmentDate").value,
      time: el("employeeAppointmentTime").value,
      guestCount: Number(el("employeeGuestInput").value),
      customer: {
        name: el("employeeNameInput").value,
        phone: el("employeePhoneInput").value,
        email: el("employeeEmailInput").value
      },
      notes: el("employeeNotesInput").value,
      paymentChoice
    };
    const addOnItems = selectedEmployeeAddOnItems();
    if (addOnItems.length) payload.addOnItems = addOnItems;
    if (state.employeeDiscount?.code || el("employeeDiscountCodeInput")?.value.trim()) {
      payload.discountCode = state.employeeDiscount?.code || el("employeeDiscountCodeInput").value.trim();
    }
    if (state.employeeGiftCard?.code || el("employeeGiftCardCodeInput")?.value.trim()) {
      payload.giftCardCode = state.employeeGiftCard?.code || el("employeeGiftCardCodeInput").value.trim();
    }
    if (paymentChoice === "reservation_fee" || paymentChoice === "pay_full") {
      payload.paymentStatus = "paid";
    }

    const result = await api("/api/employee/bookings", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    setText("employeeBookingStatus", `Added ${result.booking.experienceName} for ${shortDateTime(result.booking.startsAt)}.`);
    event.target.reset();
    setDefaultEmployeeDate();
    hydrateEmployeeBookingForm();
    renderEmployeeAddOns();
    closeEmployeeBookingDialog();
    state.employeeDiscount = null;
    state.employeeGiftCard = null;
    if (el("employeeDiscountCodeInput")) el("employeeDiscountCodeInput").value = "";
    if (el("employeeGiftCardCodeInput")) el("employeeGiftCardCodeInput").value = "";
    setText("employeeDiscountStatus", "");
    setText("employeeGiftCardStatus", "");
    await loadEmployeeAppointmentAvailability();
    await loadEmployeeDay();
  } catch (error) {
    setText("employeeBookingStatus", error.message);
  }
}

function selectedRuleDays() {
  return [...document.querySelectorAll("#ruleDays input:checked")].map(input => Number(input.value));
}

async function addAvailabilityRule(event) {
  event.preventDefault();
  state.config.schedule = state.config.schedule || { minNoticeMinutes: 60, availabilityRules: [], blackouts: [] };
  state.config.schedule.availabilityRules.push({
    id: `rule-${Date.now()}`,
    name: el("ruleName").value.trim(),
    resourceId: el("ruleResource").value,
    experienceIds: [el("ruleExperience").value],
    daysOfWeek: selectedRuleDays(),
    startTime: el("ruleStart").value,
    endTime: el("ruleEnd").value,
    slotIntervalMinutes: Number(el("ruleInterval").value),
    minNoticeMinutes: Number(el("ruleNotice").value),
    isActive: true
  });
  await saveSchedule();
  event.target.reset();
  hydrateScheduleForms();
  renderScheduleAdmin();
}

async function addBlackout(event) {
  event.preventDefault();
  state.config.schedule = state.config.schedule || { minNoticeMinutes: 60, availabilityRules: [], blackouts: [] };
  state.config.schedule.blackouts.push({
    id: `blackout-${Date.now()}`,
    resourceId: el("blackoutResource").value,
    date: el("blackoutDate").value,
    startTime: el("blackoutStart").value,
    endTime: el("blackoutEnd").value,
    reason: el("blackoutReason").value.trim()
  });
  await saveSchedule();
  event.target.reset();
  hydrateScheduleForms();
  renderScheduleAdmin();
}

async function initLanding() {
  renderLandingBrand();
  initHeroActionWord();
  initChoiceGame();
  renderMediaStrip();
  renderExperienceCards();
  renderContentSections();
}

async function initBooking() {
  const params = new URLSearchParams(window.location.search);
  const requestedExperience = params.get("experience");
  const requestedOccasion = params.get("occasion");
  if (requestedExperience && state.config.experiences.some(experience => experience.id === requestedExperience)) {
    state.selectedExperienceId = requestedExperience;
  }
  if (requestedOccasion && occasionOptions.some(occasion => occasion.id === requestedOccasion)) {
    state.selectedOccasionId = requestedOccasion;
  }

  setDefaultDate();
  setText("policyText", state.config.policies.cancellation);
  renderOccasionField();
  renderExperiencePicker();
  renderBookingIntro();
  renderProjectOptions();
  renderAddOns();
  renderWaiverFields();
  syncGuestBounds();
  renderChoiceRewardBanner();
  updatePrice();
  await loadAvailability();

  el("dateInput").addEventListener("change", loadAvailability);
  el("guestInput").addEventListener("input", () => {
    clearAppliedDiscount();
    clearAppliedGiftCard();
    updatePrice();
    renderWaiverFields();
  });
  el("nameInput").addEventListener("input", syncWaiverNamesFromBooking);
  el("paymentMode").addEventListener("change", () => {
    clearAppliedDiscount();
    clearAppliedGiftCard();
    updatePrice();
  });
  el("applyDiscountButton").addEventListener("click", applyDiscountCode);
  el("applyGiftCardButton").addEventListener("click", applyGiftCardCode);
  el("discountCodeInput").addEventListener("input", () => {
    if (state.appliedDiscount) clearAppliedDiscount();
  });
  el("giftCardCodeInput").addEventListener("input", () => {
    if (state.appliedGiftCard) clearAppliedGiftCard();
  });
  el("occasionInput").addEventListener("change", () => {
    state.selectedOccasionId = el("occasionInput").value;
    renderBookingIntro();
  });
  el("bookingForm").addEventListener("submit", submitBooking);
}

async function initConfirmation() {
  const target = el("confirmationContent");
  if (!target) return;
  const params = new URLSearchParams(window.location.search);
  const bookingId = params.get("booking");
  if (!bookingId) {
    target.innerHTML = `
      <p class="eyebrow">Missing booking</p>
      <h1>We could not find a booking reference.</h1>
      <a class="button-link" href="${RESOVA_AVAILABILITY_URL}">Start a booking</a>
    `;
    return;
  }

  try {
    const { booking } = await api(`/api/bookings/${encodeURIComponent(bookingId)}/confirmation`);
    const balance = Number(booking.balanceCents || 0);
    const isConfirmed = ["paid", "confirmed"].includes(String(booking.status || "").toLowerCase()) || booking.paymentStatus === "paid";
    const heroLabel = isConfirmed ? "Booking confirmed" : "Payment needed";
    const heroCopy = isConfirmed
      ? `${shortDateTime(booking.startsAt)} for ${booking.guestCount} guest${booking.guestCount === 1 ? "" : "s"}.`
      : `Your ${booking.experienceName} reservation is waiting on payment before it is confirmed.`;
    const notificationRows = (booking.notifications || []).map(item => `
      <li>
        <strong>${item.audience === "staff" ? "Staff alert" : "Customer confirmation"}</strong>
        <span>${escapeHtml(item.status)} | ${escapeHtml(item.to || "No destination configured")}</span>
      </li>
    `).join("");

    target.innerHTML = `
      <section class="confirmation-hero">
        <p class="eyebrow">${heroLabel}</p>
        <h1>${escapeHtml(booking.experienceName)}</h1>
        <p>${escapeHtml(heroCopy)}</p>
        <div class="confirmation-actions">
          ${isConfirmed ? `<a class="button-link" href="/api/bookings/${encodeURIComponent(booking.id)}/calendar.ics">Add to calendar</a>` : ""}
          <a class="button-link secondary-link" href="${RESOVA_AVAILABILITY_URL}">Book another</a>
        </div>
      </section>
      <section class="confirmation-grid">
        <article>
          <span>Guest</span>
          <strong>${escapeHtml(booking.customer.name)}</strong>
          <p>${escapeHtml(booking.customer.email)}${booking.customer.phone ? ` | ${escapeHtml(booking.customer.phone)}` : ""}</p>
        </article>
        <article>
          <span>Project</span>
          <strong>${escapeHtml(booking.projectName || booking.experienceName)}</strong>
          <p>${escapeHtml(booking.occasion || "General visit")}</p>
        </article>
        <article>
          <span>Payment</span>
          <strong>${booking.paymentStatus.replaceAll("_", " ")}</strong>
          <p>${balance ? `${dollars(balance)} remaining balance due in store.` : "Paid in full after checkout."}</p>
        </article>
        <article>
          <span>Waiver</span>
          <strong>${escapeHtml(String(booking.waiverStatus || "not_sent").replaceAll("_", " "))}</strong>
          <p>${escapeHtml(waiverSummary(booking))}</p>
        </article>
      </section>
      <section class="confirmation-next">
        <h2>Before you arrive</h2>
        <ul>
          <li>Arrive 15 minutes early so staff can check you in and help you suit up.</li>
          <li>Wear clothes and shoes that can handle a little paint energy.</li>
          <li>Canvas and pour pieces may need drying time unless quick dry is selected.</li>
        </ul>
      </section>
      <section class="confirmation-next">
        <h2>Notification log</h2>
        <p>Provider connection comes next. For now, these confirmation events are recorded on the booking.</p>
        <ul class="notification-log">${notificationRows || "<li>No notifications logged yet.</li>"}</ul>
      </section>
    `;
  } catch (error) {
    target.innerHTML = `
      <p class="eyebrow">Could not load confirmation</p>
      <h1>${error.message}</h1>
      <a class="button-link" href="${RESOVA_AVAILABILITY_URL}">Back to booking</a>
    `;
  }
}

async function initAdmin() {
  initAdminTabs();
  hydrateAdminContentFields();
  hydrateScheduleForms();
  hydrateDiscountForm();
  hydrateChoiceGameAdmin();
  await loadAdmin();
  renderScheduleAdmin();
  renderAdminMedia();

  el("refreshAdmin").addEventListener("click", loadAdmin);
  el("customerSearch").addEventListener("input", renderAdminCustomers);
  el("saveContent").addEventListener("click", saveContent);
  el("addFaqItem")?.addEventListener("click", addFaqAdminItem);
  el("mediaUploadForm").addEventListener("submit", uploadAdminMedia);
  el("saveScheduleSettings").addEventListener("click", saveScheduleSettings);
  el("discountForm").addEventListener("submit", addDiscount);
  el("giftCardForm").addEventListener("submit", addGiftCard);
  el("giftCardImportForm").addEventListener("submit", importGiftCards);
  el("gameSeasonalForm").addEventListener("submit", addSeasonalChoiceItem);
  el("gameRewardForm").addEventListener("submit", addChoiceReward);
  el("availabilityRuleForm").addEventListener("submit", addAvailabilityRule);
  el("blackoutForm").addEventListener("submit", addBlackout);
  el("saveExperienceAdmin")?.addEventListener("click", saveExperienceAdmin);
  el("saveAddOnAdmin")?.addEventListener("click", saveAddOnAdmin);
  el("addOnAdminForm")?.addEventListener("submit", addAdminAddOn);
  el("popupAdminForm")?.addEventListener("submit", addPopupAdmin);
  el("savePopupAdmin")?.addEventListener("click", savePopupAdmin);
  el("staffAdminForm")?.addEventListener("submit", addStaffAdmin);
}

async function initEmployee() {
  setDefaultEmployeeDate();
  hydrateEmployeeBookingForm();
  await loadEmployeeAppointmentAvailability();
  await loadEmployeeDay();
  el("employeeDate").addEventListener("change", async () => {
    if (el("employeeSearch")) el("employeeSearch").value = "";
    await loadEmployeeDay();
  });
  el("employeeSearch").addEventListener("input", renderEmployeeSearchResults);
  el("employeeAppointmentDate").addEventListener("change", loadEmployeeAppointmentAvailability);
  el("employeeExperienceInput").addEventListener("change", async () => {
    clearEmployeeDiscount();
    clearEmployeeGiftCard();
    syncEmployeeGuestBounds();
    renderEmployeeAddOns();
    await loadEmployeeAppointmentAvailability();
  });
  el("employeeGuestInput").addEventListener("input", () => {
    clearEmployeeDiscount();
    clearEmployeeGiftCard();
    syncEmployeeGuestBounds();
    updateEmployeePaymentSummary();
  });
  el("employeePaymentInput").addEventListener("change", updateEmployeePaymentSummary);
  el("openEmployeeBooking").addEventListener("click", openEmployeeBookingDialog);
  el("closeEmployeeBooking").addEventListener("click", closeEmployeeBookingDialog);
  el("employeeBookingDialog").addEventListener("click", event => {
    if (event.target === el("employeeBookingDialog")) closeEmployeeBookingDialog();
  });
  el("employeeApplyDiscountButton").addEventListener("click", applyEmployeeDiscountCode);
  el("employeeApplyGiftCardButton").addEventListener("click", applyEmployeeGiftCardCode);
  el("employeeDiscountCodeInput").addEventListener("input", () => {
    if (state.employeeDiscount) clearEmployeeDiscount();
  });
  el("employeeGiftCardCodeInput").addEventListener("input", () => {
    if (state.employeeGiftCard) clearEmployeeGiftCard();
  });
  el("employeeBookingForm").addEventListener("submit", submitEmployeeAppointment);
  el("refreshEmployee").addEventListener("click", loadEmployeeDay);
}

async function init() {
  const page = document.body.dataset.page;
  if (page === "landing") syncLandingHeaderDimensions();
  if (page === "booking" && PUBLIC_BOOKING_PROVIDER === "resova") {
    const requestedExperience = new URLSearchParams(window.location.search).get("experience");
    window.location.replace(bookingUrlForExperience(requestedExperience));
    return;
  }

  if (page === "login") {
    await initAuth();
    return;
  }

  state.config = await api("/api/config");
  state.selectedExperienceId = state.config.experiences[0].id;
  renderSharedBrand();
  renderSitePopup();
  initLogout();

  if (page === "occasion") {
    const params = new URLSearchParams(window.location.search);
    const requestedExperience = params.get("experience");
    if (requestedExperience && state.config.experiences.some(experience => experience.id === requestedExperience)) {
      state.selectedExperienceId = requestedExperience;
    }
    renderOccasionPage();
  }
  if (page === "landing") await initLanding();
  if (page === "booking") await initBooking();
  if (page === "gift-card") await initGiftCardPage();
  if (page === "confirmation") await initConfirmation();
  if (page === "admin") await initAdmin();
  if (page === "employee") await initEmployee();
}

init().catch(error => {
  document.body.innerHTML = `<main class="section"><h1>Could not load booking app</h1><p>${error.message}</p></main>`;
});
