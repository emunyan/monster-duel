"use strict";
const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto");
const {CARDS,STARTER,byId}=require("./cards");
const PORT=process.env.PORT||3000, ROOT=path.join(__dirname,"public");
const DATA_FILE=process.env.DATA_FILE||path.join(__dirname,"data.json");
const SECRET=process.env.BACKUP_SECRET||"change-me-in-production";
const uid=()=>crypto.randomBytes(9).toString("hex");
const now=()=>Date.now();
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
const clone=o=>JSON.parse(JSON.stringify(o));

// ---------- profile storage: PostgreSQL if DATABASE_URL, else JSON file ----------
let pg=null, profiles={};
async function initStore(){
  if(process.env.DATABASE_URL){
    try{ const {Pool}=require("pg"); pg=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSLMODE==="disable"?false:{rejectUnauthorized:false}});
      await pg.query("CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,data JSONB NOT NULL)");
      const r=await pg.query("SELECT id,data FROM profiles"); for(const row of r.rows)profiles[row.id]=row.data;
      console.log("storage: PostgreSQL"); return;
    }catch(e){ console.error("PostgreSQL unavailable, falling back to JSON file:",e.message); pg=null; }
  }
  try{ profiles=JSON.parse(fs.readFileSync(DATA_FILE,"utf8")); }catch{ profiles={}; }
  console.log("storage: JSON file",DATA_FILE);
}
let saveTimer=null;
function saveProfile(p){
  if(pg){ pg.query("INSERT INTO profiles(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=$2",[p.id,JSON.stringify(p)]).catch(e=>console.error(e)); }
  else{ clearTimeout(saveTimer); saveTimer=setTimeout(()=>{ try{fs.writeFileSync(DATA_FILE,JSON.stringify(profiles));}catch(e){console.error(e);} },200); }
}
function newProfile(name,avatar){
  const collection={}; for(const id of STARTER)collection[id]=(collection[id]||0)+1;
  const p={id:uid(),token:uid()+uid(),recovery:uid().slice(0,10),name:name||"デュエリスト",avatar:avatar||"⚔️",
    gems:1000,collection,deck:[...STARTER],wins:0,games:0,backupNonce:null};
  profiles[p.id]=p; saveProfile(p); return p;
}
const profileByToken=t=>Object.values(profiles).find(p=>p.token===t)||null;

// ---------- game state (single room, max 8, like the original Space) ----------
const HOST_ABSENT_KICK_MS=180000; // ホストが3分以上無反応ならメンバーがホストをキックできる
const G={phase:"lobby",players:[],spectators:[],hostId:null,kicked:{},settings:{lp:8000,turnSeconds:90},turnIdx:0,turnPhase:"main",
  turnCount:0,deadline:0,normalSummonUsed:false,winnerId:null,finishReason:"",log:[],seq:0,rewarded:false};
function log(text,fx=null,playerId=null,kind="duel"){ G.log.push({seq:++G.seq,at:now(),text,fx,playerId,kind}); if(G.log.length>200)G.log=G.log.slice(-200); }
const player=id=>G.players.find(p=>p.id===id)||null;
const alive=()=>G.players.filter(p=>p.alive);
function err(m){ const e=new Error(m); e.user=true; throw e; }
// ホストは人間参加者のみ。CPUがホストになることはない（人間がいなければhostId=null）
function ensureHost(){
  const host=player(G.hostId);
  if(host&&!host.cpu)return;
  const next=G.players.find(p=>!p.cpu);
  G.hostId=next?next.id:null;
}

function joinRoom(profile){
  if(G.kicked[profile.id])err("キックされたため、この部屋には参加できないよ");
  let p=G.players.find(x=>x.profileId===profile.id);
  if(p){ p.name=profile.name; p.avatar=profile.avatar; p.lastSeen=now(); return p; }
  if(G.phase==="playing"){ // 試合中の新規参加は観戦（デュエル中だった人は上の席に復帰）
    let sp=G.spectators.find(x=>x.profileId===profile.id);
    if(sp){ sp.name=profile.name; sp.avatar=profile.avatar; sp.lastSeen=now(); return sp; }
    sp={id:uid(),profileId:profile.id,spectator:true,name:profile.name,avatar:profile.avatar,lastSeen:now()};
    G.spectators.push(sp); return sp;
  }
  G.spectators=G.spectators.filter(x=>x.profileId!==profile.id);
  if(G.players.length>=8)err("満員だよ（最大8人）");
  p={id:uid(),profileId:profile.id,cpu:false,name:profile.name,avatar:profile.avatar,ready:false,lastSeen:now(),
     alive:true,lp:0,hand:[],deck:[],field:[],traps:[],grave:[],ex:[],turnsTaken:0};
  G.players.push(p); ensureHost();
  log(`👋 ${p.avatar} ${p.name} が参加した`,null,p.id,"system"); return p;
}
function requireHost(me){ if(G.hostId!==me.id)err("ホストだけができるよ"); }
function removePlayer(target,reason){ // reason: leave|kick
  const wasPlaying=G.phase==="playing"&&target.alive;
  const idx=G.players.findIndex(p=>p.id===target.id);
  const wasTurn=idx===G.turnIdx;
  G.players=G.players.filter(p=>p.id!==target.id);
  if(reason==="kick"&&target.profileId)G.kicked[target.profileId]=now();
  ensureHost(); // ホストが抜けたら残りの人間の先頭へ（CPUには移らない）
  if(idx>=0&&idx<G.turnIdx)G.turnIdx--;
  if(wasPlaying){ target.alive=false; checkFinish("removed"); }
  if(G.phase==="playing"&&wasTurn&&G.players.length){
    G.turnIdx=((idx%G.players.length)+G.players.length)%G.players.length;
    let guard=0; while(!G.players[G.turnIdx].alive&&guard++<G.players.length)G.turnIdx=(G.turnIdx+1)%G.players.length;
    if(G.players[G.turnIdx].alive)beginTurn(G.players[G.turnIdx],false);
  }
  // 人間が誰もいなくなったら部屋をリセット（CPUだけの部屋やキック制限を残さない）
  if(G.phase!=="playing"&&!G.players.some(p=>!p.cpu)){
    const specs=[...G.spectators];
    G.players=[];G.spectators=[];G.hostId=null;G.kicked={};G.phase="lobby";G.winnerId=null;G.finishReason="";
    for(const sp of specs){ const pr=profiles[sp.profileId]; if(pr)joinRoom(pr); } // 観戦者は新しいロビーへ
  }
}
function draw(p,n){ for(let i=0;i<n;i++){ if(!p.deck.length){ damage(p,500,null,"デッキ切れ"); } else p.hand.push(p.deck.pop()); } }
function heal(p,n){ p.lp+=n; }
function damage(p,n,source,label){
  if(!p.alive||n<=0)return;
  // drain trap: negate >=1000 damage and heal instead
  if(n>=1000){ const t=p.traps.findIndex(id=>byId[id].effect==="drain");
    if(t>=0){ const card=p.traps.splice(t,1)[0]; p.grave.push(card);
      log(`🪤 ${p.name} の「${byId[card].name}」発動！ダメージを無効にして${n}回復`,{kind:"trap",cardId:card,player:p.name},p.id);
      heal(p,n); checkFinish(); return; } }
  p.lp-=n; if(label)log(`💥 ${p.name} に${n}ダメージ（${label}）`,null,p.id);
  if(p.lp<=0&&p.alive){ p.alive=false; log(`☠️ ${p.name} は敗北した`,null,p.id); }
  checkFinish();
}
function checkFinish(reason){
  if(G.phase!=="playing")return;
  const a=alive(); if(a.length>1)return;
  G.phase="finished"; G.winnerId=a[0]?a[0].id:null; G.finishReason=reason||"duel";
  const w=a[0];
  if(w)log(`🏆 ${w.name} の勝利！`,{kind:"win",player:w.name},w.id); else log("🤝 引き分け");
  if(!G.rewarded){ G.rewarded=true;
    if(G.finishReason==="duel"||G.finishReason==="surrender"){ for(const p of G.players){ if(p.cpu)continue; const prof=profiles[p.profileId]; if(!prof)continue;
      prof.gems+= (w&&p.id===w.id)?300:100; prof.games++; if(w&&p.id===w.id)prof.wins++; saveProfile(prof); }
      log("🎁 報酬：勝利300ジェム／参加100ジェム"); }
    else log("退出／キックで終了したため、ジェムと勝利数は付かないよ"); }
}
function startGame(){
  const ps=G.players; if(ps.length<2)err("2人以上必要だよ");
  if(ps.some(p=>!p.ready))err("全員の準備完了が必要だよ");
  for(const p of ps){ const prof=p.cpu?null:profiles[p.profileId];
    p.deck=shuffle(prof&&prof.deck&&prof.deck.length>=30?prof.deck:STARTER);
    p.ex=prof?Object.keys(prof.collection).filter(id=>byId[id]&&byId[id].fusion&&prof.collection[id]>0)
              :CARDS.filter(c=>c.fusion).map(c=>c.id);
    p.hand=[];p.field=[];p.traps=[];p.grave=[];p.lp=G.settings.lp;p.alive=true;p.turnsTaken=0; draw(p,5); }
  G.phase="playing";G.turnIdx=0;G.turnPhase="main";G.turnCount=1;G.winnerId=null;G.finishReason="";G.rewarded=false;
  beginTurn(ps[0],true); log("⚔️ デュエル開始！");
}
function beginTurn(p,first){
  G.normalSummonUsed=false; G.turnPhase="main"; p.turnsTaken++;
  for(const m of p.field){m.attacked=false;m.summonedTurn=false;}
  G.deadline=G.settings.turnSeconds?now()+G.settings.turnSeconds*1000:0;
  if(!first)draw(p,1);
  log(`▶️ ${p.name} のターン（${p.turnsTaken}ターン目）`,null,p.id);
}
function advanceTurn(skipDraw){
  if(G.phase!=="playing")return;
  // clear temporary buffs of current player
  const cur=G.players[G.turnIdx]; if(cur)for(const m of cur.field)m.tempAtk=0;
  let n=G.players.length,guard=0;
  do{ G.turnIdx=(G.turnIdx+1)%n; guard++; }while(!G.players[G.turnIdx].alive&&guard<=n);
  beginTurn(G.players[G.turnIdx],!!skipDraw&&false);
}
function summonEffects(p,card){
  const e=card.effect;
  if(e==="burn300"||e==="burn500")for(const o of alive())if(o.id!==p.id)damage(o,e==="burn300"?300:500,p,card.name);
  else if(e==="heal800")heal(p,800); else if(e==="heal1500")heal(p,1500);
  else if(e==="draw1")draw(p,1);
  else if(e==="lordArrival"){ for(const o of alive())if(o.id!==p.id)damage(o,500,p,card.name); heal(p,1000); }
}
function placeMonster(p,cardId,position,opts={}){
  const card=byId[cardId];
  const m={uid:uid(),cardId,position:position||"attack",faceDown:position==="set",atkBonus:0,tempAtk:0,attacked:false,summonedTurn:true,noAttack:!!opts.noAttack};
  p.field.push(m);
  if(!m.faceDown){ log(`${opts.fusion?"🌀":opts.tribute?"🔥":"✨"} ${p.name} が「${card.name}」を${opts.fusion?"融合召喚":opts.special?"特殊召喚":"召喚"}！（${m.position==="defense"?"🛡️守備":"⚔️攻撃"}表示）`,
    opts.fusion?{kind:"fusion",cardId,player:p.name,materials:opts.materials||[]}:opts.tribute?{kind:"tribute",cardId,player:p.name,materials:opts.materials||[]}:null,p.id);
    summonEffects(p,card);
    // hole traps
    if(card.level>=4&&!opts.special&&!opts.fusion){ for(const o of alive()){ if(o.id===p.id)continue;
      const t=o.traps.findIndex(id=>byId[id].effect==="hole");
      if(t>=0){ const tc=o.traps.splice(t,1)[0]; o.grave.push(tc);
        log(`🪤 ${o.name} の「${byId[tc].name}」発動！「${card.name}」を破壊`,{kind:"trap",cardId:tc,player:o.name},o.id);
        destroyMonster(p,m); break; } } }
  } else log(`🂠 ${p.name} がモンスターを裏側守備表示でセット`,null,p.id);
  return m;
}
function destroyMonster(owner,m){ owner.field=owner.field.filter(x=>x.uid!==m.uid); owner.grave.push(m.cardId); }
const atkOf=m=>byId[m.cardId].atk+(m.atkBonus||0)+(m.tempAtk||0);

function playAction(me,a){
  if(G.phase!=="playing")err("デュエル中じゃないよ");
  const cur=G.players[G.turnIdx]; if(!cur||cur.id!==me.id)err("自分のターンじゃないよ");
  if(!me.alive)err("敗北しているよ");
  const kind=a.kind;
  if(kind==="summon"||kind==="setMonster"){
    if(G.turnPhase!=="main")err("メインフェイズだけだよ");
    if(G.normalSummonUsed)err("通常召喚は1ターンに1回まで");
    const idx=me.hand.indexOf(a.cardId); if(idx<0)err("手札にないよ");
    const card=byId[a.cardId]; if(card.type!=="monster"||card.fusion)err("召喚できないカードだよ");
    if(me.field.length>=5)err("モンスターゾーンがいっぱい");
    const need=card.level>=7?2:card.level>=5?1:0;
    const trib=a.tributes||[]; if(trib.length<need)err(`生贄が${need}体必要だよ`);
    const mats=[];
    for(const tuid of trib){ const m=me.field.find(x=>x.uid===tuid); if(!m)err("生贄が見つからない"); mats.push(m.cardId); destroyMonster(me,m); }
    me.hand.splice(idx,1); G.normalSummonUsed=true;
    placeMonster(me,a.cardId,kind==="setMonster"?"set":(a.position==="defense"?"defense":"attack"),{tribute:need>0,materials:mats});
  }
  else if(kind==="setTrap"){
    if(G.turnPhase!=="main")err("メインフェイズだけだよ");
    const idx=me.hand.indexOf(a.cardId); if(idx<0)err("手札にないよ");
    if(byId[a.cardId].type!=="trap")err("罠カードじゃないよ");
    if(me.traps.length>=5)err("罠ゾーンがいっぱい");
    me.hand.splice(idx,1); me.traps.push(a.cardId); log(`🂠 ${me.name} がカードをセット`,null,me.id);
  }
  else if(kind==="spell"){
    if(G.turnPhase!=="main")err("メインフェイズだけだよ");
    const idx=me.hand.indexOf(a.cardId); if(idx<0)err("手札にないよ");
    const card=byId[a.cardId]; if(card.type!=="spell")err("魔法カードじゃないよ");
    // counter trap check
    let negated=false;
    for(const o of alive()){ if(o.id===me.id)continue; const t=o.traps.findIndex(id=>byId[id].effect==="counterSpell");
      if(t>=0){ const tc=o.traps.splice(t,1)[0]; o.grave.push(tc); negated=true;
        log(`🪤 ${o.name} の「${byId[tc].name}」発動！「${card.name}」を無効化`,{kind:"trap",cardId:tc,player:o.name},o.id); break; } }
    me.hand.splice(idx,1); me.grave.push(a.cardId);
    log(`🔮 ${me.name} が「${card.name}」を発動！`,{kind:"spell",cardId:a.cardId,player:me.name},me.id);
    if(!negated)spellEffect(me,card,a);
  }
  else if(kind==="toBattle"){ if(G.turnPhase!=="main")err("もうバトルフェイズだよ");
    if(me.turnsTaken<=1)err("自分の1ターン目は攻撃できないよ"); G.turnPhase="battle"; log(`⚔️ ${me.name} バトルフェイズ`,null,me.id); }
  else if(kind==="attack"){
    if(G.turnPhase!=="battle")err("バトルフェイズじゃないよ");
    if(me.turnsTaken<=1)err("自分の1ターン目は攻撃できないよ");
    const m=me.field.find(x=>x.uid===a.uid); if(!m)err("モンスターが見つからない");
    if(m.faceDown||m.position!=="attack")err("攻撃表示のモンスターだけ攻撃できるよ");
    if(m.attacked)err("もう攻撃したよ"); if(m.noAttack)err("このターンは攻撃できないよ");
    const target=player(a.targetPlayerId); if(!target||!target.alive||target.id===me.id)err("攻撃先が不正だよ");
    m.attacked=true;
    const tm=a.targetUid?target.field.find(x=>x.uid===a.targetUid):null;
    if(!tm&&target.field.length)err("相手モンスターがいる時は直接攻撃できないよ");
    // attack traps
    let stopped=false;
    const trapIdx=target.traps.findIndex(id=>["mirror","negateAttack","reflect"].includes(byId[id].effect)&&
      (byId[id].effect!=="reflect"||!tm));
    if(trapIdx>=0){ const tc=target.traps.splice(trapIdx,1)[0]; target.grave.push(tc); const eff=byId[tc].effect;
      log(`🪤 ${target.name} の「${byId[tc].name}」発動！`,{kind:"trap",cardId:tc,player:target.name},target.id);
      if(eff==="mirror"){ destroyMonster(me,m); log(`💥 「${byId[m.cardId].name}」は破壊された`); stopped=true; }
      else if(eff==="negateAttack"){ log("🛡️ 攻撃は無効化された"); stopped=true; }
      else if(eff==="reflect"){ damage(me,atkOf(m),target,"反射"); stopped=true; } }
    if(!stopped){
      if(!tm){ log(`⚔️ ${me.name} の「${byId[m.cardId].name}」が ${target.name} に直接攻撃！`,null,me.id);
        damage(target,atkOf(m),me,"直接攻撃"); }
      else{ const tc=byId[tm.cardId];
        if(tm.faceDown){ tm.faceDown=false; tm.position="defense"; log(`🂠 ${target.name} の裏側モンスターは「${tc.name}」だった！`); }
        log(`⚔️ 「${byId[m.cardId].name}」(ATK${atkOf(m)}) → 「${tc.name}」(${tm.position==="defense"?"DEF"+tc.def:"ATK"+atkOf(tm)})`,null,me.id);
        if(tm.position==="defense"){
          if(atkOf(m)>tc.def){ destroyMonster(target,tm); log(`💥 「${tc.name}」を破壊`);
            if(byId[m.cardId].effect==="pierce")damage(target,atkOf(m)-tc.def,me,"貫通");
            if(byId[m.cardId].effect==="venom")damage(target,500,me,"毒"); }
          else if(atkOf(m)<tc.def)damage(me,tc.def-atkOf(m),target,"守備反撃");
        }else{
          if(atkOf(m)>atkOf(tm)){ destroyMonster(target,tm); damage(target,atkOf(m)-atkOf(tm),me,"戦闘");
            if(byId[m.cardId].effect==="venom")damage(target,500,me,"毒"); }
          else if(atkOf(m)<atkOf(tm)){ destroyMonster(me,m); damage(me,atkOf(tm)-atkOf(m),target,"戦闘"); }
          else{ destroyMonster(me,m); destroyMonster(target,tm); log("💥 相打ち！"); }
        } }
    }
  }
  else if(kind==="endTurn"){ log(`⏭️ ${me.name} ターン終了`,null,me.id); advanceTurn(); }
  else err("不明な操作だよ");
  checkFinish();
}
function spellEffect(me,card,a){
  const e=card.effect, target=a.targetPlayerId?player(a.targetPlayerId):null;
  const needTarget=()=>{ if(!target||!target.alive)err("対象を選んでね"); return target; };
  if(e==="draw2")draw(me,2);
  else if(e==="heal1500")heal(me,1500);
  else if(e==="destroyMonster"){ const t=needTarget(); const m=t.field.find(x=>x.uid===a.targetUid); if(!m)err("対象モンスターを選んでね");
    log(`⚡ 「${byId[m.cardId].name}」を破壊`); destroyMonster(t,m); }
  else if(e==="destroyAll"){ for(const p of G.players){ for(const m of [...p.field])destroyMonster(p,m); } log("🌪️ フィールドのモンスターが全て破壊された"); }
  else if(e==="buff"||e==="buff1000"){ const m=me.field.find(x=>x.uid===a.uid); if(!m)err("自分のモンスターを選んでね");
    if(e==="buff")m.atkBonus+=700; else m.tempAtk+=1000; log(`⚔️ 「${byId[m.cardId].name}」の攻撃力が上がった`); }
  else if(e==="buffAll300"){ for(const m of me.field)if(!m.faceDown)m.atkBonus+=300; }
  else if(e==="revive"){ const ms=me.grave.filter(id=>byId[id].type==="monster"&&!byId[id].fusion);
    if(!ms.length)err("墓地にモンスターがいないよ"); if(me.field.length>=5)err("モンスターゾーンがいっぱい");
    const best=ms.sort((x,y)=>byId[y].atk-byId[x].atk)[0];
    me.grave.splice(me.grave.indexOf(best),1); placeMonster(me,best,"attack",{special:true}); }
  else if(e==="burn1000")damage(needTarget(),1000,me,card.name);
  else if(e==="burnAll800")for(const o of alive())if(o.id!==me.id)damage(o,800,me,card.name);
  else if(e==="destroyTrap"){ const t=needTarget(); if(!t.traps.length)err("相手にセットカードがないよ");
    const tc=t.traps.splice(Math.floor(Math.random()*t.traps.length),1)[0]; t.grave.push(tc);
    log(`✨ ${t.name} のセットカード「${byId[tc].name}」を破壊`); }
  else if(e==="gate"||e==="dragonGate"){ const idx=me.hand.findIndex(id=>{const c=byId[id];
      return c.type==="monster"&&!c.fusion&&c.level<=6&&(e==="gate"||c.race==="dragon");});
    const pick=a.summonCardId&&me.hand.includes(a.summonCardId)?a.summonCardId:(idx>=0?me.hand[idx]:null);
    if(!pick)err("特殊召喚できるモンスターが手札にないよ"); if(me.field.length>=5)err("モンスターゾーンがいっぱい");
    me.hand.splice(me.hand.indexOf(pick),1); placeMonster(me,pick,"attack",{special:true,noAttack:true}); }
  else if(e==="shrink"){ const t=needTarget(); const m=t.field.find(x=>x.uid===a.targetUid); if(!m)err("対象モンスターを選んでね");
    m.atkBonus-=800; log(`🌫️ 「${byId[m.cardId].name}」の攻撃力が800下がった`); }
  else if(e==="fusion"){
    const fc=byId[a.fusionId]; if(!fc||!fc.fusion)err("融合モンスターを選んでね");
    if(!me.ex.includes(a.fusionId))err("EXデッキにその融合モンスターがいないよ");
    if(me.field.length>=5)err("モンスターゾーンがいっぱい");
    const mats=a.materials||[]; if(mats.length!==2)err("素材は2体選んでね");
    // materials: {from:"hand",cardId} or {from:"field",uid}
    const matCards=mats.map(mt=>{ if(mt.from==="field"){ const m=me.field.find(x=>x.uid===mt.uid); if(!m)err("素材が見つからない"); return byId[m.cardId]; }
      if(!me.hand.includes(mt.cardId))err("素材が手札にないよ"); return byId[mt.cardId]; });
    const need=fc.materials, got={dragon:0,knight:0};
    for(const c of matCards){ if(c.race==="dragon")got.dragon++; else if(c.race==="knight")got.knight++; else err("素材にできない種族だよ"); }
    if(got.dragon<need.dragon||got.knight<need.knight)err(`素材が合わないよ（${fc.text.split("。")[0]}）`);
    for(const mt of mats){ if(mt.from==="field"){ const m=me.field.find(x=>x.uid===mt.uid); destroyMonster(me,m); }
      else{ me.hand.splice(me.hand.indexOf(mt.cardId),1); me.grave.push(mt.cardId); } }
    me.ex.splice(me.ex.indexOf(a.fusionId),1);
    placeMonster(me,a.fusionId,"attack",{fusion:true,special:true,materials:matCards.map(c=>c.id)});
  }
  checkFinish();
}
// ---------- CPU ----------
function cpuTurn(p){
  let guard=0;
  const step=()=>{ if(G.phase!=="playing"||G.players[G.turnIdx]!==p||guard++>30)return;
    try{
      if(G.turnPhase==="main"){
        const summonable=p.hand.filter(id=>{const c=byId[id];return c.type==="monster"&&!c.fusion&&
          (c.level<=4||p.field.length>=(c.level>=7?2:1));}).sort((x,y)=>byId[y].atk-byId[x].atk)[0];
        if(!G.normalSummonUsed&&summonable&&p.field.length<5){ const c=byId[summonable];
          const need=c.level>=7?2:c.level>=5?1:0;
          const trib=[...p.field].sort((x,y)=>atkOf(x)-atkOf(y)).slice(0,need).map(m=>m.uid);
          playAction(p,{kind:"summon",cardId:summonable,position:c.atk>=1400?"attack":"defense",tributes:trib}); return step(); }
        const trap=p.hand.find(id=>byId[id].type==="trap");
        if(trap&&p.traps.length<5){ playAction(p,{kind:"setTrap",cardId:trap}); return step(); }
        const spell=p.hand.find(id=>["draw2","heal1500","burnAll800"].includes(byId[id].effect));
        if(spell){ playAction(p,{kind:"spell",cardId:spell}); return step(); }
        if(p.turnsTaken>1){ playAction(p,{kind:"toBattle"}); return step(); }
        playAction(p,{kind:"endTurn"}); return;
      }else{
        const m=p.field.find(x=>!x.faceDown&&x.position==="attack"&&!x.attacked&&!x.noAttack);
        const foes=alive().filter(o=>o.id!==p.id);
        if(m&&foes.length){ const t=foes.sort((x,y)=>x.lp-y.lp)[0];
          const tm=t.field.filter(x=>x.faceDown||atkOf(m)>(x.position==="defense"?byId[x.cardId].def:atkOf(x)))
            .sort((x,y)=>(x.faceDown?0:atkOf(x))-(y.faceDown?0:atkOf(y)))[0];
          if(tm||!t.field.length){ playAction(p,{kind:"attack",uid:m.uid,targetPlayerId:t.id,targetUid:tm?tm.uid:null}); return step(); }
          m.attacked=true; return step(); }
        playAction(p,{kind:"endTurn"}); return;
      }
    }catch(e){ try{playAction(p,{kind:"endTurn"});}catch{} }
  };
  step();
}
function tick(){
  if(G.phase!=="playing")return;
  if(G.deadline&&now()>G.deadline){ log("⏰ 時間切れでターン終了"); advanceTurn(); }
  let guard=0;
  while(G.phase==="playing"&&G.players[G.turnIdx]&&G.players[G.turnIdx].cpu&&guard++<16){
    cpuTurn(G.players[G.turnIdx]); }
}
// ---------- projection (hide hands / traps / face-down) ----------
function project(me){
  tick();
  ensureHost();
  return {version:"v1.1.2",phase:G.phase,hostId:G.hostId,settings:G.settings,hostAbsentKickSeconds:HOST_ABSENT_KICK_MS/1000,
    turnPlayerId:G.players[G.turnIdx]?G.players[G.turnIdx].id:null,turnPhase:G.turnPhase,turnCount:G.turnCount,
    deadline:G.deadline,serverNow:now(),winnerId:G.winnerId,finishReason:G.finishReason,normalSummonUsed:G.normalSummonUsed,
    catalog:CARDS,packs:[{id:1,name:"決闘者パック",emoji:"🎴",desc:"第1弾。基本のモンスター・魔法・罠が入った最初のパック"},
      {id:2,name:"竜と騎士の伝説",emoji:"🐉",desc:"第2弾。ドラゴン族と騎士族がテーマ！「融合」とEXデッキの融合モンスターも封入"}],
    pack:{price:100,size:5},log:G.log.filter(l=>l.kind!=="system").slice(-60),
    spectators:G.spectators.map(x=>({id:x.id,name:x.name,avatar:x.avatar})),
    me:me?{id:me.id,profileId:me.profileId,spectator:!!me.spectator,notInRoom:!!me.notInRoom,recovery:profiles[me.profileId]?.recovery,
      gems:profiles[me.profileId]?.gems,collection:profiles[me.profileId]?.collection,
      deck:profiles[me.profileId]?.deck,wins:profiles[me.profileId]?.wins}:null,
    players:G.players.map(p=>({id:p.id,name:p.name,avatar:p.avatar,cpu:p.cpu,ready:p.ready,alive:p.alive,lp:p.lp,
      handCount:p.hand.length,deckCount:p.deck.length,exCount:p.ex.length,grave:p.grave,turnsTaken:p.turnsTaken,
      lastSeen:p.lastSeen,hand:me&&p.id===me.id?p.hand:null,ex:me&&p.id===me.id?p.ex:null,
      traps:me&&p.id===me.id?p.traps:p.traps.map(()=>null),
      field:p.field.map(m=>({uid:m.uid,cardId:(me&&p.id===me.id)||!m.faceDown?m.cardId:null,position:m.position,
        faceDown:m.faceDown,atkBonus:m.atkBonus,tempAtk:m.tempAtk,attacked:m.attacked,noAttack:m.noAttack}))}))};
}
// ---------- actions ----------
const RARITY_W={N:60,R:25,SR:10,UR:5}, DUP_GEMS={N:10,R:30,SR:100,UR:300};
function openPack(prof,packId){
  if(prof.gems<100)err("ジェムが足りないよ（1パック100ジェム）");
  prof.gems-=100;
  const pool=CARDS.filter(c=>c.pack===packId); if(!pool.length)err("パックが不正だよ");
  const pick=minRarity=>{ const cand=pool.filter(c=>!minRarity||c.rarity!=="N");
    let total=cand.reduce((s,c)=>s+RARITY_W[c.rarity],0),r=Math.random()*total;
    for(const c of cand){ r-=RARITY_W[c.rarity]; if(r<=0)return c; } return cand[cand.length-1]; };
  const got=[];
  for(let i=0;i<5;i++){ const c=pick(i===4); const owned=prof.collection[c.id]||0;
    let converted=0;
    if(owned>=3){ converted=DUP_GEMS[c.rarity]; prof.gems+=converted; }
    else prof.collection[c.id]=owned+1;
    got.push({cardId:c.id,rarity:c.rarity,converted}); }
  saveProfile(prof); return got;
}
function signBackup(prof){
  prof.backupNonce=uid(); saveProfile(prof);
  const payload=Buffer.from(JSON.stringify({id:prof.id,nonce:prof.backupNonce,
    gems:prof.gems,collection:prof.collection,deck:prof.deck,name:prof.name,avatar:prof.avatar,wins:prof.wins})).toString("base64url");
  const sig=crypto.createHmac("sha256",SECRET).update(payload).digest("base64url");
  return payload+"."+sig;
}
function restoreBackup(prof,code){
  const [payload,sig]=String(code||"").split("."); if(!payload||!sig)err("コードが不正だよ");
  const expect=crypto.createHmac("sha256",SECRET).update(payload).digest("base64url");
  if(sig!==expect)err("コードが不正だよ");
  const data=JSON.parse(Buffer.from(payload,"base64url").toString());
  const src=profiles[data.id]; if(!src||src.backupNonce!==data.nonce)err("このコードはもう使えないよ（最新コードのみ・単回使用）");
  src.backupNonce=null; saveProfile(src);
  Object.assign(prof,{gems:data.gems,collection:data.collection,deck:data.deck,name:data.name,avatar:data.avatar,wins:data.wins});
  saveProfile(prof);
  const p=G.players.find(x=>x.profileId===prof.id); if(p){p.name=prof.name;p.avatar=prof.avatar;}
}
function handle(action,args,token){
  args=args||{};
  if(action==="roomstatus"){
    let prof=null;
    if(args.recovery)prof=Object.values(profiles).find(p=>p.recovery===args.recovery)||null;
    if(!prof&&token)prof=profileByToken(token);
    if(!prof&&args.deviceId)prof=Object.values(profiles).find(p=>p.deviceId===args.deviceId)||null;
    const seat=prof?G.players.find(p=>p.profileId===prof.id):null;
    return {phase:G.phase,playerCount:G.players.length,spectatorCount:G.spectators.length,
      isParticipant:!!seat,inDuel:!!(seat&&G.phase==="playing"&&seat.alive),
      isSpectator:!!(prof&&G.spectators.some(x=>x.profileId===prof.id)),
      kicked:!!(prof&&G.kicked[prof.id])};
  }
  if(action==="join"){
    let prof=null;
    if(args.recovery)prof=Object.values(profiles).find(p=>p.recovery===args.recovery)||null;
    if(!prof&&token)prof=profileByToken(token);
    if(!prof&&args.deviceId)prof=Object.values(profiles).find(p=>p.deviceId===args.deviceId)||null;
    if(!prof)prof=newProfile(args.name,args.avatar);
    if(args.deviceId)prof.deviceId=String(args.deviceId).slice(0,64);
    if(args.name)prof.name=String(args.name).slice(0,20);
    if(args.avatar)prof.avatar=args.avatar;
    saveProfile(prof);
    const me=joinRoom(prof);
    return {token:prof.token,state:project(me)};
  }
  const prof=profileByToken(token); if(!prof)err("先に参加してね");
  // 退出/キック後のポーリングで自動再参加しない（joinアクションでのみ入室）
  const seat=G.players.find(p=>p.profileId===prof.id);
  const spec=G.spectators.find(p=>p.profileId===prof.id);
  const me=seat||spec||{id:null,profileId:prof.id,notInRoom:true,name:prof.name,avatar:prof.avatar};
  if(seat||spec)me.lastSeen=now();
  if(!seat&&!["getstate","openpack","savedeck","issuebackupcode","restoreprofile","leave"].includes(action))
    err(spec?"観戦中はその操作はできないよ":"部屋に入っていないよ");
  let extra={};
  switch(action){
    case "getstate": break;
    case "setready": me.ready=!!args.ready; break;
    case "updatesettings": requireHost(me);
      if([4000,8000,12000].includes(args.lp))G.settings.lp=args.lp;
      if([0,60,90,120,180].includes(args.turnSeconds))G.settings.turnSeconds=args.turnSeconds; break;
    case "addcpu": requireHost(me); if(G.phase==="playing")err("デュエル中は追加できないよ");
      if(G.players.length>=8)err("満員だよ");
      { const names=["CPUドラゴン","CPU騎士","CPU魔導士","CPU竜騎士","CPU影","CPU光","CPU炎"];
        const cpu={id:uid(),profileId:null,cpu:true,name:names[G.players.filter(p=>p.cpu).length%names.length],
          avatar:"🤖",ready:true,lastSeen:now(),alive:true,lp:0,hand:[],deck:[],field:[],traps:[],grave:[],ex:[],turnsTaken:0};
        G.players.push(cpu); log(`🤖 ${cpu.name} が参加した`,null,null,"system"); } break;
    case "removecpu": requireHost(me); if(G.phase==="playing")err("デュエル中は外せないよ");
      { const cpu=[...G.players].reverse().find(p=>p.cpu); if(cpu)removePlayer(cpu,"kick"); } break;
    case "startgame": requireHost(me); startGame(); break;
    case "backtolobby": requireHost(me); G.phase="lobby";G.winnerId=null;G.kicked={};
      for(const p of G.players){p.ready=p.cpu;p.alive=true;p.hand=[];p.field=[];p.traps=[];p.grave=[];}
      { const specs=[...G.spectators]; G.spectators=[];
        for(const sp of specs){ const pr=profiles[sp.profileId]; if(pr&&G.players.length<8)joinRoom(pr); } }
      break;
    case "transferhost": requireHost(me); { const t=player(args.targetId);
      if(!t||t.cpu)err("譲渡先が不正だよ"); G.hostId=t.id; log(`👑 ホストが ${t.name} に譲渡された`,null,null,"system"); } break;
    case "kick": { const t=player(args.targetId); if(!t||t.id===me.id)err("キックできない相手だよ");
      if(t.cpu&&G.phase==="playing")err("デュエル中はCPUをキックできないよ");
      // ホストはメンバー（CPU含む）をキックできる。
      // ホストが3分以上無反応（タスクキル等でポーリングが止まった）なら、メンバーがホストをキックできる。
      const absentHost=t.id===G.hostId&&now()-t.lastSeen>=HOST_ABSENT_KICK_MS;
      if(G.hostId!==me.id&&!absentHost)err("キックはホストだけだよ（ホストが3分以上無反応のときはメンバーがホストをキックできるよ）");
      log(`🚪 ${t.name} がキックされた`,null,null,G.phase==="playing"?"duel":"system"); removePlayer(t,"kick"); } break;
    case "leave":
      if(spec){ G.spectators=G.spectators.filter(x=>x.id!==spec.id); }
      else if(seat){ log(`🚪 ${me.name} が退出した`,null,me.id,G.phase==="playing"?"duel":"system"); removePlayer(me,"leave"); }
      break;
    case "surrender": {
      if(G.phase!=="playing"||!me.alive)err("降参できるのはデュエル中だけだよ");
      const wasTurn=G.players[G.turnIdx]&&G.players[G.turnIdx].id===me.id;
      me.alive=false; log(`🏳️ ${me.name} が降参した`,null,me.id);
      checkFinish("surrender");
      if(G.phase==="playing"&&wasTurn)advanceTurn();
      } break;
    case "play": playAction(me,args); break;
    case "openpack": extra.packResult=openPack(prof,args.packId===2?2:1);
      for(const g of extra.packResult)if(g.rarity==="UR")log(`✨ ${me.name} がパックからUR「${byId[g.cardId].name}」を引いた！`,null,me.id,"system"); break;
    case "savedeck": { const deck=args.deck||[];
      if(deck.length<30||deck.length>40)err("デッキは30〜40枚だよ");
      const counts={}; for(const id of deck){ if(!byId[id]||byId[id].fusion)err("デッキに入れられないカードがあるよ");
        counts[id]=(counts[id]||0)+1; if(counts[id]>3)err("同名は3枚までだよ");
        if(counts[id]>(prof.collection[id]||0))err(`「${byId[id].name}」の所持枚数が足りないよ`); }
      prof.deck=deck; saveProfile(prof); } break;
    case "issuebackupcode": extra.backupCode=signBackup(prof); break;
    case "restoreprofile": restoreBackup(prof,args.code); break;
    default: err("不明なアクションだよ");
  }
  return {token:prof.token,state:project(me),...extra};
}
// ---------- HTTP ----------
const MIME={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",
  ".png":"image/png",".jpg":"image/jpeg",".svg":"image/svg+xml",".json":"application/json"};
const server=http.createServer((req,res)=>{
  res.setHeader("Access-Control-Allow-Origin","*");
  res.setHeader("Access-Control-Allow-Headers","Content-Type");
  res.setHeader("Access-Control-Allow-Methods","GET,POST,OPTIONS");
  if(req.method==="OPTIONS"){res.writeHead(204);return res.end();}
  const url=new URL(req.url,"http://x");
  if(url.pathname==="/healthz"){res.writeHead(200,{"Content-Type":"application/json"});return res.end(JSON.stringify({ok:true}));}
  if(url.pathname==="/api/action"&&req.method==="POST"){
    let body=""; req.on("data",c=>{body+=c;if(body.length>1e6)req.destroy();});
    req.on("end",()=>{ try{ const {action,args,token}=JSON.parse(body||"{}");
        const out=handle(action,args,token);
        res.writeHead(200,{"Content-Type":"application/json"}); res.end(JSON.stringify({ok:true,...out}));
      }catch(e){ res.writeHead(e.user?400:500,{"Content-Type":"application/json"});
        res.end(JSON.stringify({ok:false,error:e.user?e.message:"サーバーエラー"}));
        if(!e.user)console.error(e); } });
    return;
  }
  let file=path.join(ROOT,url.pathname==="/"?"index.html":url.pathname);
  if(!file.startsWith(ROOT)){res.writeHead(403);return res.end();}
  fs.readFile(file,(e,data)=>{ if(e){res.writeHead(404);return res.end("not found");}
    res.writeHead(200,{"Content-Type":MIME[path.extname(file)]||"application/octet-stream"}); res.end(data); });
});
initStore().then(()=>server.listen(PORT,()=>console.log(`Monster Duel standalone on :${PORT}`)));
