require("dotenv/config");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { readStore, writeStore, USE_DATABASE } = require("./lib/storeRepository");
const promotions = require("./lib/promotions");
const promotionRate = { epoch: 0, count: 0 };
const { sendEmail, staffNotificationEmail } = require("./lib/notifications");
const {
  authenticate,
  canBootstrap,
  createSession,
  createStaffUser,
  destroySession,
  getSessionUser,
  hasRole,
  listStaffUsers,
  publicStaffUser,
  staffCount,
  updateStaffUser
} = require("./lib/auth");
const {
  createSquareCardPayment,
  createSquarePaymentLink,
  isSquareConfigured,
  isSquareEmbeddedConfigured
} = require("./lib/squarePayments");

const PORT = Number(process.env.PORT || 4280);
const PUBLIC_BOOKING_PROVIDER = process.env.PUBLIC_BOOKING_PROVIDER || "resova";
const RESOVA_AVAILABILITY_URL = "https://spinartnationraleigh.resova.us/items/availability";
const RESOVA_EXPERIENCE_URLS = Object.freeze({
  splatter: "https://spinartnationraleigh.resova.us/items/view/4",
  spin: "https://spinartnationraleigh.resova.us/items/view/2",
  "pour-art": "https://spinartnationraleigh.resova.us/items/view/3",
  tumblers: "https://spinartnationraleigh.resova.us/items/view/14"
});

function bookingUrlForExperience(experienceId) {
  return RESOVA_EXPERIENCE_URLS[String(experienceId || "")] || RESOVA_AVAILABILITY_URL;
}
const PUBLIC_DIR = path.join(__dirname, "public");
const HOLD_MINUTES = 12;
const DRIP_API_BASE = "https://api.getdrip.com/v2";
const DRIP_API_TOKEN = process.env.DRIP_API_TOKEN || "";
const DRIP_ACCOUNT_ID = process.env.DRIP_ACCOUNT_ID || "";
const DRIP_USER_AGENT = process.env.DRIP_USER_AGENT || "Spin Art Raleigh Booking (local)";
const DRIP_BOOKING_TAG = process.env.DRIP_BOOKING_TAG || "Spin Art Booking";
const DRIP_SYNC_ENABLED = Boolean(DRIP_API_TOKEN && DRIP_ACCOUNT_ID);
const PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER || "mock";
const SQUARE_APP_ID = process.env.SQUARE_APP_ID || "";
const SQUARE_LOCATION_ID = process.env.SQUARE_LOCATION_ID || "";
const SQUARE_ACCESS_TOKEN = process.env.SQUARE_ACCESS_TOKEN || "";
const SQUARE_ENVIRONMENT = process.env.SQUARE_ENVIRONMENT || "sandbox";
const SQUARE_WEBHOOK_SIGNATURE_KEY = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY || "";
const DEFAULT_TAX_RATE_BPS = 725;
const APPOINTMENT_MINUTES = 60;
const configuredReminderIntervalMs = Number(process.env.REMINDER_INTERVAL_MS);
const REMINDER_INTERVAL_MS = Number.isFinite(configuredReminderIntervalMs) && configuredReminderIntervalMs > 0
  ? configuredReminderIntervalMs
  : 15 * 60 * 1000;
const REMINDER_AUTOMATION_DISABLED = process.env.DISABLE_REMINDER_AUTOMATION === "true";
const HOUR_MS = 60 * 60 * 1000;
const BOOKING_REMINDERS = [
  {
    type: "booking_reminder_24h",
    label: "24-hour reminder",
    maxMs: 24 * HOUR_MS,
    minMs: 2 * HOUR_MS,
    subject: "Reminder: your Spin Art Raleigh booking is coming up",
    heading: "Your booking is coming up"
  },
  {
    type: "booking_reminder_2h",
    label: "2-hour reminder",
    maxMs: 2 * HOUR_MS,
    minMs: 0,
    subject: "Reminder: your Spin Art Raleigh booking starts soon",
    heading: "Your booking starts soon"
  }
];

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4"
};

const ADMIN_API_PATHS = [
  "/api/admin",
  "/api/admin/media",
  "/api/admin/staff",
  "/api/admin/gift-cards",
  "/api/admin/gift-cards/import",
  "/api/config"
];

const EMPLOYEE_API_PATHS = [
  "/api/employee/day",
  "/api/employee/bookings"
];

const uploadTypes = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov"
};

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sendRedirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function pathMatches(pathname, protectedPath) {
  return pathname === protectedPath || pathname.startsWith(`${protectedPath}/`);
}

function protectedApiRoles(req, url) {
  if (url.pathname.startsWith("/api/auth")) return null;
  if (ADMIN_API_PATHS.some(pathname => pathMatches(url.pathname, pathname))) {
    if (req.method === "GET" && url.pathname === "/api/config") return null;
    return ["owner", "admin"];
  }
  if (EMPLOYEE_API_PATHS.some(pathname => pathMatches(url.pathname, pathname))) return ["owner", "admin", "employee"];
  if (url.pathname.startsWith("/api/bookings/") && req.method === "PATCH") return ["owner", "admin", "employee"];
  return null;
}

function redirectTargetForRole(role) {
  const normalized = String(role || "").toLowerCase();
  if (["owner", "admin"].includes(normalized)) return "/admin.html";
  return "/employee.html";
}

function splitName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts[parts.length - 1]
  };
}

function compactObject(value) {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== "")
  );
}

async function dripRequest(pathname, body, expectedStatuses = [200, 201, 204]) {
  if (!DRIP_SYNC_ENABLED) {
    return { skipped: true, reason: "Drip credentials are not configured." };
  }

  const response = await fetch(`${DRIP_API_BASE}/${encodeURIComponent(DRIP_ACCOUNT_ID)}${pathname}`, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${Buffer.from(`${DRIP_API_TOKEN}:`).toString("base64")}`,
      "Content-Type": "application/json",
      "User-Agent": DRIP_USER_AGENT
    },
    body: JSON.stringify(body)
  });

  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};
  if (!expectedStatuses.includes(response.status)) {
    const message = payload.message || payload.error || `Drip request failed with status ${response.status}.`;
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

function buildDripSubscriber(customer, context = {}) {
  const { firstName, lastName } = splitName(customer.name);
  return compactObject({
    email: String(customer.email || "").trim().toLowerCase(),
    first_name: firstName,
    last_name: lastName,
    phone: String(customer.phone || "").trim(),
    tags: [DRIP_BOOKING_TAG],
    custom_fields: compactObject({
      source: context.source || "booking_app",
      booking_id: context.bookingId,
      experience: context.experienceName,
      booking_status: context.status,
      starts_at: context.startsAt,
      guest_count: context.guestCount,
      total_cents: context.totalCents,
      occasion: context.occasion,
      project: context.projectName,
      notes: context.notes
    })
  });
}

async function syncCustomerToDrip(customer, context = {}) {
  const email = String(customer.email || "").trim();
  if (!email) throw new Error("Customer email is required for Drip sync.");

  const subscriber = buildDripSubscriber(customer, context);
  const result = await dripRequest("/subscribers", { subscribers: [subscriber] });
  if (result.skipped) return result;

  const eventProperties = compactObject({
    booking_id: context.bookingId,
    experience: context.experienceName,
    status: context.status,
    starts_at: context.startsAt,
    guest_count: context.guestCount,
    total_cents: context.totalCents,
    value: context.totalCents,
    occasion: context.occasion,
    project: context.projectName,
    source: context.source || "booking_app"
  });

  await dripRequest("/events", {
    events: [{
      email: subscriber.email,
      action: context.eventAction || "Created a booking",
      properties: eventProperties,
      occurred_at: context.occurredAt || new Date().toISOString()
    }]
  }, [204]);

  return { synced: true };
}

function parseBody(req, maxBytes = 30_000_000) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function slugify(value) {
  return String(value || "media")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "media";
}

function saveUploadedMedia(store, payload) {
  const title = String(payload.title || "Uploaded media").trim();
  const placement = String(payload.placement || "gallery").trim();
  const dataUrl = String(payload.dataUrl || "");
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) throw new Error("Upload a valid media file.");

  const mimeType = match[1].toLowerCase();
  const extension = uploadTypes[mimeType];
  if (!extension) throw new Error("Supported uploads: JPG, PNG, WebP, GIF, MP4, and MOV.");

  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length) throw new Error("Upload file is empty.");
  if (bytes.length > 18_000_000) throw new Error("Upload media must be 18 MB or smaller.");

  const uploadsDir = path.join(PUBLIC_DIR, "assets", "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true });
  const filename = `${Date.now()}-${slugify(title)}${extension}`;
  const filePath = path.join(uploadsDir, filename);
  fs.writeFileSync(filePath, bytes);

  const type = mimeType.startsWith("video/") ? "video" : "image";
  const media = {
    id: `upload-${Date.now()}`,
    type,
    title,
    url: `/assets/uploads/${filename}`,
    source: "admin-upload",
    uploadedAt: new Date().toISOString()
  };

  store.site = store.site || {};
  store.site.hero = store.site.hero || {};
  store.site.media = Array.isArray(store.site.media) ? store.site.media : [];

  if (placement === "hero-image") {
    if (type !== "image") throw new Error("Hero image must be an image file.");
    store.site.hero.imageUrl = media.url;
  } else if (placement === "hero-video") {
    if (type !== "video") throw new Error("Hero video must be a video file.");
    store.site.hero.videoUrl = media.url;
  } else if (placement === "logo") {
    if (type !== "image") throw new Error("Logo must be an image file.");
    store.site.hero.logoUrl = media.url;
  } else {
    store.site.media.unshift(media);
  }

  return media;
}

function publicStore(store) {
  const schedule = store.schedule || { availabilityRules: [], blackouts: [] };
  return {
    business: store.business,
    settings: {
      currency: store.settings?.currency || "USD",
      taxRateBps: Number(store.settings?.taxRateBps || DEFAULT_TAX_RATE_BPS),
      taxLabel: store.settings?.taxLabel || "Wake County sales tax",
      paymentProvider: PAYMENT_PROVIDER,
      square: {
        appId: SQUARE_APP_ID,
        locationId: SQUARE_LOCATION_ID,
        isConfigured: isSquareConfigured(),
        isEmbeddedConfigured: isSquareEmbeddedConfigured(),
        environment: SQUARE_ENVIRONMENT
      }
    },
    site: store.site,
    resources: store.resources,
    schedule: {
      minNoticeMinutes: Number(schedule.minNoticeMinutes ?? 60),
      availabilityRules: schedule.availabilityRules || [],
      blackouts: schedule.blackouts || []
    },
    experiences: store.experiences
      .filter(experience => experience.isPublic !== false)
      .map(experience => ({
        ...experience,
        durationMinutes: APPOINTMENT_MINUTES,
        bufferMinutes: 0
      }))
      .sort((a, b) => a.displayOrder - b.displayOrder),
    addOns: store.addOns,
    policies: store.policies
  };
}

function startOfDay(dateString) {
  const date = new Date(`${dateString}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function toDateTime(dateString, timeString) {
  return new Date(`${dateString}T${timeString}:00`);
}

function minutesFromTime(timeString) {
  const [hours, minutes] = String(timeString || "00:00").split(":").map(Number);
  return hours * 60 + minutes;
}

function timeFromMinutes(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60_000);
}

function bookingEndsAt(startsAt) {
  return addMinutes(startsAt, APPOINTMENT_MINUTES);
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function activeHolds(store) {
  const now = Date.now();
  return store.holds.filter(hold => new Date(hold.expiresAt).getTime() > now);
}

async function cleanupHolds(store) {
  const active = activeHolds(store);
  if (active.length !== store.holds.length) {
    store.holds = active;
    await writeStore(store);
  }
}

function bookedCapacityForSlot(store, experience, startsAt, endsAt, ignoreHoldId = null) {
  const resource = getResource(store, experience.resourceId);
  const activeStatuses = new Set(["pending_payment", "paid", "confirmed", "checked_in", "in_progress", "drying", "ready_for_pickup"]);
  const relevantBookings = store.bookings.filter(booking => (
    booking.resourceId === experience.resourceId &&
    activeStatuses.has(booking.status) &&
    rangesOverlap(new Date(booking.startsAt), new Date(booking.endsAt), startsAt, endsAt)
  ));

  const relevantHolds = activeHolds(store).filter(hold => (
    hold.id !== ignoreHoldId &&
    hold.resourceId === experience.resourceId &&
    rangesOverlap(new Date(hold.startsAt), new Date(hold.endsAt), startsAt, endsAt)
  ));

  if (resource?.capacityMode === "bookings") {
    return [...relevantBookings, ...relevantHolds].reduce((sum, item) => (
      sum + capacityUnitsForBooking(resource, item.guestCount, item.experienceId)
    ), 0);
  }

  if (resource?.isExclusive && (relevantBookings.length || relevantHolds.length)) {
    return resource.capacity;
  }

  return [...relevantBookings, ...relevantHolds].reduce((sum, item) => {
    const bookedExperience = getExperience(store, item.experienceId);
    return sum + capacityConsumedByBooking(resource, bookedExperience, item.guestCount);
  }, 0);
}

function bookedCapacityForResource(store, resource, startsAt, endsAt) {
  const activeStatuses = new Set(["pending_payment", "paid", "confirmed", "checked_in", "in_progress", "drying", "ready_for_pickup"]);
  const relevantBookings = store.bookings.filter(booking => (
    booking.resourceId === resource.id &&
    activeStatuses.has(booking.status) &&
    rangesOverlap(new Date(booking.startsAt), new Date(booking.endsAt), startsAt, endsAt)
  ));

  if (resource.capacityMode === "bookings") {
    return relevantBookings.reduce((sum, booking) => (
      sum + capacityUnitsForBooking(resource, booking.guestCount, booking.experienceId)
    ), 0);
  }
  if (resource.isExclusive && relevantBookings.length) return resource.capacity;
  return relevantBookings.reduce((sum, booking) => {
    const experience = getExperience(store, booking.experienceId);
    return sum + capacityConsumedByBooking(resource, experience, booking.guestCount);
  }, 0);
}

function capacityUnitsForBooking(resource, guestCount) {
  const unitGuestCapacity = Number(resource?.unitGuestCapacity || 0);
  if (unitGuestCapacity > 0) {
    return Math.max(1, Math.ceil(Number(guestCount || 0) / unitGuestCapacity));
  }
  return 1;
}

function capacityConsumedByBooking(resource, experience, guestCount) {
  const guests = Number(guestCount || 0);
  if (experience?.privateThresholdGuests && guests >= Number(experience.privateThresholdGuests)) {
    return Number(resource.capacity || guests);
  }
  if (resource?.capacityMode === "bookings") return capacityUnitsForBooking(resource, guests, experience?.id);
  return guests;
}

function requiredCapacityForBooking(resource, experience, guestCount) {
  return capacityConsumedByBooking(resource, experience, guestCount);
}

function billableGuestCount(resource, experience, guestCount) {
  const guests = Number(guestCount || 0);
  if (experience?.minimumBillableGuestsPerResourceUnit && resource?.unitGuestCapacity) {
    return Math.max(
      guests,
      capacityUnitsForBooking(resource, guests, experience.id) * Number(experience.minimumBillableGuestsPerResourceUnit)
    );
  }
  return guests;
}

function getResource(store, resourceId) {
  return store.resources.find(resource => resource.id === resourceId);
}

function getExperience(store, experienceId) {
  return store.experiences.find(experience => experience.id === experienceId);
}

function buildSlots(store, experienceId, dateString, options = {}) {
  const experience = getExperience(store, experienceId);
  const day = startOfDay(dateString);
  if (!experience || !day) return [];

  const resource = getResource(store, experience.resourceId);
  if (!resource) return [];
  const dayIndex = day.getDay();
  const schedule = store.schedule || { availabilityRules: [], blackouts: [] };
  const globalMinNotice = Number(schedule.minNoticeMinutes ?? 60);
  const rules = (schedule.availabilityRules || []).filter(rule => (
    rule.isActive !== false &&
    rule.resourceId === experience.resourceId &&
    (rule.experienceIds || []).includes(experience.id) &&
    (rule.daysOfWeek || []).includes(dayIndex)
  ));

  const blackoutRanges = (schedule.blackouts || []).filter(blackout => (
    blackout.resourceId === experience.resourceId &&
    (!blackout.experienceIds || !blackout.experienceIds.length || blackout.experienceIds.includes(experience.id)) &&
    blackout.date === dateString
  )).map(blackout => ({
    startsAt: toDateTime(dateString, blackout.startTime || "00:00"),
    endsAt: toDateTime(dateString, blackout.endTime || "23:59")
  }));

  const slots = [];
  for (const rule of rules) {
    const interval = Number(rule.slotIntervalMinutes || 30);
    const minNotice = globalMinNotice;
    const startMinute = minutesFromTime(rule.startTime);
    const endMinute = minutesFromTime(rule.endTime);
    for (let minute = startMinute; minute + APPOINTMENT_MINUTES <= endMinute; minute += interval) {
      const time = timeFromMinutes(minute);
      const startsAt = toDateTime(dateString, time);
      const endsAt = bookingEndsAt(startsAt);
      if (!options.ignoreMinNotice && startsAt.getTime() - Date.now() < minNotice * 60_000) continue;
      const isBlackout = blackoutRanges.some(range => rangesOverlap(startsAt, endsAt, range.startsAt, range.endsAt));
      const booked = bookedCapacityForSlot(store, experience, startsAt, endsAt);
      const remaining = isBlackout ? 0 : Math.max(0, resource.capacity - booked);
      const isBookable = remaining >= requiredCapacityForBooking(resource, experience, experience.minGuests);
      slots.push({
        time,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        remaining,
        resourceId: resource.id,
        ruleId: rule.id,
        isAvailable: !isBlackout && isBookable
      });
    }
  }

  return Object.values(slots.reduce((unique, slot) => {
    const existing = unique[slot.time];
    if (!existing || slot.remaining > existing.remaining) unique[slot.time] = slot;
    return unique;
  }, {})).sort((a, b) => a.time.localeCompare(b.time));
}

function money(cents) {
  return Math.round(Number(cents || 0));
}

function formatMoney(cents) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(money(cents) / 100);
}

function normalizeDiscountCode(code) {
  return String(code || "").trim().toUpperCase().replace(/\s+/g, "");
}

function normalizeGiftCardCode(code) {
  return String(code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function publicDiscount(discount) {
  if (!discount) return null;
  return {
    id: discount.id,
    code: discount.code,
    name: discount.name,
    type: discount.type,
    valuePercent: discount.valuePercent || 0,
    valueCents: discount.valueCents || 0,
    discountCents: discount.discountCents || 0
  };
}

function discountAmountForSubtotal(discount, subtotalCents) {
  if (!discount) return 0;
  const subtotal = money(subtotalCents);
  if (discount.type === "percent") {
    return Math.min(subtotal, Math.round(subtotal * Number(discount.valuePercent || 0) / 100));
  }
  return Math.min(subtotal, money(discount.valueCents));
}

function validateDiscount(store, code, experience, subtotalCents) {
  const normalizedCode = normalizeDiscountCode(code);
  if (!normalizedCode) return { discount: null };

  const discount = store.discounts.find(item => normalizeDiscountCode(item.code) === normalizedCode);
  if (!discount || discount.isActive === false) return { error: "Discount code is not valid." };

  const now = Date.now();
  if (discount.startsAt && new Date(discount.startsAt).getTime() > now) {
    return { error: "Discount code is not active yet." };
  }
  if (discount.expiresAt && new Date(discount.expiresAt).getTime() < now) {
    return { error: "Discount code has expired." };
  }
  if (Array.isArray(discount.experienceIds) && discount.experienceIds.length && !discount.experienceIds.includes(experience.id)) {
    return { error: "Discount code is not available for this experience." };
  }
  if (Number(discount.minimumSubtotalCents || 0) > money(subtotalCents)) {
    return { error: `Discount requires at least ${formatMoney(discount.minimumSubtotalCents)} before tax.` };
  }
  if (discount.maxRedemptions && Number(discount.usedCount || 0) >= Number(discount.maxRedemptions)) {
    return { error: "Discount code has reached its usage limit." };
  }

  const discountCents = discountAmountForSubtotal(discount, subtotalCents);
  if (discountCents <= 0) return { error: "Discount code does not apply to this order." };
  return { discount: { ...discount, code: normalizedCode, discountCents } };
}

function publicGiftCard(card) {
  if (!card) return null;
  return {
    id: card.id,
    code: card.code,
    holderName: card.holderName || "",
    holderEmail: card.holderEmail || "",
    originalBalanceCents: money(card.originalBalanceCents),
    balanceCents: money(card.balanceCents),
    status: card.status || "active",
    expiresAt: card.expiresAt || "",
    note: card.note || "",
    createdAt: card.createdAt || "",
    transactions: Array.isArray(card.transactions) ? card.transactions : []
  };
}

function validateGiftCard(store, code, amountCents = 0) {
  const normalizedCode = normalizeGiftCardCode(code);
  if (!normalizedCode) return { giftCard: null, giftCardCents: 0 };

  const giftCard = store.giftCards.find(item => normalizeGiftCardCode(item.code) === normalizedCode);
  if (!giftCard || giftCard.status === "void") return { error: "Gift card is not valid." };
  if (giftCard.status === "inactive") return { error: "Gift card is not active yet." };
  if (giftCard.expiresAt && new Date(giftCard.expiresAt).getTime() < Date.now()) {
    return { error: "Gift card has expired." };
  }

  const balanceCents = money(giftCard.balanceCents);
  if (balanceCents <= 0) return { error: "Gift card has no remaining balance." };

  return {
    giftCard,
    giftCardCents: Math.min(balanceCents, Math.max(0, money(amountCents)))
  };
}

function recordGiftCardRedemption(store, booking, giftCard, amountCents, source = "booking") {
  const amount = Math.min(money(amountCents), money(giftCard.balanceCents));
  if (!giftCard || amount <= 0) return null;

  const now = new Date().toISOString();
  giftCard.balanceCents = Math.max(0, money(giftCard.balanceCents) - amount);
  giftCard.status = giftCard.balanceCents > 0 ? (giftCard.status || "active") : "redeemed";
  giftCard.transactions = Array.isArray(giftCard.transactions) ? giftCard.transactions : [];
  giftCard.transactions.push({
    id: crypto.randomUUID(),
    type: "redemption",
    amountCents: -amount,
    bookingId: booking.id,
    source,
    createdAt: now
  });

  const payment = {
    id: crypto.randomUUID(),
    bookingId: booking.id,
    provider: "gift_card",
    status: "paid",
    currency: store.settings?.currency || "USD",
    paymentMode: "gift_card",
    amountCents: amount,
    subtotalCents: amount,
    taxCents: 0,
    providerPaymentId: giftCard.code,
    checkoutUrl: null,
    squareLocationId: null,
    createdAt: now,
    updatedAt: now,
    paidAt: now
  };

  store.payments.push(payment);
  booking.paymentIds = Array.isArray(booking.paymentIds) ? booking.paymentIds : [];
  booking.paymentIds.push(payment.id);
  booking.giftCard = {
    id: giftCard.id,
    code: giftCard.code,
    amountCents: amount
  };
  booking.giftCardCents = amount;
  if (source !== "public_booking") {
    booking.balanceCents = Math.max(0, money(booking.balanceCents) - amount);
  }
  return payment;
}

function refundGiftCardForBooking(store, booking, reason = "payment_failed") {
  if (!booking?.giftCard?.id || !booking.giftCardCents) return;
  const giftCard = store.giftCards.find(item => item.id === booking.giftCard.id);
  if (!giftCard) return;
  const amount = money(booking.giftCardCents);
  const now = new Date().toISOString();
  giftCard.balanceCents = money(giftCard.balanceCents) + amount;
  giftCard.status = "active";
  giftCard.transactions = Array.isArray(giftCard.transactions) ? giftCard.transactions : [];
  giftCard.transactions.push({
    id: crypto.randomUUID(),
    type: "refund",
    amountCents: amount,
    bookingId: booking.id,
    source: reason,
    createdAt: now
  });
  booking.giftCardRefundedAt = now;
}

function generateGiftCardCode(store) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const code = `SAR${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    if (!store.giftCards.some(item => normalizeGiftCardCode(item.code) === code)) return code;
  }
  return `SAR${Date.now()}`;
}

function giftCardFromPayload(payload, source = "admin") {
  const now = new Date().toISOString();
  const code = normalizeGiftCardCode(payload.code || crypto.randomBytes(4).toString("hex"));
  const balanceCents = money(Number(payload.balanceCents ?? Math.round(Number(payload.balance || 0) * 100)));
  if (!code) throw new Error("Gift card code is required.");
  if (balanceCents <= 0) throw new Error("Gift card balance must be greater than $0.");

  return {
    id: crypto.randomUUID(),
    code,
    holderName: String(payload.holderName || "").trim(),
    holderEmail: String(payload.holderEmail || "").trim(),
    holderPhone: String(payload.holderPhone || "").trim(),
    originalBalanceCents: money(Number(payload.originalBalanceCents ?? balanceCents)),
    balanceCents,
    status: payload.status || "active",
    expiresAt: payload.expiresAt || "",
    note: String(payload.note || "").trim(),
    source,
    createdAt: now,
    updatedAt: now,
    transactions: [{
      id: crypto.randomUUID(),
      type: source === "migration" ? "migration" : "issue",
      amountCents: balanceCents,
      note: String(payload.note || "").trim(),
      createdAt: now
    }]
  };
}

function createPendingGiftCardFromPurchase(store, payload) {
  const amountCents = money(payload.amountCents ?? Math.round(Number(payload.amount || 0) * 100));
  if (amountCents < 1000) throw new Error("Gift card amount must be at least $10.");
  if (amountCents > 100000) throw new Error("Gift card amount cannot be greater than $1,000.");
  if (!payload.buyerName || !payload.buyerEmail) throw new Error("Purchaser name and email are required.");

  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    code: generateGiftCardCode(store),
    holderName: String(payload.recipientName || payload.buyerName || "").trim(),
    holderEmail: String(payload.recipientEmail || payload.buyerEmail || "").trim(),
    holderPhone: String(payload.recipientPhone || "").trim(),
    originalBalanceCents: amountCents,
    balanceCents: 0,
    status: "inactive",
    expiresAt: "",
    note: String(payload.message || "").trim(),
    source: "online_purchase",
    buyerName: String(payload.buyerName || "").trim(),
    buyerEmail: String(payload.buyerEmail || "").trim(),
    recipientName: String(payload.recipientName || payload.buyerName || "").trim(),
    recipientEmail: String(payload.recipientEmail || payload.buyerEmail || "").trim(),
    deliveryMethod: payload.deliveryMethod || "email",
    createdAt: now,
    updatedAt: now,
    transactions: [{
      id: crypto.randomUUID(),
      type: "purchase_pending",
      amountCents,
      source: "online_purchase",
      createdAt: now
    }]
  };
}

function parseGiftCardCsv(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const [code, balance, holderName = "", holderEmail = "", holderPhone = "", note = ""] = line.split(",").map(item => item.trim());
      return { code, balance: Number(balance || 0), holderName, holderEmail, holderPhone, note };
    });
}

function calculateTotal(store, experience, guestCount, selectedAddOnIds = [], projectId = "", addOnItems = []) {
  const resource = getResource(store, experience.resourceId);
  const billableGuests = billableGuestCount(resource, experience, guestCount);
  const capacityUnits = capacityUnitsForBooking(resource, guestCount, experience.id);
  const addOnLineTotal = addOnItems.reduce((sum, item) => {
    const addOn = store.addOns.find(addOnItem => addOnItem.id === item.id);
    return sum + (addOn ? money(addOn.priceCents) * Math.max(0, Number(item.quantity || 0)) : 0);
  }, 0);
  const checkedAddOnTotal = selectedAddOnIds.reduce((sum, addOnId) => {
    const addOn = store.addOns.find(item => item.id === addOnId);
    return sum + (addOn ? money(addOn.priceCents) : 0);
  }, 0) * guestCount;
  const addOnTotal = addOnItems.length ? addOnLineTotal : checkedAddOnTotal;

  const project = (experience.projectOptions || []).find(item => item.id === projectId);
  const projectTotal = project ? money(project.priceCents) : 0;
  const projectMultiplier = project?.pricingScope === "per_station" ? capacityUnits : guestCount;
  const base = experience.pricingType === "per_guest"
    ? money(experience.basePriceCents) * billableGuests
    : money(experience.basePriceCents);

  return base + (projectTotal * projectMultiplier) + addOnTotal;
}

function calculateTax(store, subtotalCents) {
  const rate = Number(store.settings?.taxRateBps || DEFAULT_TAX_RATE_BPS);
  return Math.round(money(subtotalCents) * rate / 10_000);
}

function pricingBreakdown(store, experience, guestCount, selectedAddOnIds = [], projectId = "", paymentMode = "reservation_fee", addOnItems = [], discount = null, giftCard = null) {
  const subtotalCents = calculateTotal(store, experience, guestCount, selectedAddOnIds, projectId, addOnItems);
  const discountCents = discountAmountForSubtotal(discount, subtotalCents);
  const discountedSubtotalCents = Math.max(0, subtotalCents - discountCents);
  const taxCents = calculateTax(store, discountedSubtotalCents);
  const totalCents = discountedSubtotalCents + taxCents;
  const resource = getResource(store, experience.resourceId);
  const billableGuests = billableGuestCount(resource, experience, guestCount);
  const reservationFeeSubtotalCents = experience.pricingType === "per_guest"
    ? money(experience.depositCents) * billableGuests
    : money(experience.depositCents);
  const amountDueNowSubtotalCents = paymentMode === "pay_full"
    ? discountedSubtotalCents
    : Math.min(reservationFeeSubtotalCents, discountedSubtotalCents);
  const amountDueNowTaxCents = calculateTax(store, amountDueNowSubtotalCents);
  const amountDueNowCents = amountDueNowSubtotalCents + amountDueNowTaxCents;
  const giftCardCents = giftCard ? Math.min(money(giftCard.balanceCents), amountDueNowCents) : 0;
  const paymentDueCents = Math.max(0, amountDueNowCents - giftCardCents);

  return {
    subtotalCents,
    discountCents,
    discountedSubtotalCents,
    taxCents,
    totalCents,
    reservationFeeSubtotalCents,
    amountDueNowSubtotalCents,
    amountDueNowTaxCents,
    amountDueNowCents,
    giftCardCents,
    paymentDueCents,
    balanceCents: Math.max(0, totalCents - amountDueNowCents)
  };
}

function publicPayment(payment) {
  if (!payment) return null;
  return {
    id: payment.id,
    bookingId: payment.bookingId,
    provider: payment.provider,
    status: payment.status,
    amountCents: payment.amountCents,
    subtotalCents: payment.subtotalCents,
    taxCents: payment.taxCents,
    currency: payment.currency,
    checkoutUrl: payment.checkoutUrl || null,
    checkoutMode: payment.checkoutMode || null,
    purpose: payment.purpose || "",
    giftCardId: payment.giftCardId || "",
    createdAt: payment.createdAt,
    paidAt: payment.paidAt || null
  };
}

function publicBookingConfirmation(store, booking) {
  if (!booking) return null;
  const experience = getExperience(store, booking.experienceId);
  const resource = getResource(store, booking.resourceId);
  return {
    id: booking.id,
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    experienceName: booking.experienceName || experience?.name || "Spin Art experience",
    resourceName: resource?.calendarLabel || resource?.name || "",
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    guestCount: booking.guestCount,
    projectName: booking.projectName || "",
    occasion: booking.occasion || "",
    customer: {
      name: booking.customer?.name || "",
      email: booking.customer?.email || "",
      phone: booking.customer?.phone || ""
    },
    subtotalCents: booking.subtotalCents,
    discountCents: booking.discountCents,
    taxCents: booking.taxCents,
    totalCents: booking.totalCents,
    amountDueNowCents: booking.amountDueNowCents,
    balanceCents: booking.balanceCents,
    waiverStatus: booking.waiverStatus,
    participants: Array.isArray(booking.participants) ? booking.participants.map(participant => ({
      name: participant.name || "",
      isMinor: Boolean(participant.isMinor),
      guardianName: participant.guardianName || "",
      waiverSigned: Boolean(participant.waiverSigned)
    })) : [],
    waivers: Array.isArray(booking.waivers) ? booking.waivers.map(waiver => ({
      id: waiver.id,
      type: waiver.type || waiver.version || "waiver",
      signerName: waiver.signerName || "",
      participantNames: Array.isArray(waiver.participantNames)
        ? waiver.participantNames
        : Array.isArray(waiver.participants)
          ? waiver.participants.map(participant => participant.name).filter(Boolean)
          : [],
      photoReleaseAccepted: Boolean(waiver.photoReleaseAccepted || waiver.photoRelease),
      riskAccepted: Boolean(waiver.riskAccepted || waiver.acceptedTerms || waiver.accepted),
      signedAt: waiver.signedAt || waiver.acceptedAt || "",
      acceptedAt: waiver.acceptedAt || waiver.signedAt || "",
      version: waiver.version || "v1"
    })) : [],
    notifications: Array.isArray(booking.notificationLog) ? booking.notificationLog : []
  };
}

function dateForIcs(iso) {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escapeIcs(value) {
  return String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function buildBookingIcs(store, booking) {
  const confirmation = publicBookingConfirmation(store, booking);
  const business = store.business || {};
  const title = `${confirmation.experienceName} at ${business.name || "Spin Art Raleigh"}`;
  const description = [
    `${confirmation.guestCount} guest${confirmation.guestCount === 1 ? "" : "s"}`,
    confirmation.projectName ? `Project: ${confirmation.projectName}` : "",
    confirmation.balanceCents ? `Balance due in store: $${(confirmation.balanceCents / 100).toFixed(2)}` : "",
    "Please arrive 15 minutes early."
  ].filter(Boolean).join("\\n");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Spin Art Raleigh//Booking//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${booking.id}@spinart-raleigh`,
    `DTSTAMP:${dateForIcs(new Date().toISOString())}`,
    `DTSTART:${dateForIcs(booking.startsAt)}`,
    `DTEND:${dateForIcs(booking.endsAt)}`,
    `SUMMARY:${escapeIcs(title)}`,
    `DESCRIPTION:${escapeIcs(description)}`,
    `LOCATION:${escapeIcs(business.address || "Spin Art Raleigh")}`,
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n");
}

function notificationExists(booking, type, audience) {
  return (booking.notificationLog || []).some(item => item.type === type && item.audience === audience);
}

async function queueNotification(store, booking, { type, audience, subject, to, body, html }) {
  booking.notificationLog = Array.isArray(booking.notificationLog) ? booking.notificationLog : [];
  if (notificationExists(booking, type, audience)) return null;
  const entry = {
    id: crypto.randomUUID(),
    type,
    audience,
    channel: "email",
    status: "pending",
    to,
    subject,
    body,
    createdAt: new Date().toISOString()
  };
  booking.notificationLog.push(entry);

  try {
    const result = await sendEmail({ to, subject, text: body, html, idempotencyKey: entry.id });
    entry.status = result.sent ? "sent" : "skipped";
    entry.provider = result.provider || "resend";
    entry.providerMessageId = result.providerMessageId || null;
    entry.reason = result.reason || "";
    entry.sentAt = result.sent ? new Date().toISOString() : null;
  } catch (error) {
    entry.status = "failed";
    entry.provider = "resend";
    entry.error = error.message;
  }

  console.log(`[notification:${audience}:${entry.status}] ${subject} -> ${to || "not configured"}`);
  return entry;
}

function absoluteUrl(pathname) {
  const base = process.env.PUBLIC_APP_URL || process.env.SQUARE_REDIRECT_BASE_URL || "http://localhost:4280";
  if (/^https?:\/\//i.test(String(pathname || ""))) return pathname;
  return `${base.replace(/\/$/, "")}${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
}

function emailEscape(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#039;");
}

function emailMoney(cents) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number(cents || 0) % 100 === 0 ? 0 : 2,
    maximumFractionDigits: Number(cents || 0) % 100 === 0 ? 0 : 2
  }).format((Number(cents) || 0) / 100);
}

function emailDateTime(iso) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short"
  }).format(new Date(iso));
}

function emailTime(iso) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(iso));
}

function bookingWaiverEmailLine(booking) {
  const waivers = Array.isArray(booking.waivers) ? booking.waivers : [];
  if (waivers.length) return `${waivers.length} waiver record${waivers.length === 1 ? "" : "s"} attached`;
  return String(booking.waiverStatus || "not_sent").replaceAll("_", " ");
}

function emailDetailRows(rows = []) {
  return rows.filter(row => row && row.value !== undefined && row.value !== null && row.value !== "").map(row => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e8edf5;color:#667085;font-size:13px;font-weight:800;text-transform:uppercase;vertical-align:top;width:38%;">${emailEscape(row.label)}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #e8edf5;color:#1d2433;font-size:15px;font-weight:800;vertical-align:top;">${row.html ? row.value : emailEscape(row.value)}</td>
    </tr>
  `).join("");
}

function brandedEmailHtml({ business = {}, preheader = "", eyebrow = "Spin Art Raleigh", heading, intro, rows = [], sections = [], ctaUrl, ctaText = "View booking", secondaryCtaUrl, secondaryCtaText }) {
  const logoUrl = absoluteUrl(business.logoUrl || "/assets/spin-art-logo.png");
  return `<!doctype html>
  <html>
    <body style="margin:0;padding:0;background:#071525;font-family:Arial,Helvetica,sans-serif;color:#1d2433;">
      <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${emailEscape(preheader || intro || heading)}</div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#071525;padding:28px 12px;">
        <tr>
          <td align="center">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:680px;background:#ffffff;border-radius:14px;overflow:hidden;">
              <tr>
                <td style="background:#111b2d;padding:18px 22px;">
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                    <tr>
                      <td style="vertical-align:middle;">
                        <img src="${emailEscape(logoUrl)}" alt="Spin Art Raleigh" width="58" height="58" style="display:block;border-radius:10px;background:#fff;">
                      </td>
                      <td style="vertical-align:middle;padding-left:14px;color:#fff;">
                        <div style="font-size:18px;font-weight:900;">${emailEscape(business.name || "Spin Art Raleigh")}</div>
                        <div style="font-size:12px;font-weight:800;color:#8fe8ea;text-transform:uppercase;letter-spacing:0.04em;">${emailEscape(eyebrow)}</div>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
              <tr>
                <td style="padding:28px 24px 8px;">
                  <h1 style="margin:0 0 12px;font-size:34px;line-height:1.05;color:#1d2433;font-weight:950;">${emailEscape(heading)}</h1>
                  <p style="margin:0 0 18px;font-size:16px;line-height:1.55;color:#344158;">${emailEscape(intro)}</p>
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e8edf5;border-radius:10px;overflow:hidden;background:#fbfcfe;">
                    ${emailDetailRows(rows)}
                  </table>
                  ${sections.map(section => `
                    <div style="margin-top:18px;padding:16px;border-radius:10px;background:${section.tone === "warm" ? "#fff4ee" : "#eefcfc"};border:1px solid ${section.tone === "warm" ? "#ffd4c2" : "#b8eef0"};">
                      <div style="margin-bottom:6px;color:${section.tone === "warm" ? "#c13d0c" : "#0b6c75"};font-size:13px;font-weight:900;text-transform:uppercase;">${emailEscape(section.title)}</div>
                      <div style="color:#344158;font-size:15px;line-height:1.5;">${section.html || emailEscape(section.body || "")}</div>
                    </div>
                  `).join("")}
                  ${ctaUrl ? `
                    <p style="margin:22px 0 4px;">
                      <a href="${emailEscape(ctaUrl)}" style="display:inline-block;background:#ff4f12;color:#fff;text-decoration:none;font-weight:900;border-radius:8px;padding:13px 18px;">${emailEscape(ctaText)}</a>
                      ${secondaryCtaUrl ? `<a href="${emailEscape(secondaryCtaUrl)}" style="display:inline-block;margin-left:8px;color:#0b6c75;text-decoration:none;font-weight:900;">${emailEscape(secondaryCtaText || "Open link")}</a>` : ""}
                    </p>
                  ` : ""}
                </td>
              </tr>
              <tr>
                <td style="padding:18px 24px 24px;color:#667085;font-size:13px;line-height:1.45;">
                  <strong style="color:#1d2433;">${emailEscape(business.name || "Spin Art Raleigh")}</strong><br>
                  ${emailEscape(business.address || "8204 Tryon Woods Dr #116, Cary, NC")}<br>
                  ${business.phone ? `${emailEscape(business.phone)}<br>` : ""}
                  ${business.email ? emailEscape(business.email) : ""}
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
  </html>`;
}

function bookingEmailText({ heading, intro, rows = [], sections = [], ctaUrl }) {
  return [
    heading,
    "",
    intro,
    "",
    ...rows.filter(row => row?.value).map(row => `${row.label}: ${String(row.value).replace(/<[^>]+>/g, "")}`),
    "",
    ...sections.map(section => `${section.title}: ${String(section.body || section.html || "").replace(/<[^>]+>/g, "")}`),
    ctaUrl ? `View booking: ${ctaUrl}` : ""
  ].filter(Boolean).join("\n");
}

function bookingEmailHtml({ heading, intro, lines = [], ctaUrl, ctaText = "View booking" }) {
  return `
    <div style="font-family:Arial,sans-serif;color:#162033;line-height:1.5;max-width:640px;margin:0 auto;padding:24px;">
      <h1 style="font-size:32px;line-height:1.05;margin:0 0 12px;color:#162033;">${emailEscape(heading)}</h1>
      <p style="font-size:16px;margin:0 0 18px;">${emailEscape(intro)}</p>
      <div style="border:1px solid #e6eaf0;border-radius:8px;padding:16px;margin:18px 0;background:#fbfcfe;">
        ${lines.map(line => `<p style="margin:0 0 8px;">${line}</p>`).join("")}
      </div>
      ${ctaUrl ? `<p><a href="${emailEscape(ctaUrl)}" style="display:inline-block;background:#ff4f12;color:#fff;text-decoration:none;font-weight:700;border-radius:8px;padding:12px 16px;">${emailEscape(ctaText)}</a></p>` : ""}
      <p style="font-size:13px;color:#667085;margin-top:24px;">Spin Art Raleigh</p>
    </div>
  `;
}

async function queueBookingConfirmedNotifications(store, booking) {
  const business = store.business || {};
  const emailBusiness = {
    ...business,
    email: business.email && !String(business.email).endsWith(".example") ? business.email : "info@spincary.com",
    address: business.address && business.address !== "Raleigh, NC" ? business.address : "8204 Tryon Woods Dr #116, Cary, NC",
    logoUrl: store.site?.hero?.logoUrl || "/assets/spin-art-logo.png"
  };
  const confirmationUrl = absoluteUrl(`/confirmation.html?booking=${encodeURIComponent(booking.id)}`);
  const calendarUrl = absoluteUrl(`/api/bookings/${encodeURIComponent(booking.id)}/calendar.ics`);
  const adminUrl = absoluteUrl("/admin.html");
  const when = emailDateTime(booking.startsAt);
  const timeRange = `${emailTime(booking.startsAt)}-${emailTime(booking.endsAt)}`;
  const balanceLine = Number(booking.balanceCents || 0) > 0
    ? `${emailMoney(booking.balanceCents)} remaining balance due in store.`
    : "Your reservation is paid in full.";
  const arrivalLine = "Please arrive 15 minutes early so staff can check you in, review waivers, and help everyone suit up.";
  const cancellationLine = store.policies?.cancellation || "Reservation fees and experience purchases are non-refundable.";
  const customerRows = [
    { label: "Experience", value: booking.experienceName },
    { label: "When", value: `${when} (${timeRange})` },
    { label: "Guests", value: `${booking.guestCount} guest${booking.guestCount === 1 ? "" : "s"}` },
    booking.projectName ? { label: "Project", value: booking.projectName } : null,
    booking.occasion ? { label: "Occasion", value: booking.occasion } : null,
    { label: "Payment", value: balanceLine },
    { label: "Waiver", value: bookingWaiverEmailLine(booking) },
    { label: "Booking ID", value: booking.id }
  ].filter(Boolean);
  const customerSections = [
    {
      title: "Before you arrive",
      body: `${arrivalLine} Wear clothes and shoes that can handle a little paint.`
    },
    {
      title: "Policy",
      tone: "warm",
      body: cancellationLine
    }
  ];
  const customerIntro = `Hi ${booking.customer?.name || "there"}, your ${booking.experienceName} booking is confirmed for ${when}.`;

  await queueNotification(store, booking, {
    type: "booking_confirmed",
    audience: "customer",
    to: booking.customer?.email || "",
    subject: `Confirmed: ${booking.experienceName} at Spin Art Raleigh`,
    body: bookingEmailText({
      heading: "Your booking is confirmed",
      intro: customerIntro,
      rows: customerRows,
      sections: customerSections,
      ctaUrl: confirmationUrl
    }),
    html: brandedEmailHtml({
      business: emailBusiness,
      preheader: `${booking.experienceName} is confirmed for ${when}.`,
      eyebrow: "Booking confirmed",
      heading: "Your booking is confirmed",
      intro: customerIntro,
      rows: customerRows,
      sections: customerSections,
      ctaUrl: confirmationUrl,
      ctaText: "View confirmation",
      secondaryCtaUrl: calendarUrl,
      secondaryCtaText: "Add to calendar"
    })
  });

  const staffRows = [
    { label: "Guest", value: booking.customer?.name || "Guest" },
    booking.customer?.phone ? { label: "Phone", value: booking.customer.phone } : null,
    booking.customer?.email ? { label: "Email", value: booking.customer.email } : null,
    { label: "Experience", value: booking.experienceName },
    { label: "When", value: `${when} (${timeRange})` },
    { label: "Guests", value: `${booking.guestCount} guest${booking.guestCount === 1 ? "" : "s"}` },
    booking.projectName ? { label: "Project", value: booking.projectName } : null,
    booking.occasion ? { label: "Occasion", value: booking.occasion } : null,
    { label: "Payment", value: `${booking.paymentStatus || booking.status}; ${balanceLine}` },
    { label: "Waiver", value: bookingWaiverEmailLine(booking) },
    booking.notes ? { label: "Notes", value: booking.notes } : null,
    { label: "Booking ID", value: booking.id }
  ].filter(Boolean);
  const staffIntro = `${booking.customer?.name || "Guest"} booked ${booking.experienceName} for ${when}.`;

  await queueNotification(store, booking, {
    type: "booking_confirmed",
    audience: "staff",
    to: staffNotificationEmail(emailBusiness.email || ""),
    subject: `New booking: ${booking.experienceName} for ${when}`,
    body: bookingEmailText({
      heading: "New booking",
      intro: staffIntro,
      rows: staffRows,
      sections: [{
        title: "Staff checklist",
        body: "Confirm payment status, waiver coverage, project/media choice, and any remaining balance before the session starts."
      }],
      ctaUrl: adminUrl
    }),
    html: brandedEmailHtml({
      business: emailBusiness,
      preheader: `${booking.customer?.name || "Guest"} booked ${booking.experienceName}.`,
      eyebrow: "Staff alert",
      heading: "New booking",
      intro: staffIntro,
      rows: staffRows,
      sections: [{
        title: "Staff checklist",
        body: "Confirm payment status, waiver coverage, project/media choice, and any remaining balance before the session starts."
      }],
      ctaUrl: adminUrl,
      ctaText: "Open admin",
      secondaryCtaUrl: confirmationUrl,
      secondaryCtaText: "View confirmation"
    })
  });
}

function reminderEmailBusiness(store) {
  const business = store.business || {};
  return {
    ...business,
    email: business.email && !String(business.email).endsWith(".example") ? business.email : "info@spincary.com",
    address: business.address && business.address !== "Raleigh, NC" ? business.address : "8204 Tryon Woods Dr #116, Cary, NC",
    logoUrl: store.site?.hero?.logoUrl || "/assets/spin-art-logo.png"
  };
}

function bookingCanReceiveReminder(booking) {
  const status = String(booking.status || "").toLowerCase();
  const paymentStatus = String(booking.paymentStatus || "").toLowerCase();
  if (["cancelled", "canceled", "no_show", "completed", "failed", "draft"].includes(status)) return false;
  if (!booking.startsAt || !booking.customer?.email) return false;
  return ["paid", "confirmed", "checked_in"].includes(status) || paymentStatus === "paid";
}

function dueBookingReminders(booking, nowMs = Date.now()) {
  if (!bookingCanReceiveReminder(booking)) return [];
  const startsAtMs = new Date(booking.startsAt).getTime();
  if (!Number.isFinite(startsAtMs)) return [];
  const timeUntilMs = startsAtMs - nowMs;
  if (timeUntilMs <= 0) return [];
  return BOOKING_REMINDERS.filter(reminder => {
    if (notificationExists(booking, reminder.type, "customer")) return false;
    return timeUntilMs <= reminder.maxMs && timeUntilMs > reminder.minMs;
  });
}

async function queueBookingReminderNotification(store, booking, reminder) {
  const emailBusiness = reminderEmailBusiness(store);
  const confirmationUrl = absoluteUrl(`/confirmation.html?booking=${encodeURIComponent(booking.id)}`);
  const calendarUrl = absoluteUrl(`/api/bookings/${encodeURIComponent(booking.id)}/calendar.ics`);
  const when = emailDateTime(booking.startsAt);
  const timeRange = `${emailTime(booking.startsAt)}-${emailTime(booking.endsAt)}`;
  const balanceLine = Number(booking.balanceCents || 0) > 0
    ? `${emailMoney(booking.balanceCents)} remaining balance can be paid in store.`
    : "Your reservation is paid in full.";
  const rows = [
    { label: "Experience", value: booking.experienceName },
    { label: "When", value: `${when} (${timeRange})` },
    { label: "Guests", value: `${booking.guestCount} guest${booking.guestCount === 1 ? "" : "s"}` },
    booking.projectName ? { label: "Project", value: booking.projectName } : null,
    booking.occasion ? { label: "Occasion", value: booking.occasion } : null,
    { label: "Payment", value: balanceLine },
    { label: "Waiver", value: bookingWaiverEmailLine(booking) },
    { label: "Booking ID", value: booking.id }
  ].filter(Boolean);
  const intro = `Hi ${booking.customer?.name || "there"}, this is your ${reminder.label} for ${booking.experienceName} at Spin Art Raleigh.`;
  const sections = [
    {
      title: "Before you arrive",
      body: "Please arrive 15 minutes early so staff can check you in, confirm waivers, and help everyone suit up. Wear clothes and shoes that can handle a little paint."
    },
    {
      title: "Need to change plans?",
      tone: "warm",
      body: store.policies?.cancellation || "Reservation fees and experience purchases are non-refundable. Booking Insurance allows up to two date/time changes before the reservation time and remains valid for 6 months."
    }
  ];

  return queueNotification(store, booking, {
    type: reminder.type,
    audience: "customer",
    to: booking.customer?.email || "",
    subject: reminder.subject,
    body: bookingEmailText({
      heading: reminder.heading,
      intro,
      rows,
      sections,
      ctaUrl: confirmationUrl
    }),
    html: brandedEmailHtml({
      business: emailBusiness,
      preheader: `${booking.experienceName} is coming up ${when}.`,
      eyebrow: reminder.label,
      heading: reminder.heading,
      intro,
      rows,
      sections,
      ctaUrl: confirmationUrl,
      ctaText: "View booking",
      secondaryCtaUrl: calendarUrl,
      secondaryCtaText: "Add to calendar"
    })
  });
}

async function processReminderQueue() {

  const store = await readStore();
  await cleanupHolds(store);
  let notificationCount = 0;

  for (const booking of store.bookings || []) {
    const reminders = dueBookingReminders(booking);
    for (const reminder of reminders) {
      const entry = await queueBookingReminderNotification(store, booking, reminder);
      if (entry) notificationCount += 1;
    }
  }

  if (notificationCount) {
    await writeStore(store);
    console.log(`[reminders] processed ${notificationCount} reminder notification${notificationCount === 1 ? "" : "s"}`);
  }
}

let reminderTimer = null;

function startReminderAutomation() {
  if (REMINDER_AUTOMATION_DISABLED || reminderTimer) return;
  processReminderQueue().catch(error => {
    console.error("[reminders] initial run failed", error);
  });
  reminderTimer = setInterval(() => {
    processReminderQueue().catch(error => {
      console.error("[reminders] run failed", error);
    });
  }, REMINDER_INTERVAL_MS);
  if (typeof reminderTimer.unref === "function") reminderTimer.unref();
}

async function markBookingPaymentComplete(store, booking, payment = null) {
  const now = new Date().toISOString();
  if (payment) {
    payment.status = "paid";
    payment.paidAt = now;
    payment.updatedAt = now;
  }
  booking.status = "paid";
  booking.paymentStatus = "paid";
  booking.paidAt = booking.paidAt || now;
  booking.updatedAt = now;
  await queueBookingConfirmedNotifications(store, booking);
}

async function createCheckoutPayment(store, booking, breakdown, req) {
  const now = new Date().toISOString();
  const provider = PAYMENT_PROVIDER === "square" && isSquareConfigured() ? "square" : "mock";
  const payment = {
    id: crypto.randomUUID(),
    bookingId: booking.id,
    provider,
    status: "pending",
    currency: store.settings?.currency || "USD",
    paymentMode: booking.paymentMode,
    amountCents: breakdown.paymentDueCents ?? breakdown.amountDueNowCents,
    subtotalCents: breakdown.amountDueNowSubtotalCents,
    taxCents: breakdown.amountDueNowTaxCents,
    providerPaymentId: null,
    checkoutUrl: provider === "mock" ? null : null,
    checkoutMode: provider === "square" && isSquareEmbeddedConfigured() ? "embedded" : provider === "square" ? "hosted" : "mock",
    squareLocationId: provider === "square" ? SQUARE_LOCATION_ID : null,
    createdAt: now,
    updatedAt: now
  };

  if (provider === "square") {
    const origin = `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host}`;
    await createSquarePaymentLink({ payment, booking, business: store.business, origin });
  }

  return payment;
}

async function createGiftCardPurchasePayment(store, giftCard, req) {
  const now = new Date().toISOString();
  const provider = PAYMENT_PROVIDER === "square" && isSquareConfigured() ? "square" : "mock";
  const payment = {
    id: crypto.randomUUID(),
    bookingId: null,
    provider,
    status: "pending",
    currency: store.settings?.currency || "USD",
    purpose: "gift_card_purchase",
    paymentMode: "gift_card_purchase",
    amountCents: giftCard.originalBalanceCents,
    subtotalCents: giftCard.originalBalanceCents,
    taxCents: 0,
    giftCardId: giftCard.id,
    giftCardCode: giftCard.code,
    name: `Spin Art Raleigh gift card`,
    description: `Spin Art Raleigh gift card ${giftCard.code}`,
    buyerEmail: giftCard.buyerEmail || giftCard.holderEmail || "",
    providerPaymentId: null,
    checkoutUrl: provider === "mock" ? null : null,
    checkoutMode: provider === "square" && isSquareEmbeddedConfigured() ? "embedded" : provider === "square" ? "hosted" : "mock",
    squareLocationId: provider === "square" ? SQUARE_LOCATION_ID : null,
    createdAt: now,
    updatedAt: now
  };
  payment.redirectUrl = `/gift-card.html?purchase=${encodeURIComponent(giftCard.id)}&payment=${encodeURIComponent(payment.id)}`;

  if (provider === "square") {
    const origin = `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host}`;
    await createSquarePaymentLink({ payment, booking: null, business: store.business, origin });
  }

  return payment;
}

function activateGiftCardPurchase(store, giftCard, payment = null) {
  const now = new Date().toISOString();
  giftCard.status = "active";
  giftCard.balanceCents = money(giftCard.originalBalanceCents);
  giftCard.updatedAt = now;
  giftCard.transactions = Array.isArray(giftCard.transactions) ? giftCard.transactions : [];
  if (!giftCard.transactions.some(entry => entry.type === "activation")) {
    giftCard.transactions.push({
      id: crypto.randomUUID(),
      type: "activation",
      amountCents: money(giftCard.originalBalanceCents),
      paymentId: payment?.id || "",
      source: "online_purchase",
      createdAt: now
    });
  }
  if (payment) {
    payment.status = "paid";
    payment.paidAt = now;
    payment.updatedAt = now;
  }
  return giftCard;
}

function recordExternalPayment(store, booking, source = "employee_pos", amountOverrideCents = null) {
  const amountCents = Math.max(0, amountOverrideCents === null
    ? Number(booking.balanceCents || booking.totalCents || 0)
    : Number(amountOverrideCents || 0));
  const now = new Date().toISOString();
  const payment = {
    id: crypto.randomUUID(),
    bookingId: booking.id,
    provider: "external_pos",
    status: "paid",
    currency: store.settings?.currency || "USD",
    paymentMode: "external_pos",
    amountCents,
    subtotalCents: amountCents,
    taxCents: 0,
    providerPaymentId: `${source}_${crypto.randomUUID()}`,
    checkoutUrl: null,
    squareLocationId: null,
    createdAt: now,
    updatedAt: now,
    paidAt: now
  };

  store.payments.push(payment);
  booking.paymentIds = Array.isArray(booking.paymentIds) ? booking.paymentIds : [];
  booking.paymentIds.push(payment.id);
  booking.amountDueNowCents = Math.max(Number(booking.amountDueNowCents || 0), amountCents);
  booking.balanceCents = Math.max(0, Number(booking.balanceCents || 0) - amountCents);
  booking.paymentStatus = "paid";
  booking.status = ["pending_payment", "confirmed"].includes(booking.status) ? "paid" : booking.status;
  booking.paidAt = booking.paidAt || now;
  return payment;
}

function usesGroupWaiver(experience) {
  return ["group-events", "private-events"].includes(experience.id);
}

function validateBookingPayload(store, payload) {
  const experience = getExperience(store, payload.experienceId);
  if (!experience || !experience.isPublic) return "Choose a valid experience.";
  if (!payload.date || !payload.time) return "Choose a date and time.";

  const guestCount = Number(payload.guestCount);
  if (!Number.isInteger(guestCount) || guestCount < experience.minGuests || guestCount > experience.maxGuests) {
    return `Guest count must be between ${experience.minGuests} and ${experience.maxGuests}.`;
  }

  if (!payload.customer || !payload.customer.name || !payload.customer.email) {
    return "Customer name and email are required.";
  }

  if (!payload.waiverAccepted) {
    return "Please accept the waiver requirement before reserving.";
  }

  if (!usesGroupWaiver(experience)) {
    const waiver = payload.waiver || {};
    const participants = Array.isArray(waiver.participants) ? waiver.participants : [];
    if (!waiver.signerName || !waiver.signature || !waiver.riskAccepted) {
      return "Complete the waiver acknowledgement before reserving.";
    }
    if (participants.length !== guestCount) {
      return "Add a participant name for each guest before reserving.";
    }
    for (const participant of participants) {
      if (!participant.name) return "Add each participant name before reserving.";
      if (participant.participantType === "minor" && !participant.guardianName) {
        return "Parent or guardian name is required for each minor.";
      }
    }
  }

  const projectOptions = experience.projectOptions || [];
  if (projectOptions.length) {
    const selectedProjectId = payload.projectId || projectOptions[0].id;
    if (!projectOptions.some(project => project.id === selectedProjectId)) {
      return "Choose a valid project option.";
    }
  }

  const allowedAddOns = new Set(experience.addOnIds);
  const selected = Array.isArray(payload.addOnIds) ? payload.addOnIds : [];
  if (selected.some(addOnId => !allowedAddOns.has(addOnId))) {
    return "One or more add-ons are not available for this experience.";
  }

  const slot = buildSlots(store, experience.id, payload.date).find(item => item.time === payload.time);
  const resource = getResource(store, experience.resourceId);
  const requiredCapacity = requiredCapacityForBooking(resource, experience, guestCount);
  const hasEnoughCapacity = slot?.remaining >= requiredCapacity;
  if (!slot || !slot.isAvailable || !hasEnoughCapacity) {
    return "That time is no longer available for the selected group size.";
  }

  return null;
}

function validateEmployeeBookingPayload(store, payload) {
  const experience = getExperience(store, payload.experienceId);
  if (!experience || !experience.isPublic) return "Choose a valid experience.";
  if (!payload.date || !payload.time) return "Choose a date and time.";

  const guestCount = Number(payload.guestCount);
  if (!Number.isInteger(guestCount) || guestCount < experience.minGuests || guestCount > experience.maxGuests) {
    return `Guest count must be between ${experience.minGuests} and ${experience.maxGuests}.`;
  }

  if (!payload.customer || !String(payload.customer.name || "").trim()) {
    return "Customer name is required.";
  }

  if (!["reservation_fee", "pay_full", "walk_in_end"].includes(payload.paymentChoice)) {
    return "Choose reservation fee, full balance, or walk-in pay at end before scheduling.";
  }

  const allowedAddOns = new Set(experience.addOnIds || []);
  const addOnItems = Array.isArray(payload.addOnItems) ? payload.addOnItems : [];
  for (const item of addOnItems) {
    const quantity = Number(item.quantity || 0);
    if (!allowedAddOns.has(item.id) || !Number.isInteger(quantity) || quantity < 0) {
      return "Choose valid add-ons and quantities for this experience.";
    }
  }

  const slot = buildSlots(store, experience.id, payload.date, { ignoreMinNotice: true }).find(item => item.time === payload.time);
  const resource = getResource(store, experience.resourceId);
  const requiredCapacity = requiredCapacityForBooking(resource, experience, guestCount);
  const hasEnoughCapacity = slot?.remaining >= requiredCapacity;
  if (!slot || !slot.isAvailable || !hasEnoughCapacity) {
    return "That time is no longer available for the selected group size.";
  }

  return null;
}

async function handleApi(req, res, url) {
  if (url.pathname === "/api/auth/me" && req.method === "GET") {
    const user = USE_DATABASE ? await getSessionUser(req) : null;
    const count = USE_DATABASE ? await staffCount() : 0;
    return sendJson(res, 200, {
      user,
      needsBootstrap: USE_DATABASE && count === 0
    });
  }

  if (url.pathname === "/api/auth/login" && req.method === "POST") {
    if (!USE_DATABASE) {
      return sendJson(res, 503, { error: "Staff login requires DATABASE_URL." });
    }
    const payload = await parseBody(req);
    const user = await authenticate(payload.email, payload.password);
    if (!user) return sendJson(res, 401, { error: "Invalid email or password." });
    await createSession(res, user);
    return sendJson(res, 200, { user: publicStaffUser(user), redirectTo: redirectTargetForRole(user.role) });
  }

  if (url.pathname === "/api/auth/bootstrap" && req.method === "POST") {
    if (!USE_DATABASE) {
      return sendJson(res, 503, { error: "Staff login requires DATABASE_URL." });
    }
    const payload = await parseBody(req);
    if (await staffCount()) return sendJson(res, 409, { error: "Staff account already exists." });
    if (!canBootstrap(req, payload)) return sendJson(res, 403, { error: "Bootstrap is not enabled." });
    if (!payload.email || !payload.password || String(payload.password).length < 10) {
      return sendJson(res, 400, { error: "Create an owner account with an email and a password of at least 10 characters." });
    }
    const user = await createStaffUser({
      name: payload.name || "Owner",
      email: payload.email,
      password: payload.password,
      role: "OWNER"
    });
    await createSession(res, user);
    return sendJson(res, 201, { user: publicStaffUser(user), redirectTo: "/admin.html" });
  }

  if (url.pathname === "/api/auth/logout" && req.method === "POST") {
    if (USE_DATABASE) await destroySession(req, res);
    return sendJson(res, 200, { ok: true });
  }

  const requiredRoles = protectedApiRoles(req, url);
  if (requiredRoles) {
    const user = USE_DATABASE ? await getSessionUser(req) : null;
    if (!hasRole(user, requiredRoles)) {
      return sendJson(res, user ? 403 : 401, { error: user ? "You do not have access to this area." : "Please sign in." });
    }
  }

  // Promotions have their own authenticated config and aggregate, anonymous analytics.
  if (url.pathname === "/api/promotions" && req.method === "GET") {
    res.setHeader("Cache-Control", "no-store");
    return sendJson(res, 200, { promotions: promotions.activePromotions(await promotions.getPromotions()) });
  }
  if (url.pathname === "/api/admin/promotions" && ["GET", "PUT"].includes(req.method)) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "PUT") {
      try {
        const payload = await parseBody(req, 160000);
        await promotions.savePromotions(payload.promotions);
      } catch (error) { return sendJson(res, 400, { error: error.message }); }
    }
    const [items, media, metrics] = await Promise.all([
      promotions.getPromotions(), promotions.promotionMedia(), promotions.getMetrics()
    ]);
    return sendJson(res, 200, { promotions: items, media, metrics });
  }
  if (url.pathname === "/api/promotion-events" && req.method === "POST") {
    // Same-origin only; bounded event names and campaign IDs; no identifiers or customer data.
    if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")
      return sendJson(res, 403, { error: "Cross-origin event denied." });
    if (req.headers.origin) {
      try {
        if (new URL(req.headers.origin).host !== req.headers.host)
          return sendJson(res, 403, { error: "Cross-origin event denied." });
      } catch { return sendJson(res, 403, { error: "Invalid origin." }); }
    }
    const epoch = Math.floor(Date.now() / 60000);
    if (promotionRate.epoch !== epoch) { promotionRate.epoch = epoch; promotionRate.count = 0; }
    if (++promotionRate.count > 300) return sendJson(res, 429, { error: "Too many events." });
    try {
      const payload = await parseBody(req, 2048);
      const recorded = await promotions.countEvent(payload.id, payload.event);
      return sendJson(res, recorded ? 200 : 400, { ok: recorded });
    } catch (error) {
      console.error("Promotion event failed:", error.message);
      return sendJson(res, 400, { error: "Unable to record event." });
    }
  }

  const store = await readStore();
  await cleanupHolds(store);

  if (req.method === "GET" && url.pathname === "/api/config") {
    return sendJson(res, 200, publicStore(store));
  }

  if (req.method === "GET" && url.pathname === "/api/admin") {
    return sendJson(res, 200, {
      ...publicStore(store),
      experiences: store.experiences
        .map(experience => ({
          ...experience,
          durationMinutes: APPOINTMENT_MINUTES,
          bufferMinutes: 0
        }))
        .sort((a, b) => a.displayOrder - b.displayOrder),
      customers: store.customers || [],
      bookings: store.bookings.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt)),
      payments: store.payments,
      discounts: store.discounts,
      giftCards: store.giftCards.map(publicGiftCard).sort((a, b) => a.code.localeCompare(b.code)),
      holds: activeHolds(store),
      staffUsers: USE_DATABASE ? await listStaffUsers() : []
    });
  }

  if (req.method === "POST" && url.pathname === "/api/admin/staff") {
    if (!USE_DATABASE) return sendJson(res, 503, { error: "Staff management requires DATABASE_URL." });
    const payload = await parseBody(req);
    if (!payload.email || !payload.password || String(payload.password).length < 10) {
      return sendJson(res, 400, { error: "Create staff with an email and password of at least 10 characters." });
    }
    const user = await createStaffUser({
      name: payload.name || payload.email,
      email: payload.email,
      password: payload.password,
      role: ["OWNER", "ADMIN", "EMPLOYEE"].includes(String(payload.role || "").toUpperCase())
        ? String(payload.role).toUpperCase()
        : "EMPLOYEE"
    });
    return sendJson(res, 201, { user: publicStaffUser(user) });
  }

  if (req.method === "PATCH" && url.pathname.startsWith("/api/admin/staff/")) {
    if (!USE_DATABASE) return sendJson(res, 503, { error: "Staff management requires DATABASE_URL." });
    const staffId = decodeURIComponent(url.pathname.split("/").pop());
    const payload = await parseBody(req);
    try {
      const user = await updateStaffUser(staffId, payload);
      return sendJson(res, 200, { user });
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
  }

  if (req.method === "PATCH" && url.pathname.startsWith("/api/admin/customers/")) {
    const customerId = decodeURIComponent(url.pathname.split("/").pop());
    const payload = await parseBody(req);
    const customer = (store.customers || []).find(item => item.id === customerId);
    if (!customer) return sendJson(res, 404, { error: "Customer not found." });

    if (typeof payload.notes === "string") customer.notes = payload.notes.trim();
    if (Array.isArray(payload.tags)) {
      customer.tags = [...new Set(payload.tags.map(tag => String(tag || "").trim()).filter(Boolean))];
    }
    customer.updatedAt = new Date().toISOString();
    await writeStore(store);
    return sendJson(res, 200, { customer });
  }

  if (req.method === "POST" && url.pathname === "/api/admin/media") {
    try {
      const payload = await parseBody(req);
      const media = saveUploadedMedia(store, payload);
      await writeStore(store);
      return sendJson(res, 201, { media, config: publicStore(store) });
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/admin/gift-cards") {
    try {
      const payload = await parseBody(req);
      const giftCard = giftCardFromPayload(payload, "admin");
      if (store.giftCards.some(item => normalizeGiftCardCode(item.code) === giftCard.code)) {
        return sendJson(res, 400, { error: "Gift card code already exists." });
      }
      store.giftCards.push(giftCard);
      await writeStore(store);
      return sendJson(res, 201, { giftCard: publicGiftCard(giftCard) });
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/admin/gift-cards/import") {
    try {
      const payload = await parseBody(req);
      const rows = Array.isArray(payload.cards) ? payload.cards : parseGiftCardCsv(payload.csv);
      const existingCodes = new Set(store.giftCards.map(item => normalizeGiftCardCode(item.code)));
      const created = [];
      const skipped = [];
      rows.forEach((row, index) => {
        try {
          const giftCard = giftCardFromPayload(row, "migration");
          if (existingCodes.has(giftCard.code)) {
            skipped.push({ row: index + 1, code: giftCard.code, reason: "Duplicate code" });
            return;
          }
          existingCodes.add(giftCard.code);
          store.giftCards.push(giftCard);
          created.push(publicGiftCard(giftCard));
        } catch (error) {
          skipped.push({ row: index + 1, code: row.code || "", reason: error.message });
        }
      });
      await writeStore(store);
      return sendJson(res, 201, { created, skipped });
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/gift-cards/preview") {
    const payload = await parseBody(req);
    const result = validateGiftCard(store, payload.code, payload.amountCents);
    if (result.error) return sendJson(res, 400, { error: result.error });
    return sendJson(res, 200, {
      giftCard: publicGiftCard(result.giftCard),
      giftCardCents: result.giftCardCents
    });
  }

  if (req.method === "POST" && url.pathname === "/api/gift-card-purchases") {
    try {
      const payload = await parseBody(req);
      const giftCard = createPendingGiftCardFromPurchase(store, payload);
      const payment = await createGiftCardPurchasePayment(store, giftCard, req);
      store.giftCards.push(giftCard);
      store.payments.push(payment);
      await writeStore(store);
      return sendJson(res, 201, {
        giftCard: publicGiftCard(giftCard),
        payment: publicPayment(payment)
      });
    } catch (error) {
      return sendJson(res, error.status || 400, { error: error.message || "Gift card purchase could not be started." });
    }
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/gift-card-purchases/")) {
    const purchaseId = decodeURIComponent(url.pathname.split("/").pop());
    const giftCard = store.giftCards.find(card => card.id === purchaseId);
    if (!giftCard) return sendJson(res, 404, { error: "Gift card purchase not found." });
    const payment = store.payments.find(item => item.giftCardId === giftCard.id);
    return sendJson(res, 200, {
      giftCard: publicGiftCard(giftCard),
      payment: publicPayment(payment)
    });
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/bookings/") && url.pathname.endsWith("/confirmation")) {
    const bookingId = url.pathname.split("/")[3];
    const booking = store.bookings.find(item => item.id === bookingId);
    if (!booking) return sendJson(res, 404, { error: "Booking not found." });
    return sendJson(res, 200, { booking: publicBookingConfirmation(store, booking) });
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/bookings/") && url.pathname.endsWith("/calendar.ics")) {
    const bookingId = url.pathname.split("/")[3];
    const booking = store.bookings.find(item => item.id === bookingId);
    if (!booking) return sendJson(res, 404, { error: "Booking not found." });
    res.writeHead(200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="spin-art-booking-${booking.id}.ics"`
    });
    return res.end(buildBookingIcs(store, booking));
  }

  if (req.method === "POST" && url.pathname === "/api/discounts/preview") {
    const payload = await parseBody(req);
    const experience = getExperience(store, payload.experienceId);
    if (!experience || !experience.isPublic) return sendJson(res, 400, { error: "Choose a valid experience." });
    const guestCount = Number(payload.guestCount || experience.minGuests);
    const addOnIds = Array.isArray(payload.addOnIds) ? payload.addOnIds : [];
    const addOnItems = Array.isArray(payload.addOnItems) ? payload.addOnItems : [];
    const projectOptions = experience.projectOptions || [];
    const projectId = String(payload.projectId || projectOptions[0]?.id || "").trim();
    const paymentMode = payload.paymentMode === "pay_full" ? "pay_full" : "reservation_fee";
    const subtotalCents = calculateTotal(store, experience, guestCount, addOnIds, projectId, addOnItems);
    const { discount, error } = validateDiscount(store, payload.discountCode, experience, subtotalCents);
    if (error) return sendJson(res, 400, { error });
    const breakdown = pricingBreakdown(store, experience, guestCount, addOnIds, projectId, paymentMode, addOnItems, discount);
    return sendJson(res, 200, { breakdown, discount: publicDiscount(discount) });
  }

  if (req.method === "GET" && url.pathname === "/api/availability") {
    const experienceId = url.searchParams.get("experienceId");
    const date = url.searchParams.get("date");
    const ignoreMinNotice = url.searchParams.get("staff") === "1";
    return sendJson(res, 200, { slots: buildSlots(store, experienceId, date, { ignoreMinNotice }) });
  }

  if (req.method === "GET" && url.pathname === "/api/employee/day") {
    const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
    const schedule = store.schedule || { availabilityRules: [], blackouts: [] };
    const resources = store.resources
      .filter(resource => resource.isEmployeeVisible !== false)
      .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
    const startMinutes = Math.min(...(schedule.availabilityRules || []).map(rule => minutesFromTime(rule.startTime)), 10 * 60);
    const endMinutes = Math.max(...(schedule.availabilityRules || []).map(rule => minutesFromTime(rule.endTime)), 22 * 60);
    const rows = [];

    for (let minute = startMinutes; minute < endMinutes; minute += 30) {
      const time = timeFromMinutes(minute);
      const startsAt = toDateTime(date, time);
      const endsAt = addMinutes(startsAt, 30);
      rows.push({
        time,
        startsAt: startsAt.toISOString(),
        cells: resources.map(resource => {
          const booked = bookedCapacityForResource(store, resource, startsAt, endsAt);
          const bookings = store.bookings.filter(booking => (
            booking.resourceId === resource.id &&
            !["cancelled", "failed"].includes(booking.status) &&
            rangesOverlap(new Date(booking.startsAt), new Date(booking.endsAt), startsAt, endsAt)
          ));
          return {
            resourceId: resource.id,
            booked,
            available: Math.max(0, Number(resource.capacity || 0) - booked),
            capacity: Number(resource.capacity || 0),
            bookings
          };
        })
      });
    }

    return sendJson(res, 200, { date, resources, rows });
  }

  if (req.method === "POST" && url.pathname === "/api/employee/bookings") {
    const payload = await parseBody(req);
    const validationError = validateEmployeeBookingPayload(store, payload);
    if (validationError) return sendJson(res, 400, { error: validationError });

    const experience = getExperience(store, payload.experienceId);
    const startsAt = toDateTime(payload.date, payload.time);
    const endsAt = bookingEndsAt(startsAt);
    const guestCount = Number(payload.guestCount);
    const projectOptions = experience.projectOptions || [];
    const projectId = String(payload.projectId || projectOptions[0]?.id || "").trim();
    const project = projectOptions.find(item => item.id === projectId);
    const projectName = String(payload.projectName || project?.name || "").trim();
    const addOnItems = (Array.isArray(payload.addOnItems) ? payload.addOnItems : [])
      .map(item => ({
        id: String(item.id || "").trim(),
        quantity: Math.max(0, Number(item.quantity || 0))
      }))
      .filter(item => item.id && item.quantity > 0);
    const addOnIds = addOnItems.map(item => item.id);
    const subtotalCents = calculateTotal(store, experience, guestCount, addOnIds, projectId, addOnItems);
    const discountResult = validateDiscount(store, payload.discountCode, experience, subtotalCents);
    if (discountResult.error) return sendJson(res, 400, { error: discountResult.error });
    const paymentChoice = ["reservation_fee", "pay_full", "walk_in_end"].includes(payload.paymentChoice)
      ? payload.paymentChoice
      : "walk_in_end";
    const paymentMode = paymentChoice === "pay_full" ? "pay_full" : "reservation_fee";
    const preliminaryBreakdown = pricingBreakdown(store, experience, guestCount, addOnIds, projectId, paymentMode, addOnItems, discountResult.discount);
    const collectNowCents = paymentChoice === "walk_in_end" ? 0 : preliminaryBreakdown.amountDueNowCents;
    const giftCardResult = validateGiftCard(store, payload.giftCardCode, collectNowCents);
    if (giftCardResult.error) return sendJson(res, 400, { error: giftCardResult.error });
    const breakdown = {
      ...preliminaryBreakdown,
      giftCardCents: giftCardResult.giftCardCents,
      amountDueNowCents: collectNowCents,
      paymentDueCents: Math.max(0, collectNowCents - giftCardResult.giftCardCents),
      balanceCents: Math.max(0, preliminaryBreakdown.totalCents - collectNowCents)
    };
    const isPaidInPos = payload.paymentStatus === "paid" && paymentChoice !== "walk_in_end";
    const now = new Date().toISOString();
    const externalPaymentCents = isPaidInPos ? breakdown.paymentDueCents : 0;

    const booking = {
      id: crypto.randomUUID(),
      status: "confirmed",
      source: "employee",
      paymentMode: paymentChoice,
      experienceId: experience.id,
      experienceName: experience.name,
      resourceId: experience.resourceId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      guestCount,
      addOnIds,
      addOnItems,
      projectId,
      projectName,
      occasion: String(payload.occasion || "").trim(),
      occasionId: "",
      subtotalCents: breakdown.subtotalCents,
      discountCents: breakdown.discountCents,
      discount: publicDiscount(discountResult.discount),
      taxCents: breakdown.taxCents,
      totalCents: breakdown.totalCents,
      reservationFeeCents: breakdown.reservationFeeSubtotalCents,
      amountDueNowSubtotalCents: paymentChoice === "walk_in_end" ? 0 : breakdown.amountDueNowSubtotalCents,
      amountDueNowTaxCents: paymentChoice === "walk_in_end" ? 0 : breakdown.amountDueNowTaxCents,
      amountDueNowCents: breakdown.giftCardCents + externalPaymentCents,
      depositCents: 0,
      balanceCents: breakdown.totalCents,
      paymentStatus: "pay_in_store",
      paymentIds: [],
      giftCardCents: breakdown.giftCardCents,
      giftCard: null,
      waiverStatus: "not_sent",
      waiver: null,
      waivers: [],
      customer: {
        name: String(payload.customer.name).trim(),
        email: String(payload.customer.email || "").trim(),
        phone: String(payload.customer.phone || "").trim()
      },
      notes: String(payload.notes || "").trim(),
      createdAt: now,
      updatedAt: now
    };

    if (giftCardResult.giftCard && breakdown.giftCardCents > 0) {
      recordGiftCardRedemption(store, booking, giftCardResult.giftCard, breakdown.giftCardCents, "employee_booking");
    }
    if (isPaidInPos && externalPaymentCents > 0) recordExternalPayment(store, booking, "employee_pos", externalPaymentCents);
    if (booking.balanceCents <= 0) {
      booking.paymentStatus = "paid";
      booking.status = ["pending_payment", "confirmed"].includes(booking.status) ? "paid" : booking.status;
    }
    if (discountResult.discount) {
      const storedDiscount = store.discounts.find(item => item.id === discountResult.discount.id);
      if (storedDiscount) storedDiscount.usedCount = Number(storedDiscount.usedCount || 0) + 1;
    }
    store.bookings.push(booking);
    await writeStore(store);
    return sendJson(res, 201, { booking });
  }

  if (req.method === "POST" && url.pathname === "/api/bookings") {
    const payload = await parseBody(req);
    const validationError = validateBookingPayload(store, payload);
    if (validationError) return sendJson(res, 400, { error: validationError });

    const experience = getExperience(store, payload.experienceId);
    const startsAt = toDateTime(payload.date, payload.time);
    const endsAt = bookingEndsAt(startsAt);
    const guestCount = Number(payload.guestCount);
    const addOnIds = Array.isArray(payload.addOnIds) ? payload.addOnIds : [];
    const projectOptions = experience.projectOptions || [];
    const projectId = String(payload.projectId || projectOptions[0]?.id || "").trim();
    const project = projectOptions.find(item => item.id === projectId);
    const projectName = String(payload.projectName || project?.name || "").trim();
    const paymentMode = payload.paymentMode === "pay_full" ? "pay_full" : "reservation_fee";
    const subtotalCents = calculateTotal(store, experience, guestCount, addOnIds, projectId);
    const discountResult = validateDiscount(store, payload.discountCode, experience, subtotalCents);
    if (discountResult.error) return sendJson(res, 400, { error: discountResult.error });
    const preliminaryBreakdown = pricingBreakdown(store, experience, guestCount, addOnIds, projectId, paymentMode, [], discountResult.discount);
    const giftCardResult = validateGiftCard(store, payload.giftCardCode, preliminaryBreakdown.amountDueNowCents);
    if (giftCardResult.error) return sendJson(res, 400, { error: giftCardResult.error });
    const breakdown = pricingBreakdown(store, experience, guestCount, addOnIds, projectId, paymentMode, [], discountResult.discount, giftCardResult.giftCard);

    const acceptedAt = new Date().toISOString();
    const bookingWaivers = payload.waiver
      ? [{
          id: crypto.randomUUID(),
          bookingId: "",
          ...payload.waiver,
          signerEmail: String(payload.customer.email).trim(),
          signerPhone: String(payload.customer.phone || "").trim(),
          acceptedAt,
          signedAt: acceptedAt,
          version: "v1"
        }]
      : Array.isArray(payload.waivers)
        ? payload.waivers.map(waiver => ({
            id: crypto.randomUUID(),
            bookingId: "",
            ...waiver,
            acceptedAt,
            signedAt: acceptedAt,
            version: waiver.version || "v1"
          }))
        : [];
    const booking = {
      id: crypto.randomUUID(),
      status: breakdown.paymentDueCents > 0 ? "pending_payment" : "paid",
      source: "public",
      paymentMode: breakdown.giftCardCents ? `${paymentMode}_gift_card` : paymentMode,
      experienceId: experience.id,
      experienceName: experience.name,
      resourceId: experience.resourceId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      guestCount,
      addOnIds,
      projectId,
      projectName,
      occasion: String(payload.occasion || "").trim(),
      occasionId: String(payload.occasionId || "").trim(),
      subtotalCents: breakdown.subtotalCents,
      discountCents: breakdown.discountCents,
      discount: publicDiscount(discountResult.discount),
      taxCents: breakdown.taxCents,
      totalCents: breakdown.totalCents,
      reservationFeeCents: breakdown.reservationFeeSubtotalCents,
      amountDueNowSubtotalCents: breakdown.amountDueNowSubtotalCents,
      amountDueNowTaxCents: breakdown.amountDueNowTaxCents,
      amountDueNowCents: breakdown.amountDueNowCents,
      depositCents: breakdown.amountDueNowCents,
      balanceCents: breakdown.balanceCents,
      paymentStatus: breakdown.paymentDueCents > 0 ? "pending" : "paid",
      paymentIds: [],
      giftCardCents: breakdown.giftCardCents,
      giftCard: null,
      waiverStatus: payload.waiverAccepted ? "accepted_online" : "not_sent",
      waiver: payload.waiver ? {
        ...payload.waiver,
        acceptedAt
      } : null,
      waivers: bookingWaivers,
      participants: bookingWaivers.flatMap(waiver => Array.isArray(waiver.participants)
        ? waiver.participants.map(participant => ({
            name: String(participant.name || "").trim(),
            isMinor: participant.participantType === "minor" || participant.isMinor === true,
            guardianName: String(participant.guardianName || "").trim(),
            waiverSigned: Boolean(waiver.riskAccepted || waiver.acceptedTerms)
          })).filter(participant => participant.name)
        : []),
      customer: {
        name: String(payload.customer.name).trim(),
        email: String(payload.customer.email).trim(),
        phone: String(payload.customer.phone || "").trim()
      },
      notes: String(payload.notes || "").trim(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    booking.waivers = booking.waivers.map(waiver => ({ ...waiver, bookingId: booking.id }));

    let payment = null;
    if (giftCardResult.giftCard && breakdown.giftCardCents > 0) {
      recordGiftCardRedemption(store, booking, giftCardResult.giftCard, breakdown.giftCardCents, "public_booking");
    }
    if (breakdown.paymentDueCents > 0) {
      payment = await createCheckoutPayment(store, booking, breakdown, req);
      booking.paymentIds.push(payment.id);
      store.payments.push(payment);
    } else if (booking.paymentStatus === "paid") {
      await queueBookingConfirmedNotifications(store, booking);
    }

    if (discountResult.discount) {
      const storedDiscount = store.discounts.find(item => item.id === discountResult.discount.id);
      if (storedDiscount) storedDiscount.usedCount = Number(storedDiscount.usedCount || 0) + 1;
    }

    store.bookings.push(booking);
    await writeStore(store);

    let crm = { skipped: true, reason: "Drip credentials are not configured." };
    try {
      crm = await syncCustomerToDrip(booking.customer, {
        source: "public_booking",
        bookingId: booking.id,
        experienceName: booking.experienceName,
        status: booking.status,
        startsAt: booking.startsAt,
        guestCount: booking.guestCount,
        totalCents: booking.totalCents,
        occasion: booking.occasion,
        projectName: booking.projectName,
        notes: booking.notes,
        occurredAt: booking.createdAt
      });
    } catch (error) {
      crm = { synced: false, error: error.message };
      console.error("Drip sync failed:", error.message);
    }

    return sendJson(res, 201, { booking, payment: publicPayment(payment), crm });
  }

  if (req.method === "POST" && url.pathname.startsWith("/api/payments/") && url.pathname.endsWith("/mock-confirm")) {
    const paymentId = url.pathname.split("/")[3];
    const payment = store.payments.find(item => item.id === paymentId);
    if (!payment) return sendJson(res, 404, { error: "Payment not found." });
    if (payment.provider !== "mock") return sendJson(res, 400, { error: "This payment is not using the mock provider." });

    const booking = store.bookings.find(item => item.id === payment.bookingId);
    const giftCard = payment.giftCardId ? store.giftCards.find(item => item.id === payment.giftCardId) : null;
    if (!booking && !giftCard) return sendJson(res, 404, { error: "Payment target not found." });

    payment.providerPaymentId = `mock_${crypto.randomUUID()}`;
    if (giftCard) {
      activateGiftCardPurchase(store, giftCard, payment);
    } else {
      await markBookingPaymentComplete(store, booking, payment);
    }

    await writeStore(store);
    return sendJson(res, 200, { booking, giftCard: publicGiftCard(giftCard), payment: publicPayment(payment) });
  }

  if (req.method === "POST" && url.pathname.startsWith("/api/payments/") && url.pathname.endsWith("/mock-fail")) {
    const paymentId = url.pathname.split("/")[3];
    const payment = store.payments.find(item => item.id === paymentId);
    if (!payment) return sendJson(res, 404, { error: "Payment not found." });
    if (payment.provider !== "mock") return sendJson(res, 400, { error: "This payment is not using the mock provider." });

    const booking = store.bookings.find(item => item.id === payment.bookingId);
    const giftCard = payment.giftCardId ? store.giftCards.find(item => item.id === payment.giftCardId) : null;
    const now = new Date().toISOString();
    payment.status = "failed";
    payment.updatedAt = now;
    if (booking) {
      refundGiftCardForBooking(store, booking, "mock_payment_failed");
      booking.status = "failed";
      booking.paymentStatus = "failed";
      booking.updatedAt = now;
    }
    if (giftCard) {
      giftCard.status = "void";
      giftCard.updatedAt = now;
      giftCard.transactions = Array.isArray(giftCard.transactions) ? giftCard.transactions : [];
      giftCard.transactions.push({
        id: crypto.randomUUID(),
        type: "purchase_failed",
        amountCents: 0,
        paymentId: payment.id,
        source: "online_purchase",
        createdAt: now
      });
    }

    await writeStore(store);
    return sendJson(res, 200, { booking, giftCard: publicGiftCard(giftCard), payment: publicPayment(payment) });
  }

  if (req.method === "POST" && url.pathname.startsWith("/api/payments/") && url.pathname.endsWith("/square-card")) {
    const paymentId = url.pathname.split("/")[3];
    const payment = store.payments.find(item => item.id === paymentId);
    if (!payment) return sendJson(res, 404, { error: "Payment not found." });
    if (payment.provider !== "square") return sendJson(res, 400, { error: "This payment is not using Square." });
    if (payment.status === "paid") {
      return sendJson(res, 200, {
        booking: store.bookings.find(item => item.id === payment.bookingId),
        giftCard: payment.giftCardId ? publicGiftCard(store.giftCards.find(item => item.id === payment.giftCardId)) : null,
        payment: publicPayment(payment)
      });
    }

    const booking = store.bookings.find(item => item.id === payment.bookingId);
    const giftCard = payment.giftCardId ? store.giftCards.find(item => item.id === payment.giftCardId) : null;
    if (!booking && !giftCard) return sendJson(res, 404, { error: "Payment target not found." });

    const payload = await parseBody(req);
    try {
      await createSquareCardPayment({
        payment,
        booking,
        sourceId: payload.sourceId
      });

      if (giftCard) {
        activateGiftCardPurchase(store, giftCard, payment);
      } else {
        await markBookingPaymentComplete(store, booking, payment);
      }

      await writeStore(store);
      return sendJson(res, 200, { booking, giftCard: publicGiftCard(giftCard), payment: publicPayment(payment) });
    } catch (error) {
      payment.status = "pending";
      payment.updatedAt = new Date().toISOString();
      payment.lastError = error.message || "Square payment failed.";
      if (booking) {
        booking.paymentStatus = "pending";
        booking.status = "pending_payment";
        booking.updatedAt = payment.updatedAt;
      }
      await writeStore(store);
      return sendJson(res, error.status || 502, { error: error.message || "Square payment failed." });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/square/webhook") {
    return sendJson(res, 200, {
      received: true,
      configured: Boolean(SQUARE_WEBHOOK_SIGNATURE_KEY),
      message: "Square webhook endpoint stub is ready; signature verification and event mapping will be enabled with Square credentials."
    });
  }

  if (req.method === "POST" && url.pathname === "/api/crm/customers") {
    const payload = await parseBody(req);
    if (!payload.customer || !payload.customer.email) {
      return sendJson(res, 400, { error: "Customer email is required." });
    }

    try {
      const crm = await syncCustomerToDrip(payload.customer, {
        source: payload.source || "manual_api",
        eventAction: payload.eventAction || "Shared customer with CRM",
        notes: payload.notes
      });
      return sendJson(res, crm.skipped ? 202 : 200, { crm });
    } catch (error) {
      return sendJson(res, error.status || 502, {
        error: error.message,
        details: error.payload || null
      });
    }
  }

  if (req.method === "PATCH" && url.pathname.startsWith("/api/bookings/")) {
    const bookingId = url.pathname.split("/").pop();
    const payload = await parseBody(req);
    const booking = store.bookings.find(item => item.id === bookingId);
    if (!booking) return sendJson(res, 404, { error: "Booking not found." });

    const allowedStatuses = new Set(["draft", "pending_payment", "paid", "failed", "confirmed", "checked_in", "in_progress", "drying", "ready_for_pickup", "completed", "cancelled", "no_show"]);
    if (payload.status && allowedStatuses.has(payload.status)) booking.status = payload.status;
    if (payload.waiverStatus && ["not_sent", "sent", "signed", "accepted_online"].includes(payload.waiverStatus)) {
      booking.waiverStatus = payload.waiverStatus;
      if (payload.waiverStatus === "signed") {
        const signedAt = new Date().toISOString();
        const existingWaivers = Array.isArray(booking.waivers) ? booking.waivers : [];
        if (!existingWaivers.some(waiver => waiver.type === "staff_verified")) {
          booking.waivers = [
            ...existingWaivers,
            {
              id: crypto.randomUUID(),
              bookingId: booking.id,
              type: "staff_verified",
              signerName: booking.customer?.name || "Guest",
              signerEmail: booking.customer?.email || "",
              signerPhone: booking.customer?.phone || "",
              signature: booking.customer?.name || "Staff verified",
              riskAccepted: true,
              acceptedTerms: true,
              photoReleaseAccepted: false,
              participants: Array.isArray(booking.participants) ? booking.participants : [],
              participantNames: Array.isArray(booking.participants) ? booking.participants.map(participant => participant.name).filter(Boolean) : [],
              signedAt,
              acceptedAt: signedAt,
              version: "staff-verification-v1"
            }
          ];
        }
      }
    }
    if (payload.paymentStatus && ["pending", "pay_in_store", "paid", "failed", "refunded"].includes(payload.paymentStatus)) {
      booking.paymentStatus = payload.paymentStatus;
      if (payload.paymentStatus === "paid") {
        recordExternalPayment(store, booking);
      }
    }
    if (typeof payload.notes === "string") booking.notes = payload.notes.trim();
    booking.updatedAt = new Date().toISOString();

    await writeStore(store);
    return sendJson(res, 200, { booking });
  }

  if (req.method === "PUT" && url.pathname === "/api/config") {
    const payload = await parseBody(req);
    if (payload.business) store.business = { ...store.business, ...payload.business };
    if (payload.site) store.site = { ...store.site, ...payload.site };
    if (Array.isArray(payload.resources)) store.resources = payload.resources;
    if (payload.schedule) store.schedule = {
      minNoticeMinutes: Number(payload.schedule.minNoticeMinutes ?? store.schedule?.minNoticeMinutes ?? 60),
      availabilityRules: Array.isArray(payload.schedule.availabilityRules) ? payload.schedule.availabilityRules : store.schedule?.availabilityRules || [],
      blackouts: Array.isArray(payload.schedule.blackouts) ? payload.schedule.blackouts : store.schedule?.blackouts || []
    };
    if (Array.isArray(payload.experiences)) store.experiences = payload.experiences;
    if (Array.isArray(payload.addOns)) store.addOns = payload.addOns;
    if (Array.isArray(payload.discounts)) store.discounts = payload.discounts;
    if (payload.policies) store.policies = { ...store.policies, ...payload.policies };
    await writeStore(store);
    return sendJson(res, 200, publicStore(store));
  }

  return sendJson(res, 404, { error: "Not found." });
}

async function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (PUBLIC_BOOKING_PROVIDER === "resova" && pathname === "/book.html") {
    return sendRedirect(res, bookingUrlForExperience(url.searchParams.get("experience")));
  }

  if (pathname === "/") pathname = "/index.html";
  if (!path.extname(pathname)) pathname = `${pathname}.html`;

  if (USE_DATABASE && ["/admin.html", "/employee.html"].includes(pathname)) {
    const user = await getSessionUser(req);
    const requiredRoles = pathname === "/admin.html" ? ["owner", "admin"] : ["owner", "admin", "employee"];
    if (!hasRole(user, requiredRoles)) {
      return sendRedirect(res, `/login.html?next=${encodeURIComponent(pathname)}`);
    }
  }

  const relativePath = pathname.replace(/^\/+/, "");
  const filePath = path.normalize(path.join(PUBLIC_DIR, relativePath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url);
    }
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Unexpected server error." });
  }
});

server.listen(PORT, () => {
  console.log(`Spin Art Booking running at http://localhost:${PORT}`);
  startReminderAutomation();
});
