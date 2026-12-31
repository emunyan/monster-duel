"use strict";
const $=s=>document.querySelector(s);
let S=null, token=localStorage.getItem("md_token")||"", selected=null, lastFxSeq=0, fxQueue=[], fxBusy=false;
let deviceId=localStorage.getItem("md_device")||"";
if(!deviceId){deviceId="dev-"+Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem("md_device",deviceId);}
let joining=false, pendingRender=false, pointerDownAt=0;
const inFlight=new Set();
let deckDraft=null, exDraft=null, editingDeckId=null, packSel=1, deckQuery="", deckFilter="all";
let backupCodeShown=localStorage.getItem("md_backup")||""; // 発行したバックアップコード（再描画・タスクキルで消えないよう端末に保持）
let selKey=null, selCardId=null; // デュエル中の選択中カード（1回タップ選択→もう1回で詳細）
let atkSel=null, atkTarget=null; // バトル: 選択中の攻撃モンスターuid / 攻撃先{playerId,uid}
let spellTargetMon=null, spellTargetOwn=null; // 魔法の対象（タップで選択、プルダウンと同期）
let activeTab="lobby", packResultHtml="";
let lastPhase=null; // フェイズ遷移検知用（終了→ロビーで最初の状態に戻す）
function clearSel(){selected=null;selKey=null;selCardId=null;atkSel=null;atkTarget=null;spellTargetMon=null;spellTargetOwn=null;}
const serverBase=()=> (localStorage.getItem("md_server")||window.SERVER_URL||"").replace(/\/$/,"");
const ATTR={fire:"炎",water:"水",earth:"地",wind:"風",light:"光",dark:"闇"};
const RACE={beast:"獣族",beastWarrior:"獣戦士族",wingedBeast:"鳥獣族",aqua:"水族",reptile:"爬虫類族",insect:"昆虫族",
 dinosaur:"恐竜族",spellcaster:"魔法使い族",fairy:"天使族",fiend:"悪魔族",pyro:"炎族",dragon:"ドラゴン族",knight:"騎士族"};
const card=id=>S.catalog.find(c=>c.id===id);
const me=()=>S.players.find(p=>p.id===(S.me&&S.me.id));
const isHost=()=>S.me&&S.hostId===S.me.id;
// ホストが3分以上無反応ならメンバーがホストをキックできる
const HOST_ABSENT_MS=180000;
const hostAbsentMs=p=>S.hostId===p.id?Math.max(0,(S.serverNow||Date.now())-p.lastSeen):0;
function canKick(p){
  const m=me(); if(!m||!p||p.id===m.id)return false;
  if(p.cpu)return isHost()&&S.phase!=="playing"; // デュエル中はCPU削除不可
  if(isHost())return true;
  return S.hostId===p.id&&hostAbsentMs(p)>=HOST_ABSENT_MS;
}
const kickBtn=p=>canKick(p)?`<button class="danger kick-btn" onclick="confirmAct('${esc(p.name)} をキックする？','kick',{targetId:'${p.id}'})">キック</button>`:"";
const myTurn=()=>S.phase==="playing"&&S.turnPlayerId===(S.me&&S.me.id);
function toast(m){ const t=$("#toast"); t.textContent=m; t.classList.remove("hidden"); setTimeout(()=>t.classList.add("hidden"),3200); }
async function api(action,args={}){
  const r=await fetch(serverBase()+"/api/action",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({action,args,token})});
  const d=await r.json(); if(!d.ok)throw new Error(d.error||"エラー");
  if(d.token){token=d.token;localStorage.setItem("md_token",token);}
  if(d.state){S=d.state;render();}
  return d;
}
async function act(action,args){
  const key=action+JSON.stringify(args||{});
  if(inFlight.has(key))return; // 連打防止
  inFlight.add(key);
  try{return await api(action,args);}catch(e){toast(e.message);}
  finally{inFlight.delete(key);}
}
function confirmBox(msg){
  return new Promise(res=>{
    const m=$("#modal");
    m.innerHTML=`<div class="box center"><p style="font-size:17px;font-weight:800">${esc(msg)}</p>
      <div class="btn-row"><button class="danger" id="cfYes">はい</button>
      <button class="primary" id="cfNo">やめる</button></div></div>`;
    m.classList.remove("hidden");
    $("#cfYes").onclick=()=>{m.classList.add("hidden");res(true);};
    $("#cfNo").onclick=()=>{m.classList.add("hidden");res(false);};
  });
}
window.confirmAct=async(msg,action,args)=>{ if(await confirmBox(msg))act(action,args); };
function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));}
function cardFace(c,extra="",attrs=""){
  return `<div class="mon r-${c.rarity} type-${c.type} attr-${c.attr||c.type}${c.fusion?" fusion":""} ${extra}" data-card="${c.id}" ${attrs}>
  <div class="cname">${esc(c.name)}<span class="rarity-tag rarity-${c.rarity}">${c.rarity}</span></div>
  <div class="meta">${c.type==="monster"?`${c.fusion?"融合 ":""}${ATTR[c.attr]||""}属性★${c.level}・${RACE[c.race]||""}`:c.type==="spell"?"魔法":"罠"}</div>
  <div class="art">${c.art?`<img src="${serverBase()}/${c.art}" alt="">`:`<span class="emoji">${c.emoji}</span>`}</div>
  ${c.type==="monster"?`<div class="stats"><span class="atk-v">ATK ${c.atk}</span><span class="def-v">DEF ${c.def}</span></div>`
    :`<div class="stats spell-trap">${c.type==="spell"?"魔法カード":"罠カード"}</div>`}</div>`;
}
function showCard(id){ const c=card(id); if(!c)return;
  $("#modal").innerHTML=`<div class="box r-${c.rarity}">${c.art?`<img src="${serverBase()}/${c.art}">`:`<div class="big-emoji">${c.emoji}</div>`}
  <h3>${esc(c.name)} <span class="rarity-${c.rarity}">${c.rarity}</span></h3>
  <p>${c.type==="monster"?`レベル${c.level}／${ATTR[c.attr]||""}属性／${RACE[c.race]||""}<br><b>ATK ${c.atk} / DEF ${c.def}</b>`:c.type==="spell"?"🔮 魔法カード":"🪤 罠カード"}</p>
  <p class="effect-text">${esc(c.text||"（効果なし）")}</p><p class="hint">第${c.pack}弾</p>
  <button class="primary big" onclick="document.querySelector('#modal').classList.add('hidden')">閉じる</button></div>`;
  $("#modal").classList.remove("hidden");
}
document.addEventListener("click",e=>{
  if(e.target.closest("button"))return;
  const lk=e.target.closest("[data-cardname]");
  if(lk){const c=S&&S.catalog.find(x=>x.name===lk.dataset.cardname); if(c)showCard(c.id); return;}
  const duel=e.target.closest("[data-duel-sel]");
  if(duel){handleDuelTap(duel); return;}
  const foePanel=e.target.closest("[data-foe-panel]");
  if(foePanel&&myTurn()&&S.turnPhase==="battle"&&atkSel){
    const foe=S.players.find(p=>p.id===foePanel.dataset.foePanel);
    if(foe&&foe.alive&&!foe.field.length){atkTarget={playerId:foe.id,uid:null};renderDuel();return;}
  }
  const el=e.target.closest("[data-card]"); if(el)showCard(el.dataset.card);
});
// デュエル中: 1回タップで選択、選択中のカードをもう1回タップで詳細
function handleDuelTap(el){
  const key=el.dataset.duelSel, cardId=el.dataset.cardId||null;
  if(selKey===key){ if(cardId)showCard(cardId); else toast("裏側のカードだよ"); return; }
  selKey=key; selCardId=cardId;
  const [kind,a,b]=key.split(":");
  if(kind==="hand"){ selected=+a; spellTargetMon=null; spellTargetOwn=null; }
  else if(kind==="field"){
    const owner=S.players.find(p=>p.id===a), m=owner&&owner.field.find(x=>x.uid===b);
    if(m&&myTurn()){
      if(S.turnPhase==="battle"){
        if(owner.id===S.me.id){ if(!m.faceDown&&m.position==="attack"&&!m.attacked&&!m.noAttack){atkSel=m.uid;atkTarget=null;} }
        else if(atkSel){ atkTarget={playerId:owner.id,uid:m.uid}; }
      }else if(S.turnPhase==="main"&&selected!==null){
        const hc=me()&&me().hand&&card(me().hand[selected]);
        if(hc&&hc.type==="spell"){
          if(owner.id!==S.me.id&&["destroyMonster","shrink"].includes(hc.effect))spellTargetMon={playerId:owner.id,uid:m.uid};
          if(owner.id===S.me.id&&["buff","buff1000"].includes(hc.effect))spellTargetOwn=m.uid;
        }
      }
    }
  }
  renderDuel();
}
$("#modal").addEventListener("click",e=>{if(e.target.id==="modal")e.target.classList.add("hidden");});
function queueFx(){
  for(const l of S.log){ if(l.seq>lastFxSeq){ lastFxSeq=l.seq; if(l.fx)fxQueue.push(l.fx); } }
  playFx();
}
function playFx(){ if(fxBusy||!fxQueue.length)return; fxBusy=true; const fx=fxQueue.shift();
  const banner={spell:"魔法発動！",trap:"罠発動！",tribute:"生贄召喚！",fusion:"融合召喚！",win:"🏆 勝利！"}[fx.kind]||"";
  const c=fx.cardId?card(fx.cardId):null;
  $("#fx").className=fx.kind||"";
  $("#fx").innerHTML=`<div class="banner">${banner}</div>
    ${c?(c.art?`<img src="${serverBase()}/${c.art}">`:`<div class="emoji">${c.emoji}</div>`):""}
    <div class="fx-who">${fx.player?esc(fx.player):""}${c?"「"+esc(c.name)+"」":""}</div>
    ${fx.materials&&fx.materials.length?`<div>素材：${fx.materials.map(id=>esc(card(id).name)).join("＋")}</div>`:""}
    <div class="hint">タップでスキップ</div>`;
  $("#fx").classList.remove("hidden");
  const done=()=>{ $("#fx").classList.add("hidden"); fxBusy=false; playFx(); };
  $("#fx").onclick=done; setTimeout(()=>{if(fxBusy)done();},2600);
}
function userInteracting(){
  const ae=document.activeElement;
  if(ae&&["SELECT","INPUT","TEXTAREA"].includes(ae.tagName)&&!$("#main").classList.contains("hidden"))return true;
  if(Date.now()-pointerDownAt<450)return true; // タップ中(pointerdown〜click)にDOMを作り直さない
  return false;
}
function render(){
  if(!S)return;
  if(userInteracting()){pendingRender=true;return;}
  pendingRender=false;
  $("#version").textContent=S.version;
  if(S.serverNow)window._srvOffset=S.serverNow-Date.now();
  $("#gems").textContent=S.me?`💎 ${S.me.gems}`:"";
  if(S.me&&S.me.notInRoom){ // 退出/キック後は名前入力画面へ
    $("#joinBox").classList.remove("hidden"); $("#tabs").classList.add("hidden"); $("#main").classList.add("hidden");
    updateJoinLabel(); return;
  }
  $("#joinBox").classList.add("hidden"); $("#main").classList.remove("hidden");
  if(lastPhase!==S.phase){ const prevPhase=lastPhase; lastPhase=S.phase;
    // デュエル終了／ロビー戻しでは選択状態を消して最初の状態に戻す
    if(S.phase==="finished"||S.phase==="lobby")clearSel();
    if(prevPhase==="finished"&&S.phase==="lobby"&&activeTab==="duel"){
      activeTab="lobby";
      document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("active",x.dataset.tab==="lobby"));
      for(const x of ["lobby","duel","pack","deck","data"])$("#tab-"+x).classList.toggle("hidden",x!=="lobby");
    }
    if(S.phase==="finished"||(prevPhase==="finished"&&S.phase==="lobby"))window.scrollTo({top:0});
  }
  const locked=S.phase==="playing";
  $("#tabs").classList.toggle("hidden",locked); // デュエル中は下のタブバーを消す
  document.body.classList.toggle("dueling",locked);
  if(locked&&activeTab!=="duel"){activeTab="duel";
    document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("active",x.dataset.tab==="duel"));
    for(const x of ["lobby","duel","pack","deck","data"])$("#tab-"+x).classList.toggle("hidden",x!=="duel");}
  document.querySelectorAll("#tabs button").forEach(x=>{
    x.disabled=locked&&x.dataset.tab!=="duel";
    x.classList.toggle("tab-locked",locked&&x.dataset.tab!=="duel");});
  const duelBtn=document.querySelector('[data-tab="duel"]');
  if(duelBtn)duelBtn.classList.toggle("duel-live",S.phase==="playing"&&activeTab!=="duel");
  ({lobby:renderLobby,duel:renderDuel,pack:renderPack,deck:renderDeck,data:renderData}[activeTab]||renderLobby)();
  $("#logBox").classList.add("hidden"); // ログはデュエル画面内（自分のパネルの下）に表示
  queueFx();
}
document.addEventListener("pointerdown",()=>{pointerDownAt=Date.now();},true);
document.addEventListener("pointerup",()=>{pointerDownAt=Date.now()-200;
  setTimeout(()=>{if(pendingRender)render();},260);},true);
document.addEventListener("focusout",()=>{setTimeout(()=>{if(pendingRender&&!userInteracting())render();},60);});
function preserveForm(sel,fn){
  const box=$(sel); const saved={};
  if(box)box.querySelectorAll("select,input[type=checkbox]").forEach((el,i)=>{
    saved[i]=el.type==="checkbox"?el.checked:el.value;});
  const hand=box&&box.querySelector(".hand"); const handScroll=hand?hand.scrollLeft:0;
  const fields=box?[...box.querySelectorAll(".field")].map(f=>f.scrollLeft):[];
  fn();
  const box2=$(sel); if(!box2)return;
  box2.querySelectorAll("select,input[type=checkbox]").forEach((el,i)=>{
    if(!(i in saved))return;
    if(el.type==="checkbox")el.checked=saved[i];
    else if([...el.options].some(o=>o.value===saved[i]))el.value=saved[i];});
  const hand2=box2.querySelector(".hand"); if(hand2)hand2.scrollLeft=handScroll;
  box2.querySelectorAll(".field").forEach((f,i)=>{if(fields[i])f.scrollLeft=fields[i];});
}
function logHtml(){
  if(S.phase==="lobby")return"";
  const line=(l,i)=>`<div class="log-line ${i===0?"latest":""}">${esc(l.text).replace(/「([^」]+)」/g,'「<a data-cardname="$1">$1</a>」')}</div>`;
  const rev=S.log.slice().reverse();
  return `<details class="panel log-panel" open><summary>📜 ログ <span class="hint">「カード名」タップで詳細</span></summary>
    <div id="log">${rev.slice(0,4).map(line).join("")}
    ${rev.length>4?`<details class="log-all"><summary>ログを全部見る（${rev.length}行）</summary>${rev.slice(4).map((l,i)=>line(l,i+4)).join("")}</details>`:""}</div></details>`;
}
function renderLobby(){
  const m=me(); if(!m){$("#tab-lobby").innerHTML=`<div class="card center"><h3>👀 観戦中</h3><p class="hint">試合が終わったらロビーに参加できるよ。</p></div>`;return;}
  const readyCount=S.players.filter(p=>p.ready).length;
  const canStart=S.players.length>=2&&S.players.every(p=>p.ready);
  $("#tab-lobby").innerHTML=`<div class="card"><h3>🏠 ロビー（${S.players.length}/8人）</h3>
  ${S.players.map(p=>`<div class="player-row ${p.alive?"":"dead"}">
    <div class="avatar">${p.avatar}</div>
    <div class="who"><b>${esc(p.name)}</b>${p.cpu?" 🤖":""}${S.hostId===p.id?" 👑":""}${S.me&&p.id===S.me.id?'<span class="chip">自分</span>':""}
      <div>${isHost()&&p.id!==m.id&&!p.cpu?`<button onclick="act('transferhost',{targetId:'${p.id}'})">👑ホスト譲渡</button>`:""}${kickBtn(p)}</div></div>
    <span class="ready-badge ${p.ready?"on":"off"}">${p.ready?"✅ 準備完了":"⏳ 準備中"}</span>
    ${p.deckName?`<span class="chip">🃏 ${esc(p.deckName)}</span>`:""}
    </div>`).join("")}
  <p class="ready-count">準備完了 ${readyCount} / ${S.players.length} 人</p>
  ${m.ready?`<button class="danger big" onclick="act('setready',{ready:false})">✅ 準備完了済み（タップでキャンセル）</button>`
          :`<button class="ready big" onclick="act('setready',{ready:true})">✅ 準備完了！</button>`}
  ${isHost()?`<div class="host-settings">
    <label>初期LP<select id="lpSel" onchange="act('updatesettings',{lp:+this.value,turnSeconds:+document.querySelector('#tsSel').value})">${[4000,8000,12000].map(v=>`<option ${S.settings.lp===v?"selected":""}>${v}</option>`).join("")}</select></label>
    <label>ターン制限<select id="tsSel" onchange="act('updatesettings',{lp:+document.querySelector('#lpSel').value,turnSeconds:+this.value})">${[0,60,90,120,180].map(v=>`<option value="${v}" ${S.settings.turnSeconds===v?"selected":""}>${v?v+"秒":"なし"}</option>`).join("")}</select></label></div>
    <div class="btn-row">
    <button onclick="act('addcpu')">🤖 CPU追加</button><button onclick="act('removecpu')">CPUを外す</button></div>
    ${S.phase!=="playing"?`<button class="gold big" ${canStart?"":"disabled"} onclick="act('startgame');switchTab('duel')">⚔️ デュエル開始${canStart?"":"（全員の準備完了待ち）"}</button>`:""}
    ${S.phase==="finished"?`<button class="primary big" onclick="act('backtolobby')">ロビーに戻る</button>`:""}`:"<p class='hint center'>全員が準備完了したら、ホストが開始できるよ</p>"}
  <p class="hint center">初期LP ${S.settings.lp}／ターン制限 ${S.settings.turnSeconds?S.settings.turnSeconds+"秒":"なし"}${isHost()?"（変更するとすぐ反映されるよ）":""}</p>
  ${S.phase==="playing"?`<button class="gold big" onclick="switchTab('duel')">⚔️ デュエル画面へ</button>`:""}
  ${(()=>{const h=S.players.find(p=>p.id===S.hostId);
    return h&&h.id!==m.id&&hostAbsentMs(h)>=60000
      ?`<p class="hint center">⏳ ホストが離席中（${Math.floor(hostAbsentMs(h)/60000)}分）。3分以上無反応だとキックできるよ。</p>`:"";})()}
  <div class="btn-row"><button onclick="confirmAct('退出する？','leave')">退出</button></div></div>`;
}
function monsterHtml(p,m){
  const key=`field:${p.id}:${m.uid}`;
  const selCls=(selKey===key?" sel":"")+(atkSel===m.uid?" atk-sel":"")+
    (atkTarget&&atkTarget.uid===m.uid?" atk-target":"")+(m.attacked?" attacked":"");
  if(m.faceDown&&!(S.me&&p.id===S.me.id))
    return `<div class="mon face-down def${selCls}" data-duel-sel="${key}"><div class="art"><span class="emoji">🂠</span></div>
      <div class="cname">裏側モンスター</div><span class="badge def">🛡️ 守備</span></div>`;
  const c=card(m.cardId); if(!c)return"";
  const atk=c.atk+(m.atkBonus||0)+(m.tempAtk||0);
  const bonus=(m.atkBonus||0)+(m.tempAtk||0);
  return `<div class="mon r-${c.rarity} attr-${c.attr||c.type}${c.fusion?" fusion":""} ${m.position==="defense"?"def":"atk"}${selCls}" data-card="${c.id}" data-duel-sel="${key}" data-card-id="${c.id}">
    <span class="badge ${m.position==="defense"?"def":"atk"}">${m.position==="defense"?"🛡️ 守備":"⚔️ 攻撃"}</span>
    <div class="cname">${esc(c.name)}${m.faceDown?"（裏側）":""}<span class="rarity-tag rarity-${c.rarity}">${c.rarity}</span></div>
    <div class="meta">${ATTR[c.attr]||""}属性★${c.level}・${RACE[c.race]||""}</div>
    <div class="art">${c.art?`<img src="${serverBase()}/${c.art}" alt="">`:`<span class="emoji">${c.emoji}</span>`}</div>
    <div class="stats ${m.position==="defense"?"def-up":"atk-up"}"><span class="atk-v">ATK ${atk}${bonus?`(${bonus>0?"+":""}${bonus})`:""}</span><span class="def-v">DEF ${c.def}</span></div>
    ${m.attacked?'<div class="attacked-tag">攻撃済み</div>':""}</div>`;
}
function playerHtml(p){
  const isMe=S.me&&p.id===S.me.id;
  const maxLp=Math.max(S.settings.lp||8000,p.lp,1);
  const pct=Math.max(0,Math.min(100,Math.round(p.lp/maxLp*100)));
  const lpCls=p.lp<=maxLp*0.25?"low":p.lp<=maxLp*0.55?"mid":"";
  const empties=Math.max(0,3-p.field.length);
  return `<div class="player ${isMe?"me":"foe"} ${S.turnPlayerId===p.id&&S.phase==="playing"?"turn":""} ${p.alive?"":"dead"}"${isMe?"":` data-foe-panel="${p.id}"`}>
    <div class="player-head"><div class="avatar">${p.avatar}</div>
      <div class="who"><div class="name">${esc(p.name)}${p.cpu?" 🤖":""}${isMe?' <span class="chip">自分</span>':""}
        ${S.turnPlayerId===p.id&&S.phase==="playing"?'<span class="turn-badge">ターン中</span>':""}${p.alive?"":' <span class="chip">敗北</span>'}</div>
      <div class="counts"><span class="chip">✋ 手札 <b>${p.handCount}</b></span><span class="chip">🃏 山札 <b>${p.deckCount}</b></span><span class="chip">🌀 EX <b>${p.exCount}</b></span><button class="chip chip-btn" onclick="showGrave('${p.id}')">⚰️ 墓地 <b>${p.grave.length}</b></button></div></div>
      <div class="lp-box"><div class="lp-label">LP</div><div class="lp-num ${lpCls==="low"?"low":""}">${p.lp}</div>${kickBtn(p)}</div></div>
    <div class="lp-bar"><div class="lp-fill ${lpCls}" style="width:${pct}%"></div></div>
    <div class="field-row">
      <div class="field-main"><div class="zone-label">${isMe?"自分のモンスターゾーン（3体まで）":"相手のモンスターゾーン（3体まで）"}</div>
      <div class="field">${p.field.map(x=>monsterHtml(p,x)).join("")}${"<div class='zone-empty'>＋</div>".repeat(empties)}</div></div>
      <div class="trap-zone"><div class="zone-label">罠</div>
      ${[0,1,2].map(i=>{const t=p.traps[i];
        if(t===undefined)return '<div class="trap-slot empty">＋</div>';
        if(t)return `<div class="trap-slot mine${selKey==="trap:"+i?" sel":""}" data-duel-sel="trap:${i}" data-card-id="${t}"><span class="trap-back">🂠</span><span class="trap-name">${esc(card(t).name)}</span></div>`;
        return '<div class="trap-slot"><span class="trap-back">🂠</span><span class="trap-name">伏せ</span></div>';}).join("")}
      </div>
    </div>
  </div>`;
}
window.showGrave=pid=>{ const p=S.players.find(x=>x.id===pid); if(!p)return;
  $("#modal").innerHTML=`<div class="box"><h3>⚰️ ${esc(p.name)} の墓地（${p.grave.length}枚）</h3>
  ${p.grave.length?`<div class="grid">${p.grave.map(id=>cardFace(card(id))).join("")}</div>`:'<p class="hint">墓地は空だよ</p>'}
  <button class="primary big" onclick="document.querySelector('#modal').classList.add('hidden')">閉じる</button></div>`;
  $("#modal").classList.remove("hidden"); };
function renderDuel(){
  const m=me();
  if(!m){ // 観戦モード
    preserveForm("#tab-duel",()=>{
      if(S.phase==="finished"){ // 終了後は結果だけ表示（下にデュエル画面を残さない）
        const w=S.players.find(p=>p.id===S.winnerId);
        $("#tab-duel").innerHTML=`<div class="card result-banner"><div style="font-size:56px">🏆</div>
          <div class="win-name">${w?esc(w.name)+" の勝利！":"引き分け"}</div>
          <p class="hint">ホストがロビーに戻すと参加できるよ。</p></div>
          <div class="btn-row"><button onclick="confirmAct('観戦をやめる？','leave')">観戦をやめる</button></div>`;
        return;
      }
      let html=`<div class="phase-banner"><div class="turn-name">👀 観戦中</div>
        <div class="action-hint">手札や伏せカードは見えないよ。試合が終わったらロビーに参加できるよ。</div></div>`;
      html+=S.players.map(playerHtml).join("");
      html+=logHtml();
      html+=`<div class="btn-row"><button onclick="confirmAct('観戦をやめる？','leave')">観戦をやめる</button></div>`;
      $("#tab-duel").innerHTML=html;
    }); return;
  }
  preserveForm("#tab-duel",()=>{
  // 選択状態の整合性チェック（手札・場が変わったら解除）
  if(selected!==null&&(!m.hand||m.hand[selected]!==selCardId)){selected=null;if(selKey&&selKey.startsWith("hand:")){selKey=null;selCardId=null;}}
  if(atkSel&&!m.field.some(x=>x.uid===atkSel&&!x.attacked)){atkSel=null;atkTarget=null;}
  if(atkTarget){const tp=S.players.find(x=>x.id===atkTarget.playerId);
    if(!tp||!tp.alive||(atkTarget.uid&&!tp.field.some(x=>x.uid===atkTarget.uid)))atkTarget=null;}
  if(S.phase==="lobby"){ $("#tab-duel").innerHTML=`<div class="card center"><div class="hero-emoji">⚔️</div>
    <h3>まだデュエルは始まっていないよ</h3><p class="hint">ロビーで全員が準備完了したら、ホストが開始できるよ。</p>
    <button class="primary big" onclick="switchTab('lobby')">🏠 ロビーへ</button></div>`; return; }
  const turnP=S.players.find(p=>p.id===S.turnPlayerId);
  let html="";
  if(S.phase==="finished"){ const w=S.players.find(p=>p.id===S.winnerId);
    // 終了後は結果画面だけ表示し、下にデュエル画面（盤面・手札・ログ）を残さない
    $("#tab-duel").innerHTML=`<div class="card result-banner"><div style="font-size:56px">🏆</div>
    <div class="win-name">${w?esc(w.name)+" の勝利！":"引き分け"}</div>
    ${S.finishReason==="removed"?"<p>退出／キックで終了したため、ジェムと勝利数は付かないよ</p>":"<p>🎁 勝利300／参加100ジェム</p>"}
    ${isHost()?`<div class="btn-row"><button class="gold" onclick="act('startgame')">⚔️ 再戦</button><button onclick="act('backtolobby');switchTab('lobby')">ロビーに戻る</button></div>`
      :`<p class='hint'>ホストがロビーに戻すと、ロビー画面に戻るよ</p>
        <div class="btn-row"><button onclick="switchTab('lobby')">🏠 ロビー画面を見る</button></div>`}</div>`;
    return;
  }else{
    const hint=myTurn()
      ?(S.turnPhase==="battle"?(atkSel?"🎯 攻撃先のモンスターをタップ！（場が空の相手はパネルをタップで直接攻撃）":"⚔️ 攻撃する自分のモンスターをタップ！")
        :"✋ 手札をタップで選択、もう一度タップで詳細")
      :`⏳ ${turnP?esc(turnP.name):"相手"} のターン…（カードはタップで選択、もう一度で詳細）`;
    html+=`<div class="phase-banner ${myTurn()?"my-turn":""}">
      <div class="turn-name">${myTurn()?"🔥 あなたのターン！":turnP?esc(turnP.avatar)+" "+esc(turnP.name)+" のターン":""}
      ${S.deadline?'<span class="timer" id="turnTimer"></span>':""}</div>
      <div class="phase-pills"><span class="phase-pill ${S.turnPhase==="main"?"on":""}">メイン</span>
      <span class="phase-pill battle ${S.turnPhase==="battle"?"on":""}">⚔️ バトル</span>
      ${myTurn()&&S.turnPhase==="main"?`<span class="phase-pill">${S.normalSummonUsed?"通常召喚：済":"通常召喚：OK"}</span>`:""}</div>
      <div class="action-hint">${hint}</div></div>`;
  }
  // 攻撃ボタンとターン終了は画面上部に固定（手札に被らない）
  if(S.phase==="playing"&&m.alive&&(myTurn()||S.turnPhase==="battle"))
    html+=`<div class="duel-top-actions">${S.turnPhase==="battle"?attackPanel():""}
    ${myTurn()?`<div class="phase-actions">
      ${S.turnPhase==="main"?(m.turnsTaken<=1
        ?`<button class="gold" disabled>⚔️ バトル（1ターン目は攻撃不可）</button>`
        :`<button class="gold" onclick="act('play',{kind:'toBattle'})">⚔️ バトルフェイズへ</button>`):""}
      <button class="end-turn-btn" onclick="clearSel();act('play',{kind:'endTurn'})">ターン終了 ⏭️</button></div>`:""}</div>`;
  const foes=S.players.filter(p=>!(S.me&&p.id===S.me.id));
  html+=foes.map(playerHtml).join("");
  html+=playerHtml(m);
  html+=logHtml(); // ログは自分のパネルの下（スペース版と同じ位置）
  if(S.phase==="playing"&&m.alive){
    html+=`<div id="actionPanel">${actionPanel()}</div>`;
    html+=`<div class="btn-row surrender-row"><button class="danger" onclick="confirmAct('降参する？（相手の勝利になるよ）','surrender')">🏳️ 降参</button></div>`;
    html+=`<div class="hand-dock"><p class="hand-title">✋ 自分の手札（${m.hand?m.hand.length:0}枚）— タップで選択、もう一度タップで詳細</p>
      <div class="hand">${(m.hand||[]).map((id,i)=>cardFace(card(id),selKey==="hand:"+i?"sel":"",`data-duel-sel="hand:${i}" data-card-id="${id}"`)).join("")||'<span class="hint">手札なし</span>'}</div></div>`;
  }
  $("#tab-duel").innerHTML=html;
  });
}
window.selectHand=i=>{ selected=i; selKey="hand:"+i; selCardId=me()&&me().hand?me().hand[i]:null; renderDuel(); };
function foeOptions(){ return S.players.filter(p=>p.alive&&p.id!==S.me.id)
  .map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join(""); }
function actionPanel(){
  const m=me(); if(selected===null||!m.hand||!m.hand[selected])return `<p class="hint">手札のカードを選ぶと操作が出るよ</p>`;
  const id=m.hand[selected], c=card(id);
  if(!myTurn())return `<p class="hint">自分のターンに使えるよ</p>`;
  if(c.type==="monster"){
    const need=c.level>=7?2:c.level>=5?1:0;
    return `<div class="action-card"><div class="action-title">「${esc(c.name)}」をどうする？</div>
      ${need?`<p>生贄を${need}体選んでね：</p><div class="pick-list">${m.field.map(x=>`<label><input type="checkbox" class="trib" value="${x.uid}">${x.faceDown?"裏側":esc(card(x.cardId).name)}</label>`).join("")}</div>`:""}
      <div class="btn-row"><button class="primary" onclick="doSummon('${id}','attack')">⚔️ 攻撃表示で召喚</button>
      <button onclick="doSummon('${id}','defense')">🛡️ 守備表示で召喚</button>
      <button onclick="doSummon('${id}','set')">🂠 裏側セット</button></div></div>`;
  }
  if(c.type==="trap")return `<div class="action-card"><div class="action-title">🪤「${esc(c.name)}」</div>
    <p class="hint">${esc(c.text||"")}</p>
    <button class="primary big" onclick="clearSel();act('play',{kind:'setTrap',cardId:'${id}'})">🂠 セットする</button></div>`;
  // spell
  let extra="";
  if(["destroyMonster","shrink"].includes(c.effect))extra=`<p class="hint">対象は相手モンスターをタップしても選べるよ</p><select id="tgtMon">${S.players.filter(p=>p.alive&&p.id!==S.me.id)
    .flatMap(p=>p.field.map(m=>`<option value="${p.id}|${m.uid}" ${spellTargetMon&&spellTargetMon.playerId===p.id&&spellTargetMon.uid===m.uid?"selected":""}>${esc(p.name)}：${m.faceDown?"裏側モンスター":esc(card(m.cardId).name)}</option>`)).join("")}</select>`;
  else if(["burn1000","destroyTrap","destroyAllTraps","revealTraps","soulDrain"].includes(c.effect))extra=`<select id="tgtPlayer">${foeOptions()}</select>`;
  else if(["buff","buff1000"].includes(c.effect))extra=`<p class="hint">対象は自分のモンスターをタップしても選べるよ</p><select id="ownMon">${m.field.map(x=>`<option value="${x.uid}" ${spellTargetOwn===x.uid?"selected":""}>${x.faceDown?"裏側":esc(card(x.cardId).name)}</option>`).join("")}</select>`;
  else if(["gate","dragonGate"].includes(c.effect))extra=`<select id="summonPick">${m.hand.filter(x=>{const cc=card(x);return cc.type==="monster"&&!cc.fusion&&cc.level<=6&&(c.effect==="gate"||cc.race==="dragon");})
    .map(x=>`<option value="${x}">${esc(card(x).name)}</option>`).join("")}</select>`;
  else if(c.effect==="fusion"||c.effect==="fusionAbyss"){
    const abyss=c.effect==="fusionAbyss";
    const exList=(m.ex||[]).filter(x=>{const fc=card(x);const nd=fc.materials||{};
      return abyss?!!(nd.water||nd.dark):!(nd.water||nd.dark);});
    const mats=[...m.hand.filter(x=>card(x).type==="monster").map(x=>({v:"hand:"+x,label:"手札："+card(x).name})),
                ...m.field.map(x=>({v:"field:"+x.uid,label:"場："+(x.faceDown?"裏側":card(x.cardId).name)}))];
    extra=`<label>融合モンスター</label><select id="fusionPick">${exList.map(x=>`<option value="${x}">${esc(card(x).name)}（素材${Object.values(card(x).materials||{}).reduce((a,b)=>a+b,0)}体）</option>`).join("")}</select></div>
      <p>素材を選んでね（融合モンスターにより2〜3体）：</p><div class="pick-list">${mats.map(x=>`<label><input type="checkbox" class="mat" value="${x.v}">${esc(x.label)}</label>`).join("")}</div>`;
  }
  return `<div class="action-card"><div class="action-title">🔮「${esc(c.name)}」</div>
    <p class="hint">${esc(c.text||"")}</p>${extra}
    <button class="gold big" onclick="doSpell('${id}')">✨ 発動する</button></div>`;
}
function atkOfClient(m){const c=card(m.cardId);return c?c.atk+(m.atkBonus||0)+(m.tempAtk||0):0;}
function attackPanel(){
  const m=me(); if(S.turnPhase!=="battle"||!myTurn())return"";
  const attackers=m.field.filter(x=>!x.faceDown&&x.position==="attack"&&!x.attacked&&!x.noAttack);
  if(!attackers.length)return `<div class="action-card"><div class="action-title">⚔️ バトルフェイズ</div>
    <p class="hint">攻撃できるモンスターがいないよ。ターン終了しよう。</p></div>`;
  const atk=attackers.find(x=>x.uid===atkSel);
  let targetLabel="未選択";
  if(atkTarget){ const tp=S.players.find(p=>p.id===atkTarget.playerId);
    const tm=tp&&atkTarget.uid?tp.field.find(x=>x.uid===atkTarget.uid):null;
    targetLabel=tp?(tm?`${esc(tp.name)} の「${tm.faceDown?"裏側モンスター":esc(card(tm.cardId).name)}」`:`${esc(tp.name)} に直接攻撃`):"未選択"; }
  return `<div class="action-card"><div class="action-title">⚔️ 攻撃</div>
    <p>攻撃モンスター：<b>${atk?`「${esc(card(atk.cardId).name)}」（ATK ${atkOfClient(atk)}）`:"自分のモンスターをタップして選んでね"}</b></p>
    <p>攻撃先：<b>${targetLabel}</b>${atk&&!atkTarget?'<span class="hint">（相手モンスターをタップ。場が空の相手はパネルをタップで直接攻撃）</span>':""}</p>
    <button class="danger big" ${atk&&atkTarget?"":"disabled"} onclick="doAttack()">⚔️ 攻撃！</button></div>`;
}
window.doSummon=(id,pos)=>{ const trib=[...document.querySelectorAll(".trib:checked")].map(x=>x.value);
  clearSel(); act("play",{kind:pos==="set"?"setMonster":"summon",cardId:id,position:pos,tributes:trib}); };
window.doSpell=id=>{ const a={kind:"spell",cardId:id};
  const tm=document.querySelector("#tgtMon"); if(tm&&tm.value){const [pid,uid]=tm.value.split("|");a.targetPlayerId=pid;a.targetUid=uid;}
  const tp=document.querySelector("#tgtPlayer"); if(tp)a.targetPlayerId=tp.value;
  const om=document.querySelector("#ownMon"); if(om)a.uid=om.value;
  const sp=document.querySelector("#summonPick"); if(sp)a.summonCardId=sp.value;
  const fp=document.querySelector("#fusionPick");
  if(fp){ a.fusionId=fp.value;
    a.materials=[...document.querySelectorAll(".mat:checked")].map(x=>{const [from,v]=x.value.split(":");
      return from==="field"?{from,uid:v}:{from,cardId:v};}); }
  clearSel(); act("play",a); };
window.doAttack=()=>{ if(!atkSel||!atkTarget)return;
  const a={kind:"attack",uid:atkSel,targetPlayerId:atkTarget.playerId,targetUid:atkTarget.uid||null};
  atkSel=null; atkTarget=null; selKey=null; selCardId=null; act("play",a); };
function renderPack(){
  const pool=S.catalog.filter(c=>c.pack===packSel);
  $("#tab-pack").innerHTML=`<div class="card"><h3>🎴 パック開封</h3>
  <p>所持ジェム：<b style="color:var(--gold);font-size:20px">💎 ${S.me.gems}</b>
  <span class="hint">1パック100ジェム・5枚・最後の1枚はR以上確定</span></p>
  <div class="pack-buttons">${S.packs.map(p=>`<button class="${packSel===p.id?"gold":""}" onclick="packSel=${p.id};packResultHtml='';renderPack()">${p.emoji} ${esc(p.name)}</button>`).join("")}</div>
  <p class="hint">${esc(S.packs.find(p=>p.id===packSel).desc)}</p>
  <button class="primary big" ${S.me.gems<100?"disabled":""} onclick="doOpenPack()">✨ 開封する（100ジェム）${S.me.gems<100?" — ジェム不足":""}</button>
  <div id="packResult">${packResultHtml}</div>
  <h4>排出内容 <span class="hint">通常枠の排出率：N60% R25% SR10% UR5%</span></h4>
  ${["UR","SR","R","N"].map(r=>{const cs=pool.filter(c=>c.rarity===r); if(!cs.length)return"";
    return `<h4><b class="rarity-${r}">${r}</b>（${cs.length}種）</h4><div class="grid">${cs.map(c=>{
      const owned=S.me.collection[c.id]||0;
      return `<div>${cardFace(c,owned?"":"unowned")}<div class="cell-under">${owned?`所持 ${owned}`:"未所持"}</div></div>`;}).join("")}</div>`;}).join("")}
  </div>`;
}
window.doOpenPack=async()=>{ const d=await act("openpack",{packId:packSel}); if(!d)return;
  packResultHtml=`<h4>🎉 開封結果</h4><div class="grid">${d.packResult.map(g=>cardFace(card(g.cardId))).join("")}</div>
  ${d.packResult.filter(g=>g.converted).map(g=>`<p>「${esc(card(g.cardId).name)}」は4枚目以降なので${g.converted}ジェムに変換</p>`).join("")}`;
  renderPack(); };
function curDeckObj(){ const ds=(S.me&&S.me.decks)||[];
  return ds.find(d=>d.id===editingDeckId)||ds.find(d=>d.id===S.me.activeDeckId)||ds[0]||null; }
function renderDeck(){
  const ae=document.activeElement;
  if(ae&&(ae.id==="deckSearch"||ae.id==="deckNameInput")&&$("#tab-deck").innerHTML&&ae.id!=="deckSearch")return;
  if(ae&&ae.id==="deckSearch"&&ae.value===deckQuery&&$("#tab-deck").innerHTML)return;
  const decks=(S.me&&S.me.decks)||[];
  if(!editingDeckId||!decks.some(d=>d.id===editingDeckId))editingDeckId=S.me.activeDeckId;
  const cur=curDeckObj();
  if(!deckDraft)deckDraft=[...((cur&&cur.deck)||S.me.deck||[])];
  if(!exDraft)exDraft=[...((cur&&cur.ex)||S.me.ex||[])];
  const counts={}; for(const id of deckDraft)counts[id]=(counts[id]||0)+1;
  const exCounts={}; for(const id of exDraft)exCounts[id]=(exCounts[id]||0)+1;
  const owned=Object.keys(S.me.collection).filter(id=>S.me.collection[id]>0&&card(id)&&!card(id).fusion);
  const list=owned.filter(id=>{const c=card(id);
    if(deckQuery&&!(c.name.includes(deckQuery)||(RACE[c.race]||"").includes(deckQuery)))return false;
    if(deckFilter==="deck"&&!counts[id])return false;
    if(["monster","spell","trap"].includes(deckFilter)&&c.type!==deckFilter)return false;
    if(deckFilter==="pack1"&&c.pack!==1)return false;
    if(deckFilter==="pack2"&&c.pack!==2)return false;
    if(deckFilter==="pack3"&&c.pack!==3)return false;
    return true;});
  const exOwned=Object.keys(S.me.collection).filter(id=>card(id)&&card(id).fusion&&S.me.collection[id]>0);
  $("#tab-deck").innerHTML=`<div class="card"><h3>🃏 マイデッキ（${decks.length}/10個）</h3>
  <div class="deck-list">${decks.map(d=>`<div class="deck-row ${d.id===S.me.activeDeckId?"active":""}">
    <b>${esc(d.name)}</b><span class="hint">${d.deck.length}枚・EX${d.ex.length}枚</span>
    ${d.id===S.me.activeDeckId?'<span class="chip">使用中</span>':`<button onclick="selectDeck('${d.id}')">使う</button>`}
    <button onclick="copyDeck('${d.id}')">コピー</button>
    ${decks.length>1?`<button class="danger" onclick="deleteDeck('${d.id}')">削除</button>`:""}
    </div>`).join("")}</div>
  <div class="btn-row"><button ${decks.length>=10?"disabled":""} onclick="createDeck()">＋ 新しいデッキ（今のデッキをコピー）</button></div>
  <div class="deck-tools"><input id="deckNameInput" placeholder="デッキ名" value="${esc(cur?cur.name:"")}" maxlength="20">
  <button onclick="renameDeck()">名前変更</button></div>
  <h3>デッキ構築「${esc(cur?cur.name:"")}」（${deckDraft.length}枚／30〜40枚・同名3枚まで）</h3>
  <div class="deck-tools"><input id="deckSearch" placeholder="🔍 検索（名前・種族）" value="${esc(deckQuery)}" oninput="deckQuery=this.value;renderDeck()">
  <select onchange="deckFilter=this.value;renderDeck()">
    ${[["all","すべて"],["deck","📋デッキ内だけ"],["monster","モンスター"],["spell","魔法"],["trap","罠"],["pack1","第1弾"],["pack2","第2弾"],["pack3","第3弾"]]
      .map(([v,l])=>`<option value="${v}" ${deckFilter===v?"selected":""}>${l}</option>`).join("")}</select>
  </div><div class="btn-row"><button onclick="autoDeck()">🎲 おまかせ構築</button>
  <button class="gold" onclick="saveDeck()">💾 保存する</button>
  <button onclick="deckDraft=null;renderDeck()">保存済みに戻す</button></div>
  <h4>📋 今のデッキ内容（${deckDraft.length}枚・${Object.keys(counts).length}種）</h4>
  ${deckDraft.length?["monster","spell","trap"].map(t=>{
    const ids=Object.keys(counts).filter(id=>card(id).type===t); if(!ids.length)return"";
    const label={monster:"モンスター",spell:"魔法",trap:"罠"}[t];
    return `<p class="pool-head">${label}（${ids.reduce((n,id)=>n+counts[id],0)}枚）</p>
    <div class="grid">${ids.map(id=>`<div>${cardFace(card(id))}
      <div class="cell-under">×${counts[id]}<br>
      <button onclick="deckAdd('${id}',-1)">−</button><button onclick="deckAdd('${id}',1)">＋</button></div></div>`).join("")}</div>`;}).join("")
    :'<p class="hint">まだカードが入っていないよ。下の所持カードから＋で入れよう。</p>'}
  <h4>🌀 EXデッキ編集（${exDraft.length}枚／最大15枚・同名3枚まで）</h4>
  <div class="btn-row"><button onclick="autoEx()">🎲 自動編成に戻す</button>
  <button class="gold" onclick="saveEx()">💾 EXデッキを保存</button>
  <button onclick="exDraft=null;renderDeck()">保存済みに戻す</button></div>
  <div class="grid">${exOwned.map(id=>`<div>${cardFace(card(id))}
    <div class="cell-under">所持${S.me.collection[id]} EX${exCounts[id]||0}<br>
    <button onclick="exAdd('${id}',-1)">−</button><button onclick="exAdd('${id}',1)">＋</button></div></div>`).join("")
    ||"<span class='hint'>まだ融合モンスターを持っていないよ（第2弾・第3弾パック）</span>"}</div>
  <h4>所持カード</h4><div class="grid">${list.map(id=>{const c=card(id);
    return `<div>${cardFace(c)}<div class="cell-under">所持${S.me.collection[id]} デッキ${counts[id]||0}<br>
    <button onclick="deckAdd('${id}',-1)">−</button><button onclick="deckAdd('${id}',1)">＋</button></div></div>`;}).join("")}</div></div>`;
}
window.selectDeck=async id=>{ const d=await act("selectdeck",{deckId:id});
  if(d){editingDeckId=id;deckDraft=null;exDraft=null;renderDeck();} };
window.createDeck=async()=>{ const d=await act("createdeck",{});
  if(d){editingDeckId=S.me.activeDeckId;deckDraft=null;exDraft=null;renderDeck();toast("新しいデッキを作ったよ");} };
window.copyDeck=async id=>{ const d=await act("copydeck",{deckId:id});
  if(d){editingDeckId=S.me.activeDeckId;deckDraft=null;exDraft=null;renderDeck();toast("デッキをコピーしたよ");} };
window.renameDeck=async()=>{ const nm=$("#deckNameInput").value.trim(); if(!nm)return toast("名前を入れてね");
  const d=await act("renamedeck",{deckId:editingDeckId,name:nm}); if(d){renderDeck();toast("名前を変更したよ");} };
window.deleteDeck=async id=>{ if(!await confirmBox("このデッキを削除する？"))return;
  const d=await act("deletedeck",{deckId:id});
  if(d){editingDeckId=S.me.activeDeckId;deckDraft=null;exDraft=null;renderDeck();} };
window.exAdd=(id,d)=>{ if(d>0){ if(exDraft.length>=15)return toast("EXデッキは15枚までだよ");
    if(exDraft.filter(x=>x===id).length>=Math.min(3,S.me.collection[id]||0))return toast("これ以上入れられないよ");
    exDraft.push(id); }
  else{ const i=exDraft.indexOf(id); if(i>=0)exDraft.splice(i,1); }
  renderDeck(); };
window.autoEx=()=>{ exDraft=[]; for(const c of S.catalog){ if(!c.fusion)continue;
    const n=Math.min(3,S.me.collection[c.id]||0);
    for(let i=0;i<n&&exDraft.length<15;i++)exDraft.push(c.id); } renderDeck(); };
window.saveEx=async()=>{ const d=await act("saveex",{deckId:editingDeckId,ex:exDraft});
  if(d)toast("EXデッキを保存したよ"); };
window.deckAdd=(id,d)=>{ if(d>0){ if(deckDraft.length>=40)return toast("40枚までだよ");
    if(deckDraft.filter(x=>x===id).length>=Math.min(3,S.me.collection[id]||0))return toast("これ以上入れられないよ");
    deckDraft.push(id); }
  else{ const i=deckDraft.indexOf(id); if(i>=0)deckDraft.splice(i,1); }
  renderDeck(); };
window.autoDeck=()=>{ const pool=Object.keys(S.me.collection).filter(id=>card(id)&&!card(id).fusion)
    .flatMap(id=>Array(Math.min(3,S.me.collection[id])).fill(id))
    .sort((a,b)=>(card(b).atk||0)-(card(a).atk||0));
  deckDraft=pool.slice(0,40); renderDeck(); };
window.saveDeck=async()=>{ const d=await act("savedeck",{deckId:editingDeckId,deck:deckDraft}); if(d)toast("デッキを保存したよ"); };
function renderData(){
  const ae=document.activeElement;
  if(ae&&ae.id==="restoreInput"&&$("#tab-data").innerHTML&&
     (!backupCodeShown||$("#backupCodeBox")))return; // 入力中は作り直さない（コード表示済みの場合のみ）
  $("#tab-data").innerHTML=`<div class="card"><h3>💾 データ引継ぎ・復元</h3>
  <p class="hint">復帰コード</p><div class="code-box">${esc(S.me.recovery||"")}</div>
  <button class="big" onclick="copyText('${esc(S.me.recovery||"")}','復帰コードをコピーしたよ')">📋 復帰コードをコピー</button>
  <p>🏆 勝利数：<b>${S.me.wins||0}</b>　💎 ジェム：<b>${S.me.gems}</b></p>
  <button class="primary big" onclick="issueBackup()">💾 バックアップコードを発行</button>
  <div id="backupOut">${backupCodeShown?backupHtml():""}</div>
  <p class="hint">コードは1回だけ使えて、新しいコードを出すと古いコードは使えなくなります。メモに保存してね。</p>
  <input id="restoreInput" placeholder="バックアップコードを貼る" style="width:100%">
  <button class="big" onclick="restoreBackup()">復元する</button>
  <button class="big" onclick="window.MDUpdate&&MDUpdate.manualCheck()">🆕 アップデートを確認</button></div>`;
}
function backupHtml(){
  return `<p class="hint">発行したバックアップコード（画面を切り替えてもここに残るよ）</p>
  <textarea id="backupCodeBox" readonly>${esc(backupCodeShown)}</textarea>
  <button class="primary big" onclick="copyBackup()">📋 コピー</button>`;
}
window.copyText=async(text,msg)=>{
  try{ await navigator.clipboard.writeText(text); toast(msg||"コピーしたよ"); return; }catch(e){}
  const ta=document.createElement("textarea"); ta.value=text;
  ta.style.position="fixed"; ta.style.opacity="0"; document.body.appendChild(ta);
  ta.select(); ta.setSelectionRange(0,text.length);
  let ok=false; try{ ok=document.execCommand("copy"); }catch(e){}
  ta.remove(); toast(ok?(msg||"コピーしたよ"):"コピーできなかったよ。長押しで選択してコピーしてね");
};
window.copyBackup=()=>copyText(backupCodeShown,"バックアップコードをコピーしたよ");
window.issueBackup=async()=>{ const d=await act("issuebackupcode"); if(!d)return;
  backupCodeShown=d.backupCode; localStorage.setItem("md_backup",backupCodeShown); renderData(); toast("バックアップコードを発行したよ"); };
window.restoreBackup=async()=>{ const d=await act("restoreprofile",{code:$("#restoreInput").value.trim()});
  if(d){deckDraft=null;exDraft=null;editingDeckId=null;backupCodeShown="";localStorage.removeItem("md_backup");renderData();toast("復元したよ");} };
window.switchTab=t=>{
  if(S&&S.phase==="playing"&&t!=="duel"){toast("デュエル中は他のタブに行けないよ");return;}
  activeTab=t;
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("active",x.dataset.tab===t));
  for(const x of ["lobby","duel","pack","deck","data"])
    $("#tab-"+x).classList.toggle("hidden",x!==t);
  if(S)render();
  window.scrollTo({top:0});
};
document.querySelectorAll("#tabs button").forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));
const _ucb=$("#updateCheckBtn"); if(_ucb)_ucb.onclick=()=>window.MDUpdate&&MDUpdate.manualCheck();
$("#nameInput").value=localStorage.getItem("md_name")||"";
$("#avatarInput").value=localStorage.getItem("md_avatar")||"⚔️";
async function updateJoinLabel(){
  try{
    const r=await fetch(serverBase()+"/api/action",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({action:"roomstatus",args:{deviceId,recovery:$("#recoveryInput").value.trim()||undefined},token})});
    const d=await r.json(); if(!d.ok)return;
    const b=$("#joinBtn");
    if(d.kicked){ b.textContent="🚪 キックされています"; b.disabled=true;
      $("#joinHint").textContent="キックされたため、この部屋には参加できないよ。部屋がリセットされると入れるようになるよ。"; return; }
    b.disabled=false;
    b.textContent=d.phase==="playing"?(d.inDuel?"⚔️ デュエルに復帰する":"👀 観戦する"):"⚔️ 部屋に入る";
    $("#joinHint").textContent=d.phase==="playing"
      ?(d.inDuel?"デュエルの途中だよ。復帰して参戦できるよ。":"試合中だよ。観戦で入れるよ（終わったらロビーに参加できる）。")
      :"名前を入れて参加しよう。最大8人のバトルロイヤル！";
  }catch(e){}
}
window.updateJoinLabel=updateJoinLabel;
$("#joinBtn").onclick=async()=>{
  if(joining)return; joining=true;
  const b=$("#joinBtn"); b.disabled=true; const label=b.textContent; b.textContent="参加中…";
  localStorage.setItem("md_name",$("#nameInput").value.trim());
  localStorage.setItem("md_avatar",$("#avatarInput").value);
  try{
    const d=await act("join",{name:$("#nameInput").value.trim(),avatar:$("#avatarInput").value,deviceId,
      recovery:$("#recoveryInput").value.trim()||undefined});
    if(d)switchTab(S&&S.phase==="playing"?"duel":"lobby");
  }finally{joining=false;b.disabled=false;b.textContent=label;updateJoinLabel();}
};
setInterval(()=>{ if(token&&S&&!$("#main").classList.contains("hidden"))api("getstate").catch(()=>{}); },1500);
setInterval(()=>{ const el=document.querySelector("#turnTimer");
  if(el&&S&&S.deadline){ const left=Math.max(0,Math.ceil((S.deadline-(Date.now()+(window._srvOffset||0)))/1000));
    el.textContent=` ⏰ ${left}秒`; el.classList.toggle("timer-low",left<=10); } },500);
setInterval(()=>{ if(!$("#joinBox").classList.contains("hidden"))updateJoinLabel(); },3000);
updateJoinLabel(); // タスクキル後は名前入力画面から（自動入室しない）
