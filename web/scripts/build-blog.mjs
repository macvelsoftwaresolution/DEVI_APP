// Builds the public blog at https://devi.macvelsoftware.com/blog/ from Markdown files.
//
//   web/blog/posts/<slug>.md   one post: front matter (between --- lines) + Markdown body
//   web/blog/blog.css          shared style, copied to dist/blog/blog.css
//   web/blog/images/           post images, copied to dist/blog/images/
//
// Runs after `vite build` (npm run build) and writes only into dist/: dist/blog/index.html,
// dist/blog/<slug>/index.html and the blog URLs appended to dist/sitemap.xml. Nothing tracked in
// git is changed, so `git pull` on the server stays clean.
//
// Posts with `draft: true` are left out, unless BLOG_DRAFTS=1 (local preview for marketing review):
//   BLOG_DRAFTS=1 npm run build && npm run preview   →  http://localhost:3000/blog/
//
// The page has no JavaScript (the site CSP allows none inline) and loads nothing from outside.
// Every claim in a post must match the app, like the landing page (web/public/landing/index.html).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(WEB, 'blog');
const OUT = path.join(WEB, 'dist', 'blog');
const SITE = 'https://devi.macvelsoftware.com';
const PLAY = 'https://play.google.com/store/apps/details?id=com.macvelsoftware.devi';
const SHOW_DRAFTS = process.env.BLOG_DRAFTS === '1';
const REQUIRED = ['title', 'slug', 'date', 'category', 'summary'];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---- Front matter ----
const parseFile = (file) => {
  const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${path.basename(file)}: front matter (--- ... ---) missing`);
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z]+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^"(.*)"$/, '$1');
  }
  for (const k of REQUIRED) if (!meta[k]) throw new Error(`${path.basename(file)}: "${k}" missing in front matter`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(meta.slug)) throw new Error(`${path.basename(file)}: slug must be lowercase words joined by "-"`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) throw new Error(`${path.basename(file)}: date must be YYYY-MM-DD`);
  return { ...meta, draft: meta.draft === 'true', body: m[2] };
};

// ---- Markdown (small subset: ## / ###, paragraphs, - and 1. lists, > note, ![img](src "caption"), **bold**, *italic*, [link](url)) ----
const inline = (text) => {
  let s = esc(text);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const url = href.replace(/&amp;/g, '&');
    const outside = /^https?:\/\//.test(url) && !url.startsWith(SITE);
    if (!/^(https?:\/\/|\/|#|mailto:|tel:)/.test(url)) throw new Error(`Link not allowed: ${url}`);
    return `<a href="${esc(url)}"${outside ? ' rel="noopener"' : ''}>${label}</a>`;
  });
  return s;
};

const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const markdown = (md) => {
  const out = [];
  const lines = md.split('\n');
  let para = [];
  let list = null;
  const flushPara = () => { if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; };
  for (const line of lines) {
    const t = line.trim();
    let m;
    if (!t) { flushPara(); flushList(); continue; }
    if ((m = t.match(/^(#{2,3})\s+(.+)$/))) {
      flushPara(); flushList();
      const tag = m[1].length === 2 ? 'h2' : 'h3';
      out.push(`<${tag} id="${slugify(m[2])}">${inline(m[2])}</${tag}>`);
    } else if ((m = t.match(/^!\[([^\]]*)\]\((\S+?)(?:\s+"([^"]*)")?\)$/))) {
      flushPara(); flushList();
      if (!/^\/(blog|landing)\//.test(m[2])) throw new Error(`Image must be a file on this site (/blog/images/...): ${m[2]}`);
      out.push(`<figure><img src="${esc(m[2])}" alt="${esc(m[1])}" loading="lazy">${m[3] ? `<figcaption>${inline(m[3])}</figcaption>` : ''}</figure>`);
    } else if ((m = t.match(/^>\s?(.*)$/))) {
      flushPara(); flushList();
      out.push(`<aside class="note">${inline(m[1])}</aside>`);
    } else if ((m = t.match(/^[-*]\s+(.+)$/)) || (m = t.match(/^\d+\.\s+(.+)$/))) {
      flushPara();
      const tag = /^\d/.test(t) ? 'ol' : 'ul';
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push(m[1]);
    } else {
      flushList();
      para.push(t);
    }
  }
  flushPara(); flushList();
  return out.join('\n');
};

const readMinutes = (md) => Math.max(1, Math.round(md.split(/\s+/).filter(Boolean).length / 200));
const niceDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// ---- Shared page parts (same header, colours and footer as the landing page) ----
const head = ({ title, description, url, image, type }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<link rel="icon" type="image/png" href="/landing/icon-192.png">
<meta name="theme-color" content="#0b1020">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="DEVI Safety">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/blog/blog.css">
</head>
<body>
<header class="top">
  <div class="wrap nav">
    <a class="brand" href="/" aria-label="DEVI Safety home">
      <img src="/landing/devi-logo.webp" alt="" width="40" height="40">
      <b>DEVI</b><span>Safety</span>
    </a>
    <nav class="nav-links" aria-label="Main">
      <a href="/#how">How it works</a>
      <a href="/#guardians">For guardians</a>
      <a href="/blog/" aria-current="${type === 'website' ? 'page' : 'false'}">Blog</a>
      <a class="btn btn-gold btn-sm" href="${PLAY}" rel="noopener">Download</a>
    </nav>
  </div>
</header>
`;

const foot = `
<footer>
  <div class="wrap">
    <div class="foot">
      <div>
        <a class="brand" href="/" aria-label="DEVI Safety home">
          <img src="/landing/devi-logo.webp" alt="" width="40" height="40">
          <b>DEVI</b><span>Safety</span>
        </a>
        <p class="foot-about">A women safety app by Macvel Software Solutions Private Limited, India.</p>
      </div>
      <div>
        <h4>App</h4>
        <ul>
          <li><a href="${PLAY}" rel="noopener">Google Play</a></li>
          <li><a href="/#how">How it works</a></li>
          <li><a href="/blog/">Blog</a></li>
        </ul>
      </div>
      <div>
        <h4>Legal and support</h4>
        <ul>
          <li><a href="/terms/">Terms of use</a></li>
          <li><a href="/privacy/">Privacy policy</a></li>
          <li><a href="/delete-account/">Delete account</a></li>
        </ul>
      </div>
    </div>
    <p class="copy">© ${new Date().getUTCFullYear()} Macvel Software Solutions Private Limited. DEVI Safety is not an emergency service. In danger, call 112.</p>
  </div>
</footer>
</body>
</html>
`;

// Cover: the post's image, or a navy banner with the category when there is none
const cover = (p, cls) => p.cover
  ? `<img class="${cls}" src="${esc(p.cover)}" alt="${esc(p.coverAlt || '')}"${cls === 'card-img' ? ' loading="lazy"' : ''}>`
  : `<div class="${cls} cover-art" aria-hidden="true"><span>${esc(p.category)}</span></div>`;

const card = (p) => `
    <article class="post-card">
      <a href="/blog/${p.slug}/">
        ${cover(p, 'card-img')}
        <div class="card-body">
          <p class="eyebrow">${esc(p.category)}${p.draft ? ' · Draft' : ''}</p>
          <h2>${esc(p.title)}</h2>
          <p class="summary">${esc(p.summary)}</p>
          <p class="meta"><time datetime="${p.date}">${niceDate(p.date)}</time> · ${p.minutes} min read</p>
        </div>
      </a>
    </article>`;

const download = `
  <section class="download" aria-label="Get DEVI Safety">
    <div>
      <h2>Keep help one press away</h2>
      <p>Press SOS and the people you trust get your location on WhatsApp and an automated phone call.</p>
    </div>
    <a class="btn btn-gold" href="${PLAY}" rel="noopener">Download on Google Play</a>
  </section>`;

const indexPage = (posts) => head({
  title: 'DEVI Safety Blog – Women Safety Tips and Guides',
  description: 'Safety tips, guides for guardians and how DEVI Safety works, from the DEVI team.',
  url: `${SITE}/blog/`,
  image: `${SITE}/landing/og-image.jpg`,
  type: 'website',
}) + `
<main>
  <section class="blog-hero">
    <div class="wrap narrow">
      <p class="eyebrow">DEVI Safety blog</p>
      <h1>Safety tips and guides</h1>
      <p class="lead">Simple, practical advice for staying safe, choosing guardians and getting the most from DEVI.</p>
    </div>
  </section>
  <div class="wrap narrow post-list">
${posts.map(card).join('\n')}
  </div>
</main>
` + foot;

const postPage = (p, others) => head({
  title: `${p.title} – DEVI Safety Blog`,
  description: p.summary,
  url: `${SITE}/blog/${p.slug}/`,
  image: p.cover ? `${SITE}${p.cover}` : `${SITE}/landing/og-image.jpg`,
  type: 'article',
}) + `
<main>
  <article class="post">
    <header class="post-head wrap narrow">
      <a class="back" href="/blog/">← All posts</a>
      <p class="eyebrow">${esc(p.category)}${p.draft ? ' · Draft' : ''}</p>
      <h1>${esc(p.title)}</h1>
      <p class="meta">By ${esc(p.author || 'DEVI Team')} · <time datetime="${p.date}">${niceDate(p.date)}</time> · ${p.minutes} min read</p>
    </header>
    <div class="wrap narrow">
      ${cover(p, 'post-cover')}
      <div class="prose">
${markdown(p.body)}
      </div>
      <aside class="safety">
        <b>DEVI is not an emergency service.</b> It alerts the guardians you choose. In danger, also call
        <a href="tel:112">112</a> (emergency) or <a href="tel:181">181</a> (women's helpline).
      </aside>
${download}
    </div>
  </article>
${others.length ? `
  <section class="more">
    <div class="wrap narrow">
      <h2>More from the blog</h2>
      <div class="more-grid">
${others.map(card).join('\n')}
      </div>
    </div>
  </section>` : ''}
</main>
` + foot;

// ---- Build ----
const build = () => {
  if (!fs.existsSync(path.join(WEB, 'dist'))) throw new Error('dist/ not found: run vite build first');
  const files = fs.readdirSync(path.join(SRC, 'posts')).filter((f) => f.endsWith('.md'));
  const all = files.map((f) => parseFile(path.join(SRC, 'posts', f)));
  const slugs = new Set();
  for (const p of all) {
    if (slugs.has(p.slug)) throw new Error(`Two posts use the slug "${p.slug}"`);
    slugs.add(p.slug);
  }
  const posts = all
    .filter((p) => SHOW_DRAFTS || !p.draft)
    .map((p) => ({ ...p, minutes: readMinutes(p.body) }))
    .sort((a, b) => b.date.localeCompare(a.date));

  fs.rmSync(OUT, { recursive: true, force: true });
  if (!posts.length) {
    console.log(`📝 Blog: no published posts (${all.length} draft${all.length === 1 ? '' : 's'}), /blog/ not built`);
    return;
  }

  fs.mkdirSync(OUT, { recursive: true });
  fs.copyFileSync(path.join(SRC, 'blog.css'), path.join(OUT, 'blog.css'));
  if (fs.existsSync(path.join(SRC, 'images'))) fs.cpSync(path.join(SRC, 'images'), path.join(OUT, 'images'), { recursive: true });

  fs.writeFileSync(path.join(OUT, 'index.html'), indexPage(posts));
  for (const p of posts) {
    fs.mkdirSync(path.join(OUT, p.slug), { recursive: true });
    fs.writeFileSync(path.join(OUT, p.slug, 'index.html'), postPage(p, posts.filter((o) => o !== p).slice(0, 3)));
  }

  // Sitemap: published posts only (drafts never go in, even in a preview build)
  const sitemap = path.join(WEB, 'dist', 'sitemap.xml');
  const live = posts.filter((p) => !p.draft);
  if (fs.existsSync(sitemap) && live.length) {
    const urls = [`  <url><loc>${SITE}/blog/</loc></url>`, ...live.map((p) => `  <url><loc>${SITE}/blog/${p.slug}/</loc><lastmod>${p.date}</lastmod></url>`)];
    fs.writeFileSync(sitemap, fs.readFileSync(sitemap, 'utf8').replace('</urlset>', `${urls.join('\n')}\n</urlset>`));
  }
  console.log(`📝 Blog: ${posts.length} post${posts.length === 1 ? '' : 's'} built${SHOW_DRAFTS ? ' (drafts shown)' : ''}`);
};

build();
