const $ = s => document.querySelector(s);
const API_BASE = (window.PORTFOLIO_API_URL || '').replace(/\/$/, '');
let current = null;
async function api(url, options={}) {
  const res = await fetch(`${API_BASE}${url}`, { ...options, credentials: 'include', headers: { 'Content-Type':'application/json', ...(options.headers||{}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function showEditor(data) {
  current = data;
  $('#loginView').hidden = true; $('#editorView').hidden = false;
  const f = $('#contentForm'); const p = data.profile || {};
  ['name','role','headline','bio','location','email','availability'].forEach(k => f.elements[k].value = p[k] || '');
  f.elements.skills.value = (data.skills || []).join('\n');
  f.elements.services.value = (data.services || []).map(x => `${x.title} | ${x.description}`).join('\n');
  f.elements.projects.value = (data.projects || []).map(x => `${x.title} | ${x.category} | ${x.description} | ${x.url}`).join('\n');
  ['github','linkedin','instagram'].forEach(k => f.elements[k].value = data.socials?.[k] || '');
}
async function checkSession() {
  try { const s = await api('/api/session'); if (s.authenticated) showEditor(await api('/api/content')); } catch {}
}
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#loginError').textContent = '';
  const fd = new FormData(e.currentTarget);
  try { await api('/api/login', {method:'POST', body:JSON.stringify({username:fd.get('username'),password:fd.get('password')})}); showEditor(await api('/api/content')); }
  catch(err) { $('#loginError').textContent = err.message; }
});
$('#logout').addEventListener('click', async () => { await api('/api/logout',{method:'POST'}); location.reload(); });
$('#contentForm').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.currentTarget;
  const lines = (s) => s.split('\n').map(x=>x.trim()).filter(Boolean);
  const split = (s,n) => { const a=s.split('|').map(x=>x.trim()); return {title:a[0]||'',category:a[1]||'',description:a[2]||'',url:a.slice(3).join('|')||''}; };
  const payload = {
    profile:Object.fromEntries(['name','role','headline','bio','location','email','availability'].map(k=>[k,f.elements[k].value])),
    skills:lines(f.elements.skills.value),
    services:lines(f.elements.services.value).map(x=>{const [title,...d]=x.split('|');return {title:title.trim(),description:d.join('|').trim()};}),
    projects:lines(f.elements.projects.value).map(x=>split(x,4)),
    socials:Object.fromEntries(['github','linkedin','instagram'].map(k=>[k,f.elements[k].value]))
  };
  try { await api('/api/content',{method:'PUT',body:JSON.stringify(payload)}); $('#saveMessage').textContent='Saved successfully. Your portfolio is updated.'; }
  catch(err) { $('#saveMessage').textContent=err.message; }
});
checkSession();