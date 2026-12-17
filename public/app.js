const $ = (s) => document.querySelector(s);
const API_BASE = (window.PORTFOLIO_API_URL || '').replace(/\/$/, '');
const esc = (value='') => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeLink = (value) => { try { const u = new URL(value); return ['http:','https:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };

async function loadPortfolio() {
  try {
    const res = await fetch(`${API_BASE}/api/content`, { cache: 'no-store', credentials: 'include' });
    if (!res.ok) throw new Error('Could not load portfolio content');
    const data = await res.json();
    const p = data.profile || {};
    document.title = `${p.name || 'Portfolio'} — ${p.role || 'Web Developer'}`;
    $('#heroName').textContent = (p.name || 'YOUR NAME').toUpperCase();
    $('#heroHeadline').textContent = p.headline || 'I build clean, useful digital experiences.';
    $('#heroBio').textContent = p.bio || '';
    $('#aboutBio').textContent = p.bio || '';
    $('#availability').textContent = (p.availability || 'AVAILABLE FOR SELECTED PROJECTS').toUpperCase();
    $('#location').textContent = (p.location || 'KOSOVO').toUpperCase();
    $('#contactLocation').textContent = `${p.location || ''} · Open to opportunities`;
    if (p.email) { $('#emailLink').href = `mailto:${encodeURIComponent(p.email)}`; $('#emailLink').innerHTML = `${esc(p.email)} <span>↗</span>`; }
    $('#skills').innerHTML = (data.skills || []).map(s => `<span>${esc(s)}</span>`).join('');
    $('#servicesList').innerHTML = (data.services || []).map((s,i) => `<article class="service-item"><span>${String(i+1).padStart(2,'0')}</span><div><h3>${esc(s.title)}</h3><p>${esc(s.description)}</p></div><b>↗</b></article>`).join('');
    const projects = data.projects || [];
    $('#projects').innerHTML = projects.map((p,i) => {
      const link = safeLink(p.url);
      return `<article class="project-card"><div class="project-visual ${i%2?'visual-two':'visual-one'}"><span>PROJECT / ${String(i+1).padStart(2,'0')}</span><b>${String(i+1).padStart(2,'0')}</b><i>↗</i></div><div class="project-meta"><div><h3>${esc(p.title)}</h3><p>${esc(p.category || 'Project')}</p></div>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(p.title)}">↗</a>` : '<span>↗</span>'}</div></article>`;
    }).join('');
    const socials = data.socials || {};
    $('#socialLinks').innerHTML = Object.entries(socials).filter(([,v]) => safeLink(v)).map(([k,v]) => `<a href="${esc(safeLink(v))}" target="_blank" rel="noopener noreferrer">${esc(k.toUpperCase())} ↗</a>`).join('');
  } catch (error) { console.error(error); }
}
$('#year').textContent = new Date().getFullYear();
$('#menuToggle').addEventListener('click', () => $('#nav').classList.toggle('open'));
document.querySelectorAll('#nav a').forEach(a => a.addEventListener('click', () => $('#nav').classList.remove('open')));
loadPortfolio();