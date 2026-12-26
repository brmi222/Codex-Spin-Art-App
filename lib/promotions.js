const fs = require("node:fs");
const path = require("node:path");
const { getPrisma } = require("./prisma");
const USE_DATABASE = Boolean(process.env.DATABASE_URL);
const CONFIG_KEY = "promotions-v1";
const METRIC_PREFIX = "promotion-event:";
const CONFIG_FILE = path.join(__dirname, "../data/promotions.local.json");
const METRICS_FILE = path.join(__dirname, "../data/promotion-metrics.local.json");
const EVENTS = ["popup_impression", "popup_dismissal", "banner_expand", "popup_click", "banner_click"];
const TYPES = ["special", "bundle", "seasonal", "announcement", "holiday-hours", "new-product"];
const PLACEMENTS = ["both", "popup", "banner"];
const STARTER = {
  id: "christmas-2026-gift-bundle", title: "Two art experiences for $100",
  body: "Up to a $150 value. Both experiences must be redeemed during the same appointment. Available while supplies last; no refunds or credits for unused value.",
  type: "seasonal", ctaLabel: "Shop the gift offer",
  ctaUrl: "https://spinartnationraleigh.resova.us/gift-voucher",
  imageUrl: "/assets/spin-art-pride-three-canvases-web.jpg",
  placement: "both", priority: 100, startsAt: "", endsAt: "2027-01-01T05:00:00.000Z", isActive: true
};
function readLocal(filename, fallback) {
  try { return JSON.parse(fs.readFileSync(filename, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
}
function writeLocal(filename, value) {
  const temp = filename + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(value, null, 2)); fs.renameSync(temp, filename);
}
const studioClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
function studioWallTime(date) {
  const p = Object.fromEntries(studioClock.formatToParts(date).map(p => [p.type, p.value]));
  return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute;
}
function dateValue(value) {
  if (value === "" || value == null) return "";
  if (typeof value !== "string" || value.length > 35) throw new Error("Enter a valid start and end time.");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    const wall = Date.parse(value + ":00Z");
    if (!Number.isFinite(wall)) throw new Error("Enter a valid Raleigh date and time.");
    for (const hours of [4, 5]) {
      const candidate = new Date(wall + hours * 3600000);
      if (studioWallTime(candidate) === value) return candidate.toISOString();
    }
    throw new Error("This time does not exist in Raleigh. Choose another time.");
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw new Error("Enter a valid date and time.");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Enter a valid date and time.");
  return date.toISOString();
}
function safeUrl(value, image = false) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.length > 1500 || /[\s\\\u0000-\u001f\u007f]/.test(raw)) throw new Error("Use a valid HTTPS or site-relative URL.");
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    if (image && !raw.startsWith("/assets/")) throw new Error("Choose an image in the site media library or use an HTTPS image URL.");
    return raw;
  }
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error("Use a valid HTTPS or site-relative URL."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("Only HTTPS or site-relative URLs are allowed.");
  return parsed.href;
}
function shortText(value, max) { return String(value || "").trim().slice(0, max); }
function normalizePromotion(item, strict = true) {
  if (!item || typeof item !== "object") throw new Error("Invalid promotion.");
  const id = shortText(item.id, 80);
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || ["__proto__", "constructor", "prototype"].includes(id)) throw new Error("Invalid promotion ID.");
  const type = item.type === "hours" ? "holiday-hours" : item.type;
  const p = {
    id, title: shortText(item.title, 100), body: shortText(item.body, 600),
    type: TYPES.includes(type) ? type : "special",
    ctaLabel: shortText(item.ctaLabel, 40), ctaUrl: safeUrl(item.ctaUrl), imageUrl: safeUrl(item.imageUrl, true),
    placement: PLACEMENTS.includes(item.placement) ? item.placement : "popup",
    priority: Number.isFinite(Number(item.priority)) ? Math.max(0, Math.min(1000, Math.round(Number(item.priority)))) : 0,
    startsAt: dateValue(item.startsAt), endsAt: dateValue(item.endsAt), isActive: item.isActive !== false
  };
  if (p.startsAt && p.endsAt && p.startsAt >= p.endsAt) throw new Error("The end time must be after the start time.");
  if (strict && !p.title) throw new Error("Every promotion needs a title.");
  if (strict && p.isActive && !p.body) throw new Error("Every active promotion needs a description.");
  if (strict && Boolean(p.ctaUrl) !== Boolean(p.ctaLabel)) throw new Error("Enter both the button label and booking link, or leave both blank.");
  if (strict && p.isActive && ["special","bundle","seasonal","new-product"].includes(p.type) && !p.ctaUrl) throw new Error("An active offer needs a booking link and button label.");
  return p;
}
function activePromotions(items, now = Date.now()) {
  return items.filter(p => p.isActive !== false && (!p.startsAt || Date.parse(p.startsAt) <= now) &&
    (!p.endsAt || Date.parse(p.endsAt) > now)).sort((a,b) => b.priority - a.priority || a.id.localeCompare(b.id));
}
async function siteSetting() {
  if (!USE_DATABASE) return readLocal(path.join(__dirname, "../data/store.json"), {}).site || {};
  const row = await getPrisma().siteSetting.findUnique({ where: { key: "site" } });
  return row?.value || {};
}
async function getPromotions() {
  let saved;
  if (USE_DATABASE) saved = (await getPrisma().siteSetting.findUnique({ where: { key: CONFIG_KEY } }))?.value;
  else saved = readLocal(CONFIG_FILE, null);
  if (Array.isArray(saved)) return saved;
  const site = await siteSetting();
  const legacy = Array.isArray(site.popups) ? site.popups : [];
  const items = legacy.flatMap(item => { try { return [normalizePromotion(item, false)]; } catch { return []; } });
  if (items.some(item => item.id === STARTER.id || (item.ctaUrl === STARTER.ctaUrl && /two|2 experiences/i.test(item.title)))) return items;
  return [...items, { ...STARTER }];
}
async function savePromotions(items) {
  if (!Array.isArray(items) || items.length > 50) throw new Error("Keep at most 50 promotions.");
  const normalized = items.map(item => normalizePromotion(item));
  if (new Set(normalized.map(item => item.id)).size !== normalized.length) throw new Error("Duplicate promotion ID.");
  if (USE_DATABASE) {
    await getPrisma().siteSetting.upsert({ where: { key: CONFIG_KEY }, create: { key: CONFIG_KEY, value: normalized }, update: { value: normalized } });
  } else writeLocal(CONFIG_FILE, normalized);
  return normalized;
}
async function promotionMedia() {
  const site = await siteSetting();
  const media = Array.isArray(site.media) ? site.media.filter(m => m.type === "image") : [];
  const options = [{title: "Spin art canvases", url: STARTER.imageUrl}, ...media];
  if (site.hero?.imageUrl) options.push({title: "Current hero image", url: site.hero.imageUrl});
  const seen = new Set();
  return options.flatMap(m => {
    try { const url = safeUrl(m.url, true); if (!url || seen.has(url)) return []; seen.add(url);
      return [{ title: shortText(m.title,100) || "Studio image", url }]; } catch { return []; }
  });
}
async function getMetrics() {
  const counts = Object.create(null);
  if (USE_DATABASE) {
    const rows = await getPrisma().siteSetting.findMany({ where: { key: { startsWith: METRIC_PREFIX } }, select: { key: true, value: true } });
    for (const row of rows) {
      const [id, event] = row.key.slice(METRIC_PREFIX.length).split(":");
      if (!EVENTS.includes(event)) continue;
      if (!counts[id]) counts[id] = Object.create(null);
      counts[id][event] = Number(row.value) || 0;
    }
  } else Object.assign(counts, readLocal(METRICS_FILE, {}));
  return counts;
}
async function countEvent(id, event) {
  if (typeof id !== "string" || !EVENTS.includes(event)) return false;
  const promotion = activePromotions(await getPromotions()).find(p => p.id === id);
  if (!promotion) return false;
  if (event.startsWith("popup_") && promotion.placement === "banner") return false;
  if (event.startsWith("banner_") && promotion.placement === "popup") return false;
  if (USE_DATABASE) {
    const key = METRIC_PREFIX + id + ":" + event;
    // Atomic parameterized counter, independent of reservation data.
    await getPrisma().$executeRaw`INSERT INTO "SiteSetting" ("key", "value", "updatedAt") VALUES (${key}, to_jsonb(1::bigint), CURRENT_TIMESTAMP) ON CONFLICT ("key") DO UPDATE SET "value" = to_jsonb(("SiteSetting"."value" #>> '{}')::bigint + 1), "updatedAt" = CURRENT_TIMESTAMP`;
  } else {
    const counts = readLocal(METRICS_FILE, {});
    counts[id] = counts[id] || {};
    counts[id][event] = (Number(counts[id][event]) || 0) + 1;
    writeLocal(METRICS_FILE, counts);
  }
  return true;
}
module.exports = { getPromotions, activePromotions, savePromotions, promotionMedia, getMetrics, countEvent, normalizePromotion, studioWallTime, dateValue };
