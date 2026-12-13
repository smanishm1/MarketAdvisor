const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const money = (n, precision = 0) => precision ? n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: precision, maximumFractionDigits: precision }) : usd.format(n);
const number = (n, digits = 2) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const sign = n => n > 0.0000001 ? "+" : n < -0.0000001 ? "−" : "";
const percent = (n, digits = 1, signed = true) => (signed ? sign(n) : n < 0 ? "−" : "") + number(Math.abs(n * 100), digits) + "%";
const pp = n => sign(n) + number(Math.abs(n * 100), 2) + " pp";
const gain = (n, digits = 0) => sign(n) + money(Math.abs(n), digits);
const tone = n => n > 0.0000001 ? "positive" : n < -0.0000001 ? "negative" : "neutral";
const showDate = (day, full = false) => new Date(day.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: full ? "long" : "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
const icon = (name, size = 18) => `<svg class="icon" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"><use href="/glyphs.svg#${name}"></use></svg>`;
const timeET = iso => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

export { money, number, sign, percent, pp, gain, tone, showDate, timeET, escapeHtml, icon };
