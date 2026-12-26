// Regenerate the static detail pages after editing data/experience-pages.json.
const fs = require("node:fs");
const path = require("node:path");
function renderPage(page,review){
  const e=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  const img=(item,attrs="")=>`<img src="/assets/${e(item.file)}" alt="${e(item.alt)}"${attrs ? " "+attrs:""}>`;
  const bookingTab = /^https:\/\/spinartnationraleigh\.resova\.us\//i.test(page.booking) ? ' target="_blank" rel="noopener" title="Opens in a new tab"' : "";
  const btn=(cls="")=>`<a class="detail-primary${cls?" "+cls:""}" href="${e(page.booking)}"${bookingTab}>${e(page.cta)} <span aria-hidden="true">→</span></a>`;
  const ribbon=[...page.ribbon,...Array.from({length:Math.max(0,7-page.ribbon.length)},()=>null)].map((item,i)=>{
    const label=i===0?(page.ribbonLabel||"Studio samples"):i===6&&!item?(page.placeholderLabel||"Customer photos soon"):"";
    const tag=label?`<span class="detail-artwork-label" aria-hidden="true">${e(label)}</span>`:"";
    if(!item) return `<div class="detail-artwork-tile detail-artwork-placeholder" role="img" aria-label="Photo placeholder"><span aria-hidden="true" class="detail-artwork-placeholder-icon"></span>${tag}</div>`;
    if(item.sample) return `<div class="detail-artwork-tile detail-artwork-sample detail-artwork-sample-${e(item.sample)}" role="img" aria-label="${e(item.alt)}">${tag}</div>`;
    return `<div class="detail-artwork-tile">${img(item,'loading="lazy"')}${tag}</div>`;
  }).join("\n      ");
  const facts=page.facts.map(([value,label,unit])=>`<div${unit?' class="detail-price"':""}><b>${e(value)}${unit?` <small>${e(unit)}</small>`:""}</b><span>${e(label)}</span></div>`).join("\n          ");
  const head=page.accent&&page.title.endsWith(page.accent)?e(page.title.slice(0,-page.accent.length))+"<span>"+e(page.accent)+"</span>":e(page.title);
  const steps=page.steps.map((s,i)=>`<li class="detail-step">
          <figure class="detail-step-photo${i===1?" detail-step-action":i===2?" detail-step-result":""}">
            ${img(s,'loading="lazy"')}${s.caption?`\n            <figcaption>${e(s.caption)}</figcaption>`:""}
          </figure>
          <div class="detail-step-copy">
            <h3>${e(s.title)}</h3>
            <p>${e(s.copy)}</p>
          </div>
        </li>`).join("\n        ");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${e(page.seo)} | Spin Art Raleigh</title>
  <meta name="description" content="${e(page.intro)} Book your experience at Spin Art Raleigh.">
  <link rel="stylesheet" href="/styles.css?v=33">
  <link rel="stylesheet" href="/experience-detail.css?v=8">
</head>
<body data-page="experience-detail" data-experience="${e(page.id)}">
  <header class="topbar detail-topbar">
    <a class="brand" href="/" aria-label="Spin Art Raleigh home">
      <span class="brand-mark"><img src="/assets/spin-art-logo.png" alt=""></span>
      <strong>Spin Art Raleigh</strong>
    </a>
    <nav aria-label="Primary navigation">
      <a class="detail-back" href="/#experiences">All experiences</a>
      <a class="nav-cta" href="${e(page.booking)}"${bookingTab}>${e(page.navCta || "Book Now")}</a>
    </nav>
  </header>
  <main>
    <section class="detail-hero" aria-labelledby="detail-title">
      ${img(page.hero,'class="detail-hero-photo" fetchpriority="high"')}
      <div class="detail-hero-shade"></div>
      <div class="detail-wrap detail-hero-content">
        <h1 id="detail-title">${head}</h1>
        <p class="detail-intro">${e(page.intro)}</p>
        <div class="detail-facts" aria-label="Experience information">
          ${facts}
        </div>
        ${btn()}
      </div>
    </section>
    <section class="detail-artwork-strip" aria-label="Studio photos and artwork; customer photo placeholders">
      ${ribbon}
    </section>
    <section class="detail-wrap detail-includes" aria-labelledby="detail-includes-title">
      <h2 id="detail-includes-title">What's included</h2>
      <ul class="detail-inclusion-list">
        ${page.included.map(item=>`<li>${e(item)}</li>`).join("\n        ")}
      </ul>${page.project?`\n      <p class="detail-project-note">${e(page.project)}</p>`:""}
    </section>
    <section class="detail-wrap detail-how" aria-labelledby="detail-how-title">
      <h2 id="detail-how-title">How it works</h2>
      <ol class="detail-steps">
        ${steps}
      </ol>
      <div class="detail-bottom">
        <details class="detail-visit-accordion">
          <summary>Know before you go<span class="detail-accordion-icon" aria-hidden="true"></span></summary>
          <ul class="detail-checklist">
            ${page.visit.map(item=>`<li>${item}</li>`).join("\n            ")}
          </ul>
        </details>
        ${btn("detail-final-book")}
      </div>
    </section>
    <section class="detail-wrap detail-social-proof" aria-labelledby="detail-review-title">
      <h2 id="detail-review-title">What studio guests say</h2>
      <figure class="detail-review">
        <figcaption class="detail-review-author">
          <span class="detail-review-avatar" aria-hidden="true">${e(review.author.slice(0,1).toUpperCase())}</span>
          <div class="detail-review-identity">
            <strong>${e(review.author)}</strong>
            <a href="${e(review.url)}" target="_blank" rel="noopener noreferrer">${e(review.source)} <span aria-hidden="true">↗</span></a>
          </div>
        </figcaption>
        <blockquote>“${e(review.quote)}”</blockquote>
      </figure>
    </section>
  </main>
</body>
</html>
`;
}
const { pages, review } = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/experience-pages.json"), "utf8"));
for (const page of pages) fs.writeFileSync(path.join(__dirname, "../public", page.slug + ".html"), renderPage(page, review));
