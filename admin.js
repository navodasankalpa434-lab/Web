const $=id=>document.getElementById(id);let data;
async function api(url,opts={}){const r=await fetch(url,{...opts,headers:{...(opts.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(opts.headers||{})}});const d=await r.json();if(!r.ok)throw new Error(d.error||'Request failed');return d}
function msg(t,ok=false){$('adminMessage').textContent=t;$('adminMessage').className='message '+(ok?'success':'error')}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function load(){data=await api('/api/admin/data');$('siteTitle').value=data.title;$('siteSubtitle').value=data.subtitle;
$('stats').innerHTML=`<div class="stat">Products: ${data.products.length}</div><div class="stat">Access codes: ${data.codes.length}</div><div class="stat">Claims: ${data.claims.length}</div>`;
$('codeList').innerHTML=data.codes.map(c=>`<div class="item"><span><b>${esc(c.code)}</b><br>Uses ${c.used_count}/${c.max_uses} · ${c.active?'Active':'Disabled'}</span><button onclick="toggleCode(${c.id})">${c.active?'Disable':'Enable'}</button></div>`).join('');
$('productList').innerHTML=data.products.map(p=>`<div class="item"><span>${esc(p.name)}<br>Stock ${p.available} · Delivered ${p.delivered}</span><button onclick="removeProduct(${p.id})">Remove</button></div>`).join('');
$('stockProduct').innerHTML='<option value="">Select product</option>'+data.products.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');
$('claimsTable').innerHTML=data.claims.map(c=>`<tr><td>${esc(c.customer_name)}</td><td>${esc(c.phone)}</td><td>${esc(data.products.find(p=>p.id===c.product_id)?.name||'Product')}</td><td class="key-cell">${esc(c.delivered_key)}</td><td>${new Date(c.created_at).toLocaleString()}</td></tr>`).join('');
$('customersTable').innerHTML=data.customers.map(c=>{const claimed=c.claimed_at&&(!c.reset_at||new Date(c.claimed_at)>new Date(c.reset_at));return `<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${claimed?'Claimed':'Can claim'}</td><td><button class="reset-btn" onclick="resetCustomer(${c.id})">Reset</button></td></tr>`}).join('');
}
async function enter(){try{await api('/api/admin/login',{method:'POST',body:JSON.stringify({password:$('adminPassword').value})});$('loginBox').classList.add('hidden');$('dashboard').classList.remove('hidden');await load()}catch(e){msg(e.message)}}
$('loginBtn').onclick=enter;$('adminPassword').onkeydown=e=>{if(e.key==='Enter')enter()};
$('logoutBtn').onclick=async()=>{await api('/api/admin/logout',{method:'POST'});location.reload()};
$('createCode').onclick=async()=>{try{const d=await api('/api/admin/codes',{method:'POST',body:JSON.stringify({code:$('newCode').value,maxUses:$('maxUses').value})});$('newCode').value='';await load();msg(`Created access key: ${d.code} (maximum ${d.maxUses} claims)`,true)}catch(e){msg(e.message)}};
$('addProduct').onclick=async()=>{try{await api('/api/admin/products',{method:'POST',body:JSON.stringify({name:$('productName').value})});$('productName').value='';await load();msg('Product added.',true)}catch(e){msg(e.message)}};
$('addStock').onclick=async()=>{try{const d=await api('/api/admin/stock',{method:'POST',body:JSON.stringify({productId:$('stockProduct').value,keys:$('stockKeys').value})});$('stockKeys').value='';await load();msg(`${d.added} key(s) added to stock.`,true)}catch(e){msg(e.message)}};
$('saveSettings').onclick=async()=>{try{await api('/api/admin/settings',{method:'POST',body:JSON.stringify({title:$('siteTitle').value,subtitle:$('siteSubtitle').value})});msg('Website text updated.',true)}catch(e){msg(e.message)}};
$('uploadLogo').onclick=async()=>{try{const f=$('logoFile').files[0];if(!f)throw new Error('Choose an image first.');const form=new FormData();form.append('logo',f);await api('/api/admin/logo',{method:'POST',body:form});msg('Logo uploaded.',true)}catch(e){msg(e.message)}};
window.toggleCode=async id=>{try{await api(`/api/admin/codes/${id}/toggle`,{method:'POST'});await load()}catch(e){msg(e.message)}};
window.removeProduct=async id=>{if(!confirm('Remove this product and its stock?'))return;try{await api(`/api/admin/products/${id}`,{method:'DELETE'});await load()}catch(e){msg(e.message)}};
window.resetCustomer=async id=>{if(!confirm('Allow this customer to claim again?'))return;try{await api(`/api/admin/customers/${id}/reset`,{method:'POST'});await load();msg('Customer claim permission reset.',true)}catch(e){msg(e.message)}};
api('/api/admin/me').then(d=>{if(d.admin){$('loginBox').classList.add('hidden');$('dashboard').classList.remove('hidden');load().catch(e=>msg(e.message))}});
