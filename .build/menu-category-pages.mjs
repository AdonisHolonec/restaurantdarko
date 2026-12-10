import fs from "node:fs/promises";
import path from "node:path";

const SITE = "https://restaurantorizontarad.website";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const safeJson = (value) => JSON.stringify(value).replace(/</g, "\\u003c");

const CATEGORY_IMAGES = {
  ciorbe: "orizont-menu-1",
  pizza: "orizont-menu-2",
  paste: "orizont-menu-2",
  desert: "orizont-menu-3"
};

function categoryUrl(slug) {
  return SITE + "/meniu/" + encodeURIComponent(slug) + "/";
}

function renderPage(category, allCategories, galleries) {
  const slug = String(category.id || "").trim();
  const name = String(category.name || "").trim();
  const items = (category.items || []).filter((item) => !item.hidden);
  const note = String(category.note || "").trim();
  const galleryKey = CATEGORY_IMAGES[slug];
  const image = galleryKey && galleries?.[galleryKey]?.[0]?.url
    ? galleries[galleryKey][0].url + "?w=1400&auto=format&fit=crop"
    : "";
  const description = "Consultă preparatele din categoria " + name +
    " la Restaurant Orizont din Arad. Vezi porțiile și prețurile actuale din meniu.";
  const menuItems = items.map((item) => ({
    "@type": "MenuItem",
    "name": String(item.n || ""),
    "offers": {
      "@type": "Offer",
      "price": Number(String(item.p || "").replace(",", ".")),
      "priceCurrency": "RON"
    },
    ...(item.g ? { "description": "Cantitate: " + String(item.g) } : {})
  }));
  const schema = {
    "@context": "https://schema.org",
    "@type": "Menu",
    "name": "Meniu " + name + " – Restaurant Orizont Arad",
    "url": categoryUrl(slug),
    "inLanguage": "ro-RO",
    "hasMenuSection": {
      "@type": "MenuSection",
      "name": name,
      ...(note ? { "description": note } : {}),
      "hasMenuItem": menuItems
    }
  };
  const rows = items.map((item) => `
    <li class="dish">
      <div class="dish-copy">
        <h2>${escapeHtml(item.n)}</h2>
        ${item.g ? `<p class="quantity">${escapeHtml(item.g)}</p>` : ""}
      </div>
      <p class="price">${escapeHtml(item.p)} lei</p>
    </li>`).join("");
  const categoryLinks = allCategories.filter((entry) => !entry.hidden && entry.id !== slug)
    .map((entry) => `<a href="/meniu/${encodeURIComponent(entry.id)}/">${escapeHtml(entry.name)}</a>`).join("");
  return `<!doctype html>
<html lang="ro">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(name)} în Arad | Meniu Restaurant Orizont</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="${escapeHtml(categoryUrl(slug))}">
<meta property="og:type" content="website">
<meta property="og:locale" content="ro_RO">
<meta property="og:site_name" content="Restaurant Orizont">
<meta property="og:title" content="${escapeHtml(name)} – Restaurant Orizont Arad">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(categoryUrl(slug))}">
${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ""}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=Instrument+Serif:ital@0;1&display=swap" rel="stylesheet">
<script type="application/ld+json">${safeJson(schema)}</script>
<style>
:root{color-scheme:light;--ink:#16191c;--deep:#0f1317;--cream:#f5f1e8;--paper:#fbf9f4;--muted:#6e675c;--line:#ded6c6;--accent:#a65c2a}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--cream);color:var(--ink);font-family:"Instrument Sans",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}a:hover{color:var(--accent)}.wrap{width:min(1160px,calc(100% - 48px));margin:auto}
header{background:var(--deep);color:var(--cream);padding:22px 0}.head{display:flex;align-items:center;justify-content:space-between;gap:24px}.brand{font-family:"Instrument Serif",Georgia,serif;font-size:26px}.brand span{color:#e8a879}.head nav{display:flex;gap:24px;font-size:13px;letter-spacing:.08em;text-transform:uppercase}
main{padding:64px 0 90px}.crumb{font-size:13px;color:var(--muted);margin-bottom:28px}.crumb a{text-decoration:underline;text-underline-offset:4px}
.hero{display:grid;grid-template-columns:1fr minmax(280px,.8fr);gap:54px;align-items:center;margin-bottom:54px}.eyebrow{font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:var(--accent);margin:0 0 20px}
h1{font:400 clamp(44px,7vw,76px)/.98 "Instrument Serif",Georgia,serif;letter-spacing:-.025em;margin:0 0 22px}.intro{font-size:17px;line-height:1.75;color:var(--muted);max-width:58ch;margin:0}.note{margin-top:20px;padding:14px 18px;border-left:2px solid var(--accent);background:rgba(255,255,255,.45);line-height:1.6}
.hero img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover}.menu{background:var(--paper);padding:clamp(24px,5vw,56px);border:1px solid var(--line)}.menu-top{display:flex;justify-content:space-between;align-items:end;gap:20px;padding-bottom:24px;border-bottom:1px solid var(--line)}.menu-top h2{font:400 34px/1.1 "Instrument Serif",Georgia,serif;margin:0}.menu-top p{font-size:12px;color:var(--muted);margin:0}
ul{list-style:none;padding:0;margin:0}.dish{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;padding:21px 0;border-bottom:1px solid var(--line)}.dish:last-child{border:0}.dish h2{font:500 17px/1.45 "Instrument Sans",sans-serif;margin:0}.quantity{font-size:13px;color:var(--muted);margin:6px 0 0}.price{white-space:nowrap;font-size:16px;font-weight:600;color:var(--accent);margin:2px 0 0}
.actions{display:flex;flex-wrap:wrap;gap:14px;margin-top:30px}.button{display:inline-flex;padding:14px 22px;border-radius:999px;background:var(--accent);color:white;font-size:13px;letter-spacing:.08em;text-transform:uppercase}.button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
.more{padding-top:60px}.more h2{font:400 32px "Instrument Serif",Georgia,serif}.links{display:flex;flex-wrap:wrap;gap:10px}.links a{padding:9px 14px;border:1px solid var(--line);border-radius:999px;font-size:13px}
footer{background:var(--deep);color:rgba(245,241,232,.72);padding:28px 0;font-size:13px}.foot{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap}
@media(max-width:760px){.head{align-items:flex-start;flex-direction:column}.head nav{flex-wrap:wrap;gap:14px}.hero{grid-template-columns:1fr;gap:28px}.hero img{max-height:300px}main{padding-top:40px}.dish{gap:14px}.dish h2{font-size:15px}.price{font-size:15px}.menu-top{align-items:flex-start;flex-direction:column}}
</style>
</head>
<body>
<header><div class="wrap head"><a class="brand" href="/">Restaurant <span>Orizont</span></a><nav><a href="/">Acasă</a><a href="/#meniu-complet">Meniul complet</a><a href="tel:+40740306758">Rezervări: 0740 306 758</a></nav></div></header>
<main class="wrap">
<p class="crumb"><a href="/">Acasă</a> / <a href="/#meniu-complet">Meniu</a> / ${escapeHtml(name)}</p>
<section class="hero">
<div><p class="eyebrow">Restaurant Orizont · Arad</p><h1>${escapeHtml(name)}</h1><p class="intro">${escapeHtml(description)}</p>${note ? `<p class="note">${escapeHtml(note)}</p>` : ""}<div class="actions"><a class="button" href="tel:+40740306758">Rezervă o masă</a><a class="button secondary" href="/#meniu-complet">Vezi meniul complet</a></div></div>
${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(name)} la Restaurant Orizont din Arad" width="1400" height="1050" fetchpriority="high">` : ""}
</section>
<section class="menu" aria-label="Preparatele din categoria ${escapeHtml(name)}">
<div class="menu-top"><h2>Preparatele din meniu</h2><p>${items.length} ${items.length === 1 ? "preparat" : "poziții"} · Prețuri în lei</p></div>
<ul>${rows}</ul>
</section>
<section class="more"><h2>Explorează și alte categorii</h2><nav class="links"><a href="/#meniu-complet">Meniu complet</a>${categoryLinks}</nav></section>
</main>
<footer><div class="wrap foot"><span>© 2026 Restaurant Orizont · Strada Sighișoara 6, Arad</span><span>Program bucătărie: 10:00–22:00 · <a href="tel:+40740306758">0740 306 758</a></span></div></footer>
</body></html>`;
}

export async function generateMenuCategoryPages({ outputDirectory, menu, galleries }) {
  const categories = (menu || []).filter((category) => !category.hidden && category.id && category.name);
  const sitemapPath = path.join(outputDirectory, "sitemap.xml");
  const sitemap = await fs.readFile(sitemapPath, "utf8");
  const existing = new Set([...sitemap.matchAll(/<loc>(.*?)<\\/loc>/g)].map((match) => match[1]));
  const urls = [];
  for (const category of categories) {
    const slug = String(category.id);
    const directory = path.join(outputDirectory, "meniu", slug);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, "index.html"), renderPage(category, categories, galleries), "utf8");
    const url = categoryUrl(slug);
    if (!existing.has(url)) urls.push(url);
  }
  if (urls.length) {
    const entries = urls.map((url) => `  <url><loc>${escapeHtml(url)}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`).join("\n");
    const updated = sitemap.replace("</urlset>", entries + "\n</urlset>");
    await fs.writeFile(sitemapPath, updated, "utf8");
  }
  console.log("SEO menu category pages generated:", categories.length, "pages;", urls.length, "added to sitemap.");
}
