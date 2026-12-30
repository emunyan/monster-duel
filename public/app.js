"use strict";
const $=s=>document.querySelector(s);
let S=null, token=localStorage.getItem("md_token")||"", selected=null, lastFxSeq=0, fxQueue=[], fxBusy=false;
let deviceId=localStorage.getItem("md_device")||"";
if(!deviceId){deviceId="dev-"+Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem("md_device",deviceId);}
let joining=false, pendingRender=false, pointerDownAt=0;
const inFlight=new Set();
let deckDraft=null, packSel=1, deckQuery="", deckFilter="all";
let activeTab="lobby", packResultHtml="";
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
function cardFace(c,extra=""){
  return `<div class="mon r-${c.rarity} type-${c.type} attr-${c.attr||c.type}${c.fusion?" fusion":""} ${extra}" data-card="${c.id}">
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
  const el=e.target.closest("[data-card]"); if(el&&!e.target.closest("button"))showCard(el.dataset.card);
  const lk=e.target.closest("[data-cardname]"); if(lk){const c=S.catalog.find(x=>x.name===lk.dataset.cardname); if(c)showCard(c.id);}
});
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
  $("#gems").textContent=S.me?`💎 ${S.me.gems}`:"";
  if(S.me&&S.me.notInRoom){ // 退出/キック後は名前入力画面へ
    $("#joinBox").classList.remove("hidden"); $("#tabs").classList.add("hidden"); $("#main").classList.add("hidden");
    updateJoinLabel(); return;
  }
  $("#joinBox").classList.add("hidden"); $("#tabs").classList.remove("hidden"); $("#main").classList.remove("hidden");
  const locked=S.phase==="playing";
  if(locked&&activeTab!=="duel"){activeTab="duel";
    document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("active",x.dataset.tab==="duel"));
    for(const x of ["lobby","duel","pack","deck","data"])$("#tab-"+x).classList.toggle("hidden",x!=="duel");}
  document.querySelectorAll("#tabs button").forEach(x=>{
    x.disabled=locked&&x.dataset.tab!=="duel";
    x.classList.toggle("tab-locked",locked&&x.dataset.tab!=="duel");});
  const duelBtn=document.querySelector('[data-tab="duel"]');
  if(duelBtn)duelBtn.classList.toggle("duel-live",S.phase==="playing"&&activeTab!=="duel");
  ({lobby:renderLobby,duel:renderDuel,pack:renderPack,deck:renderDeck,data:renderData}[activeTab]||renderLobby)();
  const showLog=activeTab==="duel"&&S.phase!=="lobby";
  $("#logBox").classList.toggle("hidden",!showLog);
  if(showLog)renderLog();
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
function renderLog(){
  const line=(l,i)=>`<div class="log-line ${i===0?"latest":""}">${esc(l.text).replace(/「([^」]+)」/g,'「<a data-cardname="$1">$1</a>」')}</div>`;
  const rev=S.log.slice().reverse();
  $("#log").innerHTML=rev.slice(0,4).map(line).join("")+
    (rev.length>4?`<details class="log-all"><summary>ログを全部見る（${rev.length}行）</summary>${rev.slice(4).map((l,i)=>line(l,i+4)).join("")}</details>`:"");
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
    </div>`).join("")}
  <p class="ready-count">準備完了 ${readyCount} / ${S.players.length} 人</p>
  ${m.ready?`<button class="danger big" onclick="act('setready',{ready:false})">✅ 準備完了済み（タップでキャンセル）</button>`
          :`<button class="ready big" onclick="act('setready',{ready:true})">✅ 準備完了！</button>`}
  ${isHost()?`<div class="host-settings">
    <label>初期LP<select id="lpSel">${[4000,8000,12000].map(v=>`<option ${S.settings.lp===v?"selected":""}>${v}</option>`).join("")}</select></label>
    <label>ターン制限<select id="tsSel">${[0,60,90,120,180].map(v=>`<option value="${v}" ${S.settings.turnSeconds===v?"selected":""}>${v?v+"秒":"なし"}</option>`).join("")}</select></label></div>
    <div class="btn-row"><button onclick="act('updatesettings',{lp:+document.querySelector('#lpSel').value,turnSeconds:+document.querySelector('#tsSel').value})">設定を反映</button>
    <button onclick="act('addcpu')">🤖 CPU追加</button><button onclick="act('removecpu')">CPUを外す</button></div>
    ${S.phase!=="playing"?`<button class="gold big" ${canStart?"":"disabled"} onclick="act('startgame');switchTab('duel')">⚔️ デュエル開始${canStart?"":"（全員の準備完了待ち）"}</button>`:""}
    ${S.phase==="finished"?`<button class="primary big" onclick="act('backtolobby')">ロビーに戻る</button>`:""}`:"<p class='hint center'>全員が準備完了したら、ホストが開始できるよ</p>"}
  ${S.phase==="playing"?`<button class="gold big" onclick="switchTab('duel')">⚔️ デュエル画面へ</button>`:""}
  ${(()=>{const h=S.players.find(p=>p.id===S.hostId);
    return h&&h.id!==m.id&&hostAbsentMs(h)>=60000
      ?`<p class="hint center">⏳ ホストが離席中（${Math.floor(hostAbsentMs(h)/60000)}分）。3分以上無反応だとキックできるよ。</p>`:"";})()}
  <div class="btn-row"><button onclick="confirmAct('退出する？','leave')">退出</button></div></div>`;
}
function monsterHtml(p,m){
  if(m.faceDown&&!(S.me&&p.id===S.me.id))
    return `<div class="mon face-down def"><div class="art"><span class="emoji">🂠</span></div>
      <div class="cname">裏側モンスター</div><span class="badge def">🛡️ 守備</span></div>`;
  const c=card(m.cardId); if(!c)return"";
  const atk=c.atk+(m.atkBonus||0)+(m.tempAtk||0);
  const bonus=(m.atkBonus||0)+(m.tempAtk||0);
  return `<div class="mon r-${c.rarity} attr-${c.attr||c.type}${c.fusion?" fusion":""} ${m.position==="defense"?"def":"atk"}" data-card="${c.id}">
    <span class="badge ${m.position==="defense"?"def":"atk"}">${m.position==="defense"?"🛡️ 守備":"⚔️ 攻撃"}</span>
    <div class="cname">${esc(c.name)}${m.faceDown?"（裏側）":""}<span class="rarity-tag rarity-${c.rarity}">${c.rarity}</span></div>
    <div class="meta">${ATTR[c.attr]||""}属性★${c.level}・${RACE[c.race]||""}</div>
    <div class="art">${c.art?`<img src="${serverBase()}/${c.art}" alt="">`:`<span class="emoji">${c.emoji}</span>`}</div>
    <div class="stats ${m.position==="defense"?"def-up":"atk-up"}"><span class="atk-v">ATK ${atk}${bonus?`(${bonus>0?"+":""}${bonus})`:""}</span><span class="def-v">DEF ${c.def}</span></div>`;
}
function playerHtml(p){
  const isMe=S.me&&p.id===S.me.id;
  const maxLp=Math.max(S.settings.lp||8000,p.lp,1);
  const pct=Math.max(0,Math.min(100,Math.round(p.lp/maxLp*100)));
  const lpCls=p.lp<=maxLp*0.25?"low":p.lp<=maxLp*0.55?"mid":"";
  const empties=Math.max(0,5-p.field.length);
  return `<div class="player ${isMe?"me":"foe"} ${S.turnPlayerId===p.id&&S.phase==="playing"?"turn":""} ${p.alive?"":"dead"}">
    <div class="player-head"><div class="avatar">${p.avatar}</div>
      <div class="who"><div class="name">${esc(p.name)}${p.cpu?" 🤖":""}${isMe?' <span class="chip">自分</span>':""}
        ${S.turnPlayerId===p.id&&S.phase==="playing"?'<span class="turn-badge">ターン中</span>':""}${p.alive?"":' <span class="chip">敗北</span>'}</div>
      <div class="counts"><span class="chip">✋ 手札 <b>${p.handCount}</b></span><span class="chip">🃏 山札 <b>${p.deckCount}</b></span><span class="chip">🌀 EX <b>${p.exCount}</b></span><span class="chip">⚰️ 墓地 <b>${p.grave.length}</b></span></div></div>
      <div class="lp-box"><div class="lp-label">LP</div><div class="lp-num ${lpCls==="low"?"low":""}">${p.lp}</div>${kickBtn(p)}</div></div>
    <div class="lp-bar"><div class="lp-fill ${lpCls}" style="width:${pct}%"></div></div>
    <div class="zone-label">${isMe?"自分のモンスターゾーン":"相手のモンスターゾーン"}</div>
    <div class="field">${p.field.map(x=>monsterHtml(p,x)).join("")}${"<div class='zone-empty'>＋</div>".repeat(empties)}</div>
    <div class="set-row"><span class="zone-label" style="margin:0">セット</span>
      ${p.traps.length?p.traps.map(t=>t?`<span class="set-card">🪤 <a data-cardname="${esc(card(t).name)}">${esc(card(t).name)}</a></span>`:'<span class="set-card">🂠 伏せカード</span>').join(""):'<span class="hint">なし</span>'}</div>
  </div>`;
}
function renderDuel(){
  const m=me();
  if(!m){ // 観戦モード
    preserveForm("#tab-duel",()=>{
      let html=`<div class="phase-banner"><div class="turn-name">👀 観戦中</div>
        <div class="action-hint">手札や伏せカードは見えないよ。試合が終わったらロビーに参加できるよ。</div></div>`;
      html+=S.players.map(playerHtml).join("");
      if(S.phase==="finished"){const w=S.players.find(p=>p.id===S.winnerId);
        html+=`<div class="card result-banner"><div class="win-name">${w?esc(w.name)+" の勝利！":"引き分け"}</div>
        <p class="hint">ホストがロビーに戻すと参加できるよ。</p></div>`;}
      html+=`<div class="btn-row"><button onclick="confirmAct('観戦をやめる？','leave')">観戦をやめる</button></div>`;
      $("#tab-duel").innerHTML=html;
    }); return;
  }
  preserveForm("#tab-duel",()=>{
  if(S.phase==="lobby"){ $("#tab-duel").innerHTML=`<div class="card center"><div class="hero-emoji">⚔️</div>
    <h3>まだデュエルは始まっていないよ</h3><p class="hint">ロビーで全員が準備完了したら、ホストが開始できるよ。</p>
    <button class="primary big" onclick="switchTab('lobby')">🏠 ロビーへ</button></div>`; return; }
  const turnP=S.players.find(p=>p.id===S.turnPlayerId);
  let html="";
  if(S.phase==="finished"){ const w=S.players.find(p=>p.id===S.winnerId);
    html+=`<div class="card result-banner"><div style="font-size:56px">🏆</div>
    <div class="win-name">${w?esc(w.name)+" の勝利！":"引き分け"}</div>
    ${S.finishReason==="removed"?"<p>退出／キックで終了したため、ジェムと勝利数は付かないよ</p>":"<p>🎁 勝利300／参加100ジェム</p>"}
    ${isHost()?`<div class="btn-row"><button class="gold" onclick="act('startgame')">⚔️ 再戦</button><button onclick="act('backtolobby');switchTab('lobby')">ロビーに戻る</button></div>`:"<p class='hint'>ホストの操作を待ってね</p>"}</div>`;
  }else{
    const hint=myTurn()
      ?(S.turnPhase==="battle"?"⚔️ 攻撃するモンスターと相手を選んで「攻撃！」":"✋ 手札を選んで召喚・発動しよう")
      :`⏳ ${turnP?esc(turnP.name):"相手"} のターン…`;
    html+=`<div class="phase-banner ${myTurn()?"my-turn":""}">
      <div class="turn-name">${myTurn()?"🔥 あなたのターン！":turnP?esc(turnP.avatar)+" "+esc(turnP.name)+" のターン":""}</div>
      <div class="phase-pills"><span class="phase-pill ${S.turnPhase==="main"?"on":""}">メイン</span>
      <span class="phase-pill battle ${S.turnPhase==="battle"?"on":""}">⚔️ バトル</span></div>
      <div class="action-hint">${hint}</div></div>`;
  }
  const foes=S.players.filter(p=>!(S.me&&p.id===S.me.id));
  html+=foes.map(playerHtml).join("");
  html+=playerHtml(m);
  if(S.phase==="playing"&&m.alive){
    html+=`<div id="actionPanel">${actionPanel()}${S.turnPhase==="battle"?attackPanel():""}</div>`;
    if(myTurn())html+=`<div class="phase-actions">
      ${S.turnPhase==="main"?`<button class="gold" onclick="act('play',{kind:'toBattle'})">⚔️ バトルフェイズへ</button>`:""}
      <button onclick="selected=null;act('play',{kind:'endTurn'})">ターン終了 ⏭️</button></div>`;
    html+=`<div class="btn-row surrender-row"><button class="danger" onclick="confirmAct('降参する？（相手の勝利になるよ）','surrender')">🏳️ 降参</button></div>`;
    html+=`<div class="hand-dock"><p class="hand-title">✋ 自分の手札（${m.hand?m.hand.length:0}枚）${myTurn()?"— タップで選択":""}</p>
      <div class="hand">${(m.hand||[]).map((id,i)=>`<div onclick="selectHand(${i})">${cardFace(card(id),selected===i?"sel":"")}</div>`).join("")||'<span class="hint">手札なし</span>'}</div></div>`;
  }
  $("#tab-duel").innerHTML=html;
  });
}
window.selectHand=i=>{ selected=selected===i?null:i; renderDuel(); };
function foeOptions(){ return S.players.filter(p=>p.alive&&p.id!==S.me.id)
  .map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join(""); }
function foeMonsterOptions(){ return S.players.filter(p=>p.alive&&p.id!==S.me.id)
  .flatMap(p=>p.field.map(m=>`<option value="${p.id}|${m.uid}">${esc(p.name)}：${m.faceDown?"裏側モンスター":esc(card(m.cardId).name)}</option>`)).join(""); }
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
    <button class="primary big" onclick="selected=null;act('play',{kind:'setTrap',cardId:'${id}'})">🂠 セットする</button></div>`;
  // spell
  let extra="";
  if(["destroyMonster","shrink"].includes(c.effect))extra=`<select id="tgtMon">${foeMonsterOptions()}</select>`;
  else if(["burn1000","destroyTrap"].includes(c.effect))extra=`<select id="tgtPlayer">${foeOptions()}</select>`;
  else if(["buff","buff1000"].includes(c.effect))extra=`<select id="ownMon">${m.field.map(x=>`<option value="${x.uid}">${x.faceDown?"裏側":esc(card(x.cardId).name)}</option>`).join("")}</select>`;
  else if(["gate","dragonGate"].includes(c.effect))extra=`<select id="summonPick">${m.hand.filter(x=>{const cc=card(x);return cc.type==="monster"&&!cc.fusion&&cc.level<=6&&(c.effect==="gate"||cc.race==="dragon");})
    .map(x=>`<option value="${x}">${esc(card(x).name)}</option>`).join("")}</select>`;
  else if(c.effect==="fusion"){
    const mats=[...m.hand.filter(x=>card(x).type==="monster").map(x=>({v:"hand:"+x,label:"手札："+card(x).name})),
                ...m.field.map(x=>({v:"field:"+x.uid,label:"場："+(x.faceDown?"裏側":card(x.cardId).name)}))];
    extra=`<label>融合モンスター</label><select id="fusionPick">${(m.ex||[]).map(x=>`<option value="${x}">${esc(card(x).name)}</option>`).join("")}</select></div>
      <p>素材を2体選んでね：</p><div class="pick-list">${mats.map(x=>`<label><input type="checkbox" class="mat" value="${x.v}">${esc(x.label)}</label>`).join("")}</div>`;
  }
  return `<div class="action-card"><div class="action-title">🔮「${esc(c.name)}」</div>
    <p class="hint">${esc(c.text||"")}</p>${extra}
    <button class="gold big" onclick="doSpell('${id}')">✨ 発動する</button></div>`;
}
function atkOfClient(m){const c=card(m.cardId);return c?c.atk+(m.atkBonus||0)+(m.tempAtk||0):0;}
function attackPanel(){
  const m=me(); if(S.turnPhase!=="battle"||!myTurn())return"";
  const attackers=m.field.filter(x=>!x.faceDown&&x.position==="attack"&&!x.attacked&&!x.noAttack);
  if(!attackers.length)return"";
  return `<div class="action-card"><div class="action-title">⚔️ 攻撃</div>
    <label>攻撃するモンスター</label>
    <select id="atkMon">${attackers.map(x=>`<option value="${x.uid}">${esc(card(x.cardId).name)}（ATK ${atkOfClient(x)}）</option>`).join("")}</select>
    <label>攻撃先</label>
    <select id="atkTgt">${S.players.filter(p=>p.alive&&p.id!==m.id).flatMap(p=>
      p.field.length?p.field.map(x=>`<option value="${p.id}|${x.uid}">${esc(p.name)}：${x.faceDown?"裏側モンスター":esc(card(x.cardId).name)}</option>`)
                    :[`<option value="${p.id}|">${esc(p.name)}に直接攻撃</option>`]).join("")}</select>
    <button class="danger big" onclick="doAttack()">⚔️ 攻撃！</button></div>`;
}
window.doSummon=(id,pos)=>{ const trib=[...document.querySelectorAll(".trib:checked")].map(x=>x.value);
  selected=null; act("play",{kind:pos==="set"?"setMonster":"summon",cardId:id,position:pos,tributes:trib}); };
window.doSpell=id=>{ const a={kind:"spell",cardId:id};
  const tm=document.querySelector("#tgtMon"); if(tm&&tm.value){const [pid,uid]=tm.value.split("|");a.targetPlayerId=pid;a.targetUid=uid;}
  const tp=document.querySelector("#tgtPlayer"); if(tp)a.targetPlayerId=tp.value;
  const om=document.querySelector("#ownMon"); if(om)a.uid=om.value;
  const sp=document.querySelector("#summonPick"); if(sp)a.summonCardId=sp.value;
  const fp=document.querySelector("#fusionPick");
  if(fp){ a.fusionId=fp.value;
    a.materials=[...document.querySelectorAll(".mat:checked")].map(x=>{const [from,v]=x.value.split(":");
      return from==="field"?{from,uid:v}:{from,cardId:v};}); }
  selected=null; act("play",a); };
window.doAttack=()=>{ const [pid,uid]=document.querySelector("#atkTgt").value.split("|");
  act("play",{kind:"attack",uid:document.querySelector("#atkMon").value,targetPlayerId:pid,targetUid:uid||null}); };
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
function renderDeck(){
  const ae=document.activeElement;
  if(ae&&ae.id==="deckSearch"&&ae.value===deckQuery&&$("#tab-deck").innerHTML)return;
  if(!deckDraft)deckDraft=[...(S.me.deck||[])];
  const counts={}; for(const id of deckDraft)counts[id]=(counts[id]||0)+1;
  const owned=Object.keys(S.me.collection).filter(id=>S.me.collection[id]>0&&card(id)&&!card(id).fusion);
  const list=owned.filter(id=>{const c=card(id);
    if(deckQuery&&!(c.name.includes(deckQuery)||(RACE[c.race]||"").includes(deckQuery)))return false;
    if(deckFilter==="deck"&&!counts[id])return false;
    if(["monster","spell","trap"].includes(deckFilter)&&c.type!==deckFilter)return false;
    if(deckFilter==="pack1"&&c.pack!==1)return false;
    if(deckFilter==="pack2"&&c.pack!==2)return false;
    return true;});
  const ex=Object.keys(S.me.collection).filter(id=>card(id)&&card(id).fusion&&S.me.collection[id]>0);
  $("#tab-deck").innerHTML=`<div class="card"><h3>デッキ構築（${deckDraft.length}枚／30〜40枚・同名3枚まで）</h3>
  <div class="deck-tools"><input id="deckSearch" placeholder="🔍 検索（名前・種族）" value="${esc(deckQuery)}" oninput="deckQuery=this.value;renderDeck()">
  <select onchange="deckFilter=this.value;renderDeck()">
    ${[["all","すべて"],["deck","📋デッキ内だけ"],["monster","モンスター"],["spell","魔法"],["trap","罠"],["pack1","第1弾"],["pack2","第2弾"]]
      .map(([v,l])=>`<option value="${v}" ${deckFilter===v?"selected":""}>${l}</option>`).join("")}</select>
  </div><div class="btn-row"><button onclick="autoDeck()">🎲 おまかせ構築</button>
  <button class="gold" onclick="saveDeck()">💾 保存する</button>
  <button onclick="deckDraft=[...(S.me.deck||[])];renderDeck()">保存済みに戻す</button></div>
  <h4>📋 今のデッキ内容（${deckDraft.length}枚・${Object.keys(counts).length}種）</h4>
  ${deckDraft.length?["monster","spell","trap"].map(t=>{
    const ids=Object.keys(counts).filter(id=>card(id).type===t); if(!ids.length)return"";
    const label={monster:"モンスター",spell:"魔法",trap:"罠"}[t];
    return `<p class="pool-head">${label}（${ids.reduce((n,id)=>n+counts[id],0)}枚）</p>
    <div class="grid">${ids.map(id=>`<div>${cardFace(card(id))}
      <div class="cell-under">×${counts[id]}<br>
      <button onclick="deckAdd('${id}',-1)">−</button><button onclick="deckAdd('${id}',1)">＋</button></div></div>`).join("")}</div>`;}).join("")
    :'<p class="hint">まだカードが入っていないよ。下の所持カードから＋で入れよう。</p>'}
  <h4>EXデッキ（融合モンスター）</h4><div class="grid">${ex.map(id=>cardFace(card(id))).join("")||"<span class='hint'>まだ持っていないよ（第2弾パック）</span>"}</div>
  <h4>所持カード</h4><div class="grid">${list.map(id=>{const c=card(id);
    return `<div>${cardFace(c)}<div class="cell-under">所持${S.me.collection[id]} デッキ${counts[id]||0}<br>
    <button onclick="deckAdd('${id}',-1)">−</button><button onclick="deckAdd('${id}',1)">＋</button></div></div>`;}).join("")}</div></div>`;
}
window.deckAdd=(id,d)=>{ if(d>0){ if(deckDraft.length>=40)return toast("40枚までだよ");
    if(deckDraft.filter(x=>x===id).length>=Math.min(3,S.me.collection[id]||0))return toast("これ以上入れられないよ");
    deckDraft.push(id); }
  else{ const i=deckDraft.indexOf(id); if(i>=0)deckDraft.splice(i,1); }
  renderDeck(); };
window.autoDeck=()=>{ const pool=Object.keys(S.me.collection).filter(id=>card(id)&&!card(id).fusion)
    .flatMap(id=>Array(Math.min(3,S.me.collection[id])).fill(id))
    .sort((a,b)=>(card(b).atk||0)-(card(a).atk||0));
  deckDraft=pool.slice(0,40); renderDeck(); };
window.saveDeck=async()=>{ const d=await act("savedeck",{deck:deckDraft}); if(d)toast("デッキを保存したよ"); };
function renderData(){
  if(document.activeElement&&document.activeElement.id==="restoreInput"&&$("#tab-data").innerHTML)return;
  $("#tab-data").innerHTML=`<div class="card"><h3>💾 データ引継ぎ・復元</h3>
  <p class="hint">復帰コード</p><div class="code-box">${esc(S.me.recovery||"")}</div>
  <p>🏆 勝利数：<b>${S.me.wins||0}</b>　💎 ジェム：<b>${S.me.gems}</b></p>
  <button class="primary big" onclick="issueBackup()">💾 バックアップコードを発行</button>
  <div id="backupOut"></div>
  <p class="hint">コードは1回だけ使えて、新しいコードを出すと古いコードは使えなくなります。メモに保存してね。</p>
  <input id="restoreInput" placeholder="バックアップコードを貼る" style="width:100%">
  <button class="big" onclick="restoreBackup()">復元する</button>
  <button class="big" onclick="window.MDUpdate&&MDUpdate.manualCheck()">🆕 アップデートを確認</button></div>`;
}
window.issueBackup=async()=>{ const d=await act("issuebackupcode"); if(!d)return;
  $("#backupOut").innerHTML=`<textarea readonly>${esc(d.backupCode)}</textarea>
  <button class="primary big" onclick="navigator.clipboard&&navigator.clipboard.writeText('${d.backupCode}');toast('コピーしたよ')">📋 コピー</button>`; };
window.restoreBackup=async()=>{ const d=await act("restoreprofile",{code:$("#restoreInput").value.trim()});
  if(d){deckDraft=null;toast("復元したよ");} };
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
setInterval(()=>{ if(!$("#joinBox").classList.contains("hidden"))updateJoinLabel(); },3000);
updateJoinLabel(); // タスクキル後は名前入力画面から（自動入室しない）
