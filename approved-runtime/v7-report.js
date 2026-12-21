import {saleFacts} from './commerce-facts.js';
import {currencyCode} from './upgrade-state.js';
import {appLanguage,formatNumber as num} from './i18n.js';

const localDay=value=>{
  const date=new Date(value);
  return Number.isFinite(date.getTime())?[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-'):'';
};
const t=(ar,fr)=>appLanguage()==='fr'?fr:ar;
const point=()=>({revenue:0,paid:0,due:0,profit:0,count:0});
const colours=['#147970','#345486','#b46b19','#3978a0','#816293','#8295a7'];
const monthPalette=['#284676','#315887','#386d98','#176668','#0d7065','#1a8074','#254979','#305c8a','#39729a','#146365','#0d7065','#1a8074'];
function add(row,values){
  for(const [key,n] of Object.entries(values))row[key]=row[key]===null||n===null?null:row[key]+n;
}
function group(map,id,name,value){
  const entry=map.get(id)||{id,name,value:0};
  entry.value+=value;map.set(id,entry);
}
const ranked=map=>[...map.values()].filter(r=>r.value>0).sort((a,b)=>b.value-a.value||String(a.name).localeCompare(String(b.name)));

export function summary(state,year,month=0,includeDirect=true){
  const monthly=Array.from({length:12},point),selected=point(),hours=new Map(),products=new Map(),categories=new Map(),customers=new Map();
  const catalogue=new Map(state.products.map(p=>[String(p.id),p])),groups=new Map((state.categories||[]).map(c=>[String(c.id),c.name]));
  const locate=r=>{
    const date=String(r.date||'');
    if(+date.slice(0,4)!==year)return null;
    const m=+date.slice(5,7);
    if(!monthly[m-1])return null;
    return {row:monthly[m-1],active:month===0||month===m};
  };
  for(const r of state.records){
    if(r.kind!=='sale'||r.voided||r.status&&r.status!=='posted')continue;
    const slot=locate(r);if(!slot)continue;
    const values={paid:+r.paid||0,due:+r.due||0,count:1};
    add(slot.row,values);if(slot.active)add(selected,values);
  }
  for(const f of saleFacts(state)){
    const slot=locate(f);if(!slot)continue;
    const values={revenue:f.revenue,profit:f.costKnown?f.profit:null};
    add(slot.row,values);
    if(!slot.active)continue;
    add(selected,values);
    const category=catalogue.get(String(f.productId))?.categoryId;
    group(products,f.productId,f.product,f.quantity);
    group(categories,category,groups.get(String(category))||t('بدون فئة','Sans catégorie'),f.quantity);
    if(f.partyId||includeDirect)group(customers,f.partyId||'',f.partyId?f.party:t('بيع مباشر','Vente directe'),f.revenue);
    const hour=f.record.occurredAt?new Date(f.record.occurredAt).getHours():NaN;
    if(Number.isInteger(hour))group(hours,hour,String(hour).padStart(2,'0')+':00',f.revenue);
  }
  return {monthly,selected,products:ranked(products),categories:ranked(categories),customers:ranked(customers),hours:ranked(hours)};
}

export function journal(state,from,to){
  const records=new Map(state.records.map(r=>[String(r.id),r]));
  const accounts=new Map((state.accounts||[]).map(a=>[String(a.id),a.name]));
  const payments=list=>Array.isArray(list)?list.filter(p=>p&&Number.isFinite(p.amount)).map(p=>({
    name:accounts.get(String(p.account))||String(p.account),amount:p.amount
  })):[];
  const list=[];
  for(const event of state.auditEvents||[]){
    if(event.status&&event.status!=='committed')continue;
    const at=event.createdAt||event.at||event.recordedAt;
    const day=localDay(at);
    if(!day||day<from||day>to)continue;
    const candidate=records.get(String(event.entityId));
    const action=String(event.action||''),operation=action.split('.').at(-1);
    const r=candidate&&(event.kind===candidate.kind||action.startsWith(candidate.kind+'.'))?candidate:null;
    const created=operation==='post'||operation==='create';
    const original=event.afterDocument||(created?r?.revisions?.[0]||r:null);
    const businessDate=event.businessDate||original?.businessDate||original?.date;
    const previousDate=event.previousBusinessDate||event.beforeDocument?.businessDate||event.beforeDocument?.date;
    const invoice=['sale','purchase'].includes(event.kind||original?.kind||r?.kind);
    const late=created&&invoice&&(event.lateEntry===true||original?.lateEntry===true);
    const manual=event.manualDate===true||!!(previousDate&&businessDate&&previousDate!==businessDate);
    let label;
    if(['update','edit','correct'].includes(operation))label=manual?t('تعديل التاريخ','Date modifiée'):t('تعديل','Modification');
    else if(['delete','void','cancel','archive'].includes(operation))label=t('إلغاء أو حذف','Annulation ou suppression');
    else if(created&&(r||invoice)){
      if(late)label=t('فاتورة بعد منتصف الليل','Facture après minuit');
      else if(manual||businessDate&&businessDate!==day)label=t('تسجيل بتاريخ مختلف','Saisie à une autre date');
      else continue;
    }else continue;
    const time=new Date(at);
    list.push({day,label,at,time:[time.getHours(),time.getMinutes()].map(v=>String(v).padStart(2,'0')).join(':'),
      who:event.actor?.name||event.userName||'',number:event.number||r?.number||event.entityId||'',
      late,manual,businessDate,previousDate,kind:event.kind||r?.kind,
      total:event.total??event.afterDocument?.total,previousTotal:event.previousTotal??event.beforeDocument?.total,
      payments:payments(event.payments),previousPayments:payments(event.previousPayments)});
  }
  return list.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
}

function journalRow(item,unit){
  const date=value=>t(value,String(value).split('-').reverse().join('/'));
  const showAmount=value=>'<bdi dir="ltr">'+esc(num(value))+' '+esc(unit)+'</bdi>';
  const values=(before,after)=>before&&after&&before!==after?before+' '+t('←','→')+' '+after:after||before;
  const amounts=values(Number.isFinite(item.previousTotal)?showAmount(item.previousTotal):'',Number.isFinite(item.total)?showAmount(item.total):'');
  const tenders=rows=>rows.map(p=>'<bdi data-user-content>'+esc(p.name)+'</bdi> '+showAmount(p.amount)).join(' + ');
  const details=values(tenders(item.previousPayments),tenders(item.payments));
  const kind=item.kind==='sale'?t('بيع','Vente'):item.kind==='purchase'?t('شراء','Achat'):'';
  const day=item.businessDate?values(item.previousDate?esc(date(item.previousDate)):'',esc(date(item.businessDate))):'';
  return '<article class="v7-event"><strong><span class="'+(item.manual||item.late?'v7-date-alert':'')+'">'+esc(item.label)+'</span><bdi data-user-content>'+esc(kind+' '+item.number)+'</bdi></strong>'+
    '<small>'+t('وقت التسجيل','Saisie')+' · <bdi dir="ltr">'+esc(date(item.day)+' '+item.time)+'</bdi>'+(item.who?' · <bdi data-user-content>'+esc(item.who)+'</bdi>':'')+'</small>'+
    (day?'<small>'+t('يوم العمل','Journée comptable')+' · '+day+(item.late&&item.manual?' · '+t('تاريخ يدوي','Date manuelle'):'')+'</small>':'')+
    (amounts?'<div class="v7-detail">'+t('الإجمالي','Total')+' · '+amounts+'</div>':'')+
    (details?'<div class="v7-detail">'+details+'</div>':'')+'</article>';
}
export function installInsights(api){
  const overview=browseReports.overview;delete browseReports.overview;
  const titles=()=>Object.assign(browseReports,{changes:t('سجل التعديلات','Modifications'),performance:t('ملخّص الأداء','Bilan des ventes'),overview});
  titles();
  let year=Number(api.today().slice(0,4)),month=0,metric='revenue',show=true,limit=30,direct=true,reverse=false;
  const metrics=()=>({revenue:t('صافي المبيعات','Ventes nettes'),paid:t('المقبوض','Encaissé'),due:t('الدين','Crédit'),profit:t('مجمل الربح','Marge brute'),count:t('عدد الفواتير','Factures')});
  const active=()=>['changes','performance'].includes(reportType);
  const btn=(action,id,text,pressed)=>`<button type="button" data-action="site:feature:report-v7-${action}:${id}" ${pressed==null?'':'aria-pressed="'+pressed+'"'}>${text}</button>`;
  const table=(rows,unit='')=>rows.length?rows.map(r=>`<div class="v7-line"><span data-user-content>${esc(String(r.name))}</span><bdi dir="ltr">${num(r.value)} ${unit}</bdi></div>`).join(''):`<p>${t('لا توجد حركة','Aucun mouvement')}</p>`;
  function renderPerformance(){
    const data=summary(S,year,month,direct),unit=esc(currencyCode(S)),m=metrics();
    const format=(v,key)=>v==null?t('تكلفة غير مكتملة','Coût incomplet'):num(v)+(key==='count'?'':' '+unit);
    const monthName=id=>new Date(2020,id-1,1).toLocaleString(t('ar','fr'),{month:'long'});
    const max=Math.max(1,...data.monthly.map(r=>Math.abs(r[metric]||0)));
    const products=data.products,units=products.reduce((s,p)=>s+p.value,0);
    const parts=products.slice(0,5);
    if(products.length>5)parts.push({name:t('باقي المنتجات','Autres produits'),value:products.slice(5).reduce((s,p)=>s+p.value,0)});
    let angle=0;const stops=parts.map((p,i)=>{const start=angle;angle+=p.value*360/units;return colours[i]+' '+start+'deg '+angle+'deg'});
    const rows=reverse?[...data.categories].reverse():data.categories;
    return `<section class="v7-panel">
      <div class="v7-head"><b>${t('المبيعات الشهرية','Ventes mensuelles')} · ${year}</b><div dir="ltr">
        ${btn('year',-1,'<span aria-label="'+t('السنة السابقة','Année précédente')+'">‹</span>')}${btn('year',1,'<span aria-label="'+t('السنة التالية','Année suivante')+'">›</span>')}</div></div>
      <div class="v7-head">${btn('year',0,t('السنة الحالية','Année en cours'))}${btn('show',0,t('إظهار القيم','Afficher les valeurs'),show)}</div>
      <div class="v7-months" dir="ltr">${data.monthly.map((r,i)=>btn('month',i+1,`<span>${show?r[metric]===null?'—':num(r[metric]):''}</span><i style="height:${Math.max(2,Math.abs(r[metric]||0)/max*86)}px;background:${monthPalette[i]}"></i><small>${monthName(i+1)}</small>`,month===i+1)).join('')}</div>
      <div class="v7-head"><b>${month?monthName(month)+' '+year:t('السنة كاملة','Année entière')}</b>${month?btn('month',0,t('عرض السنة','Année entière')):''}</div>
      <div class="v7-indicators">${Object.entries(m).map(([key,name])=>btn('metric',key,`<span>${name}</span><strong dir="ltr">${format(data.selected[key],key)}</strong>`,key===metric)).join('')}</div>
      ${data.hours.length?`<div class="v7-line"><span>${t('ساعة الذروة','Heure de pointe')}</span><bdi>${data.hours[0].name} · ${num(data.hours[0].value)} ${unit}</bdi></div>`:''}
    </section>
    <section class="v7-panel"><div class="v7-head"><b>${t('الفئات حسب الكمية','Catégories par quantité')}</b>${btn('reverse',0,reverse?t('الأقل','Les moins'):t('الأكثر','Les plus'))}</div>${table(rows.slice(0,5))}</section>
    <section class="v7-panel"><b>${t('حصة المنتجات من الكمية','Part des quantités par produit')}</b>
      ${parts.length?`<div class="v7-pie"><div style="background:conic-gradient(${stops.join(',')})"><bdi>${num(units)}</bdi></div><div>${parts.map((p,i)=>`<div class="v7-line"><i style="background:${colours[i]}"></i><span data-user-content>${esc(String(p.name))}</span><bdi dir="ltr">${num(100*p.value/units,{maximumFractionDigits:1})}%</bdi></div>`).join('')}</div></div>`:table([])}
    </section>
    <section class="v7-panel"><div class="v7-head"><b>${t('كبار العملاء','Meilleurs clients')}</b>${btn('direct',0,t('تضمين البيع المباشر','Inclure les ventes directes'),direct)}</div>${table(data.customers.slice(0,5),unit)}</section>`;
  }
  return {
    active,
    html(){
      titles();
      if(!api.can('reports.view'))return '';
      const toolbar=`<div class="browse-toolbar">${browseButton('report',browseReports[reportType],'نوع التقرير')}${reportType==='changes'?browseButton('period',browsePeriod(),'الفترة'):''}</div>`;
      if(reportType==='performance')return toolbar+renderPerformance();
      const recordedToday=localDay(new Date());
      const list=journal(S,period==='all'?'0001':period==='today'?recordedToday:dateFrom,period==='all'?'9999-12-31':period==='today'?recordedToday:dateTo);
      return toolbar+`<section class="v7-panel"><b>${t('بحسب تاريخ التسجيل','Par date de saisie')} · ${num(list.length)}</b>
        ${list.slice(0,limit).map(x=>journalRow(x,currencyCode(S))).join('')||table([])}
        ${list.length>limit?btn('more',0,t('المزيد','Suite')):''}</section>`;
    },
    action(command,id){
      if(view!=='reports'||!active()||!api.can('reports.view'))return;
      if(command==='year'){year=+id===0?Number(api.today().slice(0,4)):Math.min(9999,Math.max(1000,year+Math.sign(+id)));month=0}
      if(command==='month'&&Number.isInteger(+id)&&+id>=0&&+id<=12)month=month===+id?0:+id;
      if(command==='metric'&&Object.hasOwn(metrics(),id))metric=id;
      if(command==='show')show=!show;
      if(command==='reverse')reverse=!reverse;
      if(command==='direct')direct=!direct;
      if(command==='more')limit+=30;
      const left=document.querySelector('.v7-months')?.scrollLeft||0;
      render();
      const bar=document.querySelector('.v7-months');if(bar)bar.scrollLeft=left;
    }
  };
}
