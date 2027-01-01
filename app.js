"use strict";
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>"&#"+c.charCodeAt(0)+";");
const num=s=>Math.min(Number(String(s).replace(/\D/g,""))||0,1e12);
const fmt=n=>Math.round(n).toLocaleString("vi-VN")+"đ";
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const pad=n=>String(n).padStart(2,"0");
const todayStr=()=>{const d=new Date();return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())};
const nowTime=()=>{const d=new Date();return pad(d.getHours())+":"+pad(d.getMinutes())};
const isTime=s=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const shift=(m,k)=>{const [y,mm]=m.split("-").map(Number),d=new Date(y,mm-1+k,1);return d.getFullYear()+"-"+pad(d.getMonth()+1)};
const daysIn=m=>{const [y,mm]=m.split("-").map(Number);return new Date(y,mm,0).getDate()};

const C=(id,name,group,icon)=>({id,name,group,icon});
const DEFAULT_CATS=[
C("nha","Nhà ở","fixed","🏠"),C("diennuoc","Điện nước","fixed","💡"),C("net","Internet, điện thoại","fixed","📶"),C("tragop","Trả góp","fixed","💳"),
C("an","Ăn uống","daily","🍜"),C("dilai","Đi lại","daily","🛵"),C("muasam","Mua sắm","daily","🛍️"),C("giaitri","Giải trí","daily","🎬"),C("suckhoe","Sức khỏe","daily","💊"),
C("hieuhi","Hiếu hỉ","daily","🧧"),C("phatsinh","Phát sinh","daily","📌"),C("chuyencho","Chuyển cho người khác","daily","🤝"),
C("luong","Lương","income","💰"),C("thuong","Thưởng","income","🎁"),C("lamthem","Làm thêm","income","🧰"),C("nhankhac","Người khác chuyển","income","📥")];

let S={tab:"home",month:todayStr().slice(0,7),cfg:{cats:DEFAULT_CATS},plans:{},tx:[],debts:null,ready:false,txReady:false};
let draft=null,store,unsubTx;

/* ---------- lưu trữ ---------- */
function localStore(){
  const KEY="so-chi-tieu-v1";let data={cfg:null,months:{},tx:{}};
  const raw=localStorage.getItem(KEY);
  if(raw){try{data=JSON.parse(raw)}catch(e){localStorage.setItem(KEY+"-loi",raw)}}
  let txCb,txMonth,cfgCb,plCb,debtCb;
  const inMonth=m=>Object.values(data.tx).filter(t=>t.month===m);
  const emit=()=>{if(txCb)txCb(inMonth(txMonth));if(debtCb)debtCb(inMonth("debt"))};
  /* ghi thành công mới cập nhật dữ liệu đang hiển thị */
  const commit=change=>{const next=JSON.parse(JSON.stringify(data));change(next);localStorage.setItem(KEY,JSON.stringify(next));data=next};
  return {
    watchCfg(cb){cfgCb=cb;cb(data.cfg)},watchPlans(cb){plCb=cb;cb({...data.months})},
    watchTx(m,cb){txCb=cb;txMonth=m;emit();return()=>{}},
    watchDebts(cb){debtCb=cb;cb(inMonth("debt"))},
    async setCfg(v){commit(d=>d.cfg=v);cfgCb(v)},
    async setPlan(m,v){commit(d=>d.months[m]=v);plCb({...data.months})},
    async setTx(t){commit(d=>d.tx[t.id]=t);emit()},
    async delTx(id){commit(d=>delete d.tx[id]);emit()},
    async allTx(){return Object.values(data.tx)}};
}
async function save(fn,ok){
  try{await fn();if(ok)toast(ok);return true}
  catch(e){toast("Chưa lưu được. Bộ nhớ có thể đã đầy hoặc bị chặn.");return false}
}

/* ---------- tính toán ---------- */
const cat=id=>S.cfg.cats.find(c=>c.id===id)||{id,name:"Khác",group:"daily",icon:"•"};
const cats=g=>S.cfg.cats.filter(c=>c.group===g&&!c.hidden);
const emptyPlan=()=>({income:0,savings:0,budgets:{},fixed:[]});
/* tháng chưa lập kế hoạch thì dùng lại kế hoạch gần nhất trước đó */
function planFor(m){
  if(S.plans[m])return {...emptyPlan(),...S.plans[m],saved:true};
  const prev=Object.keys(S.plans).filter(k=>k<m).sort().pop();
  return {...emptyPlan(),...(prev?S.plans[prev]:{}),saved:false,from:prev};
}
function calc(m=S.month,list=S.tx,p=planFor(m),today=todayStr()){
  const by={};let salary=0,extra=0,spent=0;
  for(const t of list){
    if(t.type==="in"){t.cat==="luong"?salary+=t.amount:extra+=t.amount}
    else{by[t.cat]=(by[t.cat]||0)+t.amount;spent+=t.amount}
  }
  const plannedFixed={};for(const f of p.fixed)plannedFixed[f.cat]=(plannedFixed[f.cat]||0)+f.amount;
  const fixedIds=new Set([...Object.keys(plannedFixed),...Object.keys(by).filter(id=>cat(id).group==="fixed")]);
  let reserved=0;for(const id of fixedIds)reserved+=Math.max(plannedFixed[id]||0,by[id]||0);
  const daily=Object.keys(by).filter(id=>!fixedIds.has(id)).reduce((a,id)=>a+by[id],0);
  const income=Math.max(p.income,salary)+extra;
  const left=income-p.savings-reserved-daily;
  const cur=today.slice(0,7),n=daysIn(m);
  const daysLeft=m<cur?0:m>cur?n:n-Number(today.slice(8))+1;
  const todaySpent=list.filter(t=>t.type==="out"&&t.date===today&&!fixedIds.has(t.cat)).reduce((a,t)=>a+t.amount,0);
  const perDay=daysLeft?Math.max(0,(left+todaySpent)/daysLeft):0;
  return {by,spent,income,reserved,daily,left,daysLeft,todaySpent,perDay,savings:p.savings};
}

/* ---------- màn hình ---------- */
const level=r=>r>1?"bad":r>=.8?"warn":"";
const bar=(v,max)=>{const r=max?v/max:v?2:0;return `<div class="bar"><i class="${level(r)}" style="width:${Math.min(100,r*100)}%"></i></div>`};
const svg=d=>`<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC={
  out:svg('<path d="M5 12h14"/>'),in:svg('<path d="M12 5v14M5 12h14"/>'),
  send:svg('<path d="M7 17 17 7M9 7h8v8"/>'),recv:svg('<path d="M17 7 7 17M15 17H7V9"/>'),
  lend:svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9 10h5M9 14h5"/>'),people:svg('<circle cx="9" cy="8" r="3"/><path d="M3 20c0-4 3-6 6-6s6 2 6 6M16 6a3 3 0 0 1 0 6M18 15c2 1 3 3 3 5"/>'),
  budget:svg('<path d="M4 20V10M12 20V4M20 20v-7"/>'),plan:svg('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>'),
  hist:svg('<path d="M5 6h14M5 12h14M5 18h9"/>'),set:svg('<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>')};
const isBank=t=>t.method==="bank";
const txRow=t=>{const c=cat(t.cat),more=[t.date.slice(8)+"/"+t.date.slice(5,7)+(t.time?" "+t.time:""),isBank(t)?"Chuyển khoản":"",t.who,t.note].filter(Boolean).map(esc).join(" · ");return `<button class="tx" data-a="edit" data-v="${esc(t.id)}"><span class="ico">${esc(c.icon)}</span><span class="grow">${esc(c.name)}<br><span class="mute">${more}</span></span><b class="${t.type==="in"?"good":""}">${t.type==="in"?"+":"−"}${fmt(t.amount)}</b></button>`};
const act=(v,cls,icon,name,desc)=>`<button class="tile act ${cls}" data-a="add" data-v="${v}">${icon}<b>${name}</b><small>${desc}</small></button>`;
const go=(a,v,icon,name,desc)=>`<button class="tile" data-a="${a}" data-v="${v}">${icon}<b>${name}</b><small>${desc}</small></button>`;
const sum=l=>l.reduce((a,t)=>a+t.amount,0);
const byNewest=(a,b)=>b.date.localeCompare(a.date)||(b.time||"").localeCompare(a.time||"")||b.id.localeCompare(a.id);
const sorted=()=>[...S.tx].sort(byNewest);

const remain=d=>Math.max(0,d.amount-(d.paid||0));
const owed=l=>l.reduce((a,d)=>a+remain(d),0);
const debtRow=d=>{const done=!remain(d),info=[dmy(d.date),done?d.note:"",d.paid&&!done?"đã trả "+fmt(d.paid):""].filter(Boolean).map(esc).join(" · ");return `<button class="tx" data-a="debt" data-v="${esc(d.id)}"><span class="grow">${esc(done?d.who:d.note||"Cho mượn")}<br><span class="mute">${info}</span></span><b class="${done?"good":""}">${done?"Đã trả "+fmt(d.amount):fmt(remain(d))}</b></button>`};
const views={
home(){
  const p=planFor(S.month),k=calc();
  let h=`<div class="top"><div>${k.daysLeft?"Còn được tiêu trong tháng":"Kết quả cuối tháng"}</div><div class="hero">${fmt(k.left)}</div>`;
  if(k.left<0)h+=`<div><b>Đã vượt ${fmt(-k.left)}</b>${p.savings?", đang lấn vào tiền tiết kiệm":""}</div>`;
  else if(k.daysLeft){
    h+=`<div>${S.month===todayStr().slice(0,7)?"Mức tiêu hôm nay":"Mức tiêu mỗi ngày"}: <b>${fmt(k.perDay)}</b>, còn ${k.daysLeft} ngày</div>`;
    if(S.month===todayStr().slice(0,7)){const r=k.perDay-k.todaySpent;h+=`<div>${r<0?"Hôm nay đã vượt "+fmt(-r):"Hôm nay còn "+fmt(r)}</div>`}
  }
  h+=`</div>`;
  if(!p.saved)h+=`<button class="tile wide" data-a="plan">${IC.plan}<b>Lập kế hoạch tháng</b><small>${p.from?"Đang dùng số liệu tháng "+Number(p.from.slice(5))+"/"+p.from.slice(0,4)+". Bấm để xem lại và lưu.":"Nhập lương, khoản cố định và tiền tiết kiệm để tính mức tiêu mỗi ngày."}</small></button>`;
  h+=`<h2>Ghi khoản mới</h2><div class="g2">${act("out","t-out",IC.out,"Chi tiền","Tiền mặt")}${act("in","t-in",IC.in,"Thu tiền","Tiền mặt")}${act("out-bank","t-out",IC.send,"Chuyển khoản đi","Trả qua ngân hàng")}${act("in-bank","t-in",IC.recv,"Nhận chuyển khoản","Tiền vào ngân hàng")}<button class="tile" data-a="newdebt">${IC.lend}<b>Ghi nợ</b><small>Cho mượn, ứng trước</small></button><button class="tile" data-a="tab" data-v="debt">${IC.people}<b>Ai đang nợ tôi</b><span>${fmt(owed(S.debts||[]))}</span></button></div>`;
  h+=`<h2>Chi theo danh mục</h2><p class="mute">Bấm vào ô để xem lịch sử hoặc ghi khoản mới.</p><div class="g3">${cats("daily").map(c=>{const b=p.budgets[c.id]||0,v=k.by[c.id]||0,l=b?level(v/b):"";return `<button class="tile cat ${l}" data-a="opencat" data-v="${esc(c.id)}"><span class="emo">${esc(c.icon)}</span><span>${esc(c.name)}</span><b>${fmt(v)}</b>${b?`<small class="${l}">${v>b?"Vượt "+fmt(v-b):"Đã dùng "+Math.round(v/b*100)+"%"}</small>`:""}</button>`}).join("")}</div>`;
  const due=p.fixed.filter(f=>!S.tx.some(t=>t.fixedId===f.id));
  if(due.length)h+=`<h2>Khoản cố định chưa trả</h2><div class="g2">${due.map(f=>`<button class="tile" data-a="pay" data-v="${esc(f.id)}"><span class="emo">${esc(cat(f.cat).icon)}</span><b>${esc(f.name)}</b><span>${fmt(f.amount)}</span><small>Hạn ngày ${f.day}. Bấm khi đã trả</small></button>`).join("")}</div>`;
  h+=`<h2>Xem và thiết lập</h2><div class="g2">${go("tab","budget",IC.budget,"Ngân sách","Hạn mức từng danh mục")}${go("plan","",IC.plan,"Kế hoạch tháng","Lương, tiết kiệm, cố định")}${go("tab","hist",IC.hist,"Lịch sử",S.tx.length+" khoản tháng này")}${go("tab","set",IC.set,"Cài đặt","Danh mục, sao lưu")}</div>`;
  return h;
},
cat(){
  const c=cat(S.cat),l=sorted().filter(t=>t.cat===c.id),b=c.group==="daily"?planFor(S.month).budgets[c.id]||0:0,v=sum(l),inn=c.group==="income";
  return `<button class="btn2 back" data-a="tab" data-v="${S.back||"home"}">‹ Quay lại</button><div class="top"><div>${esc(c.icon)} ${esc(c.name)}: ${inn?"đã thu":"đã chi"} trong tháng</div><div class="hero">${fmt(v)}</div><div>${l.length} khoản${b?` · hạn mức ${fmt(b)} · ${v>b?"vượt "+fmt(v-b):"còn "+fmt(b-v)}`:""}</div></div><button class="btn" data-a="addcat" data-v="${esc(c.id)}">Ghi khoản mới</button><div class="card" style="margin-top:12px"><h2>Lịch sử</h2>${l.length?l.map(txRow).join(""):`<div class="mute">Tháng này chưa có khoản nào. Bấm ‹ › ở trên để xem tháng khác.</div>`}</div>`;
},
debt(){
  const l=[...(S.debts||[])].sort(byNewest),open=l.filter(remain),done=l.filter(d=>!remain(d)),by={};
  open.forEach(d=>{const k=d.who.toLowerCase();(by[k]=by[k]||[]).push(d)});
  return `<button class="btn2 back" data-a="tab" data-v="home">‹ Quay lại</button><div class="top"><div>Người khác đang nợ bạn</div><div class="hero">${fmt(owed(open))}</div><div>${Object.keys(by).length} người · không trừ vào tiền được tiêu</div></div><button class="btn" data-a="newdebt" style="margin-bottom:12px">Ghi khoản nợ mới</button>${S.debts?Object.values(by).sort((a,b)=>owed(b)-owed(a)).map(x=>`<div class="card"><div class="row"><b>${esc(x[0].who)}</b><b>${fmt(owed(x))}</b></div>${x.map(debtRow).join("")}</div>`).join("")||`<div class="card mute">Không ai đang nợ bạn.</div>`:`<div class="card mute">Đang tải…</div>`}${done.length?`<div class="card"><h2>Đã trả xong</h2>${done.map(debtRow).join("")}</div>`:""}`;
},
bank(){
  const l=sorted().filter(isBank),ins=l.filter(t=>t.type==="in"),outs=l.filter(t=>t.type==="out"),i=sum(ins),o=sum(outs);
  const days=[...new Set(l.map(t=>t.date))];
  const box=(n,v,c,cls)=>`<div class="tile act ${cls}"><span>${n}</span><b class="big">${fmt(v)}</b><small>${c} lần</small></div>`;
  let h=`<h2>Tổng kết chuyển khoản</h2><div class="g2">${box("Tiền đi",o,outs.length,"t-out")}${box("Tiền về",i,ins.length,"t-in")}</div><div class="card" style="margin-top:10px"><div class="row"><span>Chênh lệch (về trừ đi)</span><b class="${i<o?"bad":"good"}">${i<o?"−":"+"}${fmt(Math.abs(i-o))}</b></div></div>`;
  h+=`<div class="g2">${act("out-bank","t-out",IC.send,"Ghi tiền đi","Vừa chuyển cho ai đó")}${act("in-bank","t-in",IC.recv,"Ghi tiền về","Vừa nhận được")}</div><h2>Lịch sử theo ngày</h2>`;
  if(!l.length)return h+`<div class="card mute">Tháng này chưa có khoản chuyển khoản nào.</div>`;
  return h+days.map(d=>{const x=l.filter(t=>t.date===d),a=sum(x.filter(t=>t.type==="out")),b=sum(x.filter(t=>t.type==="in"));return `<div class="card"><div class="row"><b>Ngày ${d.slice(8)}/${d.slice(5,7)}</b><span class="mute">${[a?"Đi "+fmt(a):"",b?"Về "+fmt(b):""].filter(Boolean).join(" · ")}</span></div>${x.map(t=>`<button class="tx" data-a="edit" data-v="${esc(t.id)}"><b class="time">${esc(t.time||"--:--")}</b><span class="grow">${t.type==="in"?"Tiền về":"Tiền đi"}${t.who||t.note?`<br><span class="mute">${[t.who,t.note].filter(Boolean).map(esc).join(" · ")}</span>`:""}</span><b class="${t.type==="in"?"good":""}">${t.type==="in"?"+":"−"}${fmt(t.amount)}</b></button>`).join("")}</div>`}).join("");
},
hist(){
  const quick=[["month","Cả tháng"],["today","Hôm nay"],["yday","Hôm qua"],["week","7 ngày qua"]];
  return `<div class="card"><h2>Tìm theo ngày</h2><div class="g2">${quick.map(([v,n])=>`<button class="seg ${quickOn(v)?"on":""}" data-a="range" data-v="${v}" aria-pressed="${quickOn(v)}">${n}</button>`).join("")}</div><div class="g2"><div><label for="from">Từ ngày</label><input id="from" type="date" value="${S.from||""}"></div><div><label for="to">Đến ngày</label><input id="to" type="date" value="${S.to||""}"></div></div></div><div class="card"><input id="q" type="search" placeholder="Tìm tên người, ghi chú, danh mục" aria-label="Tìm giao dịch" value="${esc(S.q||"")}"><label for="fc">Danh mục</label><select id="fc"><option value="">Tất cả</option>${S.cfg.cats.map(c=>`<option value="${esc(c.id)}" ${S.fc===c.id?"selected":""}>${esc(c.name)}</option>`).join("")}</select></div><div class="card" id="list">${histList()}</div>`;
},
budget(){
  const p=planFor(S.month),k=calc();
  const list=cats("daily");
  const total=list.reduce((a,c)=>a+(p.budgets[c.id]||0),0);
  return `<div class="card"><h2>Ngân sách theo danh mục</h2>${list.map(c=>{const b=p.budgets[c.id]||0,v=k.by[c.id]||0;return `<div class="row"><span>${esc(c.icon)} ${esc(c.name)}</span><span class="${b?level(v/b):""}">${fmt(v)}${b?" / "+fmt(b):""}</span></div>${b?bar(v,b):`<div class="mute" style="margin-bottom:10px">Chưa đặt hạn mức</div>`}`}).join("")}<div class="row"><span>Tổng hạn mức</span><b>${fmt(total)}</b></div></div><button class="btn" data-a="plan">Sửa kế hoạch tháng</button>`;
},
report(){
  const k=calc(),out=S.tx.filter(t=>t.type==="out");
  const ins=S.tx.filter(t=>t.type==="in"),io=(n,l,cls)=>`<div class="tile ${cls}"><span>${n}</span><b class="big">${fmt(sum(l))}</b><small>${l.length} khoản</small><small>Tiền mặt ${fmt(sum(l.filter(t=>!isBank(t))))}</small><small>Chuyển khoản ${fmt(sum(l.filter(isBank)))}</small></div>`;
  const net=sum(ins)-sum(out),group=(l,ttl)=>{const by={};l.forEach(t=>by[t.cat]=(by[t.cat]||0)+t.amount);const tot=sum(l);return tot?`<div class="card"><h2>${ttl}</h2><p class="mute">Bấm vào từng mục để xem lịch sử.</p>${Object.entries(by).sort((a,b)=>b[1]-a[1]).map(([id,v])=>`<button class="line" data-a="opencat" data-v="${esc(id)}"><span class="row"><span>${esc(cat(id).icon)} ${esc(cat(id).name)} <span class="mute">${Math.round(v/tot*100)}%</span></span><b>${fmt(v)} ›</b></span><span class="bar"><i style="width:${v/tot*100}%"></i></span></button>`).join("")}</div>`:""};
  const flow=`<h2>Tiền vào và tiền ra</h2><div class="g2">${io("Tiền vào",ins,"act t-in")}${io("Tiền ra",out,"act t-out")}</div><div class="card" style="margin-top:10px"><div class="row"><span>Chênh lệch (vào trừ ra)</span><b class="${net<0?"bad":"good"}">${net<0?"−":"+"}${fmt(Math.abs(net))}</b></div><p class="mute" style="margin:6px 0 0">Chỉ tính các khoản đã ghi thực tế.</p></div>`;
  const sumCard=`<div class="card"><h2>So với kế hoạch</h2>${[["Thu nhập (gồm lương dự kiến)",k.income],["Khoản cố định (đã giữ lại)",k.reserved],["Tiết kiệm",k.savings],["Chi hằng ngày",k.daily],["Còn lại",k.left]].map(([a,b])=>`<div class="row"><span>${a}</span><b>${fmt(b)}</b></div>`).join("")}</div>`;
  if(!out.length)return flow+group(ins,"Tiền vào theo mục")+sumCard+`<div class="card mute">Tháng này chưa có khoản chi nào để báo cáo.</div>`;
  const days=Array(daysIn(S.month)).fill(0);out.forEach(t=>days[Number(t.date.slice(8))-1]+=t.amount);
  const max=Math.max(...days),top=days.indexOf(max)+1;
  return flow+group(out,"Tiền ra theo mục")+group(ins,"Tiền vào theo mục")+sumCard+`<div class="card"><h2>Chi theo ngày</h2><div class="days" role="img" aria-label="Cao nhất ngày ${top}: ${fmt(max)}">${days.map((v,i)=>`<i style="height:${v/max*100}%" title="Ngày ${i+1}: ${fmt(v)}"></i>`).join("")}</div><div class="row mute"><span>Ngày 1</span><span>Ngày ${days.length}</span></div><p class="mute">Chi nhiều nhất: ngày ${top}, ${fmt(max)}.</p></div>`;
},
set(){
  const groups={fixed:"Cố định",daily:"Hằng ngày",income:"Thu nhập"};
  return `<div class="card"><h2>Danh mục</h2>${Object.entries(groups).map(([g,n])=>`<label>${n}</label><div class="g3">${cats(g).map(c=>`<button class="tile cat" data-a="cat" data-v="${esc(c.id)}"><span class="emo">${esc(c.icon)}</span><span>${esc(c.name)}</span></button>`).join("")}</div>`).join("")}<p><button class="btn2" data-a="cat">Thêm danh mục</button></p></div><div class="card"><h2>Sao lưu dữ liệu</h2><p class="mute">File sao lưu chứa mọi giao dịch và kế hoạch. Dữ liệu chỉ nằm trên máy này, nên hãy sao lưu định kỳ.</p><button class="btn" data-a="backup">Tạo file sao lưu</button><label for="file">Khôi phục từ file sao lưu</label><input id="file" type="file" accept=".json,application/json"></div><div class="mute">Tháng tính từ ngày 1 đến hết tháng. Phiên bản 1/1 (2).</div>`;
}};

const addDays=(s,k)=>{const [y,m,d]=s.split("-").map(Number),x=new Date(y,m-1,d+k);return x.getFullYear()+"-"+pad(x.getMonth()+1)+"-"+pad(x.getDate())};
const quickRange=v=>{const t=todayStr();return v==="today"?[t,t]:v==="yday"?[addDays(t,-1),addDays(t,-1)]:v==="week"?[addDays(t,-6),t]:["",""]};
const quickOn=v=>{const [a,b]=quickRange(v);return (S.from||"")===a&&(S.to||"")===b};
const ranged=()=>!!(S.from||S.to);
const dmy=s=>s.split("-").reverse().join("/");
function histList(){
  if(ranged()&&!S.all)return `<div class="mute">Đang tìm…</div>`;
  const q=(S.q||"").toLowerCase();
  let [a,b]=[S.from||"",S.to||""];if(a&&b&&a>b)[a,b]=[b,a];
  const src=ranged()?[...S.all].sort(byNewest).filter(t=>(!a||t.date>=a)&&(!b||t.date<=b)):sorted();
  const l=src.filter(t=>(!S.fc||t.cat===S.fc)&&(!q||(t.note+" "+(t.who||"")+" "+cat(t.cat).name).toLowerCase().includes(q)));
  const when=!ranged()?"Tháng "+Number(S.month.slice(5))+"/"+S.month.slice(0,4):a&&b?(a===b?"Ngày "+dmy(a):dmy(a)+" đến "+dmy(b)):a?"Từ "+dmy(a):"Đến "+dmy(b);
  const total=type=>sum(l.filter(t=>t.type===type));
  const top=`<div class="row"><b>${when}</b><span class="mute">${l.length} khoản</span></div><div class="row"><span>Tiền ra</span><b>${fmt(total("out"))}</b></div><div class="row" style="margin-bottom:8px"><span>Tiền vào</span><b class="good">${fmt(total("in"))}</b></div>`;
  return top+(l.length?l.map(txRow).join(""):`<div class="mute">Không có giao dịch nào.</div>`);
}
/* tìm theo ngày phải đọc mọi tháng, không chỉ tháng đang xem */
let rangeRun=0;
async function loadRange(){
  const run=++rangeRun;
  const paint=()=>{if(S.tab==="hist"&&$("#list"))$("#list").innerHTML=histList()};
  if(!ranged()){S.all=null;return paint()}
  try{const all=await store.allTx();if(run!==rangeRun)return;S.all=all.filter(t=>t.type!=="lend");paint()}
  catch(e){toast("Chưa tìm được. Thử lại sau.")}
}
function render(){
  const [y,m]=S.month.split("-");$("#title").textContent="Tháng "+Number(m)+"/"+y;
  document.querySelectorAll("nav [data-v]").forEach(b=>b.classList.toggle("on",b.dataset.v===(S.tab==="cat"?S.back:S.tab)));
  if(!S.ready||!S.txReady){$("#view").innerHTML=`<div class="card mute">Đang tải dữ liệu…</div>`;return}
  const f=document.activeElement,keep=f&&f.id==="q";
  if(keep){$("#list").innerHTML=histList();if(ranged())loadRange();return}
  $("#view").innerHTML=views[S.tab]();
  if(S.tab==="hist"&&ranged())loadRange();
}
function watchMonth(){
  if(unsubTx)unsubTx();S.tx=[];S.txReady=false;render();
  const m=S.month;unsubTx=store.watchTx(m,l=>{if(m!==S.month)return;S.tx=l;S.txReady=true;render()});
}

/* ---------- bảng nhập ---------- */
function open(html){$("#panel").innerHTML=html;$("#sheet").hidden=false}
function close(){$("#sheet").hidden=true;draft=null}
const moneyInput=(id,v,cls="")=>`<input id="${id}" class="${cls}" data-money inputmode="numeric" autocomplete="off" placeholder="0" value="${v?v.toLocaleString("vi-VN"):""}">`;
const head=t=>`<div class="row"><h2 style="margin:0">${t}</h2><button class="icon" data-a="close" aria-label="Đóng">×</button></div>`;

function txSheet(){
  const d=draft,inn=d.type==="in",bank=d.method==="bank";
  const list=inn?cats("income"):cats("daily").concat(cats("fixed"));
  const seg=(a,v,on,t)=>`<button class="seg ${on?"on":""}" data-a="${a}" data-v="${v}" aria-pressed="${on}">${t}</button>`;
  open(head(d.id?"Sửa giao dịch":inn?(bank?"Nhận chuyển khoản":"Thu tiền"):(bank?"Chuyển khoản đi":"Chi tiền"))
  +`<label for="amt">Số tiền (đ)</label>${moneyInput("amt",d.amount,"money")}<div class="g3 quick">${[10,20,50,100,200,500].map(n=>`<button class="seg" data-a="plus" data-v="${n*1000}">+${n}.000</button>`).join("")}</div>
  ${bank&&!inn?`<details><summary>Phân loại (không bắt buộc)</summary>`:`<label>${bank?"Phân loại (nếu là lương, hãy chọn ô Lương)":"Danh mục"}</label>`}<div class="g3" id="pick">${list.map(c=>`<button class="tile cat ${d.cat===c.id?"on":""}" data-a="pick" data-v="${esc(c.id)}" aria-pressed="${d.cat===c.id}"><span class="emo">${esc(c.icon)}</span><span>${esc(c.name)}</span></button>`).join("")}</div>${bank&&!inn?"</details>":""}
  <label>Loại</label><div class="g2">${seg("type","out",!inn,"Chi ra")}${seg("type","in",inn,"Thu vào")}</div>
  <label>Hình thức</label><div class="g2">${seg("method","cash",!bank,"Tiền mặt")}${seg("method","bank",bank,"Chuyển khoản")}</div>
  ${bank?`<label for="who">${inn?"Người chuyển":"Người nhận"} (không bắt buộc)</label><input id="who" maxlength="80" value="${esc(d.who||"")}">`:""}
  <div class="g2"><div><label for="date">Ngày</label><input id="date" type="date" value="${d.date}"></div><div><label for="time">Giờ</label><input id="time" type="time" value="${esc(d.time||"")}"></div></div><label for="note">Ghi chú</label><input id="note" maxlength="200" value="${esc(d.note)}">
  <div class="stick"><button class="btn" data-a="savetx">Lưu</button></div>${d.id?`<button class="btn2 bad" data-a="deltx">Xóa giao dịch</button>`:""}`);
}
const readTx=()=>{draft.amount=num($("#amt").value);draft.date=$("#date").value;draft.time=$("#time").value;draft.note=$("#note").value.trim();if($("#who"))draft.who=$("#who").value.trim()};
const redraw=()=>{const y=$("#panel").scrollTop;txSheet();$("#panel").scrollTop=y};
function debtSheet(){
  const d=draft.d;
  open(head(d.id?"Khoản nợ":"Ghi nợ")+`<label for="dwho">Ai nợ bạn</label><input id="dwho" maxlength="80" value="${esc(d.who)}"><label for="damt">Số tiền (đ)</label>${moneyInput("damt",d.amount,"money")}${d.id?`<label for="dpaid">Đã trả lại (đ)</label>${moneyInput("dpaid",d.paid)}`:""}<label for="ddate">Ngày cho nợ</label><input id="ddate" type="date" value="${d.date}"><label for="dnote">Ghi chú</label><input id="dnote" maxlength="200" value="${esc(d.note)}"><p class="mute">Khoản này được theo dõi riêng, không trừ vào tiền được tiêu.</p><div class="stick"><button class="btn" data-a="savedebt">Lưu</button></div>${d.id?`<div class="g2">${remain(d)?`<button class="btn2" data-a="paidall">Đã trả hết</button>`:""}<button class="btn2 bad" data-a="deltx">Xóa khoản nợ</button></div><p></p>`:""}`);
}
async function putDebt(d,msg){close();await save(()=>store.setTx(d),msg)}
function readDebt(){
  const d={...draft.d,who:$("#dwho").value.trim(),amount:num($("#damt").value),date:$("#ddate").value,note:$("#dnote").value.trim()};
  if($("#dpaid"))d.paid=num($("#dpaid").value);
  if(!d.who)return toast("Nhập tên người nợ.");
  if(!d.amount)return toast("Nhập số tiền lớn hơn 0.");
  if(!isDate(d.date))return toast("Chọn ngày cho nợ.");
  d.paid=Math.min(d.paid||0,d.amount);d.id=d.id||uid();
  return d;
}
function planSheet(){
  const p=draft.plan,opts=sel=>cats("fixed").map(c=>`<option value="${esc(c.id)}" ${c.id===sel?"selected":""}>${esc(c.name)}</option>`).join("")+`<option value="__new" ${sel==="__new"?"selected":""}>✏️ Tự ghi…</option>`;
  open(head("Kế hoạch tháng "+Number(S.month.slice(5)))+`<label for="inc">Lương dự kiến (đ)</label>${moneyInput("inc",p.income)}<label for="sav">Muốn tiết kiệm (đ)</label>${moneyInput("sav",p.savings)}<h2 style="margin:18px 0 0">Khoản cố định</h2>${p.fixed.map((f,i)=>`<div class="card" data-f="${i}"><label>Tên khoản</label><input class="fn" maxlength="60" value="${esc(f.name)}"><label>Số tiền (đ)</label>${moneyInput("fa"+i,f.amount,"fa")}<label>Danh mục</label><select class="fc" aria-label="Danh mục">${opts(f.cat)}</select><div class="fnew" ${f.cat==="__new"?"":"hidden"}><label>Tên danh mục tự ghi</label><input class="fcn" maxlength="40" placeholder="Ví dụ: Học phí, Gửi xe" aria-label="Tên danh mục tự ghi" value="${esc(f.newCat||"")}"></div><label>Ngày đến hạn</label><input class="fd" inputmode="numeric" value="${f.day}"><button class="btn2 bad" data-a="rmfix" data-v="${i}" style="margin-top:10px">Bỏ khoản này</button></div>`).join("")}<p><button class="btn2" data-a="addfix">Thêm khoản cố định</button></p><h2>Hạn mức hằng ngày</h2>${cats("daily").map(c=>`<label for="b_${esc(c.id)}">${esc(c.icon)} ${esc(c.name)}</label>${moneyInput("b_"+esc(c.id),p.budgets[c.id])}`).join("")}<p><button class="btn" data-a="saveplan">Lưu kế hoạch</button></p>`);
}
function readPlan(){
  const p=draft.plan;p.income=num($("#inc").value);p.savings=num($("#sav").value);
  document.querySelectorAll("[data-f]").forEach(el=>{const f=p.fixed[el.dataset.f];f.name=el.querySelector(".fn").value.trim();f.amount=num(el.querySelector(".fa").value);f.cat=el.querySelector(".fc").value;f.newCat=el.querySelector(".fcn").value.trim();f.day=Math.min(daysIn(S.month),Math.max(1,num(el.querySelector(".fd").value)))});
  for(const c of cats("daily")){const el=document.getElementById("b_"+c.id);if(el){const v=num(el.value);if(v)p.budgets[c.id]=v;else delete p.budgets[c.id]}}
}
function catSheet(c){
  draft={kind:"cat",id:c&&c.id};
  open(head(c?"Sửa danh mục":"Thêm danh mục")+`<label for="cn">Tên</label><input id="cn" maxlength="40" value="${c?esc(c.name):""}"><label for="ci">Biểu tượng</label><input id="ci" maxlength="4" value="${c?esc(c.icon):"📁"}">${c?"":`<label for="cg">Nhóm</label><select id="cg"><option value="daily">Hằng ngày</option><option value="fixed">Cố định</option><option value="income">Thu nhập</option></select>`}<p><button class="btn" data-a="savecat">Lưu</button></p>${c&&c.id!=="luong"?`<button class="btn2 bad" data-a="hidecat">Ẩn danh mục</button>`:""}`);
}
let toastT;function toast(m){$("#toast").textContent=m;clearTimeout(toastT);toastT=setTimeout(()=>$("#toast").textContent="",3000)}

async function backup(){
  try{
    const data=JSON.stringify({app:"so-chi-tieu",v:1,cfg:S.cfg,months:S.plans,tx:await store.allTx()});
    const file=new File([data],"so-chi-tieu-"+todayStr()+".json",{type:"application/json"});
    if(navigator.canShare&&navigator.canShare({files:[file]}))return await navigator.share({files:[file]});
    const a=document.createElement("a");a.href=URL.createObjectURL(file);a.download=file.name;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }catch(e){if(e.name!=="AbortError")toast("Chưa tạo được file sao lưu.")}
}
const isMonth=s=>/^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const isDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&isMonth(s.slice(0,7));
async function restore(file){
  let d;try{d=JSON.parse(await file.text());if(d.app!=="so-chi-tieu"||!Array.isArray(d.tx)||!Array.isArray(d.cfg.cats))throw 0}catch(e){return toast("File này không phải file sao lưu của app.")}
  draft={kind:"restore",d};
  open(head("Khôi phục dữ liệu")+`<p>File có ${d.tx.length} giao dịch. Mục trùng sẽ bị ghi đè bằng bản trong file, mục khác được giữ nguyên.</p><button class="btn" data-a="dorestore">Khôi phục</button>`);
}
async function doRestore(d){
  close();toast("Đang khôi phục…");
  await save(async()=>{
    await store.setCfg(d.cfg);
    for(const [m,p] of Object.entries(d.months||{}))if(isMonth(m))await store.setPlan(m,p);
    for(const t of d.tx)if(/^[a-z0-9]+$/i.test(t.id)&&isDate(t.date))await store.setTx(t.type==="lend"?{id:t.id,type:"lend",month:"debt",who:String(t.who||""),amount:num(t.amount),paid:num(t.paid||0),date:t.date,note:String(t.note||"")}:{id:t.id,type:t.type==="in"?"in":"out",amount:num(t.amount),cat:String(t.cat),date:t.date,month:t.date.slice(0,7),note:String(t.note||""),method:t.method==="bank"?"bank":"cash",who:String(t.who||""),time:isTime(t.time)?t.time:"",...(t.fixedId?{fixedId:String(t.fixedId)}:{})});
  },"Đã khôi phục xong.");
}

const defaultDate=()=>todayStr().startsWith(S.month)?todayStr():S.month+"-01";
const freshTime=()=>{const n=todayStr().startsWith(S.month)?nowTime():"";return {time:n,openedAt:n}};
/* chuyển khoản không cần chọn danh mục */
const defCat=(type,m)=>m!=="bank"?"":type==="in"?"nhankhac":"chuyencho";
const newTx=()=>({type:"out",amount:0,cat:"",method:"cash",who:"",date:defaultDate(),...freshTime(),note:""});
const actions={
  tab(v){S.tab=v;render();scrollTo(0,0)},
  prev(){S.month=shift(S.month,-1);watchMonth()},next(){S.month=shift(S.month,1);watchMonth()},
  add(v="out"){const [type,m]=v.split("-");draft={kind:"tx",...newTx(),type,method:m||"cash",cat:defCat(type,m)};txSheet()},
  addcat(v){draft={kind:"tx",...newTx(),type:cat(v).group==="income"?"in":"out",cat:v};txSheet()},
  opencat(v){S.back=S.tab==="cat"?S.back:S.tab;S.cat=v;S.tab="cat";render();scrollTo(0,0)},
  range(v){[S.from,S.to]=quickRange(v);S.all=null;render();loadRange()},
  newdebt(){draft={kind:"debt",d:{type:"lend",month:"debt",who:"",amount:0,paid:0,date:todayStr(),note:""}};debtSheet()},
  debt(v){const d=(S.debts||[]).find(x=>x.id===v);if(d){draft={kind:"debt",id:d.id,d:{...d}};debtSheet()}},
  async savedebt(){const d=readDebt();if(d)await putDebt(d,"Đã lưu khoản nợ.")},
  async paidall(){const d=readDebt();if(d)await putDebt({...d,paid:d.amount},"Đã đánh dấu trả hết.")},
  edit(v){const t=S.tx.concat(S.all||[]).find(x=>x.id===v);if(t){draft={kind:"tx",...t};txSheet()}},
  close,
  type(v){if(draft.type===v)return;readTx();draft.type=v;draft.cat=defCat(v,draft.method);redraw()},
  method(v){readTx();draft.method=v;draft.cat=draft.cat||defCat(draft.type,v);redraw()},
  pick(v){draft.cat=v;document.querySelectorAll("#pick .tile").forEach(b=>{const on=b.dataset.v===v;b.classList.toggle("on",on);b.setAttribute("aria-pressed",on)})},
  plus(v){const i=$("#amt");i.value=num(String(num(i.value)+Number(v))).toLocaleString("vi-VN")},
  async savetx(){
    readTx();const {kind,openedAt,...t}=draft;
    /* chưa sửa giờ thì lấy đúng lúc bấm Lưu */
    if(!t.id&&openedAt&&t.time===openedAt&&t.date===todayStr())t.time=nowTime();
    if(!isTime(t.time))t.time="";
    if(!t.amount)return toast("Nhập số tiền lớn hơn 0.");
    if(!t.cat)return toast("Chọn một ô danh mục.");
    if(!isDate(t.date))return toast("Chọn ngày cho giao dịch.");
    if(t.method!=="bank")t.who="";
    t.id=t.id||uid();t.month=t.date.slice(0,7);close();
    await save(()=>store.setTx(t),t.month===S.month?"Đã lưu.":"Đã lưu vào tháng "+Number(t.month.slice(5))+".");
    if(ranged())loadRange();
  },
  async deltx(){
    const b=$('[data-a="deltx"]');if(!b.dataset.sure){b.dataset.sure=1;b.textContent="Bấm lần nữa để xóa";return}
    const id=draft.id;close();await save(()=>store.delTx(id),"Đã xóa.");
    if(ranged())loadRange();
  },
  async pay(v){
    const f=planFor(S.month).fixed.find(x=>x.id===v);if(!f)return;
    const date=todayStr().startsWith(S.month)?todayStr():S.month+"-"+pad(f.day);
    draft={kind:"tx",type:"out",amount:f.amount,cat:f.cat,method:"bank",who:"",date,...freshTime(),note:f.name,fixedId:f.id};txSheet();
  },
  plan(){const {saved,from,...p}=planFor(S.month);draft={kind:"plan",plan:JSON.parse(JSON.stringify(p))};planSheet()},
  addfix(){readPlan();draft.plan.fixed.push({id:uid(),name:"",amount:0,cat:(cats("fixed")[0]||{id:"nha"}).id,day:1});planSheet()},
  rmfix(v){readPlan();draft.plan.fixed.splice(Number(v),1);planSheet()},
  async saveplan(){
    readPlan();const p=draft.plan;
    if(p.fixed.some(f=>!f.name||!f.amount))return toast("Mỗi khoản cố định cần có tên và số tiền.");
    if(p.fixed.some(f=>f.cat==="__new"&&!f.newCat))return toast("Nhập tên danh mục tự ghi.");
    /* danh mục tự ghi: dùng lại nếu đã có tên đó, chưa có thì tạo mới */
    const list=S.cfg.cats.map(c=>({...c}));let added=false;
    for(const f of p.fixed){
      if(f.cat==="__new"){
        let c=list.find(x=>x.group==="fixed"&&x.name.toLowerCase()===f.newCat.toLowerCase());
        if(!c){c=C(uid(),f.newCat,"fixed","📝");list.push(c);added=true}
        else if(c.hidden){delete c.hidden;added=true}
        f.cat=c.id;
      }
      delete f.newCat;
    }
    const m=S.month;close();
    await save(async()=>{if(added)await store.setCfg({cats:list});await store.setPlan(m,p)},"Đã lưu kế hoạch.");
  },
  cat(v){catSheet(v&&cat(v))},
  async savecat(){
    const name=$("#cn").value.trim();if(!name)return toast("Nhập tên danh mục.");
    const icon=$("#ci").value.trim()||"📁",list=S.cfg.cats.map(c=>({...c}));
    if(draft.id)Object.assign(list.find(c=>c.id===draft.id),{name,icon});else list.push(C(uid(),name,$("#cg").value,icon));
    close();await save(()=>store.setCfg({cats:list}),"Đã lưu.");
  },
  async hidecat(){const id=draft.id;close();await save(()=>store.setCfg({cats:S.cfg.cats.map(c=>c.id===id?{...c,hidden:true}:{...c})}),"Đã ẩn danh mục.")},
  backup,
  dorestore(){doRestore(draft.d)}
};
addEventListener("click",e=>{
  if(e.target.id==="sheet")return close();
  const b=e.target.closest("[data-a]");if(b&&S.ready)actions[b.dataset.a](b.dataset.v);
});
addEventListener("input",e=>{
  const t=e.target;
  if(t.hasAttribute("data-money")){const v=num(t.value);t.value=v?v.toLocaleString("vi-VN"):""}
  if(t.id==="q"){S.q=t.value;$("#list").innerHTML=histList()}
});
addEventListener("change",e=>{
  if(e.target.classList.contains("fc")){const n=e.target.parentElement.querySelector(".fnew");n.hidden=e.target.value!=="__new";if(!n.hidden)n.querySelector("input").focus()}
  if(e.target.id==="from"||e.target.id==="to"){
    /* chọn một ngày là xem ngay ngày đó */
    const one=e.target.id==="from"&&(!S.to||S.to===S.from);
    S[e.target.id]=e.target.value;if(one)S.to=S.from;S.all=null;render();loadRange();
  }
  if(e.target.id==="fc"){S.fc=e.target.value;$("#list").innerHTML=histList()}
  if(e.target.id==="file"&&e.target.files[0]){restore(e.target.files[0]);e.target.value=""}
});
addEventListener("keydown",e=>{if(e.key==="Escape")close()});

function start(){
  try{store=localStore()}catch(e){$("#view").innerHTML=`<div class="card warn">Trình duyệt đang chặn lưu dữ liệu. Hãy tắt chế độ duyệt riêng tư.</div>`;return}
  let gotCfg=false,gotPlans=false;
  const ready=()=>{if(gotCfg&&gotPlans)S.ready=true;render()};
  store.watchCfg(c=>{if(c&&c.cats)S.cfg={...c,cats:c.cats.concat(DEFAULT_CATS.filter(d=>!c.cats.some(x=>x.id===d.id)))};gotCfg=true;ready()});
  store.watchPlans(p=>{S.plans=p;gotPlans=true;ready()});
  watchMonth();
  store.watchDebts(l=>{S.debts=l;render()});
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();
  if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js");
}
start();
