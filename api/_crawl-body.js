// Crawlable body for share-shim pages: readable without JavaScript, replaced by the app on load.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clean = (html) => String(html || '')
  .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, '')
  .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');

export function injectCrawlBody(html, { kicker, title, summary, facts = [], bodyHtml = '' }) {
  const factList = facts.filter(([, v]) => v).map(([k, v]) => `<li><strong>${esc(k)}:</strong> ${esc(v)}</li>`).join('');
  const body = `<div data-shim-content><main><article>`
    + `<p>${esc(kicker)}</p><h1>${esc(title)}</h1>`
    + (summary ? `<p><strong>In short:</strong> ${esc(summary)}</p>` : '')
    + (factList ? `<ul>${factList}</ul>` : '')
    + clean(bodyHtml)
    + `</article></main></div>`;
  return html.replace(/<div id="root">\s*<\/div>/, `<div id="root">${body}</div>`);
}
