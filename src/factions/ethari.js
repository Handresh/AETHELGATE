(() => {
  'use strict';

  function createEthari(ctx) {
    const S=ctx.state, info=ctx.cardTemplate, alive=ctx.alive;
    const playAudio = ctx.playAudio || (() => {});
    const onHeal = ctx.onHeal || null;
    const createChain=globalThis.Aethelgate?.createChain||(typeof require==='function'?require('../engine/chain.js'):null);
    const chain=ctx.chain||(createChain?createChain({state:S,render:ctx.render,scheduleResponsePass:ctx.scheduleResponsePass}):null);
    const owner=r=>S().players.find(p=>p.team.includes(r));
    const enemy=p=>S().players[1-S().players.indexOf(p)];
    const race=r=>r.template.faction==='Ethari';
    const count=p=>alive(p).filter(race).length;
    const ether=p=>p.reserve.length+p.exhausted.length;
    const legacy=p=>[...p.reserve,...p.exhausted].filter(c=>c.isResonant&&ctx.resTemplate(c.cardId.replace(/^res-/,''))?.faction==='Ethari').length;
    const tax=r=>r?.desfase&&!r.desfasePaid?1:0;
    const costAction=(p,r,n)=>n+tax(r);
    function payAction(p,r,n){if(!ctx.pay(p,costAction(p,r,n)))return false;if(tax(r)){r.desfasePaid=true;ctx.addLog(`${r.template.name} paga el peaje de Desfase.`);}return true;}
    const choices=(p,title,list,sourceId,optional=false)=>new Promise(resolve=>{
      if(!list.length){resolve(null);return;}
      if(p.isAI){resolve(list[0]);return;}
      ctx.ask(title,[...(optional?[{label:'No activar'}]:[]),...list.map(c=>({cardId:c.cardId,label:info(c.cardId)?.name||c.cardId}))],i=>resolve(optional&&i===0?null:list[i-(optional?1:0)]),sourceId);
    });
    const target=(p,title,list)=>new Promise(resolve=>{if(p.isAI||!list.length)return resolve(list[0]??null);ctx.chooseResonant(title,list,resolve);});
    const wait=async()=>{ctx.render();await globalThis.AethelgateCardMotion?.whenIdle?.();};
    async function syncBanners(){
      const state=S();if(!state.players?.length)return;
      for(const p of state.players){
        if(p.banner?.id!=='desfase-temporal'||!alive(enemy(p)).some(r=>r.desfase))continue;
        const stat=state.players[state.activeIndex]===p?'atk':'def';
        const key=stat==='atk'?'bannerAtkTurn':'bannerDefTurn';
        if(p[key]===state.turnNumber)continue;
        const turn=state.turnNumber,activeIndex=state.activeIndex,banner=p.banner;
        if(typeof ctx.showBannerAbility==='function'){
          const shown=await ctx.showBannerAbility(p);
          if(S()!==state||(state.screen&&state.screen!=='game'))return;
          if(shown===false)continue;
        }
        if(S()!==state||(state.screen&&state.screen!=='game')||state.turnNumber!==turn||state.activeIndex!==activeIndex||!state.players.includes(p)||p.banner!==banner||p[key]===turn||!alive(enemy(p)).some(r=>r.desfase))return;
        p[key]=state.turnNumber;
        ctx.addLog(p.banner.name+': tus Ethari obtienen +1 '+stat.toUpperCase()+' hasta el final del turno.','good');
      }
    }
    async function phase(r,artifact=false){
      if(!r||r.dead)return false;
      const match=S();
      r.desfaseFadeUntil=0;
      r.desfase=true;
      r.desfasePaid=false;
      r.desfaseExpires=Math.max(r.desfaseExpires||0,match.turnNumber+1);
      playAudio('phaseShift');
      ctx.addLog(`${r.template.name} recibe Desfase hasta el final del turno ${r.desfaseExpires}.`,'important');
      await syncBanners();
      if(S()!==match||(match.screen&&match.screen!=='game'))return false;
      return true;
    }
    function resetTurn(){
      for(const p of S().players){p.nextDiscount=0;for(const r of p.team){
        if(r.desfase&&S().turnNumber>r.desfaseExpires){r.desfase=false;r.desfaseExpires=null;r.desfaseFadeUntil=Date.now()+1000;}
        r.provocation=false;r.silenced=false;r.desfasePaid=false;r.nextDiscount=0;r.mantoDiscount=0;r.attackCount=0;r.combatsTurn=0;r.doubleAttack=false;r.extraAttack=0;r.vaelUsed=false;r.thaelkoraUsed=false;r.convergenceUsed=false;r.legacyUsed=false;
        for(const a of r.artifacts){a.used=false;a.recoveryUsed=false;a.discountUsed=false;}
        r.atkTurn=0;r.defTurn=0;r.atkCombat=0;r.defCombat=0;
      }}
    }
    function combatRole(p,role){
      const combat=S().response;
      if(combat?.type!=='attack'||combat.cancelled)return null;
      const side=combat[role];
      return side.owner===p&&!side.resonant.dead?side.resonant:null;
    }
    function channels(p,t){
      const available=alive(p).filter(canChannel);
      if(t.id!=='barrera-convergencia')return available;
      const defender=combatRole(p,'defender');
      return available.filter(r=>r===defender);
    }
    function cost(p,t,r,plan={}){
      if(!r){const rs=channels(p,t);return rs.length?Math.min(...rs.map(x=>cost(p,t,x,plan))):t.cost;}
      let n=t.cost;
      if(t.id==='barrera-convergencia')n=Math.max(1,n-p.exhausted.length);
      if(t.id==='ecos-legado')n=Math.max(0,n-legacy(p));
      if(p.nextDiscount||r.nextDiscount)n=Math.max(t.cost===0?0:1,n-(p.nextDiscount||0)-(r.nextDiscount||0));
      if(plan.targets?.some(x=>x.desfase)&&r.artifacts.some(a=>a.cardId==='nexo-primer-ether'&&!a.discountUsed))n=Math.max(t.cost===0?0:1,n-1);
      if(r.template.id==='ilyrion'&&count(p)>=3&&!r.convergenceUsed)n=Math.max(0,n-1);
      n=Math.max(0,n-(r.mantoDiscount||0));
      return n+tax(r);
    }
    function consume(p,r,t,plan){
      if(tax(r)){r.desfasePaid=true;ctx.addLog(`${r.template.name} paga el peaje de Desfase.`);}
      p.nextDiscount=0;r.nextDiscount=0;r.mantoDiscount=0;
      if(r.template.id==='ilyrion'&&count(p)>=3&&!r.convergenceUsed)r.convergenceUsed=true;
      if(plan.targets?.some(x=>x.desfase)){const a=r.artifacts.find(a=>a.cardId==='nexo-primer-ether'&&!a.discountUsed);if(a)a.discountUsed=true;}
    }
    function phasedOpponentInCombat(p,ownRole,opposingRole){
      const opponent=combatRole(enemy(p),opposingRole);
      return combatRole(p,ownRole)&&opponent?.desfase?[opponent]:[];
    }
    function exhaustionTargets(p){
      if(S().response?.type==='attack')return phasedOpponentInCombat(p,'defender','attacker');
      return [...alive(p),...alive(enemy(p))].filter(r=>r.desfase);
    }
    function legal(p,t,card){
      if(S().effectSequence||S().cardSequence)return false;
      const own=S().players[S().activeIndex]===p, response=S().response;
      if(response?.type==='counter')return t.id==='contrafase'&&response.player===p&&response.origin.desfase&&!response.cancelled;
      if(t.id==='contrafase')return false;
      if(t.speed==='Normal'&&(!own||!['preparacion','recuperacion'].includes(S().phase)||response))return false;
      if(t.speed==='Rápido'&&(!response&&!own||S().phase==='inicio'))return false;
      if(t.id==='desfase-realidad')return Boolean(combatRole(p,'defender'));
      if(t.id==='desfase-temporal-protocolo')return alive(p).some(r=>r.int<r.template.maxInt);
      if(t.id==='barrera-convergencia')return channels(p,t).length>0;
      if(t.id==='defensa-desfasada')return phasedOpponentInCombat(p,'attacker','defender').length>0;
      if(t.id==='agotamiento-desfase')return exhaustionTargets(p).length>0;
      if(t.id==='absorcion-ether')return p.discard.length>0&&p.exhausted.length>0;
      if(t.id==='bateria-ether')return p.reserve.length>0&&p.hand.some(c=>c.uid!==card.uid);
      if(t.id==='eleccion-arcana')return p.hand.some(c=>c.uid!==card.uid);
      if(t.id==='furia-ethari')return own&&ether(p)>=5&&alive(enemy(p)).some(r=>r.desfase);
      if(t.id==='ecos-legado')return own;
      return true;
    }
    async function prepare(p,t,card){
      const plan={targets:[]};
      if(t.id==='absorcion-ether')plan.extra=await choices(p,'Absorción: remueve una carta del Descarte',p.discard,t.id);
      if(t.id==='bateria-ether'||t.id==='eleccion-arcana'){
        plan.extra=await choices(p,`${t.name}: descarta una carta de la mano`,p.hand.filter(c=>c.uid!==card.uid),t.id);
      }
      if(t.id==='sello-desfase'||t.id==='anomalia-armonica'){
        const rivals=alive(enemy(p));
        if(p.isAI){
          plan.targets=rivals.sort((a,b)=>Number(Boolean(a.desfase))-Number(Boolean(b.desfase))).slice(0,t.id==='sello-desfase'?1:2);
        }else if(t.id==='sello-desfase'){
          plan.targets=[await target(p,'Sello: elige un Resonante oponente',rivals)];
        }else{
          const first=await target(p,'Anomalía: elige el primer Resonante',rivals);
          if(first)plan.targets.push(first);
          const rest=alive(enemy(p)).filter(r=>r!==first);
          if(rest.length){
            const selected=await new Promise(resolve=>ctx.ask('Anomalía: segundo objetivo opcional',[{label:'Solo el primer objetivo'},...rest.map(r=>({cardId:r.template.id,label:r.template.name}))],i=>resolve(i?rest[i-1]:null),t.id));
            if(selected)plan.targets.push(selected);
          }
        }
      }
      if(t.id==='agotamiento-desfase')plan.targets=[await target(p,'Agotamiento: elige un Resonante con Desfase',exhaustionTargets(p))];
      if(t.id==='defensa-desfasada'){
        const targets=phasedOpponentInCombat(p,'attacker','defender');
        if(targets.length)plan.targets=[await target(p,'Defensa Desfasada: elige un Resonante con Desfase en combate',targets)];
      }
      if(t.id==='desfase-temporal-protocolo'){
        const damaged=alive(p).filter(x=>x.int<x.template.maxInt);
        if(p.isAI)damaged.sort((a,b)=>(b.template.maxInt-b.int)-(a.template.maxInt-a.int));
        plan.targets=[await target(p,'Desfase Temporal: elige un Resonante aliado dañado',damaged)];
      }
      if(t.id==='desfase-realidad')plan.targets=[S().response?.attacker.resonant];
      if(t.id==='furia-ethari'||t.id==='sincronizacion-ethari'||t.id==='ecos-legado')plan.targets=alive(enemy(p)).filter(r=>r.desfase);
      plan.targets=plan.targets.filter(Boolean);return plan;
    }
    async function lookTwo(p,title,sourceId){
      const match=S();
      const top=p.deck.slice(0,2);if(!top.length)return;
      const chosen=p.isAI?top[0]:await new Promise(resolve=>ctx.ask(
        `${title}: elige la carta que quedará arriba`,
        top.map(c=>({cardId:c.cardId,label:info(c.cardId).name,detail:top.length>1?'Esta carta quedará arriba. La otra irá al fondo.':'Esta carta quedará arriba.'})),
        i=>resolve(top[i]),sourceId
      ));
      if(!chosen||S()!==match||match.screen!=='game')return;
      const other=top.filter(c=>c!==chosen);p.deck.splice(0,top.length);p.deck.unshift(chosen);p.deck.push(...other);
      ctx.addLog(top.length>1?`${title}: una carta queda arriba y la otra va al fondo.`:`${title}: la carta vista queda arriba.`);await wait();
    }
    async function afterResonantAbility(p,r){
      const match=S();
      const canResolve=()=>S()===match&&match.screen==='game'&&match.phase==='preparacion'&&match.players[match.activeIndex]===p&&!r.dead&&p.team.includes(r)&&alive(enemy(p)).some(x=>x.desfase);
      if(!canResolve())return;
      for(const a of r.artifacts.slice()){
        if(a.cardId!=='archivo-legado'||a.used||!canResolve()||!r.artifacts.includes(a))continue;
        const eligible=()=>p.deck.filter(c=>{const t=info(c.cardId);return t?.kind==='protocol'&&t.cost<=2;});
        if(!eligible().length)continue;
        await wait();
        if(!canResolve()||a.used||!r.artifacts.includes(a))return;
        if(!p.isAI){
          const activate=await new Promise(resolve=>ctx.ask('Archivo del Legado: ¿activar habilidad?',[
            {label:'No activar',detail:'Puedes seguir jugando con el Resonante vinculado.'},
            {label:'Activar',detail:'Busca un Protocolo de coste 2 o menor. Si lo añades a tu mano, el Resonante vinculado no podrá atacar este turno.'}
          ],index=>resolve(index===1),a.cardId));
          if(!canResolve()||a.used||!r.artifacts.includes(a))return;
          if(!activate||!eligible().length)continue;
        }
        if(!await ctx.showArtifactAbility(p,r,a)){
          if(S()!==match)return;
          continue;
        }
        if(!canResolve()||a.used||!r.artifacts.includes(a))return;
        const available=eligible();
        if(!available.length)continue;
        const options=p.isAI?available.slice().sort((x,y)=>info(y.cardId).cost-info(x.cardId).cost):available;
        const chosen=await choices(p,'Archivo del Legado: busca un Protocolo de coste 2 o menor',options,a.cardId);
        if(!chosen){if(S()!==match)return;continue;}
        if(!canResolve()||a.used||!r.artifacts.includes(a))return;
        const index=p.deck.findIndex(c=>c.uid===chosen.uid),template=info(chosen.cardId);
        if(index<0||template?.kind!=='protocol'||template.cost>2||!alive(enemy(p)).some(x=>x.desfase))continue;
        const [searched]=p.deck.splice(index,1);
        p.hand.push(searched);
        ctx.shuffleDeck(p);
        a.used=true;
        r.archivoLegacyAttackLockTurn=match.turnNumber;
        ctx.addLog(`Archivo del Legado: ${p.name} busca ${template.name}; ${r.template.name} no podrá atacar este turno.`,'good');
        await wait();
      }
    }
    async function recover(p){if(!p.exhausted.length)return;p.reserve.push(p.exhausted.shift());ctx.addLog(`${p.name} recupera 1 Ether pagado.`,'good');await wait();}
    async function after(p,r,t,resolved){
      if(r.dead)return;
      if(r.template.id==='aethlysiel'&&legacy(p)&&!r.legacyUsed){r.legacyUsed=true;await recover(p);}
      for(const a of r.artifacts.slice()){
        if(a.cardId==='nexo-primer-ether'&&t.cost>=3&&!a.recoveryUsed){
          if(p.exhausted.length&&!await ctx.showArtifactAbility(p,r,a))return;
          a.recoveryUsed=true;await recover(p);
        }
        if(a.cardId==='catalizador-saelys'&&resolved&&t.speed==='Normal'&&!a.used&&p.hand.length){
          const c=await choices(p,'Catalizador Saelys: puedes colocar una carta al fondo y robar',p.hand,a.cardId,true);
          if(c){if(!await ctx.showArtifactAbility(p,r,a))return;a.used=true;ctx.removeFromHand(p,c);p.deck.push(c);await wait();ctx.drawOrLose(p,1);await wait();}
        }
      }
    }
    function completeProtocolResponse(){
      return chain?chain.completeInteractiveResponse():false;
    }
    function waitForProtocolResponse(pending){
      return chain.waitForResponse(pending);
    }
    async function counter(p,t,plan){
      const rival=enemy(p);
      const targetedArtifactAlly=['sello-desfase','anomalia-armonica','agotamiento-desfase','defensa-desfasada','desfase-realidad'].includes(t.id)
        &&plan.targets.some(r=>rival.team.includes(r)&&!r.dead&&r.artifacts.length);
      if(!targetedArtifactAlly)return false;
      if(!rival.isAI){
        if(!rival.hand.some(c=>c.cardId==='interferencia'))return false;
        const stopped=await waitForProtocolResponse({type:'protocol',opponent:rival,cardId:t.id,targetedArtifactAlly,cancelled:false});
        if(stopped)await chain.presentCounter(t.id,false);
        return stopped;
      }
      const ai=rival;
      const card=ai.hand.find(c=>c.cardId==='interferencia'),r=alive(ai).find(r=>canChannel(r)&&p!==ai&&ai.reserve.length>=costAction(ai,r,2));
      if(!card||!r)return false;
      const ok=await ctx.payThenPlay(ai,costAction(ai,r,2),()=>{if(tax(r))r.desfasePaid=true;ctx.removeFromHand(ai,card);r.channel={...card};},undefined,r);if(!ok)return false;
      let cancelled=false;
      if(p.isAI){
        if(p.difficulty!=='easy'&&r.desfase){
          const contra=p.hand.find(c=>c.cardId==='contrafase'),contraInfo=contra&&info('contrafase');
          const ch=contraInfo&&alive(p).filter(canChannel).sort((a,b)=>cost(p,contraInfo,a)-cost(p,contraInfo,b)).find(x=>p.reserve.length>=cost(p,contraInfo,x));
          if(contra&&ch){
            await ctx.payThenPlay(p,cost(p,contraInfo,ch),()=>{consume(p,ch,contraInfo,{});ctx.removeFromHand(p,contra);ch.channel={...contra};},()=>{
              cancelled=true;ch.channel=null;p.discard.push(contra);
              ctx.addLog(`${p.name} responde con Contrafase y cancela Interferencia Direccional.`,'important');
            },ch);
          }
        }
      }else{
        const pending={type:'counter',player:p,origin:r,channeler:r,originalCardId:t.id,cancelled:false};
        ctx.addLog('La IA responde con Interferencia Direccional. Puedes usar Contrafase si el canalizador tiene Desfase.','important');
        cancelled=await waitForProtocolResponse(pending);
      }
      await chain.presentCounter(t.id,cancelled);
      r.channel=null;ai.discard.push(card);await wait();return !cancelled;
    }
    async function play(p,card,r){
      const t=info(card.cardId);
      if(t.id==='barrera-convergencia'&&!channels(p,t).includes(r))return;
      if(['bateria-ether','defensa-desfasada','desfase-temporal-protocolo','eleccion-arcana'].includes(t.id)&&!legal(p,t,card))return;
      const match=S(),previousLock=match.effectSequence||0;match.effectSequence=previousLock+1;
      try{
        const plan=await prepare(p,t,card);
        if(S()!==match||!canChannel(r))return;
        if(t.id==='eleccion-arcana'&&!p.hand.includes(plan.extra))return;
        if(t.id==='defensa-desfasada'&&!phasedOpponentInCombat(p,'attacker','defender').includes(plan.targets[0]))return;
        if(t.id==='desfase-temporal-protocolo'&&(!alive(p).includes(plan.targets[0])||plan.targets[0].int>=plan.targets[0].template.maxInt))return;
        if(t.id==='agotamiento-desfase'&&!exhaustionTargets(p).includes(plan.targets[0]))return;
        const paid=await ctx.payThenPlay(p,cost(p,t,r,plan),async()=>{
          consume(p,r,t,plan);
          if(plan.extra){const list=t.id==='absorcion-ether'?p.discard:p.hand,index=list.indexOf(plan.extra);if(index>=0){list.splice(index,1);(t.id==='absorcion-ether'?p.removed:p.discard).push(plan.extra);await wait();}}
          ctx.removeFromHand(p,card);r.channel={...card};
        },undefined,r);
        if(!paid)return;
        const attack=match.response?.type==='attack'?match.response:null;
        const before=attack?.links?.length||0;
        const cancelled=t.id==='contrafase'?false:await counter(p,t,plan);
        if(S()!==match||match.screen!=='game')return;
        if(attack&&(attack.links?.length||0)===before)chain.recordResponse(t.id,cancelled);
        if(!cancelled)await resolve(p,r,t,plan);
        if(match.screen!=='game')return;
        r.channel=null;p.discard.push(card);
        if(cancelled)ctx.reportCancelledProtocol(p,card);
        await wait();
        await after(p,r,t,!cancelled);
      }finally{if(S()===match){match.effectSequence=previousLock;ctx.render();ctx.scheduleResponsePass();}}
    }
    async function playAIPreparation(p,canBattle,budget=p.reserve.length){
      const channels=alive(p).filter(canChannel);
      const opponent=alive(enemy(p));
      const phasedTargets=opponent.filter(r=>r.desfase&&r.defendedCount<2);
      const combo=canBattle&&p.difficulty!=='easy'&&phasedTargets.length>0;
      const comboProtocols=['sincronizacion-ethari','ecos-legado','furia-ethari'];
      const hasDiscountTarget=p.hand.some(c=>c.cardId!=='bateria-ether'&&info(c.cardId).kind==='protocol'&&info(c.cardId).cost>=2);
      const priorities=[
        'absorcion-ether',
        ...(p.difficulty!=='easy'&&p.hand.length>=4&&hasDiscountTarget?['bateria-ether']:[]),
        ...(combo?comboProtocols:[]),
        ...(opponent.some(r=>!r.desfase)?['anomalia-armonica','sello-desfase']:[]),
        ...(alive(p).some(r=>r.int<r.template.maxInt)?['desfase-temporal-protocolo']:[]),
        ...(canBattle?['potenciacion-primordial']:[]),
        ...(p.deck.length>=2&&p.hand.length<5?['eleccion-arcana']:[]),
        ...(p.deck.length?['vision-eterea']:[])
      ];
      const attackBoostProtocols=new Set(['potenciacion-primordial','furia-ethari','ecos-legado']);
      for(const id of priorities){
        const card=p.hand.find(c=>c.cardId===id);
        if(!card)continue;
        const t=info(id);
        if(!legal(p,t,card))continue;
        const plan=comboProtocols.includes(id)?{targets:phasedTargets}:{};
        const channeler=channels.filter(r=>cost(p,t,r,plan)<=budget&&
          (id!=='furia-ethari'||phasedTargets.some(defender=>ctx.atkNow(r)>ctx.defNow(defender))))
          .sort((a,b)=>attackBoostProtocols.has(id)
            ?(ctx.atkNow(b)-ctx.atkNow(a)||cost(p,t,a,plan)-cost(p,t,b,plan))
            :(cost(p,t,a,plan)-cost(p,t,b,plan)||ctx.atkNow(b)-ctx.atkNow(a)))[0];
        if(!channeler)continue;
        await play(p,card,channeler);
        return true;
      }
      return false;
    }
    async function resolve(p,r,t,plan){
      const match=S();
      if(t.id==='eleccion-arcana'&&!ctx.drawOrLose(p,2))return;
      if(t.id==='absorcion-ether')await recover(p);
      if(S()!==match||(match.screen&&match.screen!=='game'))return;
      if(t.id==='bateria-ether')p.nextDiscount=(p.nextDiscount||0)+1;
      if(t.id==='sello-desfase'||t.id==='anomalia-armonica')for(const x of plan.targets){if(!await phase(x)||S()!==match)return;}
      if(t.id==='desfase-temporal-protocolo'){
        const ally=plan.targets[0];
        if(ally&&alive(p).includes(ally)){
          if(!await phase(ally)||S()!==match||!alive(p).includes(ally))return;
          const restored=Math.min(2,ally.template.maxInt-ally.int);
          if(restored>0){
            if(onHeal)onHeal(ally,restored);
            else ally.int+=restored;
          }
          ctx.addLog(`${ally.template.name} recupera ${restored} INT con Desfase Temporal.`,'good');
        }
      }
      if(t.id==='agotamiento-desfase')plan.targets.forEach(x=>x.atkTurn-=2);
      if(t.id==='barrera-convergencia')r.defCombat+=3;
      if(t.id==='defensa-desfasada'&&phasedOpponentInCombat(p,'attacker','defender').includes(plan.targets[0])){
        const victim=plan.targets[0];
        const penalties=S().response.phasedDefense??=new Map();
        penalties.set(victim,(penalties.get(victim)??0)-2);
      }
      if(t.id==='contrafase'&&S().response?.type==='counter')chain.cancelLink(S().response,'contrafase');
      if(t.id==='desfase-realidad'){
        const response=S().response;if(response?.type==='attack'){
          if(!await phase(response.attacker.resonant)||S()!==match||S().response!==response)return;
          response.defender.resonant.defCombat++;
        }
      }
      if(t.id==='potenciacion-primordial')r.atkTurn+=ether(p)>=6?4:3;
      if(t.id==='furia-ethari')r.doubleAttack=true;
      if(t.id==='sincronizacion-ethari')for(const x of alive(p)){x.atkTurn+=2;x.doubleAttack=true;}
      if(t.id==='ecos-legado'){r.atkTurn+=2*legacy(p);r.extraAttack=(r.extraAttack||0)+1;}
      if(['furia-ethari','sincronizacion-ethari','ecos-legado'].includes(t.id))for(const x of alive(p))x.attacked=!canAttack(p,x);
      if(t.id==='vision-eterea'){
        const top=p.deck.slice(0,3),valid=top.filter(c=>info(c.cardId).kind==='protocol'&&info(c.cardId).speed==='Normal');
        const chosen=p.isAI?valid[0]:await new Promise(resolve=>ctx.ask(valid.length?'Visión Ethérea: mira las cartas y elige un Protocolo Normal':'Visión Ethérea: no hay Protocolos Normales entre las cartas vistas',[
          {label:valid.length?'No añadir ninguna carta':'Continuar',detail:'Las cartas no elegidas irán al fondo de la Memoria de Datos.'},
          ...top.map(c=>({cardId:c.cardId,label:info(c.cardId).name,disabled:!valid.includes(c),detail:valid.includes(c)?'Puedes añadir este Protocolo Normal a tu mano.':'Solo puedes añadir Protocolos Normales; esta carta irá al fondo.'}))
        ],i=>{if(i===0)resolve(null);else if(valid.includes(top[i-1]))resolve(top[i-1]);},t.id));
        if(S()!==match||match.screen!=='game')return;
        const ordered=await ctx.chooseDeckBottomOrder(p,top.filter(c=>c!==chosen),t.id,'Visión Ethérea');
        if(!ordered||S()!==match||match.screen!=='game')return;
        p.deck.splice(0,top.length);if(chosen)p.hand.push(chosen);p.deck.push(...ordered);
      }
      ctx.addLog(`${p.name} resuelve ${t.name}.`,'good');await wait();
    }
    function atk(r){return (r.template.id==='vaelthara'&&ether(owner(r))>=3&&!r.combatsTurn?1:0)+(race(r)&&owner(r).bannerAtkTurn===S().turnNumber?1:0);}
    function def(r){
      let n=(r.template.id==='saevelyn'&&legacy(owner(r))?1:0)+(race(r)&&owner(r).bannerDefTurn===S().turnNumber?1:0);
      if(alive(enemy(owner(r))).some(x=>x.desfase))n+=r.artifacts.filter(a=>a.cardId==='egida-vaelica').length;
      return n;
    }
    function attacksSpent(r){
      const limit = (r.doubleAttack ? 2 : 1) + (r.extraAttack || 0);
      return (r.attackCount || 0) >= limit;
    }
    function isExhausted(r) {
      return !r.dead && r.archivoLegacyAttackLockTurn != null && r.archivoLegacyAttackLockTurn === S().turnNumber;
    }
    function isFreezeLocked(r) {
      return (r.freezeLockedUntil || 0) >= S().turnNumber && Boolean(r.freezeLockedUntil);
    }
    function canChannel(r) {
      return !r.dead && !r.channel && !r.silenced && !isFreezeLocked(r);
    }
    function canAttack(p,r,defender){
      const n=r.attackCount||0;
      const valid=x=>!x.dead&&x.defendedCount<2&&(n===0||x.desfase);
      return !r.dead&&!isFreezeLocked(r)&&!isExhausted(r)&&!attacksSpent(r)&&p.reserve.length>=tax(r)&&(defender?valid(defender):alive(enemy(p)).some(valid));
    }
    async function targeted(attacker,defender){
      const match=S(),response=match.response;
      for(const a of defender.artifacts){
        if(a.used||!['baculo-fase','manto-refraccion'].includes(a.cardId))continue;
        if(!await ctx.showArtifactAbility(owner(defender),defender,a))return false;
        if(S()!==match||match.response!==response||attacker.dead||defender.dead)return false;
        if(a.cardId==='baculo-fase'&&!a.used){a.used=true;if(!await phase(attacker,true)||S()!==match||match.response!==response)return false;}
        if(a.cardId==='manto-refraccion'&&!a.used){a.used=true;defender.mantoDiscount=(defender.mantoDiscount||0)+1;}
      }
      attacker.vaelUsed=false;defender.vaelUsed=false;
      return true;
    }
    async function damage(source,n){
      if(n<=0)return n;
      for(const a of source.artifacts)if(a.cardId==='martillo-ethari'&&!a.used){if(!await ctx.showArtifactAbility(owner(source),source,a))return n;a.used=true;n++;}
      return n;
    }
    async function battleDamage(source,target,amount){
      // Se invoca después de aplicar el daño real, descontada la prevención.
      if(amount<=0||target.dead||owner(source)===owner(target))return;
      const match=S();
      for(const a of source.artifacts){
        if(a.cardId!=='guanteletes-concentracion'||a.used)continue;
        if(!await ctx.showArtifactAbility(owner(source),source,a))return;
        a.used=true;
        if(!await phase(target,true)||S()!==match)return;
        ctx.addLog('Guanteletes de Concentración de Ether aplica Desfase después del daño de batalla.','good');
      }
    }
    function endCombat(attacker,defender){for(const r of [attacker,defender]){r.provocation=false;r.combatsTurn=(r.combatsTurn||0)+1;r.vaelUsed=false;r.thaelkoraUsed=false;}}
    function canAbility(p,r){
      if(r.dead||r.stunnedUntil||isFreezeLocked(r)||S().cardSequence||S().effectSequence)return false;
      return meetsAbilityConditions(p,r);
    }
    function meetsAbilityConditions(p,r){
      const combat=S().response;
      if(r.template.id==='aethyr')return !r.abilityUsed&&combat?.type==='attack'&&!combat.cancelled&&combat.attacker.owner!==p&&combat.defender.owner===p&&combat.defender.resonant!==r&&p.reserve.length>=costAction(p,r,1);
      if(r.template.id==='thaelkora'){
        if(combat?.type!=='attack'||combat.cancelled||r.thaelkoraUsed||p.reserve.length<costAction(p,r,1))return false;
        const foe=combat.attacker.resonant===r?combat.defender.resonant:combat.defender.resonant===r?combat.attacker.resonant:null;
        return Boolean(foe&&!foe.dead&&foe.desfase&&owner(foe)!==p);
      }
      if(r.template.id==='vaelthara'){
        if(combat?.type!=='attack'||r.vaelUsed||!p.hand.length||p.reserve.length<tax(r))return false;
        const foe=combat.attacker.resonant===r?combat.defender.resonant:combat.defender.resonant===r?combat.attacker.resonant:null;
        return Boolean(foe?.desfase);
      }
      if(S().players[S().activeIndex]!==p||!['preparacion','recuperacion'].includes(S().phase)||S().response)return false;
      if(r.template.id==='aethlysiel')return !r.abilityUsed&&p.reserve.length>=costAction(p,r,1)&&alive(enemy(p)).length>0;
      if(r.template.id==='ilyrion')return p.hand.length>0&&p.reserve.length>=tax(r);
      return r.template.id==='saevelyn'&&p.discard.length>0&&p.deck.length>0&&p.reserve.length>=tax(r);
    }
    async function ability(p,r){
      if(!canAbility(p,r))return;
      const match=S(), response=match.response;
      match.effectSequence=1;
      try{
        const id=r.template.id;
        const chosen=id==='ilyrion'||id==='vaelthara'?await choices(p,id==='ilyrion'?'Ilyrion: baraja una carta de tu mano':'Vaelthara: descarta una carta',p.hand,id):id==='saevelyn'?await choices(p,'Saevelyn: remueve una carta del Descarte',p.discard,id):null;
        const victim=id==='aethlysiel'?await target(p,'Aethlysiel: aplica Desfase',alive(enemy(p)).filter(r=>!p.isAI||!r.desfase)):null;
        const baseCost=(id==='aethlysiel'||id==='aethyr'||id==='thaelkora')?1:0;
        const validActivation=()=>S()===match&&match.screen==='game'&&match.response===response&&!r.dead&&meetsAbilityConditions(p,r)
          &&(!['ilyrion','vaelthara'].includes(id)||p.hand.includes(chosen))
          &&(id!=='saevelyn'||p.discard.includes(chosen))
          &&(id!=='aethlysiel'||alive(enemy(p)).includes(victim));
        if(!validActivation())return;
        const paid=await ctx.payThenPlay(p,costAction(p,r,baseCost),async()=>{
          if(tax(r))r.desfasePaid=true;
          if(chosen){const list=id==='saevelyn'?p.discard:p.hand,index=list.indexOf(chosen);if(index<0)return;list.splice(index,1);(id==='saevelyn'?p.removed:id==='ilyrion'?p.deck:p.discard).push(chosen);if(id==='ilyrion')ctx.shuffleDeck(p);await wait();}
        });if(!paid||S()!==match||r.dead)return;
        if(!await ctx.showResonantAbility(p,r))return;
        if(id==='aethlysiel'){
          r.abilityUsed=true;
          if(!await phase(victim)||S()!==match||match.response!==response||r.dead)return;
        }
        if(id==='aethyr'){r.abilityUsed=true;await ctx.redirectAttack(r);}
        if(id==='ilyrion')r.nextDiscount=(r.nextDiscount||0)+1;
        if(id==='saevelyn')await lookTwo(p,'Saevelyn',id);
        if(id==='vaelthara'){r.vaelUsed=true;r.atkCombat++;}
        if(id==='thaelkora'){r.thaelkoraUsed=true;r.atkCombat++;}
        ctx.addLog(`${r.template.name} activa su habilidad.`,'good');
        await afterResonantAbility(p,r);
      }finally{if(S()===match){match.effectSequence=0;ctx.render();ctx.scheduleResponsePass();}}
    }
    function canArtifact(p,r,a){return a.cardId==='matriz-convergencia'&&!a.used&&!r.dead&&!S().effectSequence&&!S().cardSequence&&S().response?.type==='attack'&&!S().response.cancelled&&S().response.attacker.owner!==p&&S().response.defender.owner===p&&p.team.includes(r)&&r.artifacts.includes(a)&&count(p)>=3&&p.reserve.length>=costAction(p,r,1);}
    async function artifact(p,r,a){
      if(!canArtifact(p,r,a))return;
      const match=S();match.effectSequence=1;
      try {
        await ctx.activatePaidArtifact(p,r,a,1,()=>{
          a.used=true;for(const x of alive(p).filter(x=>x!==r&&race(x)))x.defTurn++;
          ctx.addLog('Matriz de Convergencia: los demás Resonantes Ethari obtienen +1 DEF hasta el final del turno.','good');
        });
      }finally{if(S()===match){match.effectSequence=0;ctx.render();ctx.scheduleResponsePass();}}

    }
    return {battleDamage,syncBanners,channels,cost,legal,play,playAIPreparation,tax,costAction,payAction,phase,resetTurn,atk,def,attacksSpent,isExhausted,isFreezeLocked,canChannel,canAttack,targeted,damage,endCombat,canAbility,ability,afterResonantAbility,canArtifact,artifact,completeProtocolResponse,legacy,ether};
  }

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.createEthari = createEthari;
  globalThis.AethelgateEthari = createEthari;
  if (typeof module === 'object' && module.exports) module.exports = createEthari;
})();
