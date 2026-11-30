// Local preview stand-in for the DC runtime (not published).
class DCLogic { constructor() { this.state = {}; } setState(p) { this.state = Object.assign({}, this.state, p); window.__dcRender && window.__dcRender(); } }
window.DCLogic = DCLogic;
document.addEventListener('DOMContentLoaded', () => {
  const host = document.querySelector('x-dc');
  const helmet = host.querySelector('helmet');
  if (helmet) { [...helmet.children].forEach(c => document.head.appendChild(c)); helmet.remove(); }
  const tpl = document.createElement('template'); tpl.innerHTML = host.innerHTML; host.innerHTML = '';
  host.style.display = 'block';
  const src = document.querySelector('script[data-dc-script]').textContent;
  const Comp = new Function('DCLogic', src + '\nreturn Component;')(DCLogic);
  const comp = new Comp();
  const look = (expr, scope) => { expr = expr.trim(); if (expr === 'true') return true; if (expr === 'false') return false;
    return expr.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope); };
  const sub = (str, scope) => str.replace(/\{\{([^}]+)\}\}/g, (m, e) => { const v = look(e, scope); return v == null ? '' : String(v); });
  function walk(node, scope, out) {
    if (node.nodeType === 3) { out.appendChild(document.createTextNode(sub(node.textContent, scope))); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'sc-if') { const m = node.getAttribute('value').match(/\{\{(.+)\}\}/); if (look(m[1], scope)) node.childNodes.forEach(c => walk(c, scope, out)); return; }
    if (tag === 'sc-for') { const m = node.getAttribute('list').match(/\{\{(.+)\}\}/); const as = node.getAttribute('as');
      (look(m[1], scope) || []).forEach(it => { const sc = Object.assign({}, scope, { [as]: it }); node.childNodes.forEach(c => walk(c, sc, out)); }); return; }
    const el = node.namespaceURI === 'http://www.w3.org/2000/svg' ? document.createElementNS(node.namespaceURI, node.tagName) : document.createElement(node.tagName);
    for (const a of node.attributes) {
      const m = a.value.match(/^\{\{([^}]+)\}\}$/);
      if (/^on/i.test(a.name) && m) { const fn = look(m[1], scope); if (typeof fn === 'function') el.addEventListener(a.name.slice(2).toLowerCase(), fn); continue; }
      el.setAttribute(a.name, sub(a.value, scope));
    }
    const kids = tag === 'template' ? node.content.childNodes : node.childNodes;
    kids.forEach(c => walk(c, scope, el));
    out.appendChild(el);
  }
  window.__dcRender = () => { const vals = comp.renderVals(); const frag = document.createDocumentFragment();
    tpl.content.childNodes.forEach(c => walk(c, vals, frag)); host.innerHTML = ''; host.appendChild(frag); };
  comp.componentDidMount && comp.componentDidMount();
  window.__dcRender();
});
