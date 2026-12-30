"use strict";
const $=s=>document.querySelector(s);
let S=null, token=localStorage.getItem("md_token")||"", selected=null, lastFxSeq=0, fxQueue=[], fxBusy=false;
let deckDraft=null, packSel=1, deckQuery="", deckFilter="all";
const serverBase=()=> (localStorage.getItem("md_server")||window.SERVER_URL||"").replace(/\/$/,"");
const ATTR={fire:"炎",water:"水",earth:"地",wind:"風",light:"光",dark:"闇"};
const RACE={beast:"獣族",beastWarrior:"獣戦士族",wingedBeast:"鳥獣族",aqua:"水族",reptile:"爬虫類族",insect:"昆虫族",
 dinosaur:"恐竜族",spellcaster:"魔法使い族",fairy:"天使族",fiend:"悪魔族",pyro:"炎族",dragon:"ドラゴン族",knight:"騎士族"};
const card=id=>S.catalog.find(c=>c.id===id);
const me=()=>S.players.find(p=>p.id===(S.me&&S.me.id));
const isHost=()=>S.me&&S.hostId===S.me.id;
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
async function act(action,args){ try{return await api(action,args);}catch(e){toast(e.message);} }
function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));}
function cardFace(c,extra=""){
  return `<div class="mon ${extra}" data-card="${c.id}">${c.art?`<img src="${serverBase()}/${c.art}" alt="">`:`<div class="emoji">${c.emoji}</div>`}
  <div><b>${esc(c.name)}</b></div><div class="rarity-${c.rarity}">${c.rarity}</div>
  ${c.type==="monster"?`<div>Lv${c.level} ${ATTR[c.attr]||""} ${RACE[c.race]||""}</div><div>ATK ${c.atk} / DEF ${c.def}</div>`
    :`<div>${c.type==="spell"?"魔法":"罠"}</div>`}</div>`;
}
function showCard(id){ const c=card(id); if(!c)return;
  $("#modal").innerHTML=`<div class="box">${c.art?`<img src="${serverBase()}/${c.art}">`:`<div style="font-size:80px;text-align:center">${c.emoji}</div>`}
  <h3>${esc(c.name)} <span class="rarity-${c.rarity}">${c.rarity}</span></h3>
  <p>${c.type==="monster"?`レベル${c.level}／${ATTR[c.attr]||""}属性／${RACE[c.race]||""}<br>ATK ${c.atk} / DEF ${c.def}`:c.type==="spell"?"魔法カード":"罠カード"}</p>
  <p>${esc(c.text||"（効果なし）")}</p><p class="hint">第${c.pack}弾</p>
  <button onclick="document.querySelector('#modal').classList.add('hidden')">閉じる</button></div>`;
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
  $("#fx").innerHTML=`<div class="banner">${banner}</div>
    ${c?(c.art?`<img src="${serverBase()}/${c.art}">`:`<div class="emoji">${c.emoji}</div>`):""}
    <div style="font-size:20px">${fx.player?esc(fx.player):""}${c?"「"+esc(c.name)+"」":""}</div>
    ${fx.materials&&fx.materials.length?`<div>素材：${fx.materials.map(id=>esc(card(id).name)).join("＋")}</div>`:""}
    <div class="hint">タップでスキップ</div>`;
  $("#fx").classList.remove("hidden");
  const done=()=>{ $("#fx").classList.add("hidden"); fxBusy=false; playFx(); };
  $("#fx").onclick=done; setTimeout(()=>{if(fxBusy)done();},2600);
}
function render(){
  if(!S)return;
  $("#version").textContent=S.version;
  $("#gems").textContent=S.me?`💎 ${S.me.gems}`:"";
  $("#joinBox").classList.add("hidden"); $("#tabs").classList.remove("hidden"); $("#main").classList.remove("hidden");
  renderLobby(); renderDuel(); renderPack(); renderDeck(); renderData(); renderLog(); queueFx();
}
function renderLog(){
  $("#log").innerHTML=S.log.slice().reverse().map(l=>
    `<div>${esc(l.text).replace(/「([^」]+)」/g,'「<a data-cardname="$1">$1</a>」')}</div>`).join("");
}
function renderLobby(){
  const m=me(); if(!m)return;
  const readyCount=S.players.filter(p=>p.ready).length;
  $("#tab-lobby").innerHTML=`<div class="card"><h3>ロビー（${S.players.length}/8人）</h3>
  ${S.players.map(p=>`<div class="player ${p.alive?"":"dead"}">${p.avatar} <b>${esc(p.name)}</b>${p.cpu?"（CPU）":""}
    ${S.hostId===p.id?"👑ホスト":""} ${p.ready?"✅準備完了":"⏳準備中"} ${S.me&&p.id===S.me.id?"（自分）":""}
    ${isHost()&&p.id!==m.id&&!p.cpu?`<button onclick="act('transferhost',{targetId:'${p.id}'})">👑譲渡</button>`:""}
    ${p.id!==m.id&&!p.cpu&&(isHost()||(S.hostId===p.id&&Date.now()-p.lastSeen>90000))?`<button class="danger" onclick="if(confirm('キックする？'))act('kick',{targetId:'${p.id}'})">キック</button>`:""}
    </div>`).join("")}
  <p>準備完了 ${readyCount}/${S.players.length}人</p>
  ${m.ready?`<button class="danger" onclick="act('setready',{ready:false})">準備完了済み（タップでキャンセル）</button>`
          :`<button class="ready" onclick="act('setready',{ready:true})">✅準備完了！</button>`}
  ${isHost()?`<div><label>初期LP <select id="lpSel">${[4000,8000,12000].map(v=>`<option ${S.settings.lp===v?"selected":""}>${v}</option>`).join("")}</select></label>
    <label>ターン制限 <select id="tsSel">${[0,60,90,120,180].map(v=>`<option value="${v}" ${S.settings.turnSeconds===v?"selected":""}>${v?v+"秒":"なし"}</option>`).join("")}</select></label>
    <button onclick="act('updatesettings',{lp:+document.querySelector('#lpSel').value,turnSeconds:+document.querySelector('#tsSel').value})">設定を反映</button></div>
    <button onclick="act('addcpu')">🤖CPU追加</button><button onclick="act('removecpu')">CPUを外す</button>
    ${S.phase!=="playing"?`<button class="primary" ${S.players.length<2||S.players.some(p=>!p.ready)?"disabled":""} onclick="act('startgame')">⚔️デュエル開始</button>`:""}
    ${S.phase==="finished"?`<button onclick="act('backtolobby')">ロビーに戻る</button>`:""}`:""}
  <button onclick="if(confirm('退出する？'))act('leave')">退出</button>
  <p class="hint">復帰コード：<b>${esc(S.me.recovery||"")}</b>（メモしておくと席に戻れます）</p></div>`;
}
function monsterHtml(p,m){
  if(m.faceDown&&!(S.me&&p.id===S.me.id))
    return `<div class="mon def"><div class="emoji">🂠</div><div>裏側守備</div><span class="badge def">🛡️守備</span></div>`;
  const c=card(m.cardId); if(!c)return"";
  const atk=c.atk+(m.atkBonus||0)+(m.tempAtk||0);
  return `<div class="mon ${m.position==="defense"?"def":"atk"}" data-card="${c.id}">
    ${c.art?`<img src="${serverBase()}/${c.art}">`:`<div class="emoji">${c.emoji}</div>`}
    <div><b>${esc(c.name)}</b></div>
    <span class="badge ${m.position==="defense"?"def":"atk"}">${m.position==="defense"?"🛡️守備":"⚔️攻撃"}</span>
    <div style="${m.position==="defense"?"color:#7ec8f7;font-weight:bold":""}">ATK ${atk} / DEF ${c.def}</div>
    ${m.attacked?"<div class='hint'>攻撃済み</div>":""}</div>`;
}
function renderDuel(){
  const m=me(); if(!m)return;
  if(S.phase==="lobby"){ $("#tab-duel").innerHTML=`<div class="card">ロビーで全員が準備完了したら、ホストが開始できるよ。</div>`; return; }
  const turnP=S.players.find(p=>p.id===S.turnPlayerId);
  let html=`<div class="card"><h3>${S.phase==="finished"?"結果":`ターン：${turnP?esc(turnP.name):""}（${S.turnPhase==="battle"?"バトル":"メイン"}フェイズ）`}</h3>`;
  if(S.phase==="finished"){ const w=S.players.find(p=>p.id===S.winnerId);
    html+=`<p style="font-size:22px">${w?"🏆 "+esc(w.name)+" の勝利！":"引き分け"}</p>
    ${S.finishReason==="removed"?"<p>退出／キックで終了したため、ジェムと勝利数は付かないよ</p>":"<p>勝利300／参加100ジェム</p>"}
    ${isHost()?`<button class="primary" onclick="act('startgame')">再戦</button><button onclick="act('backtolobby')">ロビーに戻る</button>`:""}`; }
  for(const p of S.players){
    html+=`<div class="player ${S.turnPlayerId===p.id&&S.phase==="playing"?"turn":""} ${p.alive?"":"dead"}">
      <b>${p.avatar} ${esc(p.name)}</b>${p.cpu?"（CPU）":""} LP <b>${p.lp}</b> 手札${p.handCount} 山札${p.deckCount} EX${p.exCount} 墓地${p.grave.length}
      <div class="field">${p.field.map(x=>monsterHtml(p,x)).join("")||"<span class='hint'>モンスターなし</span>"}</div>
      <div>セット：${p.traps.map(t=>t?`「<a data-cardname="${esc(card(t).name)}">${esc(card(t).name)}</a>」`:"🂠").join(" ")||"なし"}</div></div>`;
  }
  if(S.phase==="playing"&&m.alive){
    html+=`<h4>自分の手札（${m.hand?m.hand.length:0}）</h4><div class="hand">
      ${(m.hand||[]).map((id,i)=>`<div onclick="selectHand(${i})">${cardFace(card(id),selected===i?"sel":"")}</div>`).join("")}</div>
      <div id="actionPanel">${actionPanel()}${S.turnPhase==="battle"?attackPanel():""}</div>`;
    if(myTurn())html+=`<div>${S.turnPhase==="main"?`<button class="primary" onclick="act('play',{kind:'toBattle'})">⚔️バトルフェイズへ</button>`:""}
      <button onclick="selected=null;act('play',{kind:'endTurn'})">ターン終了</button></div>`;
    else html+=`<p class="hint">相手のターン…</p>`;
  }
  html+=`</div>`; $("#tab-duel").innerHTML=html;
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
    return `<div class="card"><b>「${esc(c.name)}」</b>
      ${need?`<div>生贄を${need}体選んでね：${m.field.map(x=>`<label><input type="checkbox" class="trib" value="${x.uid}">${x.faceDown?"裏側":esc(card(x.cardId).name)}</label>`).join(" ")}</div>`:""}
      <button class="primary" onclick="doSummon('${id}','attack')">⚔️攻撃表示で召喚</button>
      <button onclick="doSummon('${id}','defense')">🛡️守備表示で召喚</button>
      <button onclick="doSummon('${id}','set')">🂠裏側セット</button></div>`;
  }
  if(c.type==="trap")return `<div class="card"><b>「${esc(c.name)}」</b>
    <button class="primary" onclick="selected=null;act('play',{kind:'setTrap',cardId:'${id}'})">セットする</button></div>`;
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
    extra=`<div>融合モンスター <select id="fusionPick">${(m.ex||[]).map(x=>`<option value="${x}">${esc(card(x).name)}</option>`).join("")}</select></div>
      <div>素材（2体） ${mats.map(x=>`<label><input type="checkbox" class="mat" value="${x.v}">${esc(x.label)}</label>`).join(" ")}</div>`;
  }
  return `<div class="card"><b>「${esc(c.name)}」</b> ${extra}
    <button class="primary" onclick="doSpell('${id}')">発動する</button></div>`;
}
function attackPanel(){
  const m=me(); if(S.turnPhase!=="battle"||!myTurn())return"";
  const attackers=m.field.filter(x=>!x.faceDown&&x.position==="attack"&&!x.attacked&&!x.noAttack);
  if(!attackers.length)return"";
  return `<div class="card"><b>攻撃</b>
    <select id="atkMon">${attackers.map(x=>`<option value="${x.uid}">${esc(card(x.cardId).name)}</option>`).join("")}</select>
    → <select id="atkTgt">${S.players.filter(p=>p.alive&&p.id!==m.id).flatMap(p=>
      p.field.length?p.field.map(x=>`<option value="${p.id}|${x.uid}">${esc(p.name)}：${x.faceDown?"裏側モンスター":esc(card(x.cardId).name)}</option>`)
                    :[`<option value="${p.id}|">${esc(p.name)}に直接攻撃</option>`]).join("")}</select>
    <button class="primary" onclick="doAttack()">攻撃！</button></div>`;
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
  $("#tab-pack").innerHTML=`<div class="card"><h3>パック開封（1パック100ジェム・5枚・最後の1枚はR以上確定）</h3>
  <p>所持ジェム：💎 ${S.me.gems}</p>
  ${S.packs.map(p=>`<button class="${packSel===p.id?"primary":""}" onclick="packSel=${p.id};renderPack()">${p.emoji} ${esc(p.name)}</button>`).join("")}
  <p class="hint">${esc(S.packs.find(p=>p.id===packSel).desc)}</p>
  <button class="primary" onclick="doOpenPack()">開封する（100ジェム）</button>
  <div id="packResult"></div>
  <h4>排出内容（通常枠の排出率：N60% R25% SR10% UR5%）</h4>
  ${["UR","SR","R","N"].map(r=>`<p><b class="rarity-${r}">${r}</b>：${pool.filter(c=>c.rarity===r)
    .map(c=>`<a data-cardname="${esc(c.name)}">${esc(c.name)}</a>（所持${S.me.collection[c.id]||0}）`).join("、")}</p>`).join("")}
  </div>`;
}
window.doOpenPack=async()=>{ const d=await act("openpack",{packId:packSel}); if(!d)return;
  $("#packResult").innerHTML=`<div class="grid">${d.packResult.map(g=>cardFace(card(g.cardId))).join("")}</div>
  ${d.packResult.filter(g=>g.converted).map(g=>`<p>「${esc(card(g.cardId).name)}」は4枚目以降なので${g.converted}ジェムに変換</p>`).join("")}`; };
function renderDeck(){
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
  <input placeholder="検索（名前・種族）" value="${esc(deckQuery)}" oninput="deckQuery=this.value;renderDeck()">
  <select onchange="deckFilter=this.value;renderDeck()">
    ${[["all","すべて"],["deck","📋デッキ内だけ"],["monster","モンスター"],["spell","魔法"],["trap","罠"],["pack1","第1弾"],["pack2","第2弾"]]
      .map(([v,l])=>`<option value="${v}" ${deckFilter===v?"selected":""}>${l}</option>`).join("")}</select>
  <button onclick="autoDeck()">おまかせ構築</button>
  <button class="primary" onclick="saveDeck()">保存する</button>
  <button onclick="deckDraft=[...(S.me.deck||[])];renderDeck()">保存済みに戻す</button>
  <h4>📋 今のデッキ内容（${deckDraft.length}枚・${Object.keys(counts).length}種）</h4>
  <table>${["monster","spell","trap"].map(t=>Object.keys(counts).filter(id=>card(id).type===t)
    .map(id=>{const c=card(id);return `<tr><td><a data-cardname="${esc(c.name)}">${esc(c.name)}</a> ×${counts[id]}</td>
      <td>${c.type==="monster"?`${ATTR[c.attr]} Lv${c.level} ${RACE[c.race]} ATK${c.atk}/DEF${c.def}`:c.type==="spell"?"魔法":"罠"}</td>
      <td><button onclick="deckAdd('${id}',-1)">−</button><button onclick="deckAdd('${id}',1)">＋</button></td></tr>`;}).join("")).join("")}</table>
  <h4>EXデッキ（融合モンスター）</h4><div class="grid">${ex.map(id=>cardFace(card(id))).join("")||"<span class='hint'>まだ持っていないよ（第2弾パック）</span>"}</div>
  <h4>所持カード</h4><div class="grid">${list.map(id=>{const c=card(id);
    return `<div>${cardFace(c)}<div style="text-align:center">所持${S.me.collection[id]} デッキ${counts[id]||0}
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
  $("#tab-data").innerHTML=`<div class="card"><h3>データ引継ぎ・復元</h3>
  <p>復帰コード：<b>${esc(S.me.recovery||"")}</b></p>
  <p>勝利数：${S.me.wins||0}</p>
  <button onclick="issueBackup()">💾 バックアップコードを発行</button>
  <div id="backupOut"></div>
  <p class="hint">コードは1回だけ使えて、新しいコードを出すと古いコードは使えなくなります。メモに保存してね。</p>
  <input id="restoreInput" placeholder="バックアップコードを貼る" style="width:90%">
  <button onclick="restoreBackup()">復元する</button></div>`;
}
window.issueBackup=async()=>{ const d=await act("issuebackupcode"); if(!d)return;
  $("#backupOut").innerHTML=`<textarea readonly style="width:100%;height:70px">${esc(d.backupCode)}</textarea>
  <button onclick="navigator.clipboard&&navigator.clipboard.writeText('${d.backupCode}')">コピー</button>`; };
window.restoreBackup=async()=>{ const d=await act("restoreprofile",{code:$("#restoreInput").value.trim()});
  if(d){deckDraft=null;toast("復元したよ");} };
document.querySelectorAll("#tabs button").forEach(b=>b.onclick=()=>{
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("active",x===b));
  for(const t of ["lobby","duel","pack","deck","data"])
    $("#tab-"+t).classList.toggle("hidden",t!==b.dataset.tab);
});
$("#serverInput").value=localStorage.getItem("md_server")||"";
$("#serverSave").onclick=()=>{ localStorage.setItem("md_server",$("#serverInput").value.trim()); toast("保存したよ"); };
$("#joinBtn").onclick=async()=>{
  const d=await act("join",{name:$("#nameInput").value.trim(),avatar:$("#avatarInput").value,
    recovery:$("#recoveryInput").value.trim()||undefined});
  if(d)document.querySelector('[data-tab="lobby"]').click();
};
setInterval(()=>{ if(token&&S)api("getstate").catch(()=>{}); },1500);
if(token)api("join",{}).then(()=>document.querySelector('[data-tab="lobby"]').click()).catch(()=>{});
