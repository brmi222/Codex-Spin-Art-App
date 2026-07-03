const RESEND_API_KEY = process.env.RESEND_API_KEY || "";
const EMAIL_FROM = process.env.EMAIL_FROM || "";
const STAFF_NOTIFICATION_EMAIL = process.env.STAFF_NOTIFICATION_EMAIL || "";
const RESEND_API_URL = "https://api.resend.com/emails";

function isEmailConfigured() {
  return Boolean(RESEND_API_KEY && EMAIL_FROM);
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#039;");
}

function textToHtml(text) {
  return String(text || "")
    .split(/\n{2,}/)
    .map(paragraph => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function staffNotificationEmail(fallback = "") {
  return STAFF_NOTIFICATION_EMAIL || fallback;
}

async function sendEmail({ to, subject, text, html, idempotencyKey }) {
  if (!isEmailConfigured()) {
    return {
      skipped: true,
      reason: "Resend email is not configured. Set RESEND_API_KEY and EMAIL_FROM."
    };
  }
  if (!to) {
    return {
      skipped: true,
      reason: "No recipient email configured."
    };
  }

  const response = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {})
    },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: [to],
      subject,
      html: html || textToHtml(text),
      text
    })
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload.message || payload.error || `Resend failed with status ${response.status}.`;
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return {
    sent: true,
    provider: "resend",
    providerMessageId: payload.id,
    payload
  };
}

module.exports = {
  EMAIL_FROM,
  isEmailConfigured,
  sendEmail,
  staffNotificationEmail,
  textToHtml
};
