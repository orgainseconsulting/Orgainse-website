/**
 * GET /api/seo-health?target=current|live  (admin only)
 * Checks each public page's served HTML, plus published blog posts, newsletter issues and job openings.
 */
import { securityHeaders } from '../_middleware/security.js';
import { requireAdmin } from '../_middleware/verify-admin.js';
import { getDb } from '../_auth-utils.js';

const LIVE = 'https://www.orgainse.com';
const PAGES = [
  ['/', 'Home'], ['/about', 'About'], ['/services', 'Services'], ['/products', 'Products'],
  ['/contact', 'Contact'], ['/ai-assessment', 'AI Assessment'], ['/roi-calculator', 'ROI Calculator'],
  ['/smart-calendar', 'Smart Calendar'], ['/blog', 'Blog'], ['/newsletter', 'Newsletter'],
  ['/careers', 'Careers'], ['/privacy', 'Privacy Policy'], ['/terms', 'Terms of Service'],
];
const NO_FAQ = new Set(['/privacy', '/terms']);

const pick = (html, re) => (html.match(re) || [])[1] || '';
const metaContent = (html, attr, name) => {
  const tag = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]).find((t) => new RegExp(`${attr}=["']${name}["']`, 'i').test(t)) || '';
  return (tag.match(/content="([^"]*)"/i) || tag.match(/content='([^']*)'/i) || [])[1] || '';
};
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function checkHtml(html, path, status) {
  const title = decode(pick(html, /<title[^>]*>([\s\S]*?)<\/title>/i).trim());
  const description = decode(metaContent(html, 'name', 'description'));
  const canonical = pick(html, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i);
  const ogImage = metaContent(html, 'property', 'og:image');
  const types = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)]
    .flatMap((m) => { try { const d = JSON.parse(m[1]); return (Array.isArray(d) ? d : [d]).map((x) => x['@type']); } catch { return ['(invalid)']; } });
  const checks = [
    { key: 'status', label: 'Page loads', ok: status === 200, note: `HTTP ${status}` },
    { key: 'title', label: 'Title', ok: title.length >= 10 && title.length <= 70, note: title ? `${title.length} characters` : 'Missing' },
    { key: 'description', label: 'Description', ok: description.length >= 50 && description.length <= 170, note: description ? `${description.length} characters` : 'Missing' },
    { key: 'canonical', label: 'Canonical link', ok: !!canonical, note: canonical || 'Missing' },
    { key: 'h1', label: 'Main heading', ok: /<h1[\s>]/i.test(html), note: /<h1[\s>]/i.test(html) ? 'Present' : 'Not in the HTML' },
    { key: 'summary', label: 'In-short summary', ok: /data-testid="ai-summary"/.test(html), note: /data-testid="ai-summary"/.test(html) ? 'Present' : 'Not in the HTML' },
    { key: 'structured', label: 'Structured data', ok: types.length > 0 && !types.includes('(invalid)'), note: types.length ? [...new Set(types)].join(', ') : 'None' },
    { key: 'share', label: 'Share image', ok: !!ogImage, note: ogImage ? 'Present' : 'Missing' },
  ];
  if (!NO_FAQ.has(path)) checks.push({ key: 'faq', label: 'FAQs', ok: types.includes('FAQPage'), note: types.includes('FAQPage') ? 'Present' : 'No FAQ data' });
  return { title, checks };
}

async function checkPage(base, [path, name]) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    const r = await fetch(`${base}${path}`, { signal: ctrl.signal, headers: { 'User-Agent': 'orgainse-seo-health', Accept: 'text/html' } });
    clearTimeout(t);
    const html = await r.text();
    return { path, name, status: r.status, ...checkHtml(html, path, r.status) };
  } catch (e) {
    return { path, name, status: 0, title: '', checks: [{ key: 'fetch', label: 'Page loads', ok: false, note: e?.name === 'AbortError' ? 'Timed out' : 'Could not load' }] };
  }
}

const itemChecks = (doc, { summaryField, bodyField }) => {
  const desc = doc.seo_description || doc[summaryField] || '';
  return [
    { key: 'title', label: 'Title', ok: !!doc.title && (doc.seo_title || doc.title).length <= 70, note: `${(doc.seo_title || doc.title || '').length} characters` },
    { key: 'description', label: 'Description', ok: desc.length >= 50 && desc.length <= 200, note: desc ? `${desc.length} characters` : 'Missing' },
    { key: 'summary', label: 'In-short summary', ok: !!doc[summaryField], note: doc[summaryField] ? 'Present' : `Add a ${summaryField.replace('_', ' ')}` },
    { key: 'body', label: 'Body text', ok: String(doc[bodyField] || '').replace(/<[^>]*>/g, ' ').trim().split(/\s+/).length >= 80, note: 'At least 80 words' },
  ];
};

async function checkItems() {
  const db = await getDb();
  const sources = [
    ['blog', 'Blog post', 'blog_posts', { status: 'published' }, { summaryField: 'excerpt', bodyField: 'content_html' }],
    ['newsletter', 'Newsletter issue', 'newsletter_issues', { status: { $in: ['published', 'sent'] } }, { summaryField: 'excerpt', bodyField: 'content_html' }],
    ['careers', 'Job opening', 'job_postings', { status: 'published' }, { summaryField: 'summary', bodyField: 'about_role' }],
  ];
  const out = [];
  for (const [section, kind, col, filter, fields] of sources) {
    const docs = await db.collection(col).find(filter, { projection: { _id: 0, slug: 1, title: 1, seo_title: 1, seo_description: 1, excerpt: 1, summary: 1, content_html: 1, about_role: 1 } }).limit(200).toArray();
    for (const d of docs) out.push({ path: `/${section}/${d.slug}`, name: d.title, kind, checks: itemChecks(d, fields) });
  }
  return out;
}

export default async function handler(req, res) {
  securityHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = /^(localhost|127\.)/.test(host) ? 'http' : 'https';
  const base = req.query?.target === 'live' ? LIVE : `${proto}://${host}`;

  try {
    const [pages, items] = await Promise.all([Promise.all(PAGES.map((p) => checkPage(base, p))), checkItems()]);
    return res.status(200).json({ base, checked_at: new Date().toISOString(), pages, items });
  } catch (e) {
    console.error('seo-health error:', e?.message);
    return res.status(500).json({ error: 'Search health check failed' });
  }
}
