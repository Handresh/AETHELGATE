(() => {
  'use strict';
  if (document.documentElement.classList.contains('landscape-host')) return;

  const {
    RESONANTS, ETHARI_RESONANTS, DRKONIC_RESONANTS, ALL_RESONANTS,
    ARTIFACTS, ETHARI_ARTIFACTS, PROTOCOLS, ETHARI_PROTOCOLS, ALL_CARDS,
    BANNER, ETHARI_BANNER, CARD_IMAGES, FIELD_ILLUSTRATIONS,
    DECKS, MAX_DECK_BANNERS, deckStorageKey, AI_DIFFICULTIES, STARTING_HAND_SIZE, TURN_ORDER_MOVES,
    bannerTemplate, resTemplate, cardTemplate, cardImage, artifactInfo, protocolInfo
  } = globalThis.Aethelgate.Catalog;
  const {
    defaultDeckConfig, defaultSideDeck, deckErrors, savedDeckConfig, normalizeDeckConfig, deckQuantity, deckCardLimit,
    canEquip, replacementChoices, equipChoices
  } = globalThis.Aethelgate.DeckRules;
  const persistence = globalThis.Aethelgate.createPersistence();
  const progression = globalThis.Aethelgate.createProgression();
  const Series = globalThis.Aethelgate.Series;
  const NetProtocol = globalThis.Aethelgate.NetProtocol || null;
  const isPagesEdition = globalThis.location?.hostname.endsWith('.github.io');
  const accountClient = globalThis.Aethelgate.createAccountClient ? globalThis.Aethelgate.createAccountClient() : null;
  const pvpClient = !isPagesEdition && globalThis.Aethelgate.createPvpClient ? globalThis.Aethelgate.createPvpClient() : null;
  const currentAccount = () => accountClient?.getState().account || null;
  const isAuthenticatedAccount = () => Boolean(accountClient?.isAuthenticated());
  const isGuestMode = () => Boolean(accountClient?.isGuest());
  const pvpState = {
    code: '',
    joinCode: '',
    seatIndex: null,
    roomStatus: 'idle',
    waitingForOpponent: null,
    timers: null,
    timerInterval: null,
    clockOffset: 0,
    busy: false,
    error: '',
    copied: false
  };
  let matchTransport = null;
  const isPvpMatch = () => matchTransport?.mode === 'pvp';
  function getPvpTimerInfo(){
    if(!isPvpMatch()||!pvpState.timers)return{text:'',urgent:false};
    const isResp=Boolean(pvpState.timers.responseDeadline);
    const deadline=isResp?pvpState.timers.responseDeadline:pvpState.timers.turnDeadline;
    if(!deadline)return{text:'',urgent:false};
    const serverNow=Date.now()+(pvpState.clockOffset||0);
    const sec=Math.max(0,Math.ceil((deadline-serverNow)/1000));
    const min=Math.floor(sec/60),rem=sec%60;
    const clock=min?`${min}:${String(rem).padStart(2,'0')}`:`${sec}s`;
    return{text:isResp?`Resp. ${clock}`:`Turno ${clock}`,urgent:sec<=10};
  }
  const authState = {
    tab: 'login',
    email: '',
    password: '',
    username: '',
    googleNeedsUsername: false,
    error: '',
    busy: false,
    starterSelected: 'humanos',
    packResult: null,
    packPhase: 'idle',
    packFlipped: [],
    packTimers: [],
    packBusy: false,
    deleteConfirm: false,
    accountError: ''
  };
  function clearPackTimers(){
    while(authState.packTimers.length)clearTimeout(authState.packTimers.pop());
  }
  function syncAccountDecksToStorage(account){
    if(!account||!account.decks)return;
    try{
      const local = JSON.parse(localStorage.getItem(deckStorageKey) || '{}');
      const synced = { ...account.decks };
      for(const deck of DECKS){
        if(deck.localOnly && local?.[deck.id]) synced[deck.id] = local[deck.id];
      }
      localStorage.setItem(deckStorageKey,JSON.stringify(synced));
      const library=readDeckLibrary(account.id);
      for(const deck of DECKS){
        const remote=account.deckProfiles?.[deck.id];
        if(!Array.isArray(remote)||!remote.length)continue;
        const collection=library[deck.id] ||= {active:'',items:[]};
        for(const entry of remote){
          const index=collection.items.findIndex(item=>item.id===entry.id);
          if(index===-1)collection.items.push(entry);
          else if((collection.items[index].updatedAt||0)<=entry.updatedAt)collection.items[index]=entry;
        }
      }
      writeDeckLibrary(library,account.id);
    }catch{}
  }
  function deckLibraryKey(owner=currentAccount()?.id){
    return 'aethelgate-deck-library-v1:'+(owner?'account:'+owner:'guest');
  }
  function readDeckLibrary(owner){
    try{
      const library=JSON.parse(localStorage.getItem(deckLibraryKey(owner))||'{}');
      if(library&&typeof library==='object'&&!Array.isArray(library))return library;
    }catch{}
    return {};
  }
  function writeDeckLibrary(library,owner){
    localStorage.setItem(deckLibraryKey(owner),JSON.stringify(library));
  }
  function deckCollection(deck){
    return readDeckLibrary()[deck.id]||{active:'',items:[]};
  }
  function activeNamedDeck(deck){
    const {active,items}=deckCollection(deck);
    return items.find(item=>item.id===active);
  }
  function accountOwnedCount(kind,id){
    if(selectedDeck()?.localOnly)return Infinity;
    const acc=currentAccount();
    if(!acc)return Infinity;
    if(kind==='resonants')return acc.inventory?.resonants?.includes(id)?1:0;
    if(kind==='banner')return acc.inventory?.banners?.includes(id)?1:0;
    return Math.max(0,Number(acc.inventory?.cards?.[id])||0);
  }
  function accountOwnsPlayableDeck(deck){
    if(!deck?.ready)return false;
    if(deck.localOnly)return true;
    if(!isAuthenticatedAccount())return true;
    const acc=currentAccount();
    return Boolean(acc?.decks?.[deck.id]||activeNamedDeck(deck));
  }
  function accountCanBuildDeck(deck){
    if(!deck?.ready)return false;
    if(deck.localOnly)return true;
    if(!isAuthenticatedAccount())return true;
    const acc=currentAccount();
    if(!acc)return false;
    if(acc.decks?.[deck.id])return true;
    const ownedRes=deck.resonants.filter(id=>acc.inventory?.resonants?.includes(id)).length;
    if(ownedRes<3)return false;
    let usable=0;
    for(const id of [...deck.artifacts,...deck.protocols]){
      const limit=cardTemplate(id)?.unique?1:3;
      usable+=Math.min(limit,Math.max(0,Number(acc.inventory?.cards?.[id])||0));
    }
    return usable>=50;
  }
  function initialOwnedDraft(deck,acc){
    const ownedRes=deck.resonants.filter(id=>acc?.inventory?.resonants?.includes(id)).slice(0,5);
    const ownedBanner=deck.banners.find(id=>acc?.inventory?.banners?.includes(id));
    const counts={};
    let total=0;
    for(const id of [...deck.artifacts,...deck.protocols]){
      const limit=cardTemplate(id)?.unique?1:3;
      const have=Math.min(limit,Math.max(0,Number(acc?.inventory?.cards?.[id])||0));
      const take=Math.min(have,50-total);
      counts[id]=take;
      total+=take;
    }
    return {counts,resonants:ownedRes,banners:ownedBanner?[ownedBanner]:[],sideDeck:defaultSideDeck(deck,counts)};
  }
  function deckRuleOptions(deck){
    if(!isAuthenticatedAccount()||!deck?.ready||deck.localOnly)return {};
    const acc=currentAccount();
    const ownedRes=deck.resonants.filter(id=>acc.inventory?.resonants?.includes(id)).length;
    return ownedRes<5?{minResonants:3,maxResonants:5}:{minResonants:5,maxResonants:5};
  }
  function getSavedDeckConfig(deck){
    const named=activeNamedDeck(deck);
    if(named){
      const config=normalizeDeckConfig(deck,named.config);
      if(config)return config;
    }
    return savedDeckConfig(deck,deckRuleOptions(deck));
  }
  // Letras de bloque con biseles y cortes inspirados en el logotipo del dorso.
  const DECK_TITLE_GLYPHS={
    A:[68,'M0 60 30 1Q34-3 38 1L68 60 57 57 34 12 11 57Z'],
    C:[56,'M56 0H30C12 0 0 13 0 30S12 60 30 60H56L49 52H30C17 52 9 43 9 30S17 8 30 8H49Z'],
    D:[58,'M0 0H28C46 0 58 12 58 30S46 60 28 60H0V16L9 12V52H28C41 52 49 43 49 30S41 8 28 8H0Z'],
    E:[52,'M0 0H52L45 8H9V13H0ZM0 25H43L36 33H9V52H52L45 60H0Z'],
    H:[56,'M0 0 9 4V25H47V3L56 0V60L47 56V33H9V60H0Z'],
    I:[10,'M0 0 10 4V60H0Z'],
    K:[56,'M0 0 9 4V60H0ZM9 27 43 0H56L20 30 56 60H43L9 33Z'],
    L:[50,'M0 0 9 4V52H50L43 60H0Z'],
    M:[68,'M0 60V0H8L34 30 60 0H68V60H59V13L34 42 9 13V60Z'],
    N:[58,'M0 60V0H8L49 46V0H58V60H50L9 14V60Z'],
    O:[60,'M30 0C12 0 0 12 0 30S12 60 30 60 60 48 60 30 48 0 30 0ZM30 8C43 8 51 17 51 30S43 52 30 52 9 43 9 30 17 8 30 8Z'],
    R:[57,'M0 0H35Q56 0 56 17Q56 33 37 34L57 60H45L25 34H9V60H0V26H35Q47 26 47 17T35 8H0Z'],
    S:[54,'M54 0 47 8H19Q9 8 9 17T19 26H35Q54 26 54 43T35 60H0L7 52H35Q45 52 45 43T35 34H19Q0 34 0 17T19 0Z'],
    T:[61,'M7 0H61L54 8H35V60H26V8H0Z'],
    U:[56,'M0 0 9 4V36Q9 52 28 52T47 36V0H56V36Q56 60 28 60T0 36Z'],
    Z:[56,'M7 0H56V7L12 52H56L49 60H0V53L44 8H0Z']
  };
  function renderDeckHeading(label){
    let x=0,paths='';
    const letters=label.toUpperCase();
    for(const char of letters){
      if(char===' '){x+=24;continue;}
      const glyph=DECK_TITLE_GLYPHS[char==='Ó'?'O':char];
      if(!glyph)return escapeHtml(label);
      const [width,path]=glyph;
      paths+=`<path transform="translate(${x},0)" d="${path}${char==='Ó'?'M26-5 38-16H49L34-5Z':''}"/>`;
      x+=width+11;
    }
    return `<span class="deck-heading-text">${escapeHtml(label)}</span><svg class="deck-heading-art" aria-hidden="true" focusable="false" viewBox="-2 ${letters.includes('Ó')?-17:-3} ${x-7} ${letters.includes('Ó')?79:65}">${paths}</svg>`;
  }
  function openDeckManager(deck){
    const acc=currentAccount();
    const cfg=(isAuthenticatedAccount()&&deck.ready&&!deck.localOnly&&!acc?.decks?.[deck.id]&&!activeNamedDeck(deck))?initialOwnedDraft(deck,acc):getSavedDeckConfig(deck);
    state.deckId=deck.id;state.deckDraft=clone(cfg);state.deckEditing=false;state.deckInspect=cfg.resonants[0]??deck.resonants[0]??null;state.deckNotice='';state.deckView=deck.ready&&accountOwnsPlayableDeck(deck)?'deck':'collection';state.deckSideView='collection';state.deckSearch='';state.deckNaming=false;state.deckNameDraft='';state.screen='deck-detail';render();
  }
  function renderDeckLibrary(deck,editable){
    const {active,items}=deckCollection(deck);
    return `<div class="deck-library">
      <label for="deck-profile">Mazo guardado</label>
      <select id="deck-profile" ${state.deckEditing||state.deckNaming?'disabled':''}>
        <option value="" ${!active?'selected':''}>Deck principal</option>
        ${items.map(item=>`<option value="${escapeHtml(item.id)}" ${item.id===active?'selected':''}>${escapeHtml(item.name)}</option>`).join('')}
      </select>
      <button class="btn" type="button" data-action="name-deck-copy" ${!editable||state.deckNaming?'disabled':''}>Guardar como…</button>
      ${state.deckNaming?`<form id="deck-name-form">
        <label for="deck-profile-name">Nombre del mazo</label>
        <input id="deck-profile-name" name="deckName" value="${escapeHtml(state.deckNameDraft)}" required maxlength="60" autocomplete="off">
        <button class="btn primary" type="submit">Guardar copia</button>
        <button class="btn" type="button" data-action="cancel-deck-name">Cancelar</button>
      </form>`:''}
    </div>`;
  }
  function saveDeckDraft(copyName){
    const deck=selectedDeck();
    const draft=clone(state.deckDraft);
    const config=normalizeDeckConfig(deck,{...draft,temporalBannerAdded:true,aethyrAdded:true});
    const errors=deckErrors(deck,config,deckRuleOptions(deck));
    if(errors.length){state.deckNotice=errors.join(' ');render();return;}

    const owner=currentAccount()?.id;
    let named=activeNamedDeck(deck);
    try{
      if(copyName!==undefined){
        const name=copyName.trim();
        const comparison=name.toLocaleLowerCase();
        if(!name||name.length>60){
          state.deckNotice='Introduce un nombre de hasta 60 caracteres.';render();return;
        }
        if(comparison==='deck principal'||deckCollection(deck).items.some(item=>item.name.toLocaleLowerCase()===comparison)){
          state.deckNotice='Ya existe un deck de esta raza con ese nombre.';render();return;
        }
        const id=globalThis.crypto?.randomUUID?.()||('deck-'+Date.now()+'-'+Math.random().toString(36).slice(2));
        named={id,name};
      }
      if(named){
        const library=readDeckLibrary(owner);
        const collection=library[deck.id] ||= {active:'',items:[]};
        const entry={...named,config,updatedAt:Date.now()};
        const index=collection.items.findIndex(item=>item.id===entry.id);
        if(index===-1)collection.items.push(entry);
        else collection.items[index]=entry;
        collection.active=entry.id;
        writeDeckLibrary(library,owner);
      }else{
        let stored;
        try{stored=JSON.parse(localStorage.getItem(deckStorageKey)||'{}');}catch{stored={};}
        if(!stored||typeof stored!=='object'||Array.isArray(stored))stored={};
        stored[deck.id]=config;
        localStorage.setItem(deckStorageKey,JSON.stringify(stored));
      }
    }catch{
      state.deckNotice='No se pudo guardar el deck en este dispositivo.';render();return;
    }
    state.deckDraft=config;state.deckEditing=false;state.deckNaming=false;
    state.deckNameDraft='';state.deckView='deck';
    const remote=isAuthenticatedAccount()&&!deck.localOnly&&(!named||Boolean(currentAccount()?.deckProfiles));
    state.deckNotice=remote?'Guardando deck en tu cuenta…':'Deck guardado en este dispositivo.';
    render();
    if(!remote)return;

    const payload=named?{...config,profile:{id:named.id,name:named.name}}:config;
    const notify=message=>{
      if(currentAccount()?.id===owner&&state.screen==='deck-detail'&&state.deckId===deck.id
        &&!state.deckEditing&&!state.deckNaming&&activeNamedDeck(deck)?.id===named?.id){
        state.deckNotice=message;render();
      }
    };
    accountClient.saveDeck(deck.id,payload).then(account=>{
      if(account?.id!==owner)return;
      syncAccountDecksToStorage(account);
      const synced=!named||account.deckProfiles?.[deck.id]?.some(entry=>entry.id===named.id);
      notify(synced?'Deck guardado en tu cuenta.':'Deck guardado en este dispositivo. El servidor necesita una actualización para sincronizar mazos con nombre.');
    }).catch(err=>notify('Deck guardado en este dispositivo. '+(err?.message||'No se pudo sincronizar con la cuenta.')));
  }
  function renderDeckDetail(){
    const id=state.deckInspect,c=cardTemplate(id)||resTemplate(id)||bannerTemplate(id);
    if(!c)return '<h3>Detalle de la carta</h3><p class="small-note">Selecciona una carta del deck para verla ampliada.</p>';
    return `<h3>${escapeHtml(c.name)}</h3><img src="${cardImage(id)}" alt="${escapeHtml(c.name)}">${c.role?`<p class="small-note">${escapeHtml(c.faction||'Humano')} · ${escapeHtml(c.role)}</p>`:''}<p class="small-note">${c.kind==='artifact'?c.cost+' Ether · '+c.atk+' ATK · '+c.def+' DEF':c.kind==='protocol'?c.cost+' Ether · '+c.speed:c.maxInt?c.atk+' ATK · '+c.def+' DEF · '+c.maxInt+' INT':'Estandarte'}</p>${c.unique?'<p class="small-note">Única · Máximo 1 copia</p>':''}${c.text?`<p class="mat-effect">${escapeHtml(c.text)}</p>`:''}`;
  }
  function filterSidebarCollection(input){
    const sidebar=input.closest('.deck-sidebar-editing');
    const normalize=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
    const query=normalize(input.value);
    let matches=0;
    for(const section of sidebar.querySelectorAll('.deck-sidebar-collection .deck-catalog')){
      let visible=0;
      for(const card of section.querySelectorAll('[data-catalog-id]')){
        const id=card.dataset.catalogId;
        const template=cardTemplate(id)||resTemplate(id)||bannerTemplate(id);
        card.hidden=!normalize(template.name).includes(query);
        if(!card.hidden)visible++;
      }
      section.hidden=Boolean(query)&&visible===0;
      matches+=visible;
    }
    sidebar.querySelector('.deck-search-empty').hidden=matches>0;
  }
  const deckIcons={
    back:'M20 12H4m7-7-7 7 7 7',
    folder:'M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
    change:'M3 7h17m-5-5 5 5-5 5M21 17H4m5-5-5 5 5 5',
    save:'M4 3h14l3 3v15H3V3Zm3 0v6h10V3M7 21v-8h10v8',
    play:'M6 3v18l15-9Z',
    cards:'M5 5H3v16h13v-2M7 3h14v16H7Z',
    layers:'m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
    flag:'M4 22V3c5-5 10 5 16 0v10c-6 5-11-5-16 0',
    person:'M17 7a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM2 22v-2a8 8 0 0 1 8-5h4a8 8 0 0 1 8 5v2',
    artifact:'m12 2 9 10-9 10-9-10Z',
    cancel:'M18 6 6 18M6 6l12 12'
  };
  function deckIcon(name){
    return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${deckIcons[name]}"/></svg>`;
  }
  function renderDeckManager(){
    const deck=selectedDeck(),config=state.deckDraft,total=Object.values(config.counts).reduce((a,b)=>a+b,0),ruleOpts=deckRuleOptions(deck),ownDeck=accountOwnsPlayableDeck(deck),canBuild=accountCanBuildDeck(deck),editableDeck=deck.localOnly?canBuild:ownDeck||canBuild,errors=[...deckErrors(deck,config,ruleOpts),...(deck.ready&&!ownDeck&&!state.deckEditing?['Aún no has guardado un deck jugable de esta facción en tu cuenta.']:[])],collection=state.deckView==='collection';
    const previousSections=$app.querySelector('.deck-manager-sections');
    const scrollTop=previousSections?.dataset.deckView===state.deckView?previousSections.scrollTop:0;
    const section=(title,kind,allIds,collectionView=collection,sidebar=false)=>{
      if(!deck.ready&&!allIds.length)return '';
      const ids=collectionView?allIds:allIds.filter(id=>deckQuantity(config,kind,id)>0);
      const cards=ids.map(id=>{
        const c=cardTemplate(id)||resTemplate(id)||bannerTemplate(id),n=deckQuantity(config,kind,id),owned=accountOwnedCount(kind,id),limit=Math.min(deckCardLimit(kind,id),owned);
        const full=n>=limit||(kind==='resonants'&&config.resonants.length>=5)||
          (kind==='banner'&&config.banners.length>=MAX_DECK_BANNERS);
        const action=(change,label,disabled=false)=>'<button class="btn" data-action="deck-quantity" data-id="'+id+'" data-kind="'+kind+'" data-change="'+change+'" '+(disabled?'disabled':'')+' aria-label="'+escapeHtml(label+' '+c.name)+'">'+label+'</button>';
        let controls='';
        if(collectionView){
          if(deck.ready){
            const ownedTag=isAuthenticatedAccount()?` <small class="deck-owned-tag">(${owned===Infinity?'—':owned} en col.)</small>`:'';
            controls='<div class="collection-card-controls">'+(kind==='resonants'||kind==='banner'?'<span class="collection-inclusion">'+(n?'En el deck':owned>0?'Disponible':'Bloqueada')+ownedTag+'</span>':'<span class="deck-copy-count" aria-label="'+n+' copias en el deck">'+n+ownedTag+'</span>')+(state.deckEditing&&editableDeck?action(1,owned<=0?'Sin copias':n>=limit?'Máximo':'Añadir',full):'')+'</div>';
          }
        }else if(kind==='resonants'||kind==='banner'){
          if(state.deckEditing)controls='<div class="deck-single-control">'+action(-1,'Retirar')+'</div>';
        }else{
          controls=state.deckEditing
            ?'<div class="deck-quantity">'+action(-1,'−',n===0)+'<span class="deck-copy-count" aria-label="'+n+' copias">'+n+'</span>'+action(1,'+',n>=limit)+'</div>'
            :'<div class="deck-quantity is-readonly"><span class="deck-copy-count" aria-label="'+n+' copias">'+n+'</span></div>';
        }
        return '<article class="deck-catalog-card '+(state.deckInspect===id?'deck-card-selected':'')+(isAuthenticatedAccount()&&owned<=0?' is-unowned':'')+'" data-catalog-id="'+id+'"><button class="deck-catalog-preview" data-action="'+(sidebar?'preview-card':'inspect-deck-card')+'" data-card-id="'+id+'" type="button"><img src="'+cardImage(id)+'" alt="'+escapeHtml(c.name)+'" loading="eager"></button>'+controls+'</article>';
      }).join('');
      const icon={banner:"flag",resonants:"person",protocols:"layers",artifacts:"artifact"}[kind];
      return '<section class="deck-catalog" data-deck-category="'+kind+'" style="--deck-columns:'+Math.max(1,ids.length)+'"><h3>'+(sidebar?"":'<span class="deck-category-icon">'+deckIcon(icon)+'</span>')+title+'</h3>'+(ids.length?'<div class="deck-manager-grid">'+cards+'</div>':'<p class="small-note">'+(kind==='banner'?'Sin Estandarte incluido.':'Sin cartas incluidas.')+'</p>')+'</section>';
    };
    const sideCollection=state.deckEditing&&state.deckSideView!=='detail';
    const search=sideCollection?`<label class="deck-sidebar-search" for="deck-collection-search">Buscar por nombre
      <input id="deck-collection-search" type="search" placeholder="Ej. Arcana" value="${escapeHtml(state.deckSearch||'')}">
    </label>`:'';
    const sidebar=state.deckEditing?'<div class="deck-sidebar-header"><h3>Edición del deck</h3><div class="deck-sidebar-tabs" role="group" aria-label="Contenido de la barra lateral"><button class="btn '+(sideCollection?'primary':'')+'" data-action="deck-side-view" data-view="collection" aria-pressed="'+sideCollection+'">Colección</button><button class="btn '+(!sideCollection?'primary':'')+'" data-action="deck-side-view" data-view="detail" aria-pressed="'+!sideCollection+'">Detalle</button></div>'+search+'</div><div class="deck-sidebar-content">'+(sideCollection?'<div class="deck-sidebar-collection"><p class="small-note">Todas las cartas de '+escapeHtml(deck.name)+'. Añade cartas al deck o pulsa su imagen para ampliarla.</p>'+section('Estandartes','banner',deck.banners,true,true)+section('Resonantes','resonants',deck.resonants,true,true)+section('Protocolos','protocols',deck.protocols,true,true)+section('Artefactos','artifacts',deck.artifacts,true,true)+'<p class="small-note deck-search-empty" role="status" hidden>No hay cartas que coincidan con la búsqueda.</p></div>':renderDeckDetail())+'</div>':renderDeckDetail();
    $app.innerHTML=`
      <div class="deck-manager-shell">
        <section class="setup-panel deck-manager-main">
          <header class="deck-manager-header">
            <div class="deck-manager-toolbar">
              <button class="btn deck-back" data-action="back-deck-list" title="Volver a la lista de decks" aria-label="Volver a la lista de decks">${deckIcon('back')}</button>
              <div class="deck-identity">
                <p class="eyebrow">${renderDeckHeading(collection?'COLECCIÓN DE LA RAZA':'TU DECK')}</p>
                <div class="deck-title">
                  <h2>${renderDeckHeading(deck.name)}</h2>
                </div>
                ${deck.ready?`<p class="deck-totals">${deckIcon('layers')}<span>Memoria de Datos: ${total}/50</span><span class="deck-total-divider" aria-hidden="true">|</span><span>Resonantes: ${config.resonants.length}/${ruleOpts.minResonants===3?'3–5':'5'}</span></p>`:''}
              </div>
              ${deck.ready?`<div class="deck-manager-actions">
                <div class="deck-view-tabs" ${state.deckEditing?'hidden':''} role="group" aria-label="Vista de cartas">
                  <button class="btn deck-icon-btn ${!collection?'primary':''}" data-action="deck-view" data-view="deck" aria-pressed="${!collection}" title="Tu deck" aria-label="Tu deck">${deckIcon('cards')}</button>
                  <button class="btn deck-icon-btn ${collection?'primary':''}" data-action="deck-view" data-view="collection" aria-pressed="${collection}" title="Colección" aria-label="Colección">${deckIcon('layers')}</button>
                </div>
                <button class="btn deck-icon-btn" data-action="edit-deck" ${state.deckEditing||state.deckNaming||!editableDeck?'disabled':''} title="Realizar cambios" aria-label="Realizar cambios">${deckIcon('change')}</button>
                <button class="btn deck-icon-btn" data-action="save-deck" ${!state.deckEditing||state.deckNaming?'disabled':''} title="Guardar cambios" aria-label="Guardar cambios">${deckIcon('save')}</button>
                ${state.deckEditing?`<button class="btn deck-icon-btn" data-action="cancel-deck-edit" title="Descartar cambios" aria-label="Descartar cambios">${deckIcon('cancel')}</button>`:''}
                <button class="btn primary deck-play" data-action="play-deck" ${state.deckEditing||state.deckNaming||errors.length||!deck.ready?'disabled':''} title="Jugar">${deckIcon('play')}Jugar</button>
              </div>`:''}
            </div>
            ${deck.ready?renderDeckLibrary(deck,editableDeck):''}
            <p role="status" class="deck-manager-status">${escapeHtml(state.deckNotice||(!deck.ready?'Deck en construcción. Selecciona una carta para ampliarla.':!editableDeck?'Aún no posees un deck ni suficientes cartas de esta facción. Compra sobres o cartas en la Tienda.':!ownDeck&&!state.deckEditing?'Ya tienes cartas suficientes para armar un deck. Pulsa Editar y Guardar cambios para activarlo.':state.deckEditing?'Retira cartas del deck y añade sus reemplazos desde la colección de la derecha. Guarda los cambios antes de jugar.':collection?'Todas las cartas de esta raza. Selecciona una para verla ampliada.':'Deck listo para jugar.'))}</p>
            ${state.deckEditing&&errors.length?`<p class="small-note deck-validation">${errors.map(escapeHtml).join('<br>')}</p>`:''}
          </header>
          <div class="deck-manager-sections" data-deck-view="${state.deckView}" tabindex="0" role="region" aria-label="${collection?'Cartas de la colección':'Cartas de tu deck'}">
            ${section('Estandartes','banner',deck.banners)}
            ${section('Resonantes','resonants',deck.resonants)}
            ${section('Protocolos','protocols',deck.protocols)}
            ${section('Artefactos','artifacts',deck.artifacts)}
          </div>
        </section>
        <aside class="deck-manager-detail ${state.deckEditing?'deck-sidebar-editing':''}">${sidebar}</aside>
      </div>`;
    $app.querySelector('.deck-manager-sections').scrollTop=scrollTop;
    const input=$app.querySelector('#deck-collection-search');
    if(input)filterSidebarCollection(input);
  }
  const selectedDeck = () => DECKS.find(deck=>deck.id===state.deckId);
  const rivalDecks = DECKS.filter(deck=>deck.ready&&deck.aiTeam?.length===3);
  const newSetupState = () => ({screen:'decks',deckId:null,aiDeckId:rivalDecks[0]?.id,aiDifficulty:'normal',matchFormat:'bo1',viewerIndex:0,selected:[],logs:[],busy:false,response:null,matchReward:null});
  const $app = document.getElementById('app');
  const $modal = document.getElementById('modal');
  const $modalTitle = document.getElementById('modal-title');
  const $modalSource = document.getElementById('modal-source-card');
  const $modalOptions = document.getElementById('modal-options');
  const $modalGalleryActions = document.getElementById('modal-gallery-actions');
  const $modalSourceActions = document.getElementById('modal-source-actions');
  const swipeCardGalleries=()=>location.hostname==='appassets.androidplatform.net'||matchMedia('(pointer: coarse)').matches;
  const $cardPreview = document.getElementById('card-preview');
  const $cardPreviewImage = document.getElementById('card-preview-image');
  let state = newSetupState();
  let modalCallback = null;
  let responseResolver = null;
  let idSequence = 0;
  let resonantSelection = null;
  let responsePassQueued=false;
  const viewerIndex = () => (state?.viewerIndex === 1 ? 1 : 0);
  const opponentIndex = () => 1 - viewerIndex();
  const localPlayer = () => state?.players?.[viewerIndex()];
  const remotePlayer = () => state?.players?.[opponentIndex()];
  const toVisualSide = actualSide => (NetProtocol ? NetProtocol.toVisualSide(actualSide, viewerIndex()) : (viewerIndex() === 1 ? 1 - actualSide : actualSide));
  const hasPvpResponsePriority = () => state.response?.prioritySeat === viewerIndex();
  function responseOptions(){
    const p=localPlayer(),response=state.response;
    const result={hand:[],discard:[],abilities:[]};
    if(!p||!response||response.cancelled||state.screen!=='game')return result;
    if(isPvpMatch()&&!hasPvpResponsePriority())return result;
    result.hand=p.hand.filter(c=>legalCard(p,c)&&availableEther(p)>=effectiveCost(p,cardTemplate(c.cardId)));
    // El catálogo actual no contiene cartas activables desde el Descarte.
    if(response.type==='attack'&&response.defender.owner===p){
      const r=response.defender.resonant;if(r.dead)return result;
      const darek=alive(p).find(ally=>ally.template.id==='darek'&&!ally.abilityUsed);
      if(darek&&availableEther(p)>=ethari.costAction(p,darek,1))result.abilities.push({kind:'darek',cardId:'darek',detail:'Protege al defensor'});
      if(r.artifacts.some(a=>a.cardId==='escudo-cinetico'&&!a.used)&&availableEther(p)>=ethari.costAction(p,r,1))result.abilities.push({kind:'escudo-cinetico',cardId:'escudo-cinetico',detail:'+1 DEF'});
      if(!isPvpMatch()&&r.artifacts.some(a=>a.cardId==='propulsor'&&!a.used)&&p.hand.length&&availableEther(p)>=ethari.tax(r))result.abilities.push({kind:'propulsor',cardId:'propulsor',detail:'Cancela el ataque'});
    }
    if(isPvpMatch())return result;
    for(const r of alive(p))if(r.template.faction==='Ethari'&&canUseResonantAbility(p,r)){
      const detail=r.template.id==='aethyr'?`Provocación · ${ethari.costAction(p,r,1)} Ether`:'';
      result.abilities.push({kind:`ethari:${r.template.id}`,cardId:r.template.id,detail});
    }
    for(const r of alive(p))if(r.template.id==='vekar'&&canUseVekarAbility(p,r)){
      result.abilities.push({kind:'vekar',cardId:'vekar',detail:`+2 ATK este combate · ${ethari.costAction(p,r,1)} Ether`});
    }
    for(const r of alive(p))for(const a of r.artifacts)if(ethari.canArtifact(p,r,a))result.abilities.push({kind:'matriz:'+a.uid,cardId:a.cardId,detail:'+1 DEF a tus demás Ethari'});
    return result;
  }
  function hasResponseOptions(){const options=responseOptions();return options.hand.length+options.discard.length+options.abilities.length>0;}
  // Una animación pausada u omitida no debe mantener bloqueado el duelo.
  function waitForVisual(effect, limit){
    let timeout;
    const deadline=new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),limit);});
    return Promise.race([Promise.resolve(effect).then(()=>true,()=>false),deadline])
      .finally(()=>clearTimeout(timeout));
  }
  async function runResponseChoice(action){
    const match=state,pending=match.response;
    if(!pending||match.responseChoicePending)return;
    match.responseChoicePending=true;
    const panel=$app.querySelector('.mat-response-float');
    if(panel)panel.hidden=true;
    try{
      // Deja un fotograma sin el aviso antes de abrir un selector o iniciar la animación.
      if(panel)await waitForVisual(new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))),200);
      if(state!==match||match.response!==pending)return;
      match.responseChoicePending=false;
      await action();
    }finally{
      match.responseChoicePending=false;
      if(state===match&&match.response===pending&&!match.effectSequence&&!match.cardSequence&&$modal.hidden&&!resonantSelection)render();
    }
  }
  function saveMatchProgress(){
    if(matchTransport?.mode==='pvp')return;
    persistence.save(state,{idSequence,modalOpen:!$modal.hidden,resonantSelectionActive:Boolean(resonantSelection)});
  }
  async function completeResponse(){
    if(resonantSelection||!$modal.hidden||state.effectSequence||state.cardSequence)return;
    if(chain.completeInteractiveResponse()||ethari.completeProtocolResponse())return;
    const match=state,pending=match.response;if(!pending)return;
    const resolver=responseResolver;
    if(pending.type==='attack'){
      match.effectSequence=1;
      try{
        if(pending.links?.length){
          await presentChain([...pending.links].reverse().concat({
            type:'attack',cardId:pending.attacker.resonant.template.id,cancelled:pending.cancelled
          }));
          if(state!==match||match.response!==pending||match.screen!=='game')return;
        }
        await resolveCombat(pending.attacker.resonant,pending.defender.resonant);
      }
      finally{match.effectSequence=0;if(state===match)render();}
      if(state!==match)return;
      if(state.battleCancelledTurn===state.turnNumber&&state.phase==='batalla'&&!state.players[state.activeIndex]?.isAI){
        state.phase='recuperacion';addLog('Fase Recuperación.');render();
      }
    }
    else {state.response=null;render();}
    responseResolver=null;
    if(resolver){resolver();return;}
    if(state.screen==='game'&&state.players[state.activeIndex]?.isAI){
      if(pending.type==='final')endTurn(state.players[state.activeIndex]);
      else if(pending.type==='attack')runAITurn();
    }
  }
  function scheduleResponsePass(){
    if(isPvpMatch())return;
    if(state.responseChoicePending||state.effectSequence||state.cardSequence||!state.response||state.response.preparing||state.response.resolving||hasResponseOptions()||resonantSelection||!$modal.hidden||responsePassQueued)return;
    const pending=state.response;responsePassQueued=true;
    Promise.resolve().then(()=>{responsePassQueued=false;if(!state.responseChoicePending&&!state.effectSequence&&!state.cardSequence&&state.response===pending&&!hasResponseOptions()&&!resonantSelection&&$modal.hidden){addLog('Sin respuestas disponibles: la partida continúa.');completeResponse();}});
  }
  const FIELD_CARD_SIZE={width:10.8,height:17.28};
  const artifactStackOffset=(side,count,index)=>count>1&&index===0?(side?20:-20):0;
  const STORAGE_X=[3.4,94.9-FIELD_CARD_SIZE.width];
  const fieldColumnCenter=column=>STORAGE_X[0]+FIELD_CARD_SIZE.width/2+(STORAGE_X[1]-STORAGE_X[0])*column/6;
  const RESONANT_CENTERS=[2,3,4].map(fieldColumnCenter);
  const BANNER_CENTERS=[1,5].map(fieldColumnCenter);
  const VISIBLE_PILES={discard:'Descarte',removed:'Remoción'};
  const FIELD_ROWS=[
    {resonant:{top:58.2,...FIELD_CARD_SIZE},artifact:{top:76.2,...FIELD_CARD_SIZE}},
    {resonant:{top:22.8,...FIELD_CARD_SIZE},artifact:{top:4.8,...FIELD_CARD_SIZE}},
  ];
  const STORAGE_ROWS=FIELD_ROWS.map(({resonant,artifact})=>({discard:resonant.top,removed:artifact.top}));
  const RESOURCE_X=[STORAGE_X[1],STORAGE_X[0]];
  const RESOURCE_ROWS=[
    {key:'deck',label:'Memoria de Datos',row:'resonant'},
    {key:'reserve',label:'Reserva de Ether',row:'artifact'},
  ];
  const CHANNEL_OVERLAY={left:-14,top:-8,size:100};
  const CHANNEL_HOLD_MS=400;
  let combatFX = [], combatFXTimer = null, integrityFrame = null, openingSequence = null;
  function cancelOpeningSequence(){
    const seq = openingSequence;
    if(!seq) return;
    seq.cancelled = true;
    for(const id of seq.timers) clearTimeout(id);
    seq.timers.length = 0;
    for(const anim of seq.animations){ try{ anim.cancel(); }catch{} }
    seq.animations.length = 0;
    for(const node of seq.nodes) node.remove();
    seq.nodes.length = 0;
    for(const hidden of document.querySelectorAll('.is-opening-hidden')) hidden.classList.remove('is-opening-hidden');
    for(const pulsed of document.querySelectorAll('.mat-opening-deck-pulse')) pulsed.classList.remove('mat-opening-deck-pulse');
    openingSequence = null;
    seq.resolve?.();
  }
  function finishOpeningVisuals(){
    for(const hidden of document.querySelectorAll('.is-opening-hidden')) hidden.classList.remove('is-opening-hidden');
    for(const pulsed of document.querySelectorAll('.mat-opening-deck-pulse')) pulsed.classList.remove('mat-opening-deck-pulse');
  }
  function launchOpeningFlight(seq, drawnCard){
    const deckEl = document.querySelector(`[data-deck-zone="${seq.side}:deck"]`);
    const deckSlot = deckEl?.closest('.mat-slot') || deckEl;
    const destEl = document.querySelector(`[data-motion-key="${seq.side}:${seq.uid}"]`);
    const stageRect = document.querySelector('.mat-stage')?.getBoundingClientRect();
    const deckSlotRect = deckSlot?.getBoundingClientRect();
    const destRect = destEl?.getBoundingClientRect();
    if(!deckSlotRect?.width || !deckSlotRect?.height || !destRect?.width || !destRect?.height || !Element.prototype.animate){
      cancelOpeningSequence();
      return;
    }
    globalThis.AethelgateAudio?.play('move');
    const deckGlow = document.createElement('div');
    deckGlow.className = `opening-deck-glow${seq.side === 1 ? ' is-opponent' : ''}`;
    deckGlow.setAttribute('aria-hidden', 'true');
    Object.assign(deckGlow.style, {
      left: `${deckSlotRect.left}px`,
      top: `${deckSlotRect.top}px`,
      width: `${deckSlotRect.width}px`,
      height: `${deckSlotRect.height}px`
    });
    document.body.appendChild(deckGlow);
    seq.nodes.push(deckGlow);
    const glowAnim = deckGlow.animate([
      { opacity: 0, offset: 0 },
      { opacity: 1, offset: 0.35 },
      { opacity: 0, offset: 1 }
    ], { duration: 760, easing: 'ease-out', fill: 'forwards' });
    seq.animations.push(glowAnim);

    const startX = deckSlotRect.left + (deckSlotRect.width - destRect.width) / 2;
    const startY = deckSlotRect.top + (deckSlotRect.height - destRect.height) / 2;
    const endX = destRect.left;
    const endY = destRect.top;
    const actor = document.createElement('div');
    actor.className = `opening-draw-actor${seq.side === 1 ? ' is-opponent' : ''}`;
    actor.setAttribute('aria-hidden', 'true');
    Object.assign(actor.style, {
      left: `${startX}px`,
      top: `${startY}px`,
      width: `${destRect.width}px`,
      height: `${destRect.height}px`
    });
    const flip = document.createElement('div');
    flip.className = 'opening-draw-flip';
    const back = document.createElement('div');
    back.className = 'opening-draw-face opening-draw-face--back';
    flip.appendChild(back);
    if(seq.side === 0 && drawnCard){
      const front = document.createElement('div');
      front.className = 'opening-draw-face opening-draw-face--front';
      const img = document.createElement('img');
      img.src = cardImage(drawnCard.cardId);
      img.alt = '';
      front.appendChild(img);
      flip.appendChild(front);
    }
    actor.appendChild(flip);
    document.body.appendChild(actor);
    seq.nodes.push(actor);

    const easeInOutCubic = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    const clamp01 = x => Math.max(0, Math.min(1, x));
    const arcHeight = Math.min(150, (stageRect?.height || 768) * 0.22);
    const ctrlX = (startX + endX) * 0.5 + (seq.side === 0 ? 30 : -30);
    const ctrlY = seq.side === 0
      ? Math.min(startY, endY) - arcHeight
      : Math.max(startY, endY) + arcHeight * 0.85;
    const facing = seq.side === 1 ? 180 : 0;
    const frames = Array.from({length: 45}, (_, idx) => {
      const k = easeInOutCubic(idx / 44);
      const inv = 1 - k;
      const x = inv * inv * startX + 2 * inv * k * ctrlX + k * k * endX;
      const y = inv * inv * startY + 2 * inv * k * ctrlY + k * k * endY;
      const scale = 0.82 + 0.52 * Math.sin(k * Math.PI) + 0.18 * k;
      const rotZ = facing + (seq.side === 0 ? -14 : 14) * Math.sin(k * Math.PI);
      return {
        offset: idx / 44,
        transform: `translate(${(x - startX).toFixed(1)}px, ${(y - startY).toFixed(1)}px) scale(${scale.toFixed(3)}) rotate(${rotZ.toFixed(1)}deg)`
      };
    });
    const duration = 1500;
    const moveAnim = actor.animate(frames, { duration, easing: 'linear', fill: 'forwards' });
    seq.animations.push(moveAnim);
    if(seq.side === 0 && drawnCard){
      const flipFrames = Array.from({length: 45}, (_, idx) => {
        const k = easeInOutCubic(idx / 44);
        const rotY = 180 * (1 - clamp01((k - 0.15) / 0.55));
        return { offset: idx / 44, transform: `rotateY(${rotY.toFixed(1)}deg)` };
      });
      const flipAnim = flip.animate(flipFrames, { duration, easing: 'linear', fill: 'forwards' });
      seq.animations.push(flipAnim);
    }else{
      flip.style.transform = 'rotateY(180deg)';
    }
    moveAnim.finished.then(() => {
      if(seq.cancelled) return;
      actor.remove();
      deckGlow.remove();
      seq.phase = 'done';
      seq.deckPulseSide = null;
      finishOpeningVisuals();
      const ring = document.createElement('div');
      ring.className = `opening-draw-ring${seq.side === 1 ? ' is-opponent' : ''}`;
      ring.setAttribute('aria-hidden', 'true');
      Object.assign(ring.style, {
        left: `${destRect.left + destRect.width / 2}px`,
        top: `${destRect.top + destRect.height / 2}px`
      });
      document.body.appendChild(ring);
      seq.nodes.push(ring);
      seq.timers.push(setTimeout(() => {
        ring.remove();
        if(openingSequence === seq) openingSequence = null;
        seq.resolve?.();
      }, 460));
    }, () => {});
  }
  function runOpeningMatchSequence(seq, drawnCard){
    return new Promise(resolve => {
      seq.resolve = resolve;
      const stageRect = document.querySelector('.mat-stage')?.getBoundingClientRect();
      const banner = document.createElement('div');
      banner.className = `opening-match-banner${seq.side === 1 ? ' is-opponent' : ''}`;
      banner.setAttribute('role', 'status');
      banner.setAttribute('aria-live', 'polite');
      if(stageRect?.width > 0 && stageRect?.height > 0){
        Object.assign(banner.style, {
          left: `${stageRect.left}px`,
          top: `${stageRect.top}px`,
          width: `${stageRect.width}px`,
          height: `${stageRect.height}px`,
          right: 'auto',
          bottom: 'auto'
        });
      }
      banner.innerHTML = `<div class="opening-match-card">
        <span class="opening-match-line top" aria-hidden="true"></span>
        <span class="opening-match-eyebrow">TURNO 1 · ${seq.side === 0 ? 'TU TURNO' : 'TURNO RIVAL'}</span>
        <div class="opening-match-title">COMIENZA EL DUELO</div>
        <span class="opening-match-subtitle">${seq.side === 0 ? 'Robas 1 carta inicial' : 'La IA roba 1 carta inicial'}</span>
        <span class="opening-match-line bot" aria-hidden="true"></span>
      </div>`;
      document.body.appendChild(banner);
      seq.nodes.push(banner);
      if(seq.phase === 'reduced'){
        seq.timers.push(setTimeout(() => banner.classList.add('is-leaving'), 520));
        seq.timers.push(setTimeout(() => {
          if(!seq.cancelled) cancelOpeningSequence();
        }, 760));
        return;
      }
      seq.timers.push(setTimeout(() => {
        if(!seq.cancelled) banner.classList.add('is-leaving');
      }, 1660));
      seq.timers.push(setTimeout(() => {
        if(seq.cancelled) return;
        banner.remove();
        if(openingSequence !== seq || state !== seq.match || state.screen !== 'game'){
          cancelOpeningSequence();
          return;
        }
        seq.phase = 'flying';
        seq.deckPulseSide = seq.side;
        render();
        if(!seq.cancelled && openingSequence === seq && state === seq.match && state.screen === 'game'){
          launchOpeningFlight(seq, drawnCard);
        }
      }, 1920));
    });
  }
  function combatRef(resonant){return {side:state.players.findIndex(p=>p.team.includes(resonant)),id:resonant.template.id};}
  function addCombatFX(kind,data,duration,delay=0){
    const start=Date.now()+delay;
    combatFX.push({kind,...data,start,end:start+duration});
    scheduleCombatFXCleanup();
  }
  function scheduleCombatFXCleanup(){
    clearTimeout(combatFXTimer);
    if(!combatFX.length){combatFXTimer=null;return;}
    const nextEnd=Math.min(...combatFX.map(effect=>effect.end));
    combatFXTimer=setTimeout(()=>{
      const now=Date.now(),before=combatFX.length;
      combatFX=combatFX.filter(effect=>effect.end>now);
      if(combatFX.length!==before&&state.players)render();
      scheduleCombatFXCleanup();
    },Math.max(0,nextEnd-Date.now()+30));
  }
  const integrityTransitions=new WeakMap();
  function animateCombatIntegrity(){
    if(typeof requestAnimationFrame!=='function')return;
    if(integrityFrame!==null)cancelAnimationFrame(integrityFrame);
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const orbs=[];
    for(const [side,p] of state.players.entries())for(const r of p.team){
      let tr=integrityTransitions.get(r);
      if(!tr){tr={target:r.int,value:r.int,from:r.int,start:Date.now()};integrityTransitions.set(r,tr);}
      if(tr.target!==r.int){
        const fx=[...combatFX].reverse().find(f=>(f.kind==='damage'||f.kind==='heal')&&f.target.side===side&&f.target.id===r.template.id&&f.after===r.int);
        tr.from=tr.value;tr.target=r.int;tr.start=fx?fx.start:Date.now();
      }
      const selector=`.mat-integrity-orb[data-side="${side}"][data-res="${r.template.id}"]`;
      const orb=$app.querySelector(selector);
      if(orb)orbs.push({r,tr,orb,value:orb.querySelector('.mat-integrity'),fill:orb.querySelector('.integrity-ring-fill'),tip:orb.querySelector('.integrity-ring-tip')});
    }
    const tick=()=>{
      const now=Date.now();let pending=false;
      for(const {r,tr,orb,value,fill,tip} of orbs){
        const progress=reduced?1:Math.max(0,Math.min(1,(now-tr.start)/750));
        const ease=(1-Math.cos(progress*Math.PI))/2;
        tr.value=tr.from+(tr.target-tr.from)*ease;
        value.textContent=String(Math.round(tr.value));
        const fraction=Math.max(0,Math.min(1,tr.value/r.template.maxInt));
        orb.style.setProperty('--integrity-color',fraction>=.8?'#54ddff':fraction>=.4?'#ffc365':'#ff607a');
        fill.setAttribute('stroke-dashoffset',String(100-fraction*100));
        tip.setAttribute('transform','rotate('+(fraction*360)+' 40 40)');
        if(progress<1&&tr.from!==tr.target)pending=true;
      }
      integrityFrame=pending?requestAnimationFrame(tick):null;
    };tick();
  }
  function renderIntegrityOrb(r,side){
    return '<span class="mat-integrity-orb" data-side="'+side+'" data-res="'+r.template.id+'" role="img" aria-label="Integridad: '+r.int+' de '+r.template.maxInt+'"><svg viewBox="0 0 80 80" aria-hidden="true"><circle class="integrity-orb-shell" cx="40" cy="40" r="38"/><circle class="integrity-ring-track" cx="40" cy="40" r="32"/><circle class="integrity-ring-fill" cx="40" cy="40" r="32" pathLength="100" stroke-dasharray="100" stroke-dashoffset="'+(100-100*r.int/r.template.maxInt)+'"/><circle class="integrity-ring-tip" cx="40" cy="8" r="2.8" transform="rotate('+(360*r.int/r.template.maxInt)+' 40 40)"/><text class="mat-integrity" x="40" y="41" text-anchor="middle" dominant-baseline="central" data-side="'+side+'" data-res="'+r.template.id+'" aria-hidden="true">'+r.int+'</text></svg></span>';
  }

  const clone = x => JSON.parse(JSON.stringify(x));
  const shuffle = a => { for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
  const fieldIllustrationsKey='aethelgate-field-illustrations';
  let showFieldIllustrations=true;
  try{showFieldIllustrations=localStorage.getItem(fieldIllustrationsKey)!=='false';}catch{}
  const fieldIllustration=id=>showFieldIllustrations?FIELD_ILLUSTRATIONS[id]:undefined;
  const fieldImage=id=>fieldIllustration(id)||cardImage(id);
  const uid = () => `c${++idSequence}`;
  const instance = id => ({uid:uid(),cardId:id});
  const byId = (player,id) => player.team.find(r=>r.template.id===id);
  const alive = p => p.team.filter(r=>!r.dead);
  const hasChannel = p => alive(p).some(ethari.canChannel);
  const totalArtifacts = p => alive(p).reduce((n,r)=>n+r.artifacts.length,0);
  const availableEther = p => p.reserve.length;
  const playAudio = cue => globalThis.AethelgateAudio?.play(cue);
  async function presentChain(links,remote=false){
    try { await globalThis.Aethelgate.playChain?.(links,{remote}); }
    catch(error){console.warn('Animación de cadena omitida',error);}
  }
  const chain = globalThis.Aethelgate.createChain({state:()=>state,checkVictory,render,scheduleResponsePass,addLog,reportCancelledProtocol,presentChain});
  const ethari = globalThis.Aethelgate.createEthari({state:()=>state,chain,cardTemplate,resTemplate,alive,atkNow,defNow,pay,addLog,ask,chooseResonant,chooseDeckBottomOrder,render,removeFromHand,shuffleDeck,drawOrLose,payThenPlay,scheduleResponsePass,redirectAttack:(...args)=>combat.redirectAttack(...args),showResonantAbility,showArtifactAbility,showBannerAbility,activatePaidArtifact,reportCancelledProtocol,playAudio,onHeal:(r,amount)=>restoreIntegrity(r,amount)});
  const effectiveCost = (p,proto,r=null,plan={}) => proto.faction==='Ethari'&&proto.kind==='protocol'?ethari.cost(p,proto,r,plan):Math.max(proto.cost===0?0:1,proto.cost-((proto.id==='actualizacion'||proto.id==='restauracion')&&totalArtifacts(p)>=2?1:0))+(proto.kind==='protocol'?(r?ethari.tax(r):Math.min(...alive(p).filter(x=>!x.channel).map(x=>ethari.tax(x)),1)):0);
  const combat = globalThis.Aethelgate.createCombat({state:()=>state,BANNER,cardTemplate,combatRef,ethari,alive,atkNow,defNow,availableEther,addCombatFX,playAudio,render,addLog,ask,chooseResonant,findAITarget:(...args)=>ai.findAITarget(...args),aiDefense:(...args)=>ai.aiDefense(...args),showResonantAbility,showArtifactAbility,showBannerAbility,payThenPlay,animateAttack,applyDamage,offerLethalInterception:(...args)=>offerLethalInterception(...args),checkVictory,resolveBleeding,setResponseResolver:fn=>{responseResolver=fn;}});
  const ai = globalThis.Aethelgate.createAI({state:()=>state,BANNER,cardTemplate,artifactInfo,equipChoices,canEquip,alive,ownArtifactResonants,availableEther,atkNow,defNow,effectiveCost,canEnterBattle,ethari,placeEther,equip,playCard,activatePaidArtifact,payThenPlay,removeFromHand,moveToDiscard,finishProtocol,showResonantAbility,showArtifactAbility,restoreIntegrity,declareAttacker:(...args)=>combat.declareAttacker(...args),endTurn,addLog,render,setResponseResolver:fn=>{responseResolver=fn;}});
  const {
    MAX_BURN_COUNTERS, MAX_FROST_COUNTERS, burnCount, frostCount, isFrozen,
    addBurnCounter, stunResonant, addFrostCounter, clearEndTurnFrost, dispelFrost, resolveEndTurnBurns,
    declareAttacker, resolveAttackTriggers, resolveAttackTarget, redirectAttack, drkoniaSwordBonus,
    applyNyrakPrevention, resolveCombat, offerRhazakCounterattack, previewCombat
  } = combat;
  const {
    aiDefense, aiCombatScore, findAITarget, nextAIAttacker,
    runAITurn, isCurrentAITurn, aiPause, chooseAIEther,
    aiPreparationBudget, chooseAIEquipment, aiPlayPreparation
  } = ai;

  function makeDeckFromCounts(deckId='humanos',counts={}){
    const definition=DECKS.find(deck=>deck.id===deckId&&deck.ready);
    if(!definition)throw new Error('El deck todavía no está disponible.');
    return shuffle([...definition.artifacts,...definition.protocols].flatMap(id=>Array.from({length:counts[id]||0},()=>instance(id))));
  }
  function makeDeck(deckId='humanos',custom=true){
    const definition=DECKS.find(deck=>deck.id===deckId&&deck.ready);
    if(!definition)throw new Error('El deck todavía no está disponible.');
    const config=custom?getSavedDeckConfig(definition):defaultDeckConfig(definition);
    return makeDeckFromCounts(deckId,config.counts);
  }
  function makePlayer(name,ids,isAI=false,deckId='humanos',bannerId,customCounts=null){
    const definition=DECKS.find(deck=>deck.id===deckId);
    const activeBanner=bannerTemplate(bannerId===undefined?(isAI?definition.banners[0]:getSavedDeckConfig(definition).banners[0]):bannerId);
    return {name,isAI,deckId,team:ids.map(id=>({template:clone(resTemplate(id)),int:resTemplate(id).maxInt,artifacts:[],dead:false,attacked:false,defendedCount:0,atkTurn:0,atkCombat:0,defTurn:0,defCombat:0,abilityUsed:false,damageThisTurn:0,channel:null})),
      deck:customCounts?makeDeckFromCounts(deckId,customCounts):makeDeck(deckId,!isAI),hand:[],discard:[],removed:[],reserve:[],exhausted:[],banner:activeBanner?clone(activeBanner):null,placedEther:false,attacksDeclared:0,firstTurn:true};
  }
  function addLog(message,kind=''){ state.logs.unshift({message,kind}); state.logs=state.logs.slice(0,30); }
  function draw(p,n){ const drawn=[]; for(let i=0;i<n && p.deck.length;i++) drawn.push(p.deck.shift()); p.hand.push(...drawn); return drawn.length; }
  const TURN_ORDER_HANDS={
    Piedra:'<path d="M8 27 6 20v-6a2.5 2.5 0 0 1 5 0v-2a2.5 2.5 0 0 1 5 0v-1a2.5 2.5 0 0 1 5 0v1a2.5 2.5 0 0 1 5 0v5a3 3 0 0 1 2 3v4a7 7 0 0 1-7 7h-6a8 8 0 0 1-7-4Z"/><path d="M11 14v4m5-6v5m5-5v5m5 0h-9a2.5 2.5 0 0 0 0 5h4"/>',
    Papel:'<path d="M12 29 5 21a2.3 2.3 0 0 1 3.5-3l3.5 4V9a2 2 0 0 1 4 0v8-11a2 2 0 0 1 4 0v11-9a2 2 0 0 1 4 0v10-6a2 2 0 0 1 4 0v10a9 9 0 0 1-9 10h-1a8 8 0 0 1-6-3Z"/>',
    Tijeras:'<path d="M9 25 8 19a2 2 0 0 1 4-.5L8 7a2.1 2.1 0 0 1 4-1.4L17 17l5-12a2.1 2.1 0 0 1 4 1.5L21.5 19H25a3 3 0 0 1 3 3v3a7 7 0 0 1-7 7h-5a7 7 0 0 1-7-7Z"/><path d="M22 19h-6a2.5 2.5 0 0 0 0 5h4l-2 3"/>'
  };
  async function playTurnOrderRound(move){
    const order=state.turnOrder;
    if(state.screen!=='turn-order'||order.revealing||order.winner!==null||!TURN_ORDER_MOVES.includes(move))return;
    const rival=TURN_ORDER_MOVES[Math.floor(Math.random()*TURN_ORDER_MOVES.length)];
    const difference=(TURN_ORDER_MOVES.indexOf(move)-TURN_ORDER_MOVES.indexOf(rival)+3)%3;
    order.move=move;
    order.rival=null;
    order.revealing=true;
    render();
    await pause(220);
    if(state.screen!=='turn-order'||state.turnOrder!==order)return;
    order.rival=rival;
    order.revealing=false;
    order.winner=difference===0?null:difference===1?0:1;
    if(order.winner===1)order.firstPlayer=Math.random()<.5?1:0;
    render();
  }
  function startMatch(){
    const deck=selectedDeck();
    const aiDeck=rivalDecks.find(option=>option.id===state.aiDeckId);
    if(!deck?.ready||!aiDeck||state.selected.length!==3||new Set(state.selected).size!==3||state.selected.some(id=>!getSavedDeckConfig(deck).resonants.includes(id)))return;
    resonantSelection=null;
    combatFX=[];
    persistence.clear();
    const banners=getSavedDeckConfig(deck).banners;
    if(banners.length&&!banners.includes(state.selectedBanner))return;
    state.turnOrder={winner:null,firstPlayer:null,aiDeck,aiDifficulty:state.aiDifficulty};
    state.screen='turn-order';render();
  }
  function prepareStartingHands(choice){
    if(state.screen!=='turn-order')return;
    const order=state.turnOrder;
    if(order.winner===0&&(choice==='start'||choice==='cede'))order.firstPlayer=choice==='start'?0:1;
    else if(order.winner!==1||choice!=='continue')return;
    if(order.resumeSeries&&state.series){
      const res=Series.applyDrawTurnOrder(state.series,order.firstPlayer);
      if(res.ok){
        state.turnOrder=null;
        startNextSeriesGame();
      }
      return;
    }
    const deck=selectedDeck(),playerConfig=getSavedDeckConfig(deck),banners=playerConfig.banners;
    const aiConfig=defaultDeckConfig(order.aiDeck);
    state.matchFormat=state.matchFormat==='bo3'?'bo3':'bo1';
    state.series=Series.createSeries({
      format:state.matchFormat,
      sides:[
        {
          deckId:deck.id,
          team:state.selected.slice(),
          bench:playerConfig.resonants.filter(id=>!state.selected.includes(id)),
          banner:banners.length?state.selectedBanner:null,
          banners:banners.slice(),
          mainCounts:{...playerConfig.counts},
          sideCounts:{...(playerConfig.sideDeck||defaultSideDeck(deck,playerConfig.counts))}
        },
        {
          deckId:order.aiDeck.id,
          team:order.aiDeck.aiTeam.slice(),
          bench:aiConfig.resonants.filter(id=>!order.aiDeck.aiTeam.includes(id)),
          banner:aiConfig.banners[0]||order.aiDeck.banners[0]||null,
          banners:aiConfig.banners.slice(),
          mainCounts:{...aiConfig.counts},
          sideCounts:{...(aiConfig.sideDeck||defaultSideDeck(order.aiDeck,aiConfig.counts))}
        }
      ]
    });
    const s0=state.series.sides[0],s1=state.series.sides[1];
    const player=makePlayer('Tú',s0.team,false,s0.deckId,s0.banner,s0.mainCounts);
    const ai=makePlayer('IA AETHELGATE',s1.team,true,s1.deckId,s1.banner,s1.mainCounts);
    ai.difficulty=order.aiDifficulty;
    draw(player,STARTING_HAND_SIZE); draw(ai,STARTING_HAND_SIZE);
    state.players=[player,ai]; state.turn=0; state.turnNumber=0; state.activeIndex=order.firstPlayer;
    state.firstPlayer=state.activeIndex; state.phase='mulligan'; state.mulliganSelected=new Set(); state.mulliganUsed=false; state.logs=[]; state.screen='mulligan'; state.response=null;
    addLog(`Ambas Memorias de Datos se barajaron. Mano inicial: ${STARTING_HAND_SIZE} cartas.`,'important');
    const winner=order.winner===0?'Ganaste':'La IA ganó';
    const starter=state.activeIndex===0?'Tú empiezas.':'La IA empieza.';
    addLog(`${winner} en piedra, papel y tijeras. ${starter}`,'important'); render();
  }
  function startNextSeriesGame(){
    const series=state.series;
    if(!series||series.format!=='bo3'||series.winner!==null)return;
    const aiDifficulty=state.players?.[1]?.difficulty||state.aiDifficulty||'normal';
    if(series.lastLoser===1){
      const plan=series.pendingAIAdjustments||Series.chooseAISideboardAdjustments(series,aiDifficulty).adjustments;
      Series.applyLoserAdjustments(series,1,plan);
      series.pendingAIAdjustments=null;
    }else if(Series.needsTurnOrderTiebreak(series)){
      const aiDeck=rivalDecks.find(option=>option.id===series.sides[1]?.deckId)||rivalDecks[0];
      state.turnOrder={winner:null,firstPlayer:null,aiDeck,aiDifficulty,resumeSeries:true};
      state.screen='turn-order';
      render();
      return;
    }
    const s0=series.sides[0],s1=series.sides[1];
    state.selected=s0.team.slice();
    state.selectedBanner=s0.banner;
    const player=makePlayer('Tú',s0.team,false,s0.deckId,s0.banner,s0.mainCounts);
    const ai=makePlayer('IA AETHELGATE',s1.team,true,s1.deckId,s1.banner,s1.mainCounts);
    ai.difficulty=aiDifficulty;
    draw(player,STARTING_HAND_SIZE);draw(ai,STARTING_HAND_SIZE);
    state.players=[player,ai];state.turn=0;state.turnNumber=0;
    state.activeIndex=series.nextFirstPlayer??0;state.firstPlayer=state.activeIndex;
    state.phase='mulligan';state.mulliganSelected=new Set();state.mulliganUsed=false;
    state.logs=[];state.screen='mulligan';state.response=null;
    state.sideboardDraft=null;state.finishedStatsOpen=false;
    resonantSelection=null;combatFX=[];persistence.clear();
    addLog(`Serie Bo3 · Juego ${series.gameNumber} (Marcador ${series.scores[0]}–${series.scores[1]}). ${state.activeIndex===0?'Tú empiezas.':'La IA empieza.'}`,'important');
    render();
  }
  function confirmMulligan(){
    const p=localPlayer();
    if(state.mulliganSelected.size){
      const returned=p.hand.filter(c=>state.mulliganSelected.has(c.uid));
      p.hand=p.hand.filter(c=>!state.mulliganSelected.has(c.uid)); p.deck.push(...returned); shuffle(p.deck); draw(p,returned.length);
      addLog(`Cambiaste ${returned.length} carta(s) con el mulligan.`);
    } else addLog('Conservaste la mano inicial.');
    state.mulliganUsed=true; state.matchStartedAt=Date.now(); state.matchFinishedAt=null; state.finishedStatsOpen=false; state.screen='game'; state.phase='game'; beginTurn(state.activeIndex);
  }
  async function beginTurn(index){
    if(state.screen==='finished') return;
    const match=state;
    state.activeIndex=index; state.turnNumber++; state.turn=state.turnNumber;
    const p=state.players[index];
    ethari.resetTurn();
    p.reserve.push(...p.exhausted); p.exhausted=[]; p.placedEther=false; p.attacksDeclared=0;
    for(const r of p.team){r.attacked=false;r.abilityUsed=false;r.atkTurn=0;r.atkCombat=0;r.defTurn=0;r.defCombat=0;if(r.channel&&cardTemplate(r.channel.cardId)?.speed!=='Permanente')r.channel=null; for(const a of r.artifacts)a.used=false;}
    for(const player of state.players)for(const r of player.team){
      r.tookDamageLastTurn=r.damageThisTurn>0;
      r.damageThisTurn=0;
    }
    for(const player of state.players)for(const r of player.team)r.defendedCount=0;
    const drawCount=state.turnNumber===1?1:2;
    if(p.deck.length<drawCount){
      finishGame(1-index,`${p.name} no pudo completar el robo y pierde por agotamiento.`);
      return;
    }
    if(state.turnNumber>=2)addCombatFX('turn',{side:index,turn:state.turnNumber},1350);
    draw(p,drawCount);
    p.firstTurn=false; state.phase='inicio'; state.busy=true;
    const isOpeningDraw=state.turnNumber===1&&drawCount===1&&p.hand.length>0;
    const drawnCard=isOpeningDraw?p.hand.at(-1):null;
    if(isOpeningDraw){
      cancelOpeningSequence();
      const reduced=Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      openingSequence={
        match,
        side:index,
        uid:drawnCard.uid,
        expectedHandCount:p.hand.length,
        phase:reduced?'reduced':'banner',
        deckPulseSide:null,
        timers:[],
        animations:[],
        nodes:[],
        cancelled:false
      };
    }
    addLog(`Turno ${state.turnNumber}: ${p.name} roba ${drawCount===1?'1 carta':'2 cartas'}.`,'important');
    render();
    const openingDone=isOpeningDraw?runOpeningMatchSequence(openingSequence,drawnCard):Promise.resolve();
    await ethari.syncBanners();
    if(state!==match||state.screen!=='game')return;
    if(p.isAI)await openingDone;
    if(state!==match||state.screen!=='game')return;
    state.busy=false;
    if(p.isAI)runAITurn();else render();
  }

  function finishGame(winnerIndex,message){
    if(state.screen==='finished')return;
    persistence.clear();
    const finishedAt=Date.now();
    const turns=Math.max(0,state.turnNumber||state.turn||0);
    const durationMs=Math.max(0,finishedAt-(state.matchStartedAt||finishedAt));
    const deckId=state.players?.[0]?.deckId||state.deckId;
    const aiDeckId=state.players?.[1]?.deckId||state.aiDeckId;
    const difficulty=state.players?.[1]?.difficulty||state.aiDifficulty||'normal';
    const format=state.series?.format||state.matchFormat||'bo1';
    const result=winnerIndex===0?'win':winnerIndex===1?'loss':'draw';
    if(!isGuestMode()){
      progression.recordMatch({result,deckId,aiDeckId,difficulty,format,turns,durationMs,reason:message,finishedAt});
    }
    if(state.series){
      Series.recordGameResult(state.series,winnerIndex,{turns,durationMs,reason:message});
      if(state.series.format==='bo3'){
        if(state.series.winner!==null){
          if(!isGuestMode()){
            progression.recordSeries({
              result:state.series.winner===0?'win':'loss',
              deckId:state.series.sides[0]?.deckId||deckId,
              aiDeckId:state.series.sides[1]?.deckId||aiDeckId,
              difficulty,
              score:state.series.scores
            });
          }
          state.series.pendingAIAdjustments=null;
        }else if(state.series.lastLoser===1){
          const aiPlan=Series.chooseAISideboardAdjustments(state.series,difficulty);
          state.series.lastAISummary=aiPlan.summaryText;
          state.series.pendingAIAdjustments=aiPlan.adjustments;
        }else{
          state.series.lastAISummary=null;
          state.series.pendingAIAdjustments=null;
        }
      }
    }
    state.matchReward = null;
    const matchRef = state;
    if (winnerIndex === 0 && isAuthenticatedAccount() && accountClient) {
      state.matchReward = { pending: true, awarded: 0, difficulty, format };
      accountClient.claimMatchReward({
        result: 'win',
        difficulty,
        format,
        turns,
        deckId,
        aiDeckId
      }).then(res => {
        if (state !== matchRef) return;
        state.matchReward = {
          pending: false,
          awarded: Number(res.awarded) || 0,
          difficulty,
          format,
          balance: res.account?.wallet?.etherum
        };
        renderAccountBar();
        if (state.screen === 'finished' && !combatFX.some(f => f.kind === 'damage' && f.end > Date.now())) renderFinished();
      }).catch(() => {
        if (state !== matchRef) return;
        state.matchReward = null;
        if (state.screen === 'finished' && !combatFX.some(f => f.kind === 'damage' && f.end > Date.now())) renderFinished();
      });
    }
    if(winnerIndex===0)playAudio('victory');
    else if(winnerIndex===1)playAudio('loss');
    state.screen='finished'; state.winner=winnerIndex===null?'Empate':state.players[winnerIndex].name; state.finishMessage=message; state.matchFinishedAt=finishedAt; state.finishedStatsOpen=false; state.busy=false; state.response=null; addLog(message,'important'); render();
  }
  function checkVictory(){
    for(let i=0;i<state.players.length;i++) if(state.players[i].team.filter(r=>r.dead).length>=3){finishGame(1-i,`${state.players[1-i].name} derrota al tercer Resonante rival.`);return true;}
    return false;
  }
  function pay(p,cost){if(availableEther(p)<cost)return false; p.exhausted.push(...p.reserve.splice(0,cost)); return true;}
  function placeEther(p,card){if(p.placedEther||!card)return false;const i=p.hand.findIndex(c=>c.uid===card.uid);if(i<0)return false;p.reserve.push(p.hand.splice(i,1)[0]);p.placedEther=true;addLog(`${p.name} coloca una carta como Ether.`);render();return true;}
  async function endTurn(p,effectsDone=false){
    if(!effectsDone&&p===state.players[0]&&state.players[1]?.isAI){
      const ai=state.players[1],repair=ai.hand.find(c=>c.cardId==='reparacion'),target=alive(ai).filter(r=>r.damageThisTurn>0&&r.int<r.template.maxInt).sort((a,b)=>(b.template.maxInt-b.int)-(a.template.maxInt-a.int))[0],channeler=alive(ai).find(ethari.canChannel);
      if(repair&&target&&channeler&&availableEther(ai)>=ethari.costAction(ai,channeler,2)){
        const match=state;
        await payThenPlay(ai,ethari.costAction(ai,channeler,2),()=>{
          if(ethari.tax(channeler)){
            channeler.desfasePaid=true;
            addLog(`${channeler.template.name} paga el peaje de Desfase.`);
          }
          removeFromHand(ai,repair);
          channeler.channel=repair;
        },()=>{
          const amount=restoreIntegrity(target,target.artifacts.length?3:2);
          addLog(`La IA juega Reparación de Campo en tu Fase Final; ${target.template.name} restaura ${amount} INT.`,'good');
          finishProtocol(ai,repair);
        },channeler);
        if(state!==match||state.screen!=='game')return;
      }
    }
    if(!effectsDone){
      for(const player of state.players)for(const r of alive(player)){
        if(!r.artifacts.some(a=>a.cardId==='manto-de-proteccion'))continue;
        if(r.bleedCounters||r.stunnedUntil||r.freezeLockedUntil||r.burnCounters||r.frostCounters||r.silenced||r.desfase||r.provocation){
          addLog(`Manto de Protección disipa los estados de ${r.template.name}.`,'good');
        }
        r.bleedCounters=0;
        r.stunnedUntil=0;
        r.freezeLockedUntil=0;
        r.burnCounters=0;
        r.frostCounters=0;
        r.frostExpiresOn=[];
        r.silenced=false;
        r.desfase=false;
        r.desfasePaid=false;
        r.desfaseExpires=null;
        r.provocation=false;
      }
      resolveEndTurnBurns(p);
      if(state.screen!=='game')return;
      clearEndTurnFrost();
      for(const player of state.players)for(const r of alive(player)){
        if(r.stunnedUntil<=state.turnNumber)r.stunnedUntil=0;
        if(r.freezeLockedUntil<=state.turnNumber)r.freezeLockedUntil=0;
      }
    }
    for(const r of p.team){r.atkTurn=0;r.defTurn=0;}
    if(!p.isAI&&p.hand.length>7){
      ask('Límite de mano: elige una carta para descartar',p.hand.map(c=>({cardId:c.cardId,label:cardTemplate(c.cardId).name,detail:`${cardTemplate(c.cardId).kind==='artifact'?'Artefacto':'Protocolo'} · coste ${cardTemplate(c.cardId).cost}`})),i=>{
        const discarded=p.hand[i];if(!discarded)return;removeFromHand(p,discarded);p.discard.push(discarded);addLog(`${p.name} descarta ${cardTemplate(discarded.cardId).name} por el límite de mano.`);endTurn(p,true);
      });return;
    }
    while(p.hand.length>7){const c=p.hand.pop();p.discard.push(c);addLog(`${p.name} descarta ${cardTemplate(c.cardId).name} por el límite de mano.`);}
    addLog(`Finaliza el turno de ${p.name}.`); const next=1-state.activeIndex; state.players[next].firstTurn=false; beginTurn(next);
  }
  const phases=['inicio','preparacion','batalla','recuperacion','final'];
  const phaseLabels={inicio:'Inicio',preparacion:'Preparación',batalla:'Batalla',recuperacion:'Recuperación',final:'Final'};
  const phaseIcons={
    inicio:'<path fill="currentColor" stroke="none" d="M7 4.5a1 1 0 0 1 1.5-.9l12 7.5a1 1 0 0 1 0 1.8l-12 7.5a1 1 0 0 1-1.5-.9z"/>',
    preparacion:'<rect x="3.5" y="7" width="11" height="14" rx="2"/><path d="m7.5 5 .3-1.1a2 2 0 0 1 2.4-1.5l8.8 2.1a2 2 0 0 1 1.5 2.4l-2.4 9.8a2 2 0 0 1-1.5 1.5"/>',
    batalla:'<path d="m3 3 1.5 5L14 17.5m2.5-2.5L7 5 3 3m12 13.5 4.5 4.5m-6-3 4-4m-.5-5L21 3l-5 1.5L13.5 7m-3.8 5.2L6.5 15m2.5 2.5L19.5 8 21 3M9 16.5 4.5 21m2-7 4 4"/>',
    recuperacion:'<path d="M12 3a9 9 0 1 0 8.6 6.4M17 4h4v4m0-4-3.8 3.8M12 8.5v7m-3.5-3.5h7"/>',
    final:'<path d="M2 4h4l4-1.5a2 2 0 0 1 2 .3l4 3.2a1.4 1.4 0 0 1-1.7 2.2l-2.5-1.6L9 8.3a4.2 4.2 0 0 1-3.2.5L2 8M2 4v4"/><rect x="10.5" y="10.5" width="4.5" height="3.5" rx=".6"/><path d="M22 16h-4l-4-1a1.4 1.4 0 0 0-.7 2.7l2.7 1-3.4.7-3.3-1.5a1.4 1.4 0 0 0-1.3 2.4l4.5 2.1c.6.3 1.3.3 1.9.1l4.4-1.5H22z"/>'
  };
  function canEnterBattle(){return state.turnNumber>1;}
  function phaseIsAvailable(phase){
    return canEnterBattle()||(phase!=='batalla'&&phase!=='recuperacion');
  }
  function nextPhase(force=false){
    if(state.effectSequence||state.cardSequence||state.response||state.busy||state.screen!=='game'||state.activeIndex!==viewerIndex()||state.players[state.activeIndex]?.isAI)return;
    const activePlayer=state.players[state.activeIndex];
    if(!force&&state.phase==='inicio'&&!activePlayer.placedEther&&activePlayer.hand.length>0){
      ask('Aún no colocaste Ether este turno',[
        {label:'Colocar Ether primero',detail:'Permanece en Inicio para bajar una carta de tu mano como recurso.'},
        {label:'Avanzar sin colocar Ether',detail:'Pasa a Preparación conservando todas tus cartas en mano.'}
      ],i=>{if(i===1)nextPhase(true);});
      return;
    }
    const next=phases.slice(phases.indexOf(state.phase)+1).find(phase=>
      phaseIsAvailable(phase)&&(phase!=='recuperacion'||state.phase==='batalla')
    );
    if(next){state.phase=next;addLog(`Fase ${phaseLabels[next]}.`);render();}
    else endTurn(state.players[state.activeIndex]);
  }

  function canAffordProtocol(p,r,t) {
    return ethari.canChannel(r)&&availableEther(p)>=effectiveCost(p,t,r);
  }
  const proactiveDrkonicProtocols=new Set([
    'carambano-de-hielo','tormenta-de-escarcha','suelo-de-escarcha',
    'encinerar-la-tierra','producir-terremoto','sobrecarga-de-ether','rayo-termico-de-ether'
  ]);
  function legalCard(p,card){
    const t=cardTemplate(card.cardId);
    if(state.cardSequence||state.effectSequence||!t)return false;
    if(isPvpMatch()&&state.response?.type==='attack')return hasPvpResponsePriority()&&hasChannel(p)
      &&NetProtocol.canPlayPvpAttackResponse(state.response,p,t.id)
      &&(t.faction!=='Ethari'||ethari.legal(p,t,card));
    if(state.response?.type==='ability'){
      const pending=state.response;
      return t.id==='congelar-la-mente'&&pending.owner!==p&&!pending.cancelled
        &&isFrozen(pending.origin)&&alive(p).some(r=>canAffordProtocol(p,r,t));
    }
    if(state.response?.type==='protocol')return t.id==='interferencia'&&hasChannel(p)&&state.response.opponent===p&&state.response.targetedArtifactAlly&&!state.response.cancelled;
    if(state.response?.type==='counter')return t.id==='contrafase'&&hasChannel(p)&&ethari.legal(p,t,card);
    if(t.faction==='Ethari'&&t.kind==='protocol')return hasChannel(p)&&ethari.legal(p,t,card);
    if(t.kind==='artifact') return !state.response&&p===state.players[state.activeIndex]&&!p.isAI&&(state.phase==='preparacion'||state.phase==='recuperacion')&&alive(p).some(r=>equipChoices(r,t.id).length>0);
    if(t.id==='metal-escarchado')return p===state.players[state.activeIndex]&&!p.isAI
      &&['preparacion','recuperacion'].includes(state.phase)&&hasChannel(p)
      &&state.players.some(owner=>alive(owner).some(r=>r.artifacts.length));
    if(t.id==='levantamiento-de-marea')return p===state.players[state.activeIndex]&&!p.isAI&&(state.phase==='preparacion'||state.phase==='recuperacion')&&hasChannel(p)&&alive(p).some(r=>r.int<r.template.maxInt);
    if(t.speed==='Normal'||t.speed==='Permanente')return p===state.players[state.activeIndex]&&!p.isAI&&(state.phase==='preparacion'||state.phase==='recuperacion')&&hasChannel(p);
    if(t.id==='reparacion') return hasChannel(p)&&state.phase==='final'&&state.activeIndex!==state.players.indexOf(p)&&alive(p).some(r=>r.damageThisTurn>0&&r.int<r.template.maxInt);
    if(t.id==='cobertura'||t.id==='escudo-ultima')return hasChannel(p)&&Boolean(state.response&&state.response.type==='attack'&&state.response.defender.owner===p);
    if(t.id==='respuesta-instintiva')return hasChannel(p)&&Boolean(state.response?.type==='attack'&&!state.response.cancelled&&state.response.defender.owner===p&&!state.response.defender.resonant.dead&&state.response.defender.resonant.template.faction==='Drkónic');
    if(proactiveDrkonicProtocols.has(t.id)){
      if(state.phase==='inicio')return false;
      const canPlayNow=state.response
        ?state.response.type==='attack'&&!state.response.cancelled
        :p===localPlayer()&&humanTurnNow();
      const opponent=state.players[1-state.players.indexOf(p)];
      return canPlayNow&&alive(p).some(r=>canAffordProtocol(p,r,t))&&alive(opponent).length>0;
    }
    if(t.id==='barrera-de-escarcha')return hasChannel(p)&&Boolean(state.response?.type==='attack'&&!state.response.cancelled&&state.response.attacker?.owner!==p);
    return false;
  }
  function moveToDiscard(p,c){p.discard.push(c);}
  function reportCancelledProtocol(p,card){
    const protocol=cardTemplate(card.cardId);
    addLog(`${protocol.name} fue cancelado por Interferencia Direccional y va al Descarte.`,'important');
    if(p===remotePlayer()&&!Object.hasOwn(VISIBLE_PILES,state.matFocus?.type)){
      state.matFocus={type:'field',side:opponentIndex(),id:card.cardId,opponentCancelled:true};
    }
  }
  function ownArtifactResonants(p){return alive(p).filter(r=>r.artifacts.length>0);}
  function getArtifactCount(p){return totalArtifacts(p);}
  function equip(p,res,card,free=false,replaceUid=null){
    const a=cardTemplate(card.cardId);
    if(replaceUid?!replacementChoices(res,a.id).includes(replaceUid):!canEquip(res,a.id))return false;
    if(!free&&!pay(p,a.cost))return false;
    if(replaceUid){const index=res.artifacts.findIndex(x=>x.uid===replaceUid),old=res.artifacts.splice(index,1)[0];p.discard.push({uid:old.uid,cardId:old.cardId});addLog(`${artifactInfo(old).name} se destruye para equipar ${a.name}.`);}
    res.artifacts.push({uid:card.uid,cardId:a.id,used:false});
    const index=p.hand.findIndex(c=>c.uid===card.uid);if(index>=0)p.hand.splice(index,1);
    playAudio('equip');
    addLog(`${p.name} vincula ${a.name} a ${res.template.name}.`,'good');
    render(); return true;
  }
  function ask(title,options,callback,sourceId){
    modalCallback=callback; $modalTitle.textContent=title; $modalOptions.innerHTML='';
    $modalGalleryActions.replaceChildren();
    $modalSourceActions.replaceChildren();
    const gallery=options.some(opt=>opt.cardId);
    const horizontal=gallery&&swipeCardGalleries();
    const sourceImage=cardImage(sourceId);
    $modalSource.hidden=!sourceImage;
    if(sourceImage){
      $modalSource.src=sourceImage;
      $modalSource.alt=(cardTemplate(sourceId)||resTemplate(sourceId))?.name||title;
    }else $modalSource.removeAttribute('src');
    $modalOptions.classList.toggle('modal-card-gallery',gallery);
    $modalOptions.classList.toggle('card-gallery-horizontal',horizontal);
    const panel=$modalOptions.closest('.modal-card');
    panel.classList.toggle('has-card-gallery',gallery);
    panel.classList.toggle('has-horizontal-gallery',horizontal);
    panel.classList.toggle('has-source-card',Boolean(sourceImage));
    const hint=document.getElementById('card-gallery-controls');
    hint.hidden=!gallery;
    hint.firstElementChild.textContent=horizontal?'Desliza hacia los lados para ver más cartas.':'Selecciona una carta. Desplázate hacia abajo para ver más.';
    options.forEach((opt,i)=>{
      const sourceAction=gallery&&Boolean(sourceImage)&&!opt.cardId;
      const galleryAction=horizontal&&!opt.cardId;
      const b=document.createElement('button');
      b.className=`modal-option${opt.cardId?' modal-card-choice':''}${sourceAction||galleryAction?' modal-gallery-action':''}`;
      b.type='button';b.disabled=Boolean(opt.disabled);b.dataset.option=String(i);
      b.innerHTML=`${opt.cardId?`<img src="${cardImage(opt.cardId)}" alt="${escapeHtml(opt.label)}" draggable="false">`:''}<span>${escapeHtml(opt.label)}</span>${opt.detail?`<small>${escapeHtml(opt.detail)}</small>`:''}`;
      const target=sourceAction?$modalSourceActions:(galleryAction?$modalGalleryActions:$modalOptions);
      target.appendChild(b);
    });
    $modalGalleryActions.hidden=!$modalGalleryActions.childElementCount;
    $modalSourceActions.hidden=!$modalSourceActions.childElementCount;
    $modal.hidden=false;
    panel.scrollTop=0;$modalOptions.scrollLeft=0;$modalOptions.scrollTop=0;
  }
  function closeModal(){ $modal.hidden=true; modalCallback=null; }
  async function chooseDeckBottomOrder(p,cards,sourceId,title){
    if(p.isAI||cards.length<2)return cards;
    const match=state,remaining=cards.slice(),ordered=[];
    while(remaining.length>1){
      const detail=ordered.length===0
        ? 'Será la primera en salir de las cartas que estás colocando al fondo.'
        : 'Irá a continuación de las cartas que ya ordenaste.';
      const index=await new Promise(resolve=>ask(
        `${title}: elige la ${ordered.length===0?'primera':'siguiente'} carta del grupo que va al fondo`,
        remaining.map(c=>({cardId:c.cardId,label:cardTemplate(c.cardId).name,detail})),resolve,sourceId
      ));
      if(state!==match||match.screen!=='game')return null;
      ordered.push(remaining.splice(index,1)[0]);
    }
    return [...ordered,...remaining];
  }
  function openCardPreview(id){
    const image=cardImage(id);if(!image)return;
    const card=cardTemplate(id),resonant=resTemplate(id);
    $cardPreviewImage.src=image;
    $cardPreviewImage.alt=card?.name||resonant?.name||bannerTemplate(id)?.name||BANNER.name;
    $cardPreview.hidden=false;
  }
  function closeCardPreview(){ $cardPreview.hidden=true;$cardPreviewImage.removeAttribute('src'); }
  function chooseResonant(title,options,callback,cancelable=false,meta=null){
    resonantSelection={title,options,callback,cancelable,meta};state.handMenu=null;render();
  }
  function chooseUpToTwo(title,targets,callback,sourceId){
    if(!targets.length){callback([]);return;}
    chooseResonant(title,targets,first=>{
      if(!first){callback([]);return;}
      const selected=[first],remaining=targets.filter(r=>r!==first);
      if(!remaining.length){callback(selected);return;}
      ask(`${title}: segundo objetivo opcional`,[
        {label:'Terminar con 1 Resonante',detail:'No selecciones un segundo objetivo.'},
        ...remaining.map(r=>({cardId:r.template.id,label:r.template.name,detail:`ATK ${atkNow(r)} · DEF ${defNow(r)} · INT ${r.int}/${r.template.maxInt}`}))
      ],i=>{if(i>0)selected.push(remaining[i-1]);callback(selected);},sourceId);
    });
  }
  function removeFromHand(p,c){const i=p.hand.findIndex(x=>x.uid===c.uid);return i>=0?p.hand.splice(i,1)[0]:null;}
  function shuffleDeck(p){shuffle(p.deck);}
  function drawOrLose(p,n){const got=draw(p,n); if(got<n){finishGame(1-state.players.indexOf(p),`${p.name} no pudo completar un robo y pierde por agotamiento.`);return false;}return true;}
  function discardChosen(p,title,callback,sourceId){
    if(!p.hand.length){callback(null);return;}
    ask(title,p.hand.map(c=>({cardId:c.cardId,label:cardTemplate(c.cardId).name,detail:`${cardTemplate(c.cardId).kind==='artifact'?'Artefacto':'Protocolo'} · coste ${cardTemplate(c.cardId).cost}`})),i=>callback(p.hand[i]),sourceId);
  }
  // Cada recurso termina su recorrido antes de pagar el siguiente y desplegar.
  async function payThenPlay(p,cost,deploy,resolve,actor){
    if(state.cardSequence)return false;
    if(availableEther(p)<cost){addLog('No hay Ether suficiente.');render();return false;}
    const match=state;match.cardSequence=true;render();
    const waitForMovement=async()=>{
      if(globalThis.AethelgateCardMotion?.whenIdle){
        await globalThis.AethelgateCardMotion.whenIdle();
        return;
      }
      let remaining;
      while((remaining=globalThis.AethelgateCardMotion?.pendingMs?.()||0)>0)await pause(remaining+30);
    };
    try{
      await waitForMovement();
      for(let i=0;i<cost;i++){
        if(state!==match||state.screen!=='game')return false;
        pay(p,1);render();await waitForMovement();await pause(180);
      }
      if(state!==match||state.screen!=='game')return false;
      if(actor&&!resolveBleeding(actor))return false;
      const channelsBefore=p.team.map(r=>r.channel);
      await deploy();render();await waitForMovement();
      if(p.team.some((r,index)=>r.channel&&r.channel!==channelsBefore[index]))await pause(CHANNEL_HOLD_MS);
      if(state!==match||state.screen!=='game')return false;
      resolve?.();
      return true;
    }finally{if(state===match){match.cardSequence=false;render();}}
  }
  function playCard(p,card,options={}){
    const t=cardTemplate(card.cardId); if(!t||!p.hand.some(x=>x.uid===card.uid))return;
    if(t.kind==='artifact'){
      const targets=alive(p).filter(r=>equipChoices(r,t.id).length>0);
      if(!targets.length){addLog('No hay un Resonante con espacio para ese Artefacto.');render();return;}
      chooseResonant('¿A qué Resonante vincularlo o qué Artefacto reemplazar?',targets,r=>{
        if(!r)return;const choices=equipChoices(r,t.id);
        const complete=replaceUid=>payThenPlay(p,options.free?0:effectiveCost(p,t),()=>equip(p,r,card,true,replaceUid));
        if(choices.length===1){complete(choices[0]);return;}
        ask(`Vincular a ${r.template.name}`,choices.map(id=>{
          if(!id)return {label:'Usar el espacio disponible',detail:'Conserva los Artefactos que ya tiene.'};
          const old=artifactInfo(r.artifacts.find(a=>a.uid===id));
          return {cardId:old.id,label:`Reemplazar ${old.name}`,detail:'Se destruye y va al Descarte antes de equipar la nueva carta.'};
        }),complete,t.id);
      },true); return;
    }
    const channels=t.faction==='Ethari'?ethari.channels(p,t):alive(p).filter(r=>
      (proactiveDrkonicProtocols.has(t.id)||t.id==='congelar-la-mente')
        ?canAffordProtocol(p,r,t):ethari.canChannel(r));
    if(!channels.length){addLog('No hay un canalizador disponible para ese Protocolo.');render();return;}
    const resolve=channeler=>{
      if(!channeler||!ethari.canChannel(channeler))return;
      if(t.faction==='Ethari')return ethari.play(p,card,channeler);
      return payThenPlay(p,options.free?0:effectiveCost(p,t,channeler),()=>{if(ethari.tax(channeler))channeler.desfasePaid=true;removeFromHand(p,card);channeler.channel={uid:card.uid,cardId:t.id};},()=>resolveProtocol(p,card),channeler);
    };
    if(p.isAI)return resolve(channels.sort((a,b)=>(['herida-voluntaria','sobrecarga-de-ether'].includes(t.id)?(Number(b.int>1)-Number(a.int>1))||(b.int-a.int):0)||(effectiveCost(p,t,a)-effectiveCost(p,t,b)))[0]);
    chooseResonant('Elige un Resonante que canalice el Protocolo',channels,resolve,true);
  }
  function resolveProtocol(p,card){
    const t=cardTemplate(card.cardId);
    if(t.id==='encinerar-la-tierra'||t.id==='producir-terremoto'){
      const fire=t.id==='encinerar-la-tierra';
      const opponent=state.players[1-state.players.indexOf(p)];
      for(const target of alive(opponent)){
        if(fire)addBurnCounter(target);
        else stunResonant(target,state.turnNumber+1,t.name);
      }
      const affinity=fire?'Fuego':'Tierra';
      const stat=fire?'atkTurn':'defTurn';
      for(const owner of state.players){
        for(const r of alive(owner)){
          if(r.template.affinity!==affinity)continue;
          r[stat]+=1;
          addLog(`${t.name}: ${r.template.name} obtiene +1 ${fire?'ATK':'DEF'} hasta el final del turno.`,'good');
        }
      }
      finishProtocol(p,card);
      return;
    }
    if(t.id==='sobrecarga-de-ether'){
      const channeler=alive(p).find(r=>r.channel?.uid===card.uid);
      if(!channeler){finishProtocol(p,card);return;}
      applyDamage(channeler,1,p);
      if(channeler.dead){
        if(state.screen==='game'){
          chain.recordResponse(card.cardId,true);
          render();
        }
        return;
      }
      channeler.atkUntilCombatEnds=(channeler.atkUntilCombatEnds||0)+2;
      channeler.overloadBurn=(channeler.overloadBurn||0)+1;
      addLog(`${channeler.template.name} obtiene +2 ATK hasta el final del combate por Sobrecarga de Ether.`,'good');
      finishProtocol(p,card);
      return;
    }
    if(t.speed==='Permanente'){
      const channeler=p.team.find(r=>r.channel?.uid===card.uid);
      if(channeler&&!channeler.dead&&!channeler.silenced){
        addLog(`${channeler.template.name} mantiene activo el Protocolo Permanente ${t.name}.`,'good');
        render();
      }else finishProtocol(p,card);
      return;
    }
    if(t.id==='actualizacion'){
      if(!drawOrLose(p,2))return;
      if(p.isAI){const discard=p.hand.slice().sort((a,b)=>cardTemplate(b.cardId).cost-cardTemplate(a.cardId).cost)[0];if(discard){removeFromHand(p,discard);moveToDiscard(p,discard);addLog(`La IA descarta ${cardTemplate(discard.cardId).name} con Actualización de Software.`);}finishProtocol(p,card);return;}
      discardChosen(p,'Elige una carta para descartar',c=>{if(c){removeFromHand(p,c);moveToDiscard(p,c);addLog(`${p.name} descarta ${cardTemplate(c.cardId).name}.`);}finishProtocol(p,card);},t.id); return;
    }
    if(t.id==='eleccion'){
      const choices=p.deck.map(c=>cardTemplate(c.cardId)).filter(c=>c.kind==='artifact'&&c.cost<=2);
      if(!choices.length){addLog('Elección de Armamento no encuentra un Artefacto válido.');finishProtocol(p,card);return;}
      const unique=[...new Map(choices.map(c=>[c.id,c])).values()];
      ask('Elige un Artefacto de coste 2 o menos',unique.map(a=>({cardId:a.id,label:a.name,detail:`Coste ${a.cost} · ATK ${a.atk} / DEF ${a.def}`})),i=>{const ix=p.deck.findIndex(c=>c.cardId===unique[i].id);if(ix>=0)p.hand.push(p.deck.splice(ix,1)[0]);shuffleDeck(p);addLog(`${p.name} busca ${unique[i].name} y baraja su mazo.`,'good');finishProtocol(p,card);},t.id);return;
    }
    if(t.id==='entrega'){
      const pool=[...p.deck,...p.discard].filter(c=>{const a=cardTemplate(c.cardId);return a.kind==='artifact'&&a.cost<=2;});
      const unique=[...new Map(pool.map(c=>[c.cardId,cardTemplate(c.cardId)])).values()].filter(a=>alive(p).some(r=>canEquip(r,a.id)));
      if(!unique.length){addLog('Entrega de Arsenal no encuentra un Artefacto válido.');finishProtocol(p,card);return;}
      ask('Elige un Artefacto para desplegar',unique.map(a=>({cardId:a.id,label:a.name,detail:`Coste ${a.cost}`})),i=>{
        const a=unique[i],fromDeck=p.deck.some(c=>c.cardId===a.id);let found;
        if(fromDeck){const k=p.deck.findIndex(c=>c.cardId===a.id);found=p.deck.splice(k,1)[0];shuffleDeck(p);}else{const k=p.discard.findIndex(c=>c.cardId===a.id);found=p.discard.splice(k,1)[0];}
        chooseResonant('Elige un Resonante con espacio de Artefacto',alive(p).filter(r=>canEquip(r,a.id)),r=>{if(r)equip(p,r,found,true);finishProtocol(p,card);});
      },t.id);return;
    }
    if(t.id==='fuego'){
      chooseResonant('Elige un Resonante aliado',alive(p),r=>{if(r){r.atkTurn+=r.artifacts.length?2:1;addLog(`${r.template.name} obtiene +${r.artifacts.length?2:1} ATK hasta el final del turno.`,'good');}finishProtocol(p,card);});return;
    }
    if(t.id==='ofensiva'){
      const targets=ownArtifactResonants(p), bonus=getArtifactCount(p)>=3?3:2;
      chooseUpToTwo('Ofensiva Convergente: elige Resonantes equipados',targets,selected=>{selected.forEach(r=>r.atkTurn+=bonus);addLog(`${selected.length} Resonante(s) obtienen +${bonus} ATK hasta el final del turno.`,'good');finishProtocol(p,card);},t.id);return;
    }
    if(t.id==='restauracion'){
      const artifacts=p.discard.filter(c=>cardTemplate(c.cardId).kind==='artifact');
      if(!artifacts.length){addLog('Restauración de Componentes no encuentra un Artefacto en el Descarte.');finishProtocol(p,card);return;}
      ask('Elige un Artefacto del Descarte',artifacts.map(c=>({cardId:c.cardId,label:cardTemplate(c.cardId).name,detail:`Coste ${cardTemplate(c.cardId).cost}`})),i=>{const c=artifacts[i],ix=p.discard.indexOf(c);p.hand.push(p.discard.splice(ix,1)[0]);addLog(`${p.name} recupera ${cardTemplate(c.cardId).name}.`,'good');finishProtocol(p,card);},t.id);return;
    }
    if(t.id==='sabotaje'){
      const opponent=state.players[1-state.players.indexOf(p)];
      const pool=opponent.deck.filter(c=>{const a=cardTemplate(c.cardId);return a.kind==='artifact'&&a.cost<=2;});
      if(!pool.length){shuffleDeck(opponent);addLog('Sabotaje no encuentra un Artefacto válido en el mazo rival.');finishProtocol(p,card);return;}
      const choices=[...new Map(pool.map(c=>[c.cardId,cardTemplate(c.cardId)])).values()];
      const resolve=artifact=>{const i=opponent.deck.findIndex(c=>c.cardId===artifact.id);if(i>=0){opponent.discard.push(opponent.deck.splice(i,1)[0]);addLog(`${p.name} usa Sabotaje: envía ${artifact.name} del mazo rival al Descarte.`,'important');}shuffleDeck(opponent);addLog('El juego baraja la Memoria de Datos rival.');finishProtocol(p,card);};
      if(p.isAI){resolve(choices.slice().sort((a,b)=>b.cost-a.cost)[0]);return;}
      ask('Sabotaje: elige un Artefacto rival de coste 2 o menos',choices.map(a=>({cardId:a.id,label:a.name,detail:`Coste ${a.cost} · se enviará al Descarte`})),i=>resolve(choices[i]),t.id);return;
    }
    if(t.id==='reparacion'){
      const damaged=alive(p).filter(r=>r.damageThisTurn>0&&r.int<r.template.maxInt);
      if(!damaged.length){addLog('Reparación de Campo no tiene un objetivo válido.');finishProtocol(p,card);return;}
      chooseResonant('Elige un Resonante dañado este turno',damaged,r=>{if(r){const actual=restoreIntegrity(r,r.artifacts.length?3:2);addLog(`${r.template.name} restaura ${actual} INT.`,'good');}finishProtocol(p,card);});return;
    }
    if(t.id==='herida-voluntaria'){
      const channeler=p.team.find(r=>r.channel?.uid===card.uid);
      if(!channeler||channeler.dead){finishProtocol(p,card);return;}
      applyDamage(channeler,1,p);
      if(state.screen!=='game')return;
      if(!channeler.dead){
        channeler.atkTurn+=2;
        addLog(`${channeler.template.name} obtiene +2 ATK hasta el final del turno.`,'good');
      }
      finishProtocol(p,card);
      return;
    }
    if(t.id==='levantamiento-de-marea'){
      const damaged=alive(p).filter(r=>r.int<r.template.maxInt);
      if(!damaged.length){addLog('Levantamiento de Marea no tiene un objetivo dañado.');finishProtocol(p,card);return;}
      if(p.isAI){
        const chosen=damaged.slice().sort((a,b)=>(b.template.maxInt-b.int)-(a.template.maxInt-a.int))[0];
        if(chosen){const actual=restoreIntegrity(chosen,2);addLog(`${chosen.template.name} restaura ${actual} INT con Levantamiento de Marea.`,'good');}
        finishProtocol(p,card);
        return;
      }
      chooseResonant('Levantamiento de Marea: elige un Resonante aliado',damaged,r=>{
        if(r){const actual=restoreIntegrity(r,2);addLog(`${r.template.name} restaura ${actual} INT.`,'good');}
        finishProtocol(p,card);
      });
      return;
    }
    if(t.id==='congelar-la-mente'){
      const pending=state.response;
      if(pending?.type==='ability'&&!pending.cancelled&&pending.owner!==p&&isFrozen(pending.origin)){
        chain.cancelLink(pending,'congelar-la-mente');
        addLog(`Congelar la Mente niega la habilidad de ${pending.origin.template.name}.`,'important');
      }
      finishProtocol(p,card);
      return;
    }
    if(t.id==='metal-escarchado'){
      const artifacts=state.players.flatMap(owner=>alive(owner).flatMap(r=>r.artifacts.map(a=>({owner,r,a}))));
      if(!artifacts.length){finishProtocol(p,card);return;}
      ask('Metal Escarchado: elige un Artefacto en juego',artifacts.map(({owner,r,a})=>({
        cardId:a.cardId,label:artifactInfo(a).name,
        detail:`${owner.name} · ${r.template.name} · ${artifactInfo(a).cost} contadores de Escarcha`
      })),index=>{
        const choice=artifacts[index],cost=artifactInfo(choice.a).cost;
        const total=state.players.flatMap(player=>alive(player)).reduce((sum,r)=>sum+frostCount(r),0);
        let remaining=Math.min(cost,total);
        const finish=()=>{
          if(total>=cost){
            const at=choice.r.artifacts.indexOf(choice.a);
            if(at>=0){choice.r.artifacts.splice(at,1);choice.owner.discard.push({uid:choice.a.uid,cardId:choice.a.cardId});addLog(`Metal Escarchado destruye ${artifactInfo(choice.a).name}.`,'good');}
          }else addLog('No hay suficiente Escarcha para destruir el Artefacto.','important');
          finishProtocol(p,card);
        };
        const chooseCounter=()=>{
          const targets=state.players.flatMap(owner=>alive(owner)).filter(r=>frostCount(r)>0);
          if(!remaining||!targets.length){finish();return;}
          chooseResonant(`Metal Escarchado: disipa ${remaining} contador(es)`,targets,r=>{
            if(!r){finish();return;}
            const count=frostCount(r);
            const expiry=Array.from({length:count},(_,i)=>Number.isInteger(r.frostExpiresOn?.[i])?r.frostExpiresOn[i]:state.turnNumber);
            expiry.sort((a,b)=>a-b).shift();
            r.frostExpiresOn=expiry;r.frostCounters=count-1;remaining--;
            chooseCounter();
          });
        };
        chooseCounter();
      },t.id);
      return;
    }
    if(t.id==='embate-igneo'||t.id==='rayo-termico-de-ether'){
      const opponent=state.players[1-state.players.indexOf(p)],targets=alive(opponent);
      if(!targets.length){finishProtocol(p,card);return;}
      const thermalRay=t.id==='rayo-termico-de-ether';
      const apply=target=>{
        if(target&&!target.dead){
          if(thermalRay){
            applyDamage(target,1,opponent);
            const attack=state.response;
            if(target.dead&&attack?.type==='attack'&&
              (attack.attacker?.resonant===target||attack.defender?.resonant===target))attack.cancelled=true;
          }
          addBurnCounter(target);
        }
        finishProtocol(p,card);
      };
      if(p.isAI){
        const chosen=targets.slice().sort((a,b)=>
          (thermalRay?Number(b.int===1)-Number(a.int===1):0)||(burnCount(a)-burnCount(b))||(a.int-b.int))[0];
        apply(chosen);
        return;
      }
      chooseResonant(`${t.name}: elige un Resonante oponente`,targets,apply);
      return;
    }
    if(['carambano-de-hielo','tormenta-de-escarcha','congelacion-permanente'].includes(t.id)){
      const opponent=state.players[1-state.players.indexOf(p)];
      const targets=alive(opponent);
      const permanent=t.id==='congelacion-permanente';
      const apply=target=>{
        addFrostCounter(target,permanent?3:1);
        if(permanent){
          target.freezeLockedUntil=state.turnNumber+1;
          addLog(`${target.template.name} sufre Congelación Permanente hasta el final del próximo turno.`,'important');
        }
      };
      if(t.id==='tormenta-de-escarcha'){
        targets.forEach(apply);
        finishProtocol(p,card);
      }else if(!targets.length){
        finishProtocol(p,card);
      }else if(p.isAI){
        targets.sort((a,b)=>(permanent?Number(ethari.isFreezeLocked(a))-Number(ethari.isFreezeLocked(b)):0)
          ||atkNow(b)-atkNow(a)||frostCount(a)-frostCount(b));
        const attacker=state.response?.attacker?.resonant;
        const target=t.id==='carambano-de-hielo'&&targets.includes(attacker)&&frostCount(attacker)<MAX_FROST_COUNTERS
          ?attacker:targets[0];
        apply(target);
        finishProtocol(p,card);
      }else{
        chooseResonant(`${t.name}: elige un Resonante oponente`,targets,target=>{
          if(target&&!target.dead)apply(target);
          finishProtocol(p,card);
        });
      }
      return;
    }
    if(t.id==='suelo-de-escarcha'){
      const opponent=state.players[1-state.players.indexOf(p)],targets=alive(opponent);
      if(!targets.length){finishProtocol(p,card);return;}
      const applyFrostFloor=target=>{
        if(!target||target.dead)return;
        const penalty=isFrozen(target)?2:1;
        target.atkUntilCombatEnds=(target.atkUntilCombatEnds||0)-penalty;
        addLog(`${target.template.name} obtiene −${penalty} ATK hasta el final del combate${penalty===2?' (Congelado)':''}.`,'good');
      };
      if(p.isAI){
        const combatAttacker=state.response?.type==='attack'&&!state.response.cancelled&&targets.includes(state.response.attacker?.resonant)?state.response.attacker.resonant:null;
        const chosen=combatAttacker||targets.slice().sort((a,b)=>(Number(isFrozen(b))-Number(isFrozen(a)))||(atkNow(b)-atkNow(a)))[0];
        applyFrostFloor(chosen);
        finishProtocol(p,card);
        return;
      }
      chooseResonant('Suelo de Escarcha: elige un Resonante oponente',targets,r=>{applyFrostFloor(r);finishProtocol(p,card);});
      return;
    }
    if(t.id==='cobertura'||t.id==='escudo-ultima'||t.id==='respuesta-instintiva'||t.id==='barrera-de-escarcha'){
      useDefenseProtocol(p,card);return;
    }
    if(t.id==='interferencia'){
      if(state.response?.type==='protocol'&&state.response.opponent===p&&state.response.targetedArtifactAlly&&!state.response.cancelled){chain.cancelLink(state.response,'interferencia');addLog(`${p.name} cancela el Protocolo rival con Interferencia Direccional.`,'important');finishProtocol(p,card);return;}
      addLog('Interferencia Direccional no tiene un Protocolo objetivo válido.');finishProtocol(p,card);return;
    }
  }
  function restoreIntegrity(r,amount){
    const before=r.int,actual=Math.min(amount,Math.max(0,r.template.maxInt-r.int));
    r.int+=actual;
    if(actual>0){
      addCombatFX('heal',{target:combatRef(r),amount:actual,before,after:r.int},1500);
      playAudio('heal');
    }
    return actual;
  }
  function finishProtocol(p,card){
    chain.recordResponse(card.cardId);
    for(const r of p.team)if(r.channel?.uid===card.uid)r.channel=null;
    moveToDiscard(p,card);render();
  }
  function useDefenseProtocol(p,card){
    const res=state.response?.defender.resonant;if(!res){addLog('No hay un ataque al que responder.');return;}
    const t=cardTemplate(card.cardId);
    if(t.id==='cobertura'){res.defCombat+=res.artifacts.length?2:1;addLog(`${res.template.name} obtiene +${res.artifacts.length?2:1} DEF durante el combate.`,'good');}
    else if(t.id==='respuesta-instintiva'){
      const attacker=state.response?.attacker?.resonant;
      if(res.template.faction==='Drkónic'){
        res.defCombat+=2;
        addLog(`${res.template.name} obtiene +2 DEF hasta el final del combate.`,'good');
      }
      if(attacker&&!attacker.dead)addBurnCounter(attacker);
    }
    else if(t.id==='barrera-de-escarcha'){
      state.response.cancelled=true;
      state.battleCancelledTurn=state.turnNumber;
      for(const ally of alive(p))restoreIntegrity(ally,1);
      addLog('Barrera de Escarcha cancela la Fase de Batalla oponente y restaura hasta 1 INT a tus Resonantes aliados.','good');
    }
    else {state.response.preventRemaining=4;if(res.artifacts.length>=2&&!drawOrLose(p,1))return;addLog(`${res.template.name} tiene hasta 4 puntos de daño prevenido en este combate.`,'good');}
    finishProtocol(p,card);
  }
  function ownerOf(r){return state.players?.find(p=>p.team.includes(r))||null;}
  function hasActivePermanent(p,cardId){return Boolean(p&&alive(p).some(r=>!r.silenced&&r.channel?.cardId===cardId));}
  function clearPermanentBuffs(p,cardId){
    if(!p)return;
    for(const r of p.team){
      if(cardId==='cicatrices-de-guerra')r.cicatricesDef=0;
      if(cardId==='juramento-a-veyrath')r.juramentoAtk=0;
    }
  }
  function canRetirePermanent(p,r){
    return Boolean(p===state.players?.[0]&&humanTurnNow()&&!resonantSelection&&!state.response&&['preparacion','recuperacion'].includes(state.phase)&&r&&!r.dead&&r.channel&&cardTemplate(r.channel.cardId)?.speed==='Permanente');
  }
  function retirePermanent(p,r){
    if(!r?.channel)return;
    const card=r.channel;
    r.channel=null;
    p.discard.push({uid:card.uid,cardId:card.cardId});
    clearPermanentBuffs(p,card.cardId);
    addLog(`${p.name} retira ${cardTemplate(card.cardId).name} al Descarte.`);
    render();
  }
  function atkNow(r,combatOpponent){
    const owner=ownerOf(r),permAtk=hasActivePermanent(owner,'juramento-a-veyrath')?(r.juramentoAtk||0):0;
    const response=state.response;
    const enemy=combatOpponent?.template?combatOpponent:(response?.attacker?.resonant===r?response.defender?.resonant:
      response?.defender?.resonant===r?response.attacker?.resonant:null);
    const combatBonus=enemy?drkonicCombatAtk(r,enemy):0;
    return Math.max(0,r.template.atk+r.atkTurn+r.atkCombat+(r.atkUntilCombatEnds||0)+(r.kryssaraAtk||0)+permAtk+r.artifacts.reduce((n,a)=>n+artifactInfo(a).atk,0)+ethari.atk(r)-frostCount(r)+adamantiteBonus(r)+combatBonus);
  }
  function adamantiteBonus(r){
    return r.int<=4?r.artifacts.filter(a=>a.cardId==='hombreras-de-adamantita').length:0;
  }
  function drkonicCombatAtk(r,enemy){
    return r.artifacts.reduce((bonus,a)=>{
      if(a.cardId==='garras-de-veyrath'&&r.tookDamageLastTurn&&!r.combatsTurn)return bonus+2;
      return bonus;
    },drkoniaSwordBonus(r,enemy));
  }
  function defNow(r){
    const owner=ownerOf(r),permDef=hasActivePermanent(owner,'cicatrices-de-guerra')?(r.cicatricesDef||0):0;
    const phasedDef=typeof state.response?.phasedDefense?.get==='function'?(state.response.phasedDefense.get(r)??0):0;
    return Math.max(0,r.template.def+r.defTurn+r.defCombat+(r.defUntilCombatEnds||0)+permDef+phasedDef+r.artifacts.reduce((n,a)=>n+artifactInfo(a).def,0)+ethari.def(r)+adamantiteBonus(r));
  }
  function resonantSlotSelector(side,id){
    return `.mat-field-card:has(> .mat-face[data-type="resonant"][data-side="${side}"][data-id="${CSS.escape(id)}"])`;
  }
  function hideAbilitySource(selector){
    const rule=document.createElement('style');
    rule.textContent=`${selector} { visibility: hidden; }`;
    document.head.append(rule);
    return rule;
  }
  function hideResonantInSlot(selector){
    return hideAbilitySource(`${selector} > :is(.mat-face:first-child, .mat-integrity-orb, .mat-res-stats, .mat-desfase-echoes, .mat-desfase-dot, .mat-burn-fx, .mat-burn-counter, .mat-frost-fx, .mat-frost-counter, .mat-stun-fx, .mat-stun-chip)`);
  }
  async function showResonantAbility(p,r,{triggered=false,bleedingResolved=false}={}){
    if((r.dead&&!triggered)||ethari.isFreezeLocked(r)||r.stunnedUntil||(!r.dead&&!bleedingResolved&&!resolveBleeding(r)))return false;
    if(!triggered)chain.recordResponse(r.template.id);
    const slot=resonantSlotSelector(state.players.indexOf(p),r.template.id);
    const match=state;
    if(!await showCardAbility(p,r.template,`${slot} > .mat-face:first-child`,slot)||state!==match)return false;
    const opponent=match.players[1-match.players.indexOf(p)];
    const info=cardTemplate('congelar-la-mente');
    const counter=opponent?.hand.find(card=>card.cardId===info.id);
    if(!isFrozen(r)||!counter||!alive(opponent).some(c=>ethari.canChannel(c)&&availableEther(opponent)>=effectiveCost(opponent,info,c)))return true;
    const pending={type:'ability',owner:p,origin:r,cardId:r.template.id};
    if(opponent.isAI){
      const previous=match.response;
      match.response=pending;
      try{await playCard(opponent,counter);}finally{match.response=previous;}
    }else await chain.waitForResponse(pending);
    return !pending.cancelled&&state===match&&match.screen==='game';
  }
  function showArtifactAbility(p,r,a){
    if(r.dead||!r.artifacts.includes(a))return Promise.resolve(false);
    if(['escudo-cinetico','propulsor'].includes(a.cardId))chain.recordResponse(a.cardId);
    const side=state.players.indexOf(p);
    const face=`.mat-artifacts > .mat-face[data-side="${side}"][data-res-id="${CSS.escape(r.template.id)}"][data-artifact-uid="${CSS.escape(String(a.uid))}"]`;
    return showCardAbility(p,cardTemplate(a.cardId),face);
  }
  function showBannerAbility(p){
    if(!p.banner)return Promise.resolve(false);
    const side=state.players.indexOf(p);
    return showCardAbility(p,p.banner,`.mat-banner-slot > .mat-face[data-side="${side}"]`);
  }
  async function activatePaidArtifact(p,r,a,baseCost,applyEffect,payExtra){
    const cost=ethari.costAction(p,r,baseCost);
    if(availableEther(p)<cost||!await showArtifactAbility(p,r,a))return false;
    return payThenPlay(p,cost,()=>{
      if(ethari.tax(r)){
        r.desfasePaid=true;
        addLog(`${r.template.name} paga el peaje de Desfase.`);
      }
      payExtra?.();
    },applyEffect,r);
  }
  async function showCardAbility(p,template,faceSelector,resonantSlot){
    const match=state, side=match.players.indexOf(p);
    if(match.cardSequence||match.screen!=='game'||side<0)return false;
    match.cardSequence=true;
    let layer,hiddenRule;
    try{
      render();
      await globalThis.AethelgateCardMotion?.whenIdle?.();
      if(state!==match||match.screen!=='game')return false;
      const origin=$app.querySelector(faceSelector)?.getBoundingClientRect();
      const board=$app.querySelector('.mat-board')?.getBoundingClientRect();
      const stage=$app.querySelector('.mat-stage')?.getBoundingClientRect();
      if(!origin?.width||!board?.width||!stage?.width)return true;
      layer=document.createElement('div');
      layer.className='resonant-ability-spotlight';
      layer.style.visibility='hidden';
      const left=Math.max(stage.left,board.left),right=Math.min(stage.right,board.right);
      const top=Math.max(stage.top,board.top),bottom=Math.min(stage.bottom,board.bottom);
      Object.assign(layer.style,{left:`${left}px`,top:`${top}px`,width:`${right-left}px`,height:`${bottom-top}px`});
      const image=document.createElement('img');
      image.src=cardImage(template.id);
      image.alt=template.name;
      layer.append(image);
      document.body.append(layer);
      if(!await waitForVisual(image.decode(),1200))return state===match&&match.screen==='game';
      if(state!==match||match.screen!=='game')return false;

      hiddenRule=resonantSlot?hideResonantInSlot(resonantSlot):hideAbilitySource(faceSelector);
      globalThis.AethelgateAudio?.play('ability');
      const center=image.getBoundingClientRect();
      const dx=origin.left+origin.width/2-center.left-center.width/2;
      const dy=origin.top+origin.height/2-center.top-center.height/2;
      const orientation=side===1?'rotate(180deg)':'rotate(0deg)';
      const atSlot=`translate(${dx}px,${dy}px) ${orientation} scale(${origin.width/center.width},${origin.height/center.height})`;
      const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if(reduced||!image.animate){
        layer.style.visibility='visible';
        await pause(1000);
      }
      else{
        const rise=460, hold=1000, back=440, duration=rise+hold+back;
        const easing='cubic-bezier(.42,0,.36,1)';
        const atCenter='translate(0px,0px) rotate(0deg) scale(1,1)';
        const jump=image.animate([
          {transform:atSlot,offset:0,easing},
          {transform:atCenter,offset:rise/duration},
          {transform:atCenter,offset:(rise+hold)/duration,easing},
          {transform:atSlot,offset:1}
        ],{duration,fill:'both'});
        layer.style.visibility='visible';
        await waitForVisual(jump.finished,duration+300);
        jump.cancel();
      }
      return state===match&&match.screen==='game';
    }finally{
      layer?.remove();
      hiddenRule?.remove();
      match.cardSequence=false;
    }
  }
  function canUseKryssara(p,r){
    return state.screen==='game'&&state.players[state.activeIndex]===p
      &&['preparacion','batalla'].includes(state.phase)&&!state.response&&!state.cardSequence&&!state.effectSequence
      &&!resonantSelection&&!r.dead&&!r.stunnedUntil&&!ethari.isFreezeLocked(r)&&!r.abilityUsed
      &&availableEther(p)>=ethari.costAction(p,r,0)
      &&state.players.some(player=>alive(player).some(ally=>frostCount(ally)>0));
  }
  async function activateKryssara(p,r){
    if(!canUseKryssara(p,r)||!ethari.payAction(p,r,0)||!resolveBleeding(r))return;
    const match=state;
    r.abilityUsed=true;
    applyDamage(r,1,p);
    if(r.dead||match.screen!=='game'){render();return;}
    if(!await showResonantAbility(p,r,{bleedingResolved:true})||state!==match)return;
    if(state!==match||match.screen!=='game')return;
    if(!r.dead){
      const cleared=dispelFrost();
      r.kryssaraAtk=(r.kryssaraAtk||0)+cleared;
      addLog(`Kryssara disipa ${cleared} de Escarcha y obtiene +${cleared} ATK hasta el final de su siguiente combate.`,'good');
    }
    render();
  }
  function canUseVaechara(p,r){
    return humanTurnNow()&&state.players[state.activeIndex]===p
      &&['preparacion','batalla'].includes(state.phase)&&!state.response&&!resonantSelection
      &&!r.dead&&!r.stunnedUntil&&!ethari.isFreezeLocked(r)&&!r.abilityUsed
      &&availableEther(p)>=ethari.costAction(p,r,0)
      &&state.players.some(player=>alive(player).some(resonant=>burnCount(resonant)>0));
  }
  async function activateVaechara(p,r){
    if(!canUseVaechara(p,r)||!ethari.payAction(p,r,0)||!resolveBleeding(r))return;
    const match=state;
    r.abilityUsed=true;
    if(!await showResonantAbility(p,r,{bleedingResolved:true})||state!==match||match.screen!=='game'||r.dead)return;
    let absorbed=0;
    for(const player of match.players){
      for(const resonant of alive(player)){
        absorbed+=burnCount(resonant);
        resonant.burnCounters=0;
      }
    }
    const bonus=2*absorbed;
    r.atkTurn+=bonus;
    addLog(`Vaechara absorbe ${absorbed} contador(es) de Quemadura y obtiene +${bonus} ATK hasta el final del turno.`,'good');
    render();
  }
  async function activateResonant(p,r){
    if(r.template.id==='kryssara')return activateKryssara(p,r);
    if(r.template.id==='vaechara')return activateVaechara(p,r);
    if(r.template.faction==='Ethari')return ethari.ability(p,r);
    if(r.dead||state.screen!=='game'||state.phase!=='preparacion'||p!==state.players[state.activeIndex]||resonantSelection)return;
    if(r.template.id==='ashira'){
      if(!resolveBleeding(r))return;
      applyDamage(r,1,p);
      if(r.dead||state.screen!=='game')return;
      if(!await showResonantAbility(p,r,{bleedingResolved:true}))return;
      chooseResonant('Ashira: elige un Resonante aliado para potenciar',alive(p),x=>{
        if(!x)return;
        if(state.screen!=='game')return;
        if(!x.dead){
          x.atkTurn+=2;
          addLog(`${x.template.name} obtiene +2 ATK hasta el final del turno.`,'good');
        }
        render();
      });
    } else if(r.template.id==='astra'){
      if(state.phase!=='preparacion'||p!==state.players[state.activeIndex])return;
      const targets=ownArtifactResonants(p);if(!targets.length){addLog('Astra necesita al menos un Resonante aliado con Artefacto.');render();return;}
      if(!ethari.payAction(p,r,2)){addLog('Astra necesita 2 Ether.');return;}
      if(!await showResonantAbility(p,r))return;
      chooseUpToTwo('Astra: elige hasta 2 Resonantes equipados',targets,async selected=>{selected.forEach(x=>x.atkCombat+=1);addLog(`Astra potencia ${selected.length} Resonante(s) con +1 ATK hasta sus combates.`,'good');render();await ethari.afterResonantAbility(p,r);},r.template.id);
    } else if(r.template.id==='kaeila'){
      const targets=ownArtifactResonants(p);
      if(state.phase!=='preparacion'||r.abilityUsed||!targets.length||!ethari.payAction(p,r,1))return;
      if(!await showResonantAbility(p,r))return;
      r.abilityUsed=true;chooseResonant('Kaeila: elige un Resonante con Artefacto',targets,async x=>{if(x){x.atkCombat+=1;addLog(`${x.template.name} obtiene +1 ATK hasta el final del combate.`,'good');}render();await ethari.afterResonantAbility(p,r);});
    } else if(r.template.id==='kaira'){
      if(state.phase!=='preparacion'||r.abilityUsed||!ethari.payAction(p,r,1))return;
      if(!await showResonantAbility(p,r))return;
      r.abilityUsed=true;
      if(!r.artifacts.length){addLog('Kaira no tiene Artefacto: se paga 1 Ether, pero la habilidad no produce efecto.','important');render();return;}
      const match=state,top=p.deck.slice(0,3);
      const options=top.map(c=>{
        const t=cardTemplate(c.cardId),eligible=t.kind==='artifact';
        return {cardId:c.cardId,label:t.name,disabled:!eligible,detail:eligible?'Añadir este Artefacto a tu mano.':'Esta carta irá al fondo de la Memoria de Datos.'};
      });
      const index=await new Promise(resolve=>ask('Kaira: puedes añadir un Artefacto a tu mano',[
        {label:'No añadir Artefacto',detail:'Todas las cartas vistas irán al fondo del mazo.'},...options
      ],resolve,r.template.id));
      if(state!==match||match.screen!=='game')return;
      const chosen=top[index-1];
      const ordered=await chooseDeckBottomOrder(p,top.filter(c=>c!==chosen),r.template.id,'Kaira');
      if(!ordered||state!==match||match.screen!=='game')return;
      p.deck.splice(0,top.length);
      if(chosen)p.hand.push(chosen);
      p.deck.push(...ordered);
      addLog(chosen?`Kaira añade ${cardTemplate(chosen.cardId).name} a la mano y pone las demás al fondo.`:'Kaira mira las cartas y las coloca al fondo.','good');
      render();await ethari.afterResonantAbility(p,r);
    }
  }
  function canActivateArtifact(p,r,a){
    if(a.cardId==='matriz-convergencia')return ethari.canArtifact(p,r,a);
    if(['nucleo-de-sobrecarga','grimorio-de-los-secretos'].includes(a.cardId)){
      const validPhase=state.phase==='preparacion'||(a.cardId==='nucleo-de-sobrecarga'&&state.phase==='recuperacion');
      return humanTurnNow()&&validPhase&&!state.response&&!resonantSelection&&p.team.includes(r)&&!r.dead&&r.artifacts.includes(a)&&!a.used
        &&availableEther(p)>=ethari.costAction(p,r,Number(a.cardId==='grimorio-de-los-secretos'));
    }
    return Boolean(p===state.players?.[0]&&humanTurnNow()&&!resonantSelection&&!state.response&&['preparacion','recuperacion'].includes(state.phase)&&p.team.includes(r)&&!r.dead&&r.artifacts.includes(a)&&['arnes','dron'].includes(a.cardId)&&!a.used&&availableEther(p)>=ethari.costAction(p,r,1));
  }
  function resolveBleeding(r){
    if(r.dead)return false;
    const damage=r.bleedCounters||0;
    if(!damage)return true;
    r.bleedCounters=0;
    addLog(`${r.template.name} sufre ${damage} de daño directo por Sangrado.`,'damage');
    applyDamage(r,damage,ownerOf(r));
    return !r.dead&&state.screen==='game';
  }
  function canUseArtifactAbility(p,r,a){
    if(canActivateArtifact(p,r,a))return true;
    if(p!==state.players?.[0]||state.screen!=='game'||r.dead||resonantSelection||!r.artifacts.includes(a)||a.used)return false;
    const response=state.response;
    if(response?.type!=='attack'||response.cancelled||response.defender.owner!==p||response.defender.resonant!==r)return false;
    return (a.cardId==='escudo-cinetico'&&availableEther(p)>=1)||(a.cardId==='propulsor'&&p.hand.length>0);
  }
  function canResonantAttack(p,r){
    return p===localPlayer()&&humanTurnNow()&&!resonantSelection&&!state.response&&state.phase==='batalla'&&canEnterBattle()&&state.battleCancelledTurn!==state.turnNumber&&!r.dead&&ethari.canAttack(p,r);
  }
  function canUseVekarAbility(p,r){
    const combat=state.response;
    return Boolean(
      p&&r&&!r.dead&&!r.stunnedUntil&&!ethari.isFreezeLocked(r)&&state.screen==='game'&&!state.cardSequence&&!state.effectSequence&&!resonantSelection
      &&state.phase==='batalla'&&state.players?.[state.activeIndex]===p
      &&combat?.type==='attack'&&!combat.cancelled
      &&combat.attacker?.owner===p&&combat.attacker?.resonant===r
      &&r.vekarUsedTurn!==state.turnNumber&&r.int<=8
      &&availableEther(p)>=ethari.costAction(p,r,1)
    );
  }
  function canUseResonantAbility(p,r){
    if(r.stunnedUntil||ethari.isFreezeLocked(r))return false;
    if(r.template.faction==='Ethari'){
      if(['thaelkora','vaelthara'].includes(r.template.id)&&state.response?.attacker?.resonant!==r)return false;
      return ethari.canAbility(p,r);
    }
    if(p!==state.players?.[0]||state.screen!=='game'||r.dead||resonantSelection)return false;
    if(r.template.id==='kryssara')return canUseKryssara(p,r);
    if(r.template.id==='vaechara')return canUseVaechara(p,r);
    if(r.template.id==='ashira')return humanTurnNow()&&state.phase==='preparacion';
    if(r.template.id==='darek')return state.response?.type==='attack'&&!state.response.cancelled&&state.response.defender.owner===p&&!r.abilityUsed&&availableEther(p)>=1;
    if(r.template.id==='nyra')return canResonantAttack(p,r)&&!r.abilityUsed&&r.artifacts.length>0&&availableEther(p)>=1;
    if(r.template.id==='vekar')return canUseVekarAbility(p,r);
    if(!humanTurnNow()||state.phase!=='preparacion')return false;
    if(r.template.id==='astra')return availableEther(p)>=ethari.costAction(p,r,2)&&ownArtifactResonants(p).length>0;
    if(r.template.id==='kaeila')return !r.abilityUsed&&availableEther(p)>=ethari.costAction(p,r,1)&&ownArtifactResonants(p).length>0;
    return r.template.id==='kaira'&&!r.abilityUsed&&availableEther(p)>=ethari.costAction(p,r,1);
  }
  function renderEquippedArtifactActions(p,r,a){
    if(!canUseArtifactAbility(p,r,a))return '';
    if(canActivateArtifact(p,r,a))return `<button class="btn" data-action="artifact-ability" data-id="${r.template.id}" data-kind="${a.cardId}" data-artifact-uid="${a.uid}">Activar</button>`;
    return `<button class="btn" data-action="response-ability" data-kind="${a.cardId}">Activar</button>`;
  }
  function renderResonantActivation(p,r){
    if(!canUseResonantAbility(p,r))return '';
    if(r.template.id==='darek')return '<button class="btn" data-action="response-ability" data-kind="darek">Activar</button>';
    if(r.template.id==='vekar')return '<button class="btn" data-action="response-ability" data-kind="vekar">Activar</button>';
    if(r.template.id==='nyra')return `<button class="btn" data-action="attack" data-id="${r.template.id}">Activar</button>`;
    return `<button class="btn" data-action="ability" data-id="${r.template.id}">Activar</button>`;
  }
  function renderFieldAbilityMenu(actions){
    return actions?`<div class="mat-field-ability-menu" role="group" aria-label="Activar habilidad de la carta">${actions}</div>`:'';
  }
  async function activateArtifact(p,r,a){
    if(a.cardId==='matriz-convergencia')return ethari.artifact(p,r,a);
    if(!canActivateArtifact(p,r,a))return;
    if(a.cardId==='nucleo-de-sobrecarga')return activatePaidArtifact(p,r,a,0,()=>{
      a.used=true;
      applyDamage(r,1,p);
      if(!r.dead)r.atkTurn+=2;
    });
    if(a.cardId==='grimorio-de-los-secretos'){
      const team=alive(p), lowest=Math.min(...team.map(ally=>ally.int));
      const heal=ally=>activatePaidArtifact(p,r,a,1,()=>{
        a.used=true;
        const amount=restoreIntegrity(ally,1);
        addLog(`Grimorio de los Secretos restaura ${amount} INT a ${ally.template.name}.`,'good');
      });
      const targets=team.filter(ally=>ally.int===lowest);
      if(targets.length===1)return heal(targets[0]);
      return chooseResonant('Grimorio de los Secretos · elige entre los aliados con menor INT',targets,ally=>{if(ally)heal(ally);});
    }
    return activatePaidArtifact(p,r,a,1,()=>{
      a.used=true;
      if(a.cardId==='arnes'){r.defTurn+=1;addLog(`${r.template.name} obtiene +1 DEF hasta el final del turno.`,'good');}
      else{const n=restoreIntegrity(r,1);addLog(n?`${r.template.name} restaura 1 INT.`:'El Dron se activa, pero el Resonante ya está en su INT máxima.');}
    });
  }
  function handleHumanPlay(card){
    const p=localPlayer(),t=cardTemplate(card.cardId);
    if(!legalCard(p,card)){addLog(`No puedes jugar ${t.name} en este momento.`);render();return;}
    playCard(p,card);
  }
  function drawStrikePlasma(ctx,t,rival){
    const attack=rival?'255,54,82':'30,154,255';
    const rim=rival?'255,124,112':'83,231,255';
    const glow=(x,y,radius,stops)=>{
      const gradient=ctx.createRadialGradient(x,y,0,x,y,radius);
      for(const [pos,color] of stops)gradient.addColorStop(pos,color);
      ctx.fillStyle=gradient;
      ctx.fillRect(x-radius,y-radius,radius*2,radius*2);
    };
    const rgba=(rgb,alpha)=>`rgba(${rgb},${alpha})`;
    const life=(1-t)**1.55;
    const contact=(1-Math.min(1,t/.27))**1.6;
    ctx.globalCompositeOperation='lighter';
    glow(.04,.05,.95,[
      [0,rgba(rim,contact*.42)],[.38,rgba(attack,contact*.35)],[1,rgba(attack,0)]
    ]);
    glow(.12+t*.25,0,.78+t*.2,[
      [0,rgba(attack,life*.62)],[.48,rgba(attack,life*.29)],[1,rgba(attack,0)]
    ]);
    for(let i=0;i<3;i++){
      const onset=.085+i*.115;
      const age=(t-onset)/(1-onset);
      if(age<0)continue;
      const spread=1-(1-age)**2;
      const power=Math.min(1,age/.12)*(1-age)**1.4*[1,.62,.34][i];
      const rx=.13+spread*(.57+i*.075), ry=.21+spread*(.66+i*.09);
      const shift=.025+spread*(.27+i*.12);
      const start=-1.49-i*.17,end=1.39-i*.05;
      const arc=(offset,from,to)=>{
        ctx.beginPath();
        for(let j=0;j<=44;j++){
          const a=from+(to-from)*j/44;
          const ripple=Math.sin(a*12-age*16+i*2)*.022+Math.sin(a*23+offset*140)*.014;
          const x=shift+(rx+offset+ripple)*Math.cos(a);
          const y=(ry+offset)*Math.sin(a);
          if(j===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
        }
      };
      ctx.lineCap='round';
      for(const [width,color,alpha] of [[.145,attack,.25],[.07,attack,.55],[.034,rim,.88]]){
        arc(0,start,end);
        ctx.lineWidth=width*(1-age*.55);
        ctx.strokeStyle=rgba(color,power*alpha);
        ctx.stroke();
      }
      for(let j=0;j<4;j++){
        const a=start+j*(end-start)/4;
        arc((j%2?-.02:.014),a,a+.38+j*.06);
        ctx.lineWidth=.011;
        ctx.strokeStyle=rgba('229,251,255',power*.91);
        ctx.stroke();
      }
    }
    const release=Math.max(0,(t-.06)/.94);
    for(let i=0;i<16;i++){
      const angle=(i-7.5)*.22+(i%2 ? 1 : -1)*t*.2;
      const travel=(.28+(i*17%21)/22)*(1-(1-release)**2);
      const x=Math.cos(angle)*travel,y=Math.sin(angle)*travel;
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.lineTo(x+Math.cos(angle)*.065,y+Math.sin(angle)*.065);
      ctx.strokeStyle=rgba(rim,life*Math.min(.7,release*5));
      ctx.lineWidth=.013;
      ctx.stroke();
    }
    const core=Math.max(contact,life*.55);
    glow(0,0,.29+t*.12,[
      [0,rgba('255,255,255',core)],[.24,rgba('255,255,255',core*.95)],
      [.46,rgba(rim,core*.78)],[.71,rgba(attack,core*.47)],[1,rgba(attack,0)]
    ]);
  }
  function playStrikePlasma(layer,x,y,direction,size,rival){
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    if(!ctx)return null;
    const radius=Math.max(48,Math.min(115,size*.96));
    const box=radius*3.6, dpr=Math.min(2,window.devicePixelRatio||1);
    canvas.width=canvas.height=Math.round(box*dpr);
    canvas.className='resonant-strike-plasma';
    Object.assign(canvas.style,{left:`${x}px`,top:`${y}px`,width:`${box}px`,height:`${box}px`});
    layer.append(canvas);
    const paint=t=>{
      ctx.resetTransform();
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.translate(canvas.width/2,canvas.height/2);
      ctx.rotate(direction);
      ctx.scale(radius*dpr,radius*dpr);
      drawStrikePlasma(ctx,t,rival);
    };
    paint(0);
    return new Promise(resolve=>{
      const started=performance.now();
      const frame=now=>{
        const t=Math.max(0,Math.min(1,(now-started)/465));
        if(t===1||!canvas.isConnected){canvas.remove();resolve();return;}
        paint(t);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }
  async function animateAttack(attacker,defender){
    const source=combatRef(attacker), target=combatRef(defender);
    const sourceSelector=resonantSlotSelector(source.side,source.id);
    const image=$app.querySelector(sourceSelector)?.querySelector('.mat-face img');
    const targetImage=$app.querySelector(resonantSlotSelector(target.side,target.id))?.querySelector('.mat-face img');
    if(!image||!targetImage||!image.animate)return false;

    const start=image.getBoundingClientRect(), end=targetImage.getBoundingClientRect();
    const dx=end.left+end.width/2-start.left-start.width/2;
    const dy=end.top+end.height/2-start.top-start.height/2;
    const distance=Math.hypot(dx,dy);
    if(!distance||!start.width||!end.width)return false;
    const ux=dx/distance, uy=dy/distance;
    const targetEdge=Math.min(end.width/2/Math.abs(ux),end.height/2/Math.abs(uy));
    const travel=Math.max(0,distance-targetEdge-start.height*.39);
    const facing=source.side?180:0;
    const heading=Math.atan2(dx,-dy)*180/Math.PI;
    const turn=((heading-facing+540)%360)-180;
    const pose=(x,y,angle,scale)=>`translate(${x}px,${y}px) rotate(${angle}deg) scale(${scale})`;
    const home=pose(0,0,facing,1);
    const contact=pose(ux*travel,uy*travel,facing+turn,1.12);
    const windup=Math.min(32,distance*.13);
    const lifted=pose(-ux*windup,-uy*windup-14,facing+turn,1.13);
    const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const layer=document.createElement('div');
    layer.className=`resonant-strike ${source.side?'strike-rival':'strike-player'}`;
    layer.setAttribute('aria-hidden','true');
    const card=image.cloneNode();
    card.className='resonant-strike-card';
    Object.assign(card.style,{left:`${start.left}px`,top:`${start.top}px`,width:`${start.width}px`,height:`${start.height}px`});
    const impactX=end.left+end.width/2-ux*targetEdge;
    const impactY=end.top+end.height/2-uy*targetEdge;
    const effect=(kind,x,y)=>{
      const node=document.createElement('div');
      node.className=`resonant-strike-${kind}`;
      Object.assign(node.style,{left:`${x}px`,top:`${y}px`});
      layer.append(node);
      return node;
    };
    const flash=effect('flash',impactX,impactY);
    const direction=Math.atan2(uy,ux);
    flash.style.rotate=`${direction}rad`;
    if(!reduced)layer.append(card);
    document.body.append(layer);
    const hiddenRule=reduced?null:hideResonantInSlot(sourceSelector);
    try{
      if(!reduced){
        playAudio('windup');
        const launchX=start.left+start.width/2-ux*windup;
        const launchY=start.top+start.height/2-uy*windup-14;
        const charge=effect('charge',launchX,launchY);
        charge.animate([
          {opacity:0,transform:'scale(1.5) rotate(-35deg)'},
          {opacity:.9,transform:'scale(1) rotate(8deg)',offset:.52},
          {opacity:0,transform:'scale(.48) rotate(45deg)'}
        ],{duration:355,fill:'both',easing:'ease-in'});
        const guard=effect('guard',impactX,impactY);
        guard.style.rotate=`${Math.atan2(uy,ux)}rad`;
        guard.animate([
          {opacity:0,transform:'scale(.75)'},
          {opacity:.72,transform:'scale(1)',offset:.75},
          {opacity:0,transform:'scale(1.15)'}
        ],{delay:120,duration:310,fill:'both'});
        const trail=effect('trail',launchX,launchY);
        const length=Math.max(0,travel+windup);
        Object.assign(trail.style,{
          width:`${length}px`,
          rotate:`${Math.atan2(uy*length+14,ux*length)}rad`
        });
        layer.prepend(trail);
        trail.animate([
          {opacity:0,transform:'scaleX(0)'},
          {opacity:.8,transform:'scaleX(.65)',offset:.65},
          {opacity:0,transform:'scaleX(1)'}
        ],{delay:265,duration:240,fill:'both'});
        const launch=card.animate([
          {transform:home,easing:'cubic-bezier(.18,.8,.3,1)'},
          {transform:lifted,offset:.64,easing:'cubic-bezier(.65,0,.95,.45)'},
          {transform:contact}
        ],{duration:430,fill:'both'});
        if(!await waitForVisual(launch.finished,730))return false;
      }
      const attackPower=atkNow(attacker,defender);
      playAudio(attackPower===defNow(defender)?'shield':'strike');
      const plasma=reduced?null:playStrikePlasma(layer,impactX,impactY,direction,end.width,Boolean(source.side));
      const impact=plasma||flash.animate(reduced?
        [{opacity:.75},{opacity:0}]:
        [{opacity:1,scale:.88},{opacity:1,scale:1.16,offset:.22},{opacity:.72,scale:1.32,offset:.48},{opacity:0,scale:1.55}],
        {duration:reduced?200:420}).finished;
      if(reduced)await waitForVisual(impact,500);
      else{
        const contactHold=56;
        const deflects=attackPower<=defNow(defender);
        const defenderSlot=targetImage.closest('.mat-field-card');
        const recoil=Math.min(24,end.width*(deflects ? .14 : .25));
        const jolt=(distance,rotation=0,scale=1)=>pose(ux*distance,uy*distance,rotation,scale);
        const reaction=defenderSlot?.animate([
          {transform:jolt(0)},
          {transform:jolt(recoil*.15,0,.92),offset:.13,easing:'cubic-bezier(.13,.83,.22,1)'},
          {transform:jolt(recoil,ux*5,1.025),offset:.33},
          {transform:jolt(-recoil*.27,-ux*2),offset:.63},
          {transform:jolt(0)}
        ],{duration:402});
        const rebound=Math.max(0,travel-(deflects?52:34));
        const retreat=card.animate([
          {transform:contact,easing:'cubic-bezier(.14,.75,.28,1)'},
          {transform:pose(ux*rebound,uy*rebound,facing+turn*.72,1.05),offset:.22,easing:'ease-in-out'},
          {transform:home}
        ],{delay:contactHold,duration:420,fill:'both'});
        await waitForVisual(Promise.all([retreat.finished,impact,reaction?.finished.catch(()=>{})]),800);
      }
      return true;
    }catch(error){
      if(error?.name!=='AbortError')console.warn('Animación de ataque omitida',error);
      return false;
    }finally{
      hiddenRule?.remove();
      layer.remove();
    }
  }
  // Keep the pulse in sync when the board is rebuilt during combat.
  const exhaustionVisuals = new WeakMap();
  function renderExhaustionStatus(r, exhausted) {
    if (r.dead) {
      exhaustionVisuals.delete(r);
      return '';
    }
    const previous = exhaustionVisuals.get(r);
    const now = performance.now();
    const changedAt = previous && previous.exhausted !== exhausted ? now : previous?.changedAt;
    exhaustionVisuals.set(r, { exhausted, changedAt });
    const elapsed = changedAt == null ? Infinity : now - changedAt;
    const delay = elapsed < 850 ? `style="animation-delay:-${elapsed}ms"` : '';
    const pulse = delay
      ? `<span aria-hidden="true" class="mat-attack-pulse" ${delay}></span>`
      : '';
    const icon = exhausted
      ? `<span class="mat-exhausted-icon" ${delay} role="img" aria-label="Agotado, no puede declarar ataques por un efecto"></span>`
      : '';
    return pulse + icon;
  }

  function renderBurnCounter(r){
    const count=burnCount(r);
    if(!count||r.dead)return '';
    const label=`Quemadura: ${count} de ${MAX_BURN_COUNTERS} contadores`;
    return `<span class="mat-burn-fx" data-burn="${count}" aria-hidden="true"></span><span class="mat-burn-counter" role="img" aria-label="${label}" title="${label}"><span aria-hidden="true">${count}</span></span>`;
  }
  function renderFrostCounter(r){
    const count=frostCount(r);
    if(!count||r.dead)return '';
    const label=`Escarcha: ${count} de ${MAX_FROST_COUNTERS} contadores (Congelado; −${count} ATK; cada contador dura hasta el final del turno siguiente a su aplicación)`;
    return `<span class="mat-frost-fx" data-frost="${count}" aria-hidden="true"></span><span class="mat-frost-counter" role="img" aria-label="${label}" title="${label}"><span aria-hidden="true">${count}</span></span>`;
  }
  async function offerLethalInterception(target,damage,owner,match){
    if(!owner||!target||target.dead||damage<target.int)return null;
    const card=owner.hand.find(c=>c.cardId==='intercepcion-oportuna'),tpl=card&&cardTemplate(card.cardId);
    if(!card||!tpl)return null;
    const channels=alive(owner).filter(r=>ethari.canChannel(r)&&availableEther(owner)>=effectiveCost(owner,tpl,r));
    if(!channels.length)return null;
    const liveAllies=alive(owner);
    const maxInt=Math.max(...liveAllies.map(r=>r.int));
    const highest=liveAllies.filter(r=>r.int===maxInt);
    let channeler=null,redirected=null;
    if(owner.isAI){
      const alternatives=highest.filter(r=>r!==target).sort((a,b)=>(Number(b.int>damage)-Number(a.int>damage))||(a.artifacts.length-b.artifacts.length)||(a.template.atk-b.template.atk));
      const candidate=alternatives[0];
      if(!candidate||(damage>=candidate.int&&target.artifacts.length<=candidate.artifacts.length&&target.template.atk<=candidate.template.atk))return null;
      channeler=channels.slice().sort((a,b)=>effectiveCost(owner,tpl,a)-effectiveCost(owner,tpl,b))[0];
      redirected=candidate;
    }else{
      const singleSelf=highest.length===1&&highest[0]===target;
      const activate=await new Promise(resolve=>ask('Intercepción Oportuna: ¿proteger al Resonante?',[
        {label:'No activar',detail:`${target.template.name} recibirá ${damage} de daño letal.`},
        {cardId:'intercepcion-oportuna',label:'Activar Intercepción Oportuna',detail:singleSelf?`${target.template.name} es el único con mayor INT; igualmente recibirá ${damage} de daño.`:`Evita daño por batalla este turno a ${target.template.name} y redirige ${damage} de daño.`}
      ],i=>resolve(i===1),'intercepcion-oportuna'));
      if(!activate||state!==match||match.screen!=='game'||target.dead||!owner.hand.includes(card))return null;
      if(channels.length===1)channeler=channels[0];
      else channeler=await new Promise(resolve=>ask('Elige un Resonante que canalice Intercepción Oportuna',channels.map(r=>({cardId:r.template.id,label:r.template.name,detail:`Coste ${effectiveCost(owner,tpl,r)} Ether`})),i=>resolve(channels[i]),'intercepcion-oportuna'));
      if(!channeler||!ethari.canChannel(channeler)||state!==match||match.screen!=='game'||!owner.hand.includes(card)||availableEther(owner)<effectiveCost(owner,tpl,channeler))return null;
    }
    const paid=await payThenPlay(owner,effectiveCost(owner,tpl,channeler),()=>{
      if(ethari.tax(channeler))channeler.desfasePaid=true;
      removeFromHand(owner,card);
      channeler.channel={uid:card.uid,cardId:tpl.id};
    },undefined,channeler);
    if(!paid||state!==match||match.screen!=='game')return null;
    const postAllies=alive(owner);
    if(!postAllies.length){finishProtocol(owner,card);return null;}
    const postMax=Math.max(...postAllies.map(r=>r.int));
    const tied=postAllies.filter(r=>r.int===postMax);
    if(!owner.isAI){
      redirected=tied.length===1?tied[0]:await new Promise(resolve=>ask('Intercepción Oportuna: elige qué Resonante con mayor Integridad recibe el daño',tied.map(r=>({cardId:r.template.id,label:r.template.name,detail:`${r.int} INT · recibirá ${damage} de daño`})),i=>resolve(tied[i]),'intercepcion-oportuna'));
    }else if(!tied.includes(redirected)){
      redirected=tied.find(r=>r!==target)||tied[0];
    }
    if(state!==match||match.screen!=='game'){finishProtocol(owner,card);return null;}
    target.noBattleDamageTurn=match.turnNumber;
    finishProtocol(owner,card);
    if(!redirected)return null;
    if(redirected===target)addLog(`Intercepción Oportuna: ${target.template.name} queda protegido contra daño futuro por batalla este turno, pero al tener la mayor INT igualmente recibe ${damage} de daño.`,'important');
    else addLog(`Intercepción Oportuna: ${target.template.name} no recibe daño por batalla este turno; redirige ${damage} de daño a ${redirected.template.name}.`,'good');
    return {target:redirected,damage};
  }
  function triggerBoardShake(){
    if(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
    addCombatFX('shake',{},280);
    $app.querySelector('.mat-stage')?.classList.add('is-shaking');
  }
  function applyDamage(target,amount,owner,playSound=true){
    const targetOwner=owner||ownerOf(target);
    const before=target.int,actual=Math.max(0,amount);target.int=Math.max(0,target.int-actual);target.damageThisTurn+=actual;
    if(actual>0){
      addCombatFX('damage',{target:combatRef(target),amount:actual,before,after:target.int},1700);
      if(playSound)globalThis.AethelgateAudio?.play('hit');
      if(actual>=3||target.int===0)triggerBoardShake();
    }
    addLog(`${target.template.name} recibe ${actual} de daño y queda en ${target.int} INT.`,actual?'damage':'');
    if(target.int===0){defeat(target,targetOwner);return;}
    if(actual>0&&!target.dead&&target.template.faction==='Drkónic'&&targetOwner){
      if(hasActivePermanent(targetOwner,'cicatrices-de-guerra')){
        target.cicatricesDef=(target.cicatricesDef||0)+1;
        addLog(`Cicatrices de Guerra: ${target.template.name} obtiene +1 DEF permanente (${target.cicatricesDef} total).`,'good');
      }
      if(hasActivePermanent(targetOwner,'juramento-a-veyrath')){
        target.juramentoAtk=(target.juramentoAtk||0)+1;
        addLog(`Juramento a Veyrath: ${target.template.name} obtiene +1 ATK permanente (${target.juramentoAtk} total).`,'good');
      }
    }
  }
  function defeat(r,owner){
    if(r.dead)return;r.dead=true;r.burnCounters=0;r.frostCounters=0;r.frostExpiresOn=[];r.freezeLockedUntil=0;r.kryssaraAtk=0;
    r.atkUntilCombatEnds=0;r.defUntilCombatEnds=0;r.overloadBurn=0;
    addCombatFX('defeat',{target:combatRef(r)},1400);
    playAudio('defeat');
    for(const a of r.artifacts)owner.discard.push({uid:a.uid,cardId:a.cardId});r.artifacts=[];
    if(r.channel){const ch=r.channel;owner.discard.push({uid:ch.uid,cardId:ch.cardId});r.channel=null;clearPermanentBuffs(owner,ch.cardId);}
    owner.reserve.push({uid:uid(),cardId:`res-${r.template.id}`,isResonant:true});
    addLog(`${r.template.name} fue derrotado; sus Artefactos se destruyen y se convierte en 1 Ether disponible.`,'important');checkVictory();
  }
  function startHumanAttack(r){
    const p=localPlayer(),opp=remotePlayer();
    if(state.response||state.effectSequence||state.phase!=='batalla'||state.activeIndex!==viewerIndex()||!canEnterBattle()||state.battleCancelledTurn===state.turnNumber||!ethari.canAttack(p,r))return;
    const targets=alive(opp).filter(x=>ethari.canAttack(p,r,x));if(!targets.length){addLog('No quedan defensores disponibles para este turno.');render();return;}
    declareAttacker(p,r);
  }
  async function resolveHumanResponse(action,card){
    if(action?.startsWith('matriz:')){const p=localPlayer();for(const r of alive(p)){const a=r.artifacts.find(a=>a.uid===action.slice(7));if(a)return ethari.artifact(p,r,a);}return;}
    if(action?.startsWith('ethari:')){const p=localPlayer(),r=byId(p,action.slice(7));if(r)return ethari.ability(p,r);return;}
    if(action==='vekar'){
      const p=localPlayer(),attacker=state.response?.attacker?.resonant;
      if(attacker?.template.id==='vekar'&&canUseVekarAbility(p,attacker)&&ethari.payAction(p,attacker,1)){
        attacker.vekarUsedTurn=state.turnNumber;
        if(!await showResonantAbility(p,attacker))return;
        if(state.screen!=='game'||!state.response||state.response.cancelled||attacker.dead){render();return;}
        attacker.atkCombat+=2;
        addLog(`${attacker.template.name} obtiene +2 ATK hasta el final del combate.`,'good');
      }
      render();
      return;
    }
    const p=localPlayer(),res=state.response?.defender.resonant;if(!state.response||!res)return;
    if(action==='cobertura'||action==='escudo-ultima'||action==='respuesta-instintiva'){playCard(p,card,{free:false});return;}
    const protector=alive(p).find(ally=>ally.template.id==='darek'&&!ally.abilityUsed);
    if(action==='darek'&&protector&&ethari.payAction(p,protector,1)){
      if(!await showResonantAbility(p,protector))return;
      protector.abilityUsed=true;res.defCombat+=res.artifacts.length?2:1;
      addLog(`Darek protege a ${res.template.name} con +${res.artifacts.length?2:1} DEF.`,'good');
    }
    if(action==='escudo-cinetico'){
      const a=res.artifacts.find(x=>x.cardId==='escudo-cinetico'&&!x.used);
      if(a)return activatePaidArtifact(p,res,a,1,()=>{
        a.used=true;res.defCombat+=1;addLog('Escudo Cinético aporta +1 DEF.','good');
      });
    }
    if(action==='propulsor'){
      const a=res.artifacts.find(x=>x.cardId==='propulsor'&&!x.used);if(a&&p.hand.length&&availableEther(p)>=ethari.tax(res)){
        ask('Propulsor Gravitatorio: elige una carta para descartar',p.hand.map(c=>({cardId:c.cardId,label:cardTemplate(c.cardId).name,detail:`${cardTemplate(c.cardId).kind==='artifact'?'Artefacto':'Protocolo'} · coste ${cardTemplate(c.cardId).cost}`})),async i=>{
          const discard=p.hand[i];if(!discard)return;
          await activatePaidArtifact(p,res,a,0,()=>{
            a.used=true;state.response.cancelled=true;addLog(`Propulsor cancela el ataque; descartas ${cardTemplate(discard.cardId).name}.`,'important');
          },()=>{removeFromHand(p,discard);p.discard.push(discard);});
        },a.cardId);return;
      }
    }
    render();
  }

  function pause(ms){return new Promise(resolve=>setTimeout(resolve,ms));}

  const HAND_CENTER=50.5;
  function handCardPosition(count,index,side){
    const step=39.3/Math.max(7,count);
    const width=Math.min(5.2,step-.2)*(side?1:1.05);
    return {left:HAND_CENTER+(index-(count-1)/2)*step-width/2,top:side?-1.7:91.1,width,height:8.6};
  }
  function handFanStyle(count,index){
    const offset=(index-(count-1)/2)*Math.min(1,6/Math.max(1,count-1));
    return `--fan-angle:${offset*5}deg;--fan-x:${offset*4}px;--fan-y:${Math.abs(offset)*3}px`;
  }
  function cardMovementSnapshot(){
    const cards=[];
    for(const [actualSide,p] of state.players.entries()){
      const visualSide=toVisualSide(actualSide);
      const add=(card,zone,label,x,y,width,hidden=false)=>{
        if(!card)return;
        const id=card.isResonant&&card.cardId?card.cardId.replace(/^res-/,''):(card.cardId||'');
        const image=card.hidden||!id?'':cardImage(id);
        cards.push({key:card.isResonant&&id?`${actualSide}:res:${id}`:`${actualSide}:${card.uid}`,zone:`${actualSide}:${zone}`,label,x,y,width,hidden:hidden||Boolean(card.hidden),image});
      };
      p.hand.forEach((card,i)=>{
        const {left,top,width,height}=handCardPosition(p.hand.length,i,visualSide);
        add(card,'hand',visualSide?'Mano rival':'Mano',left+width/2,top+height/2,width,Boolean(visualSide)||Boolean(card.hidden));
      });
      const {resonant,artifact}=FIELD_ROWS[visualSide];
      for(const {key,label,row} of RESOURCE_ROWS){
        const {width,height}=FIELD_CARD_SIZE;
        const addResource=(card,zone,name)=>add(card,zone,name,RESOURCE_X[visualSide]+width/2,FIELD_ROWS[visualSide][row].top+height/2,width,!card?.isResonant);
        p[key].forEach(card=>addResource(card,key,label));
        if(key==='reserve')p.exhausted.forEach(card=>addResource(card,'exhausted','Ether pagado'));
      }
      const storageSize=FIELD_CARD_SIZE;
      for(const [list,zone,label] of [[p.discard,'discard','Descarte'],[p.removed,'removed','Remoción']]){
        list.forEach(card=>add(card,zone,label,STORAGE_X[visualSide]+storageSize.width/2,STORAGE_ROWS[visualSide][zone]+storageSize.height/2,storageSize.width));
      }
      p.team.forEach((r,i)=>{
        if(r.dead)return;
        const x=RESONANT_CENTERS[i];
        add({cardId:r.template.id,isResonant:true},'resonant','Campo',x,resonant.top+resonant.height/2,resonant.width);
        r.artifacts.forEach((card,index)=>{
          const center=x+artifact.width*artifactStackOffset(visualSide,r.artifacts.length,index)/100;
          add(card,`artifact:${r.template.id}`,'Artefactos',center,artifact.top+artifact.height/2,artifact.width);
        });
        if(r.channel){
          const {left,top,size}=CHANNEL_OVERLAY;
          const overlayX=x+resonant.width*((left+size/2)/100-.5);
          const overlayY=resonant.top+resonant.height*(top+size/2)/100;
          add(r.channel,`channel:${r.template.id}`,`Canal de ${r.template.name}`,overlayX,overlayY,resonant.width*size/100);
        }
      });
    }
    return cards;
  }
  function render(){
    globalThis.AethelgateAudio?.setDuelMusic(state.screen==='game');
    const phaseKey=state.screen==='game'?`${state.turnNumber}:${state.activeIndex}:${state.phase}`:null;
    if(phaseKey&&phaseKey!==state.audioPhase){
      const newTurn=state.audioPhase?.split(':')[0]!==String(state.turnNumber);
      playAudio(newTurn&&state.activeIndex===viewerIndex()?'turn':'phase');
    }
    state.audioPhase=phaseKey;
    const local=localPlayer(),remote=remotePlayer();
    if(state.screen==='game'&&remote){
      const seen=state.opponentRevealedUids||(state.opponentRevealedUids=[]);
      for(const r of remote.team)for(const c of [...r.artifacts,...(r.channel?[r.channel]:[])]){
        if(seen.includes(c.uid))continue;
        seen.push(c.uid);
        if(!Object.hasOwn(VISIBLE_PILES,state.matFocus?.type))state.matFocus={type:'field',side:opponentIndex(),id:c.cardId,opponentPlayed:true};
      }
    }
    const finalImpact=state.screen==='finished'&&combatFX.some(f=>f.kind==='damage'&&f.end>Date.now());
    document.body.classList.toggle('in-auth',state.screen==='auth');
    document.body.classList.toggle('in-onboarding',state.screen==='onboarding');
    document.body.classList.toggle('in-match',state.screen==='game'||finalImpact);
    document.body.classList.toggle('in-deck-manager',state.screen==='deck-detail');
    document.body.classList.toggle('in-deck-selection',state.screen==='decks');
    document.body.classList.toggle('in-squad-setup',state.screen==='setup'||state.screen==='pvp-lobby');
    document.body.classList.toggle('in-sideboard',state.screen==='sideboard');
    document.body.classList.toggle('in-defeat',state.screen==='finished'&&!finalImpact&&Boolean(local)&&state.winner!==local.name&&state.winner!=='Empate');
    document.body.classList.toggle('in-victory',state.screen==='finished'&&!finalImpact&&Boolean(local)&&state.winner===local.name);
    document.body.classList.toggle('has-response',Boolean(state.response));
    renderAccountBar();
    if(state.screen==='auth'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderAuth();return;}
    if(state.screen==='onboarding'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderOnboarding();return;}
    if(state.screen==='deck-detail'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderDeckManager();return;}
    if(state.screen==='decks'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderDeckSelection();return;}
    if(state.screen==='setup'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderSetup();return;}
    if(state.screen==='pvp-lobby'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderPvpLobby();return;}
    if(state.screen==='turn-order'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderTurnOrder();return;}
    if(state.screen==='mulligan'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderMulligan();return;}
    if(state.screen==='sideboard'){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderSideboard();return;}
    if(state.screen==='finished'&&!finalImpact){cancelOpeningSequence();globalThis.AethelgateCardMotion?.reset();renderFinished();return;}
    const handsBefore=globalThis.AethelgateCardMotion?.handPositions();
    renderMatGame();
    globalThis.AethelgateCardMotion?.update(cardMovementSnapshot(),document.querySelector('.mat-board'));
    if(handsBefore)globalThis.AethelgateCardMotion.settleHands(handsBefore);
    animateCombatIntegrity();
    scheduleResponsePass();
    if(state.screen==='game')saveMatchProgress();
  }
  function renderAccountBar(){
    const bar=document.getElementById('account-bar');
    if(!bar)return;
    const acc=currentAccount();
    const etherumGem='<svg class="etherum-gem-icon" viewBox="0 0 16 20" aria-hidden="true"><polygon points="8,1 14,10 8,19 2,10" fill="url(#ethGem)"/><polygon points="8,1 14,10 8,10" fill="#d9faff" opacity="0.55"/><polygon points="8,10 14,10 8,19" fill="#1b89c9" opacity="0.55"/><defs><linearGradient id="ethGem" x1="2" y1="2" x2="14" y2="18" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#9cf3ff"/><stop offset="55%" stop-color="#38c8ff"/><stop offset="100%" stop-color="#1473b8"/></linearGradient></defs></svg>';
    const userIcon='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0Z"/></svg>';
    if(isAuthenticatedAccount()&&acc){
      const packs=acc.packs?.length||0;
      bar.innerHTML=`<div class="account-capsule"><span class="account-chip">@${escapeHtml(acc.username)}</span><span class="account-capsule-sep" aria-hidden="true"></span><span class="etherum-badge" title="Etherum disponibles">${etherumGem}<span>${acc.wallet?.etherum||0} Etherum</span></span><button class="btn shop-btn" type="button" data-action="open-shop-modal">Tienda</button></div>${packs?`<button class="btn primary packs-button" type="button" data-action="open-packs-modal">Sobres (${packs})</button>`:''}<button class="topbar-icon-btn account-btn" type="button" data-action="open-packs-modal" aria-label="Cuenta"><span class="topbar-icon-box" aria-hidden="true">${userIcon}</span><span class="topbar-icon-label">Cuenta</span></button>`;
      return;
    }
    if(isGuestMode()){
      if(isPagesEdition){
        bar.innerHTML='<div class="account-capsule is-guest"><span class="account-chip is-guest">Edición web · Duelo contra IA</span></div>';
        return;
      }
      bar.innerHTML=`<div class="account-capsule is-guest"><span class="account-chip is-guest">Invitado · Sin historial</span></div><button class="topbar-icon-btn account-btn" type="button" data-action="open-packs-modal" aria-label="Cuenta"><span class="topbar-icon-box" aria-hidden="true">${userIcon}</span><span class="topbar-icon-label">Cuenta</span></button>`;
      return;
    }
    bar.innerHTML='<span class="account-badge">MODO DUELO · IA</span>';
  }
  function renderAuth(){
    const tab=authState.tab||'login';
    const isReg=tab==='register';
    const isGoogle=tab==='google';
    const offlineNote=accountClient?.getState().offline?'<p class="auth-notice" role="status">No se detectó servidor local. Puedes jugar sin conexión como invitado vs IA.</p>':'';
    const errorHtml=authState.error?`<p class="auth-error" role="alert">${escapeHtml(authState.error)}</p>`:'';
    const googleIcon='<svg class="auth-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.25-.96 2.31-2.05 3.02l3.32 2.58c1.94-1.79 3.05-4.42 3.05-7.55 0-.72-.06-1.42-.19-2.09H12z"/><path fill="#34A853" d="M12 21.8c2.76 0 5.08-.91 6.77-2.48l-3.32-2.58c-.92.62-2.1.99-3.45.99-2.65 0-4.9-1.79-5.71-4.2l-3.42 2.64C4.55 19.53 8.01 21.8 12 21.8z"/><path fill="#4A90E2" d="M6.29 13.53a5.88 5.88 0 0 1 0-3.76L2.87 7.13a9.81 9.81 0 0 0 0 9.04l3.42-2.64z"/><path fill="#FBBC05" d="M12 5.97c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.07 2.92 14.76 1.9 12 1.9 8.01 1.9 4.55 4.17 2.87 7.13l3.42 2.64C7.1 7.36 9.35 5.97 12 5.97z"/></svg>';
    const guestIcon='<svg class="auth-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="M14.5 6.5 18 3h3v3l-3.5 3.5M5 14l4 4M7 17l-3 3M3 19l2 2"/></svg>';
    let formHtml='';
    if(isGoogle){
      formHtml=`<form id="auth-form" class="auth-form" data-mode="google">
        <p class="auth-helper">Acceso rápido con Google (modo local de prueba).</p>
        <label class="auth-field"><span>Correo de Google</span><input id="auth-google-email" name="email" type="email" required autocomplete="email" placeholder="duelista@gmail.com" value="${escapeHtml(authState.email)}" ${authState.googleNeedsUsername?'readonly':''}></label>
        ${authState.googleNeedsUsername?`<label class="auth-field"><span>Nombre de duelista</span><input id="auth-username" name="username" type="text" required minlength="3" maxlength="24" placeholder="Tu apodo en la arena" value="${escapeHtml(authState.username)}"></label>`:''}
        <div class="auth-form-actions">
          <button class="btn primary launch-button" type="submit" ${authState.busy?'disabled':''}>${authState.busy?'Conectando…':authState.googleNeedsUsername?'Crear cuenta con Google':'Continuar con Google →'}</button>
          <button class="btn" type="button" data-action="auth-tab" data-tab="login">← Volver</button>
        </div>
      </form>`;
    }else{
      formHtml=`<form id="auth-form" class="auth-form" data-mode="${isReg?'register':'login'}">
        <label class="auth-field"><span>Correo electrónico</span><input id="auth-email" name="email" type="email" required autocomplete="email" placeholder="correo@ejemplo.com" value="${escapeHtml(authState.email)}"></label>
        ${isReg?`<label class="auth-field"><span>Nombre de duelista</span><input id="auth-username" name="username" type="text" required minlength="3" maxlength="24" autocomplete="nickname" placeholder="Ej. KaiVanguard" value="${escapeHtml(authState.username)}"></label>`:''}
        <label class="auth-field"><span>Contraseña</span><input id="auth-password" name="password" type="password" required minlength="6" autocomplete="${isReg?'new-password':'current-password'}" placeholder="Mínimo 6 caracteres" value="${escapeHtml(authState.password)}"></label>
        <div class="auth-form-actions">
          <button class="btn primary launch-button" type="submit" ${authState.busy?'disabled':''}>${authState.busy?'Procesando…':isReg?'Crear cuenta y reclamar bono →':'Entrar a la Arena →'}</button>
        </div>
      </form>`;
    }
    const heading=isGoogle?'Acceso con Google':isReg?'Forja tu Cuenta':'Accede a la Arena';
    const subtitle=isReg?'Crea tu cuenta local para recibir 500 Etherum, 5 sobres iniciales y guardar tus mazos.':'Sincroniza tu colección de cartas, sobres, Etherum y progreso de duelos contra la IA.';
    const panelHtml=`<span class="auth-corner-accents" aria-hidden="true"></span>
      <div class="auth-head">
        <div class="auth-head-kicker">
          <img class="auth-mobile-emblem" src="assets/icons/aethelgate-crystal-logo.svg" alt="" aria-hidden="true">
          <p class="eyebrow">PORTAL DE DUELISTA</p>
        </div>
        <h2>${heading}</h2>
        <div class="auth-ornament" aria-hidden="true"><span></span><i></i><span></span></div>
        <p class="auth-subtitle">${subtitle}</p>
      </div>
      ${offlineNote}
      <div class="auth-tabs" role="tablist" aria-label="Método de acceso">
        <button class="btn ${tab==='login'?'primary':''}" type="button" role="tab" aria-selected="${tab==='login'}" data-action="auth-tab" data-tab="login">Iniciar sesión</button>
        <button class="btn ${tab==='register'?'primary':''}" type="button" role="tab" aria-selected="${tab==='register'}" data-action="auth-tab" data-tab="register">Crear cuenta</button>
      </div>
      ${formHtml}
      ${errorHtml}
      <div class="auth-divider" aria-hidden="true"><span>O ENTRA AL INSTANTE</span></div>
      <div class="auth-alt">
        ${isGoogle?'':`<button class="btn auth-google-btn" type="button" data-action="auth-tab" data-tab="google">${googleIcon}<span>Continuar con Google</span></button>`}
        <button class="btn auth-guest-btn" type="button" data-action="enter-guest">${guestIcon}<span>Entrar como Invitado (sin conexión · solo vs IA)</span></button>
      </div>`;
    const existingPanel=$app.querySelector('.auth-shell .auth-panel');
    if(existingPanel){
      existingPanel.innerHTML=panelHtml;
      return;
    }
    $app.innerHTML=`<section class="auth-stage" aria-label="Portal de acceso a AETHELGATE">
      <div class="auth-backdrop" aria-hidden="true"></div>
      <div class="auth-shell">
        <aside class="auth-showcase" aria-label="Resumen de AETHELGATE">
          <div class="auth-brand-hero">
            <div class="auth-emblem-ring"><img class="auth-emblem-img" src="assets/icons/aethelgate-crystal-logo.svg" alt=""></div>
            <div class="auth-brand-copy">
              <p class="eyebrow">ARENA TÁCTICA DE ETHER</p>
              <img class="auth-wordmark" src="assets/icons/aethelgate-wordmark.svg" alt="AETHELGATE" width="853" height="82">
            </div>
          </div>
          <div class="auth-card-fan" aria-hidden="true">
            <figure class="auth-fan-card is-left"><img src="assets/cards/resonants/astra.webp" alt=""></figure>
            <figure class="auth-fan-card is-center"><img src="assets/cards/ethari/resonants/aethlysiel.webp" alt=""></figure>
            <figure class="auth-fan-card is-right"><img src="assets/cards/drkonic/resonants/ashira.webp" alt=""></figure>
          </div>
          <div class="auth-perks">
            <span class="auth-perk is-gold"><strong>◆ 500</strong> Etherum iniciales</span>
            <span class="auth-perk is-cyan"><strong>5 Sobres</strong> de bienvenida</span>
            <span class="auth-perk"><strong>Deck + Tienda</strong> locales</span>
          </div>
        </aside>
        <section class="panel setup-panel auth-panel">${panelHtml}</section>
      </div>
    </section>`;
  }
  function renderOnboarding(){
    const starterMap={humanos:['astra','darek','kaira'],ethari:['aethyr','aethlysiel','vaelthara']};
    const pickedId=starterMap[authState.starterSelected]?authState.starterSelected:'humanos';
    const pickedDeck=DECKS.find(d=>d.id===pickedId);
    const starterTeam=(starterMap[pickedId]||[]).map(id=>resTemplate(id)?.name||id).join(', ');
    const cards=DECKS.map(deck=>{
      const available=Boolean(deck.ready&&starterMap[deck.id]);
      const selected=available&&deck.id===pickedId;
      return `<button class="deck-choice onboarding-choice${selected?' selected':''}${available?'':' is-disabled'}" type="button" data-action="pick-starter" data-id="${deck.id}" ${available?'':'disabled'} aria-pressed="${selected}">
        <span class="deck-art"><img src="${deck.cover}" alt=""><span class="deck-status-badge ${available?'is-ready':'is-soon'}">${available?'INICIAL':'PRÓXIMAMENTE'}</span></span>
        <span class="deck-choice-heading"><strong>${escapeHtml(deck.name)}</strong><span class="deck-description">${escapeHtml(deck.description||'Próximamente')}</span></span>
        ${deck.lore?`<span class="deck-choice-lore">${escapeHtml(deck.lore)}</span>`:''}
      </button>`;
    }).join('');
    $app.innerHTML=`<section class="panel setup-panel onboarding-panel">
      <div class="onboarding-head">
        <div class="deck-selection-title"><p class="eyebrow">BIENVENIDA · FACCIÓN INICIAL</p><h2>Elige tu facción de inicio</h2></div>
        <div class="onboarding-reward-pill">Deck básico (50 cartas + 1 Estandarte + 3 Resonantes) · <strong>500 Etherum</strong> · <strong>5 Sobres</strong></div>
      </div>
      <div class="deck-picker onboarding-picker" style="--deck-slots:${DECKS.length}">
        ${cards}
      </div>
      ${authState.error?`<p class="auth-error" role="alert">${escapeHtml(authState.error)}</p>`:''}
      <div class="setup-footer onboarding-footer">
        <span class="small-note">Facción elegida: <b>${escapeHtml(pickedDeck?.name||'')}</b> · Resonantes iniciales: ${escapeHtml(starterTeam)}</span>
        <button class="btn primary launch-button" type="button" data-action="confirm-starter" ${authState.busy?'disabled':''}>${authState.busy?'Preparando inventario…':'Reclamar deck inicial y entrar →'}</button>
      </div>
    </section>`;
  }
  function renderDeckSelection(){
    const chosen=selectedDeck();
    const savedMatch=persistence.peekSummary();
    const statsSummary=progression.getSummary();
    const acc=currentAccount();
    const slots=DECKS.length;
    const crests={
      humanos:'M20 4 26 10 20 22 14 10Z M3 8 12 13 18 25 6 16Z M37 8 28 13 22 25 34 16Z M8 21 20 30 32 21 20 37Z',
      ethari:'M20 1 25 14 20 25 15 14Z M11 6 Q1 22 20 30 Q39 22 29 6 Q47 23 20 36 Q-7 23 11 6Z M1 27 8 31 11 38Z M39 27 32 31 29 38Z',
      drkonic:'M2 1 15 16 20 9 25 16 38 1 32 21 25 25 20 38 15 25 8 21Z M10 16 15 22 18 22Z M30 16 25 22 22 22Z'
    };
    const choices=DECKS.map(deck=>{
      const ownDeck=accountOwnsPlayableDeck(deck);
      const canBuild=!ownDeck&&accountCanBuildDeck(deck);
      const selected=deck.ready&&deck.id===chosen?.id;
      const badgeClass=ownDeck?'is-ready':canBuild?'is-buildable':deck.ready?'is-locked':'is-soon';
      const badgeLabel=ownDeck?'DISPONIBLE':canBuild?'ARMABLE':deck.ready?'SIN DECK':'PRÓXIMAMENTE';
      const aria=ownDeck?`aria-pressed="${selected}"`:`aria-label="Ver la colección de ${escapeHtml(deck.name)}"`;
      return `<button class="deck-choice${selected?' selected':''}" type="button" data-action="choose-deck" data-id="${deck.id}" ${aria}>
        <span class="deck-art" style="--faction-cover:url('${deck.cover}')"><img src="${deck.cover}" alt=""><span class="deck-status-badge ${badgeClass}">${badgeLabel}</span>
          <svg class="deck-crest" viewBox="0 0 40 40" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${crests[deck.id]||''}"/></svg>
        </span>
        <span class="deck-choice-heading"><strong>${escapeHtml(deck.name)}</strong><span class="deck-description">${escapeHtml(deck.description||'Próximamente')}</span></span>
        ${deck.lore?`<span class="deck-choice-lore">${escapeHtml(deck.lore)}</span>`:''}
      </button>`;
    }).join('');
    const packBanner=isAuthenticatedAccount()&&acc?.packs?.length
      ? `<div class="packs-welcome-banner" role="region" aria-label="Sobres de bienvenida">
          <span>Tienes <strong>${acc.packs.length} sobre(s)</strong> de bienvenida listos para abrir · Saldo: <strong>◆ ${acc.wallet?.etherum||0} Etherum</strong></span>
          <button class="btn primary" type="button" data-action="open-packs-modal">Abrir sobres</button>
        </div>`
      : '';
    $app.innerHTML=`<section class="panel setup-panel deck-selection">
      <div class="deck-selection-header">
        <div class="deck-selection-title"><h2>Elige tu facción</h2></div>
        ${packBanner}
        ${statsSummary.played>0&&!isGuestMode()?`<div class="progression-summary-bar" role="region" aria-label="Resumen de progreso">
          <span>Partidas: <strong>${statsSummary.played}</strong> · Victorias: <strong>${statsSummary.wins}</strong> (${statsSummary.winRate}%) · Racha actual: <strong>${statsSummary.currentStreak}</strong></span>
          <button class="btn" type="button" data-action="open-stats">Ver historial</button>
        </div>`:''}
        ${savedMatch?`<div class="saved-match-banner" role="region" aria-label="Partida guardada">
          <span class="saved-match-info">Partida en curso · Turno ${savedMatch.turnNumber||1}</span>
          <div class="saved-match-actions">
            <button class="btn primary" type="button" data-action="resume-match">Reanudar partida</button>
            <button class="btn" type="button" data-action="discard-saved-match">Descartar</button>
          </div>
        </div>`:''}
      </div>
      <div class="deck-picker" style="--deck-slots:${slots}">
        ${choices}
      </div>
    </section>`;
  }
  function renderSetup(){
    const selected=new Set(state.selected),deck=selectedDeck();
    if(!deck||deck.resonants.length<3){state.screen='decks';renderDeckSelection();return;}
    const config=getSavedDeckConfig(deck);
    const bannerIds=config.banners.length?config.banners:[null];
    const banners=bannerIds.map(id=>{
      if(!id)return `<div class="selection-card squad-banner-card squad-banner-empty">
        <div class="squad-banner-placeholder" aria-hidden="true"></div>
        <div class="selection-caption"><span>Estandarte · Vacío</span></div>
      </div>`;
      const banner=bannerTemplate(id),picked=state.selectedBanner===id;
      return `<div class="selection-card squad-banner-card">
        <button class="resonant-choice ${picked?'selected':''}" data-action="choose-match-banner" data-id="${id}" type="button" aria-pressed="${picked}" aria-label="${escapeHtml(banner.name)}">
          <img class="setup-card-face" src="${cardImage(id)}" alt="" loading="lazy">
          <span class="selected-ribbon">${picked?'ELEGIDO':'SELECCIONAR'}</span>
        </button>
        <div class="selection-caption"><h3>${escapeHtml(banner.name)}</h3><span>Estandarte</span></div>
      </div>`;
    }).join('');
    $app.innerHTML=`<div class="setup-wrap"><section class="panel setup-panel squad-panel"><div class="setup-hero"><div class="setup-copy"><p class="eyebrow">PREPARACIÓN DE ESCUADRA</p><h2>Elige a tu escuadra</h2><p>${deck.ready?(config.banners.length?'Elige tres Resonantes y un Estandarte para entrar a la arena.':'Elige tres Resonantes para jugar contra la IA sin Estandarte.'):'Vista previa de escuadra · Facción en desarrollo.'}</p></div><div class="squad-options"><label class="squad-rival-picker" for="ai-deck"><span>Deck de la IA</span><select id="ai-deck">${rivalDecks.map(option=>`<option value="${option.id}" ${option.id===state.aiDeckId?'selected':''}>${escapeHtml(option.name)}</option>`).join('')}</select></label><label class="squad-rival-picker" for="ai-difficulty"><span>Dificultad</span><select id="ai-difficulty">${Object.entries(AI_DIFFICULTIES).map(([id,label])=>`<option value="${id}" ${id===state.aiDifficulty?'selected':''}>${label}</option>`).join('')}</select></label><label class="squad-rival-picker" for="match-format"><span>Formato</span><select id="match-format"><option value="bo1" ${state.matchFormat!=='bo3'?'selected':''}>Partida rápida (Bo1)</option><option value="bo3" ${state.matchFormat==='bo3'?'selected':''}>Mejor de 3 (Bo3)</option></select></label><button class="btn squad-art-toggle" type="button" data-action="toggle-field-illustrations" aria-label="Mostrar solo la ilustración de los Resonantes en el tablero" aria-pressed="${showFieldIllustrations}">Resonantes en el tablero <strong>${showFieldIllustrations?'Solo ilustración':'Carta completa'}</strong></button></div></div><div class="resonant-picker" style="--squad-columns:${config.resonants.length+bannerIds.length}">${ALL_RESONANTS.filter(r=>config.resonants.includes(r.id)).map(r=>`<div class="selection-card"><button class="resonant-choice ${selected.has(r.id)?'selected':''}" data-action="toggle-team" data-id="${r.id}" type="button" aria-pressed="${selected.has(r.id)}"><img class="setup-card-face" src="${cardImage(r.id)}" alt="Carta de ${r.name}" loading="lazy"><span class="selected-ribbon">${selected.has(r.id)?'EN ESCUADRA':'SELECCIONAR'}</span></button><div class="selection-caption"><h3>${r.name}</h3><span>${r.faction||'Humano'} · ${r.role}</span><div class="selection-stats">${r.atk} ATK · ${r.def} DEF · ${r.maxInt} INT</div></div></div>`).join('')}${banners}</div><div class="setup-footer"><div><button class="btn" type="button" data-action="back-to-decks">← Cambiar deck</button><span class="small-note">Escuadra: <b>${selected.size} de 3</b></span></div><div class="setup-footer-actions">${pvpClient&&!deck.localOnly?`<button class="btn pvp-lobby-btn" type="button" data-action="open-pvp-lobby" ${selected.size!==3||!deck.ready||(config.banners.length&&!config.banners.includes(state.selectedBanner))?'disabled':''}>Duelo PvP (Sala privada)</button>`:''}<button class="btn primary launch-button" data-action="start-game" ${selected.size!==3||!deck.ready||(config.banners.length&&!config.banners.includes(state.selectedBanner))?'disabled':''}>${deck.ready?'Entrar a la arena':'Facción en desarrollo'} <span>→</span></button></div></div></section></div>`;
  }
  function renderPvpLobby(){
    const deck=selectedDeck();
    const banner=bannerTemplate(state.selectedBanner);
    const team=Array.isArray(state.selected)?state.selected:[];
    const hasRoom=Boolean(pvpState.code);
    const loading=pvpState.busy;
    const isBo3=state.matchFormat==='bo3';
    const formatLabel=isBo3?'Mejor de 3 · Bo3':'Combate rápido · Bo1';
    const hostIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 20 7 20 17 12 22 4 17 4 7"/><circle cx="12" cy="12" r="3"/></svg>';
    const guestIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 7h3a5 5 0 0 1 0 10h-3"/><path d="M9 17H6A5 5 0 0 1 6 7h3"/><line x1="8" y1="12" x2="16" y2="12"/></svg>';
    const copyIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    const squadChips=team.map(id=>{
      const r=resTemplate(id);
      if(!r)return '';
      const art=FIELD_ILLUSTRATIONS[id]||cardImage(id);
      const shortName=r.name.split(/[\s,]+/)[0];
      return `<div class="pvp-loadout-unit" title="${escapeHtml(r.name)}"><span class="pvp-loadout-thumb"><img src="${art}" alt=""></span><span>${escapeHtml(shortName)}</span></div>`;
    }).join('');
    const bannerChip=banner
      ? `<div class="pvp-loadout-unit is-banner" title="${escapeHtml(banner.name)}"><span class="pvp-loadout-thumb"><img src="${cardImage(banner.id)}" alt=""></span><span>${escapeHtml(banner.name)}</span></div>`
      : '';
    $app.innerHTML=`<div class="setup-wrap"><section class="panel setup-panel pvp-lobby-panel" data-faction="${escapeHtml(deck?.id||'')}">
      <header class="setup-hero pvp-lobby-head">
        <div class="setup-copy">
          <p class="eyebrow">MULTIJUGADOR EN TIEMPO REAL · RED LOCAL</p>
          <h2>Sala privada PvP</h2>
          <p>Enfrenta a otro jugador en tiempo real con tu escuadra y mazo validado.</p>
        </div>
        <button class="btn pvp-back-btn" type="button" data-action="pvp-back">← Volver a la escuadra</button>
      </header>
      <div class="pvp-loadout-strip" aria-label="Escuadra preparada">
        <div class="pvp-loadout-units">${squadChips}${bannerChip}</div>
        <div class="pvp-loadout-meta">
          <span class="pvp-meta-pill">${escapeHtml(deck?.name||'')}</span>
          <span class="pvp-meta-pill is-format">${formatLabel}</span>
        </div>
      </div>
      ${pvpState.error?`<p class="auth-error" role="alert">${escapeHtml(pvpState.error)}</p>`:''}
      <div class="pvp-lobby-grid">
        <section class="pvp-card is-host">
          <div class="pvp-card-head">
            <span class="pvp-card-icon">${hostIcon}</span>
            <div>
              <p class="pvp-card-kicker">ANFITRIÓN</p>
              <h3>Crear sala privada</h3>
            </div>
          </div>
          <p class="small-note">${hasRoom?'Comparte esta clave con tu oponente en otra pestaña o dispositivo de tu red local.':'Genera una clave única de 6 caracteres para invitar a tu oponente.'}</p>
          <div class="pvp-format-picker">
            <span class="pvp-format-label">Tipo de enfrentamiento</span>
            <div class="pvp-format-switch" role="group" aria-label="Tipo de enfrentamiento">
              <button class="btn pvp-format-option${!isBo3?' is-active':''}" type="button" data-action="pvp-set-format" data-id="bo1" aria-pressed="${!isBo3}" ${hasRoom||loading?'disabled':''}><strong>Combate rápido</strong><small>Bo1</small></button>
              <button class="btn pvp-format-option${isBo3?' is-active':''}" type="button" data-action="pvp-set-format" data-id="bo3" aria-pressed="${isBo3}" ${hasRoom||loading?'disabled':''}><strong>Mejor de 3</strong><small>Bo3</small></button>
            </div>
          </div>
          <div class="pvp-card-footer">
            ${hasRoom
              ? `<div class="pvp-code-vault">
                   <strong class="pvp-code-badge" aria-label="Código de sala ${escapeHtml(pvpState.code)}">${escapeHtml(pvpState.code)}</strong>
                   <button class="btn pvp-copy-btn" type="button" data-action="pvp-copy-code">${copyIcon}<span>${pvpState.copied?'¡Copiado!':'Copiar código'}</span></button>
                 </div>
                 <p class="pvp-waiting-note" role="status">${escapeHtml(pvpState.waitingForOpponent||'Esperando rival…')}</p>`
              : `<button class="btn primary pvp-action-btn" type="button" data-action="pvp-create-room" ${loading?'disabled':''}><span>${loading?'Conectando…':'Crear sala privada'}</span><span aria-hidden="true">→</span></button>`}
          </div>
        </section>
        <div class="pvp-grid-divider" aria-hidden="true"><span class="pvp-divider-line"></span><span class="pvp-divider-diamond"><span>O</span></span><span class="pvp-divider-line"></span></div>
        <section class="pvp-card is-guest">
          <div class="pvp-card-head">
            <span class="pvp-card-icon">${guestIcon}</span>
            <div>
              <p class="pvp-card-kicker">INVITADO</p>
              <h3>Unirse con código</h3>
            </div>
          </div>
          <p class="small-note">Ingresa el código de 6 caracteres de una sala activa para entrar directamente.</p>
          <div class="pvp-card-footer">
            <div class="pvp-join-row">
              <input id="pvp-room-code" class="pvp-code-input" type="text" maxlength="6" autocomplete="off" spellcheck="false" placeholder="EJ. A7K9P2" value="${escapeHtml(pvpState.joinCode)}" ${hasRoom||loading?'disabled':''}>
              <button class="btn primary pvp-action-btn" type="button" data-action="pvp-join-room" ${hasRoom||loading?'disabled':''}><span>Unirse</span><span aria-hidden="true">→</span></button>
            </div>
          </div>
        </section>
      </div>
    </section></div>`;
  }
  function renderTurnOrder(){
    const vi=viewerIndex(),oi=opponentIndex();
    const {move,rival,winner,firstPlayer,revealing,aiDeck,aiDifficulty}=state.turnOrder;
    const pvp=isPvpMatch();
    const rivalName=aiDeck?.name||(pvp?'Rival':'IA');
    const rivalShort=pvp?rivalName:'IA';
    const iWon=winner===vi,rivalWon=winner===oi;
    const outcome=rival
      ? `Tú: <b>${escapeHtml(move)}</b> · ${escapeHtml(rivalShort)}: <b>${escapeHtml(rival)}</b> — <strong>${iWon?'Ganaste.':rivalWon?(pvp?`Ganó ${escapeHtml(rivalName)}.`:'Ganó la IA.'):'Empate.'}</strong>`
      : revealing?(pvp?(pvpState.waitingForOpponent||'Tu elección está lista.'):'Tu elección está lista.'):'Elige una opción para definir quién toma el primer turno.';
    const outcomeDetail=iWon?'¿Quién toma el primer turno?':
      rivalWon?(pvp?(pvpState.waitingForOpponent||'El rival está eligiendo quién empieza…'):(firstPlayer===oi?'La IA decidió comenzar.':'La IA te cedió el primer turno.')):
      rival?'Elige de nuevo para desempatar.':revealing?(pvp?'Esperando a que el rival confirme su jugada.':'La IA está revelando su jugada.'):'';
    const actions=iWon
      ? '<button class="btn primary" data-action="choose-first-player" data-id="start">Empezar →</button><button class="btn" data-action="choose-first-player" data-id="cede">Ceder el primer turno</button>'
      : (rivalWon&&!pvp)
        ? '<button class="btn primary" data-action="choose-first-player" data-id="continue">Continuar al mulligan →</button>'
        : '';
    const crestFrame=`<svg class="turn-order-crest-frame" viewBox="0 0 180 240" preserveAspectRatio="none" aria-hidden="true">
      <path d="M18 8h144l10 10v204l-10 10H18L8 222V18Z" stroke="currentColor" stroke-opacity=".34" stroke-width="1.4" fill="none"/>
      <path d="M24 14h132l8 8v44l-4 4v100l4 4v44l-8 8H24l-8-8v-44l4-4V70l-4-4V22Z" stroke="currentColor" stroke-opacity=".55" stroke-width="1.1" fill="none"/>
      <path d="M10 42V18l8-8h34M128 10h34l8 8v24M10 198v24l8 8h34M128 230h34l8-8v-24" stroke="currentColor" stroke-width="2.4" fill="none"/>
      <path d="M72 10h36M72 230h36M10 104v32M170 104v32" stroke="currentColor" stroke-opacity=".9" stroke-width="2" fill="none"/>
    </svg>`;
    const waitPlayerGlyph=`<svg viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="24" stroke-opacity=".18" stroke-width="1"/>
      <circle cx="32" cy="32" r="18" stroke-opacity=".35" stroke-width="1.2" stroke-dasharray="4 4"/>
      <path d="M22 15a19 19 0 0 0 0 34M42 15a19 19 0 0 1 0 34" stroke-width="3.2"/>
      <path d="M26 21a12 12 0 0 0 0 22M38 21a12 12 0 0 1 0 22" stroke-opacity=".75" stroke-width="1.8"/>
      <ellipse cx="32" cy="32" rx="2.6" ry="5.5" fill="currentColor" stroke="none"/>
    </svg>`;
    const lockGlyph=`<svg viewBox="0 0 64 64" aria-hidden="true">
      <polygon points="32,6 54,19 54,45 32,58 10,45 10,19" stroke-opacity=".42" stroke-width="1.3"/>
      <polygon points="32,12 49,22 49,42 32,52 15,42 15,22" stroke-width="2.1"/>
      <circle cx="32" cy="6" r="2" fill="currentColor" stroke="none"/><circle cx="32" cy="58" r="2" fill="currentColor" stroke="none"/>
      <rect x="23" y="29" width="18" height="14" rx="2.5" stroke-width="2.1"/>
      <path d="M27 29v-4a5 5 0 0 1 10 0v4" stroke-width="2.1"/>
      <circle cx="32" cy="36" r="1.8" fill="currentColor" stroke="none"/>
    </svg>`;
    const resolved=winner!==null;
    const crackSvg='<svg class="turn-order-crack" viewBox="0 0 100 130" aria-hidden="true"><path d="M12 22 42 54 28 74 58 98 48 124M42 54 86 44M58 98 90 86M48 16 54 46"/></svg>';
    const dir=iWon?1:-1;
    const shardSpecs=[
      {dx:65,dy:-58,rot:140,w:22,h:16,clip:'polygon(0 0, 100% 20%, 70% 100%)'},
      {dx:92,dy:-22,rot:210,w:18,h:24,clip:'polygon(20% 0, 100% 40%, 10% 100%)'},
      {dx:80,dy:45,rot:-160,w:26,h:18,clip:'polygon(0 30%, 100% 0, 80% 100%)'},
      {dx:38,dy:-75,rot:95,w:16,h:14,clip:'polygon(50% 0, 100% 100%, 0 80%)'},
      {dx:52,dy:72,rot:-125,w:20,h:15,clip:'polygon(0 0, 100% 50%, 20% 100%)'},
      {dx:-24,dy:-66,rot:-90,w:15,h:15,clip:'polygon(0 40%, 100% 0, 60% 100%)'},
      {dx:112,dy:8,rot:260,w:14,h:12,clip:'polygon(0 0, 100% 0, 50% 100%)'},
      {dx:-18,dy:64,rot:115,w:17,h:13,clip:'polygon(10% 0, 100% 60%, 0 100%)'},
      {dx:96,dy:-46,rot:-200,w:12,h:18,clip:'polygon(40% 0, 100% 100%, 0 60%)'},
      {dx:70,dy:20,rot:175,w:16,h:11,clip:'polygon(0 20%, 100% 0, 80% 100%)'}
    ];
    const impactFx=resolved?`<div class="turn-order-winner-halo" aria-hidden="true"></div>
      <div class="turn-order-impact-ring" aria-hidden="true"></div>
      <div class="turn-order-impact-flash" aria-hidden="true"></div>
      <div class="turn-order-shards" aria-hidden="true">${shardSpecs.map(s=>`<span class="turn-order-shard" style="--dx:${s.dx*dir}px;--dy:${s.dy}px;--rot:${s.rot*dir}deg;--w:${s.w}px;--h:${s.h}px;--clip:${s.clip}"></span>`).join('')}</div>`:'';
    const playerCrest=move
      ? `${crestFrame}${rivalWon?crackSvg:''}<svg class="turn-order-hand-glyph" viewBox="0 0 34 34" aria-hidden="true">${TURN_ORDER_HANDS[move]}</svg><span class="turn-order-crest-caption">${escapeHtml(move)}</span>`
      : `${crestFrame}${waitPlayerGlyph}<span class="turn-order-crest-caption">TU ELECCIÓN</span>`;
    const rivalCrest=rival
      ? `${crestFrame}${iWon?crackSvg:''}<svg class="turn-order-hand-glyph" viewBox="0 0 34 34" aria-hidden="true">${TURN_ORDER_HANDS[rival]}</svg><span class="turn-order-crest-caption">${escapeHtml(rival)}</span>`
      : `${crestFrame}${lockGlyph}<span class="turn-order-crest-caption">${revealing?'REVELANDO…':'ESPERANDO REVELACIÓN'}</span>`;
    const tiles=TURN_ORDER_MOVES.map(id=>{
      const picked=id===move;
      return `<button class="turn-order-tile${picked?' is-picked':''}" type="button" data-action="turn-order-move" data-id="${id}" aria-pressed="${picked}" ${revealing||resolved?'disabled':''}>
        <span class="turn-order-tile-icon"><svg viewBox="0 0 34 34" aria-hidden="true">${TURN_ORDER_HANDS[id]}</svg></span>
        <span class="turn-order-tile-label">${id}</span>
      </button>`;
    }).join('');
    const bottomContent=resolved
      ? `<div class="turn-order-actions">${actions||`<p class="pvp-waiting-note" role="status">${escapeHtml(pvpState.waitingForOpponent||'Esperando a que el rival elija quién empieza…')}</p>`}</div>`
      : `<p class="turn-order-prompt">ELIGE TU JUGADA</p><div class="turn-order-choices">${tiles}</div>`;
    const playerLabel=iWon?'GANASTE · TÚ':'TÚ';
    const aiLabel=pvp?(rivalWon?`GANÓ ${escapeHtml(rivalName.toUpperCase())}`:escapeHtml(rivalName.toUpperCase())):(rivalWon?`GANÓ LA IA · ${escapeHtml(aiDeck.name.toUpperCase())}`:`IA · ${escapeHtml(aiDeck.name.toUpperCase())}`);
    const panelCls=resolved?` ${iWon?'is-winner-player':'is-winner-ai'}`:'';
    const pCls=resolved?(iWon?' is-winner':' is-loser'):'';
    const aCls=resolved?(rivalWon?' is-winner':' is-loser'):'';
    const rivalBadgeHtml=pvp
      ? `<div class="turn-order-rival-badge"><span>PvP · ${escapeHtml(rivalName)}</span></div>`
      : `<div class="turn-order-rival-badge"><span>IA · ${escapeHtml(aiDeck.name)}</span> · <em>${escapeHtml(AI_DIFFICULTIES[aiDifficulty])}</em></div>`;
    $app.innerHTML=`<section class="panel setup-panel turn-order-panel${panelCls}">
      <header class="turn-order-head">
        <div>
          <p class="eyebrow">PROTOCOLO DE INICIATIVA</p>
          <h2>Piedra, papel o tijeras</h2>
        </div>
        ${rivalBadgeHtml}
      </header>
      <div class="turn-order-arena">
        <div class="turn-order-duelist is-player${pCls}">
          <span class="turn-order-duelist-label">${playerLabel}</span>
          <div class="turn-order-crest${move?' is-picked is-revealed':''}">${playerCrest}</div>
        </div>
        <div class="turn-order-vs" aria-hidden="true">
          <span class="turn-order-beam is-left"></span>
          <span class="turn-order-diamond"><span>VS</span></span>
          <span class="turn-order-beam is-right"></span>
        </div>
        <div class="turn-order-duelist is-ai${aCls}">
          <span class="turn-order-duelist-label">${aiLabel}</span>
          <div class="turn-order-crest${rival?' is-picked is-revealed':''}">${rivalCrest}</div>
        </div>
        ${impactFx}
      </div>
      <div class="turn-order-stage-bottom">${bottomContent}</div>
      <div class="turn-order-footer">
        <button class="btn turn-order-back" type="button" data-action="back-to-squad">← <span>${pvp?'Salir de la sala':(state.turnOrder.resumeSeries?'Volver al resultado':'Volver a la escuadra')}</span></button>
        <div class="turn-order-status${resolved?' is-resolved':''}" role="status" aria-live="polite">${outcome}${outcomeDetail?` <span class="turn-order-status-detail">${outcomeDetail}</span>`:''}</div>
      </div>
    </section>`;
    if(resolved){
      const panel=$app.querySelector('.turn-order-panel'),arena=$app.querySelector('.turn-order-arena'),winEl=$app.querySelector('.turn-order-duelist.is-winner'),loseEl=$app.querySelector('.turn-order-duelist.is-loser');
      if(panel&&arena&&winEl&&loseEl){
        const ar=arena.getBoundingClientRect(),wr=winEl.getBoundingClientRect(),lr=loseEl.getBoundingClientRect();
        const winnerCx=(wr.left+wr.right)/2,loserCx=(lr.left+lr.right)/2,arenaCx=(ar.left+ar.right)/2;
        const strikeX=(loserCx-winnerCx)-dir*Math.min(28,lr.width*0.25);
        const centerX=arenaCx-winnerCx;
        arena.style.setProperty('--strike-x',`${strikeX.toFixed(1)}px`);
        arena.style.setProperty('--center-x',`${centerX.toFixed(1)}px`);
        arena.style.setProperty('--impact-left',`${(loserCx-ar.left).toFixed(1)}px`);
        arena.style.setProperty('--dir',String(dir));
        void panel.offsetWidth;
        panel.classList.add('is-clash-resolved');
      }
    }
  }
  function renderMulligan(){
    const p=localPlayer(),sel=state.mulliganSelected instanceof Set?state.mulliganSelected:new Set(),locked=Boolean(isPvpMatch()&&state.mulliganUsed);
    $app.innerHTML=`<section class="panel setup-panel mulligan-panel"><div class="setup-hero"><div class="setup-copy"><p class="eyebrow">PREPARACIÓN DE PARTIDA</p><h2>Mulligan</h2><p>Devuelve las cartas que quieras cambiar. Robarás la misma cantidad y no perderás tamaño de mano.</p></div><div class="pill">MANO INICIAL · ${p.hand.length} CARTAS</div></div><div class="mulligan-hand">${p.hand.map(c=>{const t=cardTemplate(c.cardId);return `<div class="mulligan-slot"><button class="mulligan-card ${sel.has(c.uid)?'selected':''}" data-action="toggle-mulligan" data-id="${c.uid}" type="button" aria-pressed="${sel.has(c.uid)}" ${locked?'disabled':''}><img src="${cardImage(c.cardId)}" alt="Carta ${t.name}" loading="lazy">${sel.has(c.uid)?'<span class="selected-ribbon">CAMBIAR</span>':''}</button><button class="inspect-link" data-action="preview-card" data-card-id="${c.cardId}" type="button">Ampliar carta ↗</button></div>`;}).join('')}</div><div class="setup-footer">${locked?`<span class="pvp-waiting-note" role="status">${escapeHtml(pvpState.waitingForOpponent||'Esperando a que el rival confirme su Mulligan…')}</span><button class="btn primary launch-button" data-action="confirm-mulligan" disabled>Esperando rival…</button>`:`<span class="small-note">${sel.size?`${sel.size} carta(s) seleccionadas para cambiar.`:'Puedes conservar toda la mano.'}</span><button class="btn primary launch-button" data-action="confirm-mulligan">${sel.size?`Cambiar ${sel.size} carta(s)`:'Conservar mano'} <span>→</span></button>`}</div></section>`;
  }
  const FINISHED_SVG={
    cardCracks:`<svg class="finished-card-cracks" viewBox="0 0 120 160" preserveAspectRatio="none" aria-hidden="true">
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d="M8 44l16 12-5 13 21 16-9 17 17 19-7 17" stroke="#ff3d52" stroke-width="1.25" opacity="0.88"/>
        <path d="M24 56l19-10-4 11M40 85l-21 11 8 10M48 121l19-11" stroke="#ff6676" stroke-width="0.85" opacity="0.72"/>
        <path d="M112 36l-18 17 7 15-21 19 9 20-16 17" stroke="#ff3d52" stroke-width="1.2" opacity="0.85"/>
        <path d="M94 53l-16-8M80 87l21 11M69 107l-14 14" stroke="#ff6676" stroke-width="0.8" opacity="0.68"/>
      </g>
    </svg>`,
    trophy:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/><path d="M12 14v5M8 21h8"/></svg>',
    brokenShield:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 5 6v6c0 4.5 3 8.1 7 9 4-.9 7-4.5 7-9V6Z"/><path d="m13 6-3 5 4 2-3 5"/></svg>',
    shield:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 5 6v6c0 4.5 3 8.1 7 9 4-.9 7-4.5 7-9V6Z"/><path d="M12 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"/></svg>',
    core:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 7 4v10l-7 4-7-4V7Z"/><path d="m12 8 3 4-3 4-3-4Z"/></svg>',
    hourglass:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12M6 21h12M8 3v4l4 5-4 5v4M16 3v4l-4 5 4 5v4"/></svg>',
    clock:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
    stats:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>'
  };
  function renderFinished(){
    const vi=viewerIndex(),oi=opponentIndex();
    const pvp=isPvpMatch();
    const player=localPlayer(),opponent=remotePlayer();
    const rivalName=opponent?.name||(pvp?'Rival':'IA AETHELGATE');
    const defeated=Boolean(player&&state.winner!==player.name&&state.winner!=='Empate');
    const victorious=Boolean(player&&state.winner===player.name);
    const isBo3=state.series?.format==='bo3';
    const seriesOpen=isBo3&&state.series.winner===null;
    const modeLabel=pvp?(isBo3?`SERIE PvP Bo3 (${state.series.scores[vi]}–${state.series.scores[oi]})`:'DUELO PvP'):(isBo3?`SERIE Bo3 (${state.series.scores[vi]}–${state.series.scores[oi]})`:'PARTIDA LOCAL');
    if(!defeated&&!victorious){
      const actions=seriesOpen
        ? `<div class="defeat-actions"><button class="btn primary" data-action="next-series-game" type="button">Repetir Juego ${state.series.gameNumber}</button><button class="btn" data-action="back-to-squad" type="button">Abandonar serie</button></div>`
        : `<button class="btn primary" data-action="restart">Nueva partida</button>`;
      $app.innerHTML=`<section class="panel winner"><p class="eyebrow">FIN DE PARTIDA · ${modeLabel}</p><h2>${renderBrandedText(state.winner)}</h2><p>${renderBrandedText(state.finishMessage)}</p>${actions}<div class="log" style="max-width:600px;margin:20px auto 0">${renderLog()}</div></section>`;
      return;
    }
    const aliveCount=player.team.filter(r=>!r.dead).length,total=player.team.length||3;
    const turns=Math.max(0,state.turnNumber||state.turn||0);
    const elapsed=Math.max(0,(state.matchFinishedAt||Date.now())-(state.matchStartedAt||state.matchFinishedAt||Date.now()));
    const duration=`${String(Math.floor(elapsed/60000)).padStart(2,'0')}:${String(Math.floor(elapsed/1000)%60).padStart(2,'0')}`;
    const squadShowcase=`<div class="finished-squad" aria-label="Estado final de tu escuadra">${player.team.map(r=>{
      const dead=Boolean(r.dead);
      const isFullArt=Boolean(FIELD_ILLUSTRATIONS[r.template.id]);
      const art=FIELD_ILLUSTRATIONS[r.template.id]||cardImage(r.template.id);
      const badge=dead?(defeated?'0 INT · DERROTADO':'DERROTADO'):`${r.int}/${r.template.maxInt} INT`;
      return `<figure class="finished-resonant-card ${dead?'is-defeated':'is-alive'}${dead&&defeated?' is-cracked':''}">
        <div class="finished-resonant-frame">
          <img class="${isFullArt?'':'is-card-crop'}" src="${art}" alt="${escapeHtml(r.template.name)}">
          ${!dead&&victorious?'<span class="finished-card-corners" aria-hidden="true"></span>':''}
          ${dead&&defeated?FINISHED_SVG.cardCracks:''}
          <figcaption class="finished-resonant-badge">${badge}</figcaption>
        </div>
      </figure>`;
    }).join('')}</div>`;
    const guestNote=!pvp&&isGuestMode()?' Modo invitado: esta partida no se registra en tu historial ni otorga Etherum.':'';
    if(victorious){
      const rivalDefeatedCount=opponent?.team.filter(r=>r.dead).length||0,rivalTotal=opponent?.team.length||3;
      const baseReason=rivalDefeatedCount>=3?'Derrotaste al tercer Resonante rival.':state.finishMessage.toLowerCase().includes('agotamiento')?`${opponent?.name||(pvp?'El rival':'La IA')} perdió por agotamiento de su Memoria de Datos.`:state.finishMessage;
      const aiNote=(seriesOpen&&state.series.lastAISummary?` ${state.series.lastAISummary}`:isBo3&&state.series.winner===vi?' ¡Ganaste la serie al Mejor de 3!':'')+guestNote;
      const rewardHtml=state.matchReward
        ? (state.matchReward.pending
            ? '<div class="victory-reward-pill is-pending" role="status">Calculando recompensa de Etherum…</div>'
            : state.matchReward.awarded>0
              ? `<div class="victory-reward-pill" role="status"><span>RECOMPENSA DE VICTORIA</span><strong>◆ +${state.matchReward.awarded} Etherum</strong><small>Saldo total: ${state.matchReward.balance??0} Etherum</small></div>`
              : '')
        : '';
      const stats=state.finishedStatsOpen?`<section class="defeat-details" aria-label="Estadísticas de la partida"><div class="defeat-detail-metrics"><div><span>Deck</span><strong>${escapeHtml(DECKS.find(deck=>deck.id===player.deckId)?.name||'')}</strong></div><div><span>Turnos jugados</span><strong>${turns}</strong></div><div><span>Resonantes rivales derrotados</span><strong>${rivalDefeatedCount} / ${rivalTotal}</strong></div></div><details class="defeat-match-log"><summary>Registro de partida</summary><div class="log">${renderLog()}</div></details></section>`:'';
      const waitingRivalSide=pvp&&seriesOpen&&state.series.lastLoser===oi;
      const actions=seriesOpen
        ? `${waitingRivalSide?'<button class="btn primary victory-new-game" type="button" disabled>Esperando ajustes del rival…</button>':`<button class="btn primary victory-new-game" data-action="next-series-game" type="button">Comenzar Juego ${state.series.gameNumber+1} →</button>`}<button class="btn defeat-squad" data-action="back-to-squad" type="button">Abandonar serie</button>`
        : `<button class="btn victory-new-game" data-action="restart" type="button">Nueva partida</button><button class="btn defeat-squad" data-action="back-to-squad" type="button">← Volver a la escuadra</button>`;
      $app.innerHTML=`<section class="defeat-screen victory-screen" aria-labelledby="victory-title">
        <div class="defeat-scenery" aria-hidden="true"><span class="finished-scenery-veil"></span><span class="finished-corner-accents"></span></div>
        <button class="btn defeat-stats-toggle" data-action="toggle-finished-stats" type="button" aria-expanded="${state.finishedStatsOpen?'true':'false'}">${FINISHED_SVG.stats}<span>${state.finishedStatsOpen?'Ocultar estadísticas':'Ver estadísticas'}</span></button>
        <div class="defeat-content">
          <div class="finished-emblem"><img class="finished-emblem-img" src="assets/illustrations/victory-emblem.webp" alt=""></div>
          <p class="defeat-kicker">FIN DE PARTIDA · ${modeLabel}</p>
          <h2 id="victory-title">VICTORIA</h2>
          <div class="defeat-divider" aria-hidden="true"><span class="finished-dot"></span><span class="finished-line"></span><span class="finished-diamond"></span><span class="finished-line is-right"></span><span class="finished-dot"></span></div>
          <p class="defeat-reason">${escapeHtml(baseReason+aiNote)}</p>
          ${rewardHtml}
          ${squadShowcase}
          <div class="defeat-summary" aria-label="Resumen de la partida">
            <div class="defeat-summary-item"><span class="defeat-icon">${FINISHED_SVG.trophy}</span><div><span class="defeat-summary-label">RESULTADO</span><strong>Victoria</strong></div></div>
            <div class="defeat-summary-item"><span class="defeat-icon">${FINISHED_SVG.shield}</span><div><span class="defeat-summary-label">RESONANTES</span><strong>${aliveCount} / ${total}</strong></div></div>
            <div class="defeat-summary-item"><span class="defeat-icon">${FINISHED_SVG.hourglass}</span><div><span class="defeat-summary-label">TURNOS</span><strong>${turns}</strong></div></div>
            <div class="defeat-summary-item"><span class="defeat-icon">${FINISHED_SVG.clock}</span><div><span class="defeat-summary-label">DURACIÓN</span><strong>${duration}</strong></div></div>
          </div>
          ${stats}
          <div class="defeat-actions">${actions}</div>
        </div>
      </section>`;
      return;
    }
    const defeatedCount=player.team.filter(r=>r.dead).length;
    const enemyTitle=pvp?rivalName:`La IA ${opponent?.name?.replace(/^IA\s+/i,'')||'AETHELGATE'}`;
    const baseReason=defeatedCount>=3?`${enemyTitle} derrotó a tu tercer Resonante aliado.`:state.finishMessage.toLowerCase().includes('agotamiento')?`${enemyTitle} ganó por agotamiento de tu Memoria de Datos.`:state.finishMessage;
    const seriesEndNote=(isBo3&&state.series.winner===oi?(pvp?` ${rivalName} gana la serie al Mejor de 3.`:' La IA gana la serie al Mejor de 3.'):'')+guestNote;
    const stats=state.finishedStatsOpen?`<section class="defeat-details" aria-label="Estadísticas de la partida"><div class="defeat-detail-metrics"><div><span>Deck</span><strong>${escapeHtml(DECKS.find(deck=>deck.id===player.deckId)?.name||'')}</strong></div><div><span>Turnos jugados</span><strong>${turns}</strong></div><div><span>Resonantes derrotados</span><strong>${defeatedCount} / ${total}</strong></div></div><details class="defeat-match-log"><summary>Registro de partida</summary><div class="log">${renderLog()}</div></details></section>`:'';
    const actions=seriesOpen
      ? `<button class="btn primary defeat-new-game" data-action="open-sideboard" type="button">Ajustar Banca y Side Deck (Juego ${state.series.gameNumber+1})</button><button class="btn defeat-squad" data-action="back-to-squad" type="button">Abandonar serie</button>`
      : `<button class="btn defeat-new-game" data-action="restart" type="button">Nueva partida</button><button class="btn defeat-squad" data-action="back-to-squad" type="button">← Volver a la escuadra</button>`;
    $app.innerHTML=`<section class="defeat-screen" aria-labelledby="defeat-title">
      <div class="defeat-scenery" aria-hidden="true"><span class="finished-scenery-veil"></span><span class="finished-corner-accents"></span></div>
      <button class="btn defeat-stats-toggle" data-action="toggle-finished-stats" type="button" aria-expanded="${state.finishedStatsOpen?'true':'false'}">${FINISHED_SVG.stats}<span>${state.finishedStatsOpen?'Ocultar estadísticas':'Ver estadísticas'}</span></button>
      <div class="defeat-content">
        <div class="finished-emblem"><img class="finished-emblem-img" src="assets/illustrations/defeat-emblem.webp" alt=""></div>
        <p class="defeat-kicker">FIN DE PARTIDA · ${modeLabel}</p>
        <h2 id="defeat-title">DERROTA</h2>
        <div class="defeat-divider" aria-hidden="true"><span class="finished-line"></span><span class="finished-diamond is-sm"></span><span class="finished-diamond"></span><span class="finished-diamond is-sm"></span><span class="finished-line is-right"></span></div>
        <p class="defeat-reason">${escapeHtml(baseReason+seriesEndNote)}</p>
        ${squadShowcase}
        <div class="defeat-summary" aria-label="Resumen de la partida">
          <div class="defeat-summary-item"><span class="defeat-icon">${FINISHED_SVG.brokenShield}</span><div><span class="defeat-summary-label">RESULTADO</span><strong>Derrota</strong></div></div>
          <div class="defeat-summary-item"><span class="defeat-icon">${FINISHED_SVG.core}</span><div><span class="defeat-summary-label">RESONANTES</span><strong>${aliveCount} / ${total}</strong></div></div>
          <div class="defeat-summary-item"><span class="defeat-icon">${FINISHED_SVG.hourglass}</span><div><span class="defeat-summary-label">TURNOS</span><strong>${turns}</strong></div></div>
          <div class="defeat-summary-item"><span class="defeat-icon">${FINISHED_SVG.clock}</span><div><span class="defeat-summary-label">DURACIÓN</span><strong>${duration}</strong></div></div>
        </div>
        ${stats}
        <div class="defeat-actions">${actions}</div>
      </div>
    </section>`;
  }
  function renderSideboard(){
    const vi=viewerIndex(),oi=opponentIndex();
    const series=state.series,side=series?.sides?.[vi],draft=state.sideboardDraft;
    if(!series||!side||!draft){state.screen='decks';renderDeckSelection();return;}
    const outCounts={},inCounts={};
    for(const id of draft.cardsOut)outCounts[id]=(outCounts[id]||0)+1;
    for(const id of draft.cardsIn)inCounts[id]=(inCounts[id]||0)+1;
    const teamHtml=side.team.map(id=>{
      const r=resTemplate(id),picked=draft.swapOut===id;
      return `<button class="btn sideboard-chip ${picked?'is-selected':''}" type="button" data-action="sideboard-swap-out" data-id="${id}" aria-pressed="${picked}"><strong>${escapeHtml(r.name)}</strong><small>${r.atk} ATK · ${r.def} DEF · ${r.maxInt} INT</small></button>`;
    }).join('');
    const benchHtml=side.bench.map(id=>{
      const r=resTemplate(id),picked=draft.swapIn===id;
      return `<button class="btn sideboard-chip ${picked?'is-selected':''}" type="button" data-action="sideboard-swap-in" data-id="${id}" aria-pressed="${picked}"><strong>${escapeHtml(r.name)}</strong><small>${r.atk} ATK · ${r.def} DEF · ${r.maxInt} INT</small></button>`;
    }).join('');
    const bannersHtml=side.banners.length?side.banners.map(id=>{
      const b=bannerTemplate(id),picked=draft.banner===id;
      return `<button class="btn sideboard-chip ${picked?'is-selected':''}" type="button" data-action="sideboard-banner" data-id="${id}" aria-pressed="${picked}"><strong>${escapeHtml(b?.name||id)}</strong><small>Estandarte</small></button>`;
    }).join(''):'<p class="small-note">Sin Estandartes disponibles.</p>';
    const mainListHtml=Object.entries(side.mainCounts).filter(([,n])=>n>0).map(([id,n])=>{
      const rem=n-(outCounts[id]||0),t=cardTemplate(id);
      return `<button class="btn sideboard-card-btn" type="button" data-action="sideboard-card-out" data-id="${id}" ${rem<=0||draft.cardsOut.length>=5?'disabled':''}><span>${escapeHtml(t?.name||id)}</span><small>Mazo: ${rem}</small></button>`;
    }).join('');
    const sideListHtml=Object.entries(side.sideCounts).filter(([,n])=>n>0).map(([id,n])=>{
      const rem=n-(inCounts[id]||0),t=cardTemplate(id),limit=t?.unique?1:3;
      const projected=(side.mainCounts[id]||0)-(outCounts[id]||0)+(inCounts[id]||0);
      return `<button class="btn sideboard-card-btn" type="button" data-action="sideboard-card-in" data-id="${id}" ${rem<=0||draft.cardsIn.length>=5?'disabled':''}><span>${escapeHtml(t?.name||id)}</span><small>Side: ${rem} · En mazo: ${projected}/${limit}</small></button>`;
    }).join('');
    const outChips=draft.cardsOut.map((id,index)=>`<button class="btn sideboard-swap-pill" type="button" data-action="sideboard-remove-out" data-index="${index}">− ${escapeHtml(cardTemplate(id)?.name||id)} ×</button>`).join('');
    const inChips=draft.cardsIn.map((id,index)=>`<button class="btn sideboard-swap-pill is-in" type="button" data-action="sideboard-remove-in" data-index="${index}">+ ${escapeHtml(cardTemplate(id)?.name||id)} ×</button>`).join('');
    $app.innerHTML=`<section class="panel setup-panel sideboard-panel">
      <div class="setup-hero">
        <div class="setup-copy">
          <p class="eyebrow">SERIE Bo3 · TÚ ${series.scores[vi]} — ${series.scores[oi]} RIVAL</p>
          <h2>Ajustes para el Juego ${series.gameNumber+1}</h2>
          <p>Como perdiste el juego anterior (Sección 16), puedes cambiar hasta 1 Resonante por uno de Banca, cambiar de Estandarte, intercambiar hasta 5 cartas con tu Side Deck y decidir quién empieza.</p>
        </div>
      </div>
      <div class="sideboard-grid">
        <section class="sideboard-section">
          <h3>Resonantes y Banca (máx. 1 cambio)</h3>
          <div class="sideboard-columns">
            <div><span class="sideboard-label">Escuadra activa (sale)</span><div class="sideboard-list">${teamHtml}</div></div>
            <div><span class="sideboard-label">Banca (entra)</span><div class="sideboard-list">${benchHtml}</div></div>
          </div>
        </section>
        <section class="sideboard-section">
          <h3>Estandarte y Orden de turno</h3>
          <div class="sideboard-list">${bannersHtml}</div>
          <div class="sideboard-first-player" role="group" aria-label="Quién comienza la siguiente partida">
            <button class="btn ${draft.firstPlayer===vi?'primary':''}" type="button" data-action="sideboard-first-player" data-id="${vi}" aria-pressed="${draft.firstPlayer===vi}">Empiezo yo</button>
            <button class="btn ${draft.firstPlayer===oi?'primary':''}" type="button" data-action="sideboard-first-player" data-id="${oi}" aria-pressed="${draft.firstPlayer===oi}">${isPvpMatch()?'Empieza el rival':'Empieza la IA'}</button>
          </div>
        </section>
        <section class="sideboard-section sideboard-cards-section">
          <h3>Side Deck (${draft.cardsOut.length} salientes / ${draft.cardsIn.length} entrantes · máx. 5)</h3>
          ${(outChips||inChips)?`<div class="sideboard-swaps">${outChips}${inChips}</div>`:''}
          <div class="sideboard-columns">
            <div><span class="sideboard-label">Mazo principal (sacar)</span><div class="sideboard-card-list">${mainListHtml}</div></div>
            <div><span class="sideboard-label">Side Deck (meter)</span><div class="sideboard-card-list">${sideListHtml}</div></div>
          </div>
        </section>
      </div>
      ${draft.error?`<p class="sideboard-error" role="alert">${escapeHtml(draft.error)}</p>`:''}
      <div class="setup-footer">
        <button class="btn" type="button" data-action="back-to-squad">Abandonar serie</button>
        <button class="btn primary launch-button" type="button" data-action="confirm-sideboard">Confirmar y jugar Juego ${series.gameNumber+1} <span>→</span></button>
      </div>
    </section>`;
  }
  function returnToSquadAfterGame(){
    const game=state,player=localPlayer(),opponent=remotePlayer();
    const preserved={
      deckId:player?.deckId||game.deckId||null,
      aiDeckId:opponent?.deckId||game.aiDeckId||rivalDecks[0]?.id,
      aiDifficulty:opponent?.difficulty||game.aiDifficulty||'normal',
      matchFormat:game.matchFormat||game.series?.format||'bo1',
      selected:player?.team?.map(r=>r.template.id)||game.selected||[],
      selectedBanner:player?.banner?.id||game.selectedBanner||null
    };
    if(isPvpMatch()){leavePvpRoom('setup',preserved);return;}
    state=newSetupState();
    Object.assign(state,preserved,{screen:'setup'});
    resonantSelection=null;closeModal();render();
  }
  function renderPhaseBar(active){
    const isLocalActive=active===localPlayer();
    const currentIndex=phases.indexOf(state.phase);
    const steps=phases.map((phase,index)=>{
      const label=phaseLabels[phase];
      const skipped=!phaseIsAvailable(phase), current=index===currentIndex;
      const status=skipped?'skipped':current?'current':index<currentIndex?'complete':'upcoming';
      const skipReason=phase==='recuperacion'?'Recuperación requiere haber pasado por Batalla':'Batalla omitida durante el primer turno';
      const accessibleLabel=label+(skipped?' (omitida)':status==='complete'?' (completada)':'');
      const tooltip=skipped?`${label} · ${skipReason}`:label;
      return `<li class="mat-phase-step ${status}" data-phase="${phase}" aria-label="${accessibleLabel}" title="${tooltip}" ${current?'aria-current="step"':''}>
        <svg class="mat-phase-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${phaseIcons[phase]}</svg>
      </li>`;
    }).join('');
    const canAdvance=humanTurnNow()&&!resonantSelection&&!state.response;
    const etherReminder=canAdvance&&state.phase==='inicio'&&!active.placedEther&&active.hand.length>0;
    const end=state.phase==='final';
    return `<nav class="mat-phase-bar ${isLocalActive?'player-phase':'opponent-phase'}${canAdvance?' mat-phase-actionable':''}" aria-label="Fases del turno de ${escapeHtml(active.name)}">
      <div class="mat-phase-owner"><strong>${isLocalActive?'Tú':'Rival'}</strong><span>Turno ${state.turnNumber} · <em class="mat-phase-name">${escapeHtml(phaseLabels[state.phase]||state.phase)}</em></span></div>
      <ol class="mat-phase-track">${steps}</ol>
      ${canAdvance?`<button class="btn mat-phase-next${etherReminder?' mat-phase-ether-reminder':''}" type="button" data-action="next-phase" aria-label="${end?'Terminar turno':'Avanzar fase'}"${etherReminder?' title="Todavía puedes colocar 1 carta como Ether en Inicio"':''}><span>${end?'Terminar':'Avanzar'}</span><span aria-hidden="true">→</span></button>`:''}
    </nav>`;
  }
  function renderMatchStatus(){
    const vi=viewerIndex(),oi=opponentIndex();
    const series=state.series?.format==='bo3'?`<span class="mat-series-pill" aria-label="Serie al mejor de tres, juego ${state.series.gameNumber}, marcador ${state.series.scores[vi]} a ${state.series.scores[oi]}">Bo3 · J${state.series.gameNumber} (${state.series.scores[vi]}–${state.series.scores[oi]})</span>`:'';
    const pvp=isPvpMatch(),timerInfo=getPvpTimerInfo();
    const timer=pvp?`<span id="pvp-timer-label" class="mat-pvp-timer${timerInfo.urgent?' is-urgent':''}" aria-live="off"${timerInfo.text?'':' hidden'}>${escapeHtml(timerInfo.text)}</span>`:'';
    const waiting=pvp&&pvpState.waitingForOpponent?`<span class="mat-series-pill" role="status">${escapeHtml(pvpState.waitingForOpponent)}</span>`:'';
    return series||timer||waiting?`<div class="mat-match-status">${series}${timer}${waiting}</div>`:'';
  }
  function renderSidebarCard(id,name){
    return `<button class="mat-sidebar-card-button" type="button" data-action="preview-card" data-card-id="${id}" aria-label="Ampliar ${escapeHtml(name)}"><img class="mat-sidebar-card" src="${cardImage(id)}" alt=""></button>`;
  }
  function renderPileGallery(kind,side){
    const pile=state.players[side][kind];
    const count=pile.length;
    const cards=pile.slice().reverse().map(({cardId})=>{
      const name=escapeHtml((cardTemplate(cardId)||resTemplate(cardId))?.name||cardId);
      return `<button class="mat-discard-card" type="button" data-action="preview-card" data-card-id="${cardId}" aria-label="Ampliar ${name}"><img src="${cardImage(cardId)}" alt="" loading="lazy"></button>`;
    }).join('');
    const isOpponent=side!==viewerIndex();
    const title=isOpponent?`${VISIBLE_PILES[kind]} del rival`:kind==='discard'?'Tu descarte':'Tu zona de remoción';
    return `<h3 id="mat-pile-title">${title}</h3>
      <div class="mat-discard-pile" data-visible-pile="${kind}:${side}">
        <p class="small-note">${count?`${count} ${count===1?'carta':'cartas'}`:'Sin cartas'}</p>
        ${count?`<div class="mat-discard-cards${swipeCardGalleries()?' card-gallery-horizontal':''}" role="region" aria-labelledby="mat-pile-title" tabindex="0">${cards}</div>`:''}
      </div>`;
  }
  function renderAudioControls(){
    const audio=globalThis.AethelgateAudio;
    const svg=(paths)=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
    const musicIcon=(muted)=>muted
      ?svg('<path d="M9 18V5l12-2v13M9 9l12-2M3 3l18 18"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>')
      :svg('<path d="M9 18V5l12-2v13M9 9l12-2"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>');
    const soundIcon=(muted)=>muted
      ?svg('<path d="M11 5 6 9H2v6h4l5 4V5ZM22 9l-6 6M16 9l6 6"/>')
      :svg('<path d="M11 5 6 9H2v6h4l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>');
    const rulesIcon=svg('<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>');
    return `<div class="mat-audio-controls">
      ${audio?`<button class="btn mat-sound-toggle mat-icon-toggle${audio.musicMuted?' is-muted':''}" type="button" data-action="toggle-music" aria-label="Música ${audio.musicMuted?'desactivada':'activada'}" title="Música ${audio.musicMuted?'desactivada':'activada'}" aria-pressed="${!audio.musicMuted}">${musicIcon(audio.musicMuted)}</button>
      <button class="btn mat-sound-toggle mat-icon-toggle${audio.muted?' is-muted':''}" type="button" data-action="toggle-sound" aria-label="Sonido ${audio.muted?'desactivado':'activado'}" title="Sonido ${audio.muted?'desactivado':'activado'}" aria-pressed="${!audio.muted}">${soundIcon(audio.muted)}</button>`:''}
      ${audio?.levels?`<button class="btn mat-icon-toggle" type="button" data-action="audio-levels" title="Ajustar volumen" aria-label="Ajustar volumen" aria-controls="mat-mixer" aria-expanded="${mixerOpen}">${svg('<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>')}</button>`:''}
      <button class="btn mat-sound-toggle mat-icon-toggle" type="button" data-action="open-rules" aria-label="Reglas rápidas" title="Reglas rápidas">${rulesIcon}</button>
    </div>`;
  }
  let mixerOpen=false;
  function renderMatchResources(p){
    const volumes=globalThis.AethelgateAudio?.levels;
    const mixer=volumes?`<div id="mat-mixer" ${mixerOpen?'':'hidden'}>
      ${['music','effects'].map(channel=>`<label>${channel==='music'?'Música':'Efectos'}
        <input type="range" min="0" max="100" value="${volumes[channel]}" data-volume="${channel}">
        <output>${volumes[channel]}%</output></label>`).join('')}
    </div>`:'';
    const banner=p.banner?`<button class="inspect-link mat-banner-link" data-action="inspect-field" data-card-id="${p.banner.id}">Estandarte: ${escapeHtml(p.banner.name)} ↗</button>`:'<p class="small-note">Sin Estandarte</p>';
    return `<section class="mat-console-section mat-resources" aria-label="Tus recursos">
      <div class="mat-resources-head"><p class="eyebrow">TUS RECURSOS</p>${renderAudioControls()}</div>
      ${mixer}
      <dl class="mat-ether-summary">
        <div><dt>Ether disponible</dt><dd>${p.reserve.length}</dd></div>
        <div><dt>Ether pagado</dt><dd>${p.exhausted.length}</dd></div>
      </dl>
      ${banner}
    </section>`;
  }
  // Las posiciones son estables para que un repintado conserve la trayectoria.
  function renderIntegrityFX(fx,maximum){
    if(!fx)return '';
    const healing=fx.kind==='heal';
    const kind=healing?'heal':'hit';
    const now=Date.now();
    const particles=Array.from({length:10},(_,i)=>{
      const angle=(i*36+13)*Math.PI/180;
      const distance=i%2?10:7;
      const x=healing?(i%2?1:-1)*(3+i*.38):Math.cos(angle)*distance;
      const y=healing?-(6+i*.65):Math.sin(angle)*distance;
      return `<i style="--x:${x.toFixed(2)}cqw;--y:${y.toFixed(2)}cqw;--spin:${i*36+13}deg;--lag:${i*(healing?55:14)}ms"></i>`;
    }).join('');
    return `<div class="mat-${kind}-effect" aria-hidden="true" style="--fx-delay:${fx.start-now}ms;--int-before:${fx.before/maximum*100}%;--int-after:${fx.after/maximum*100}%">
      <div class="mat-sparks">${particles}</div>
      <span class="mat-${healing?'heal':'damage'}-number">${healing?'+':'−'}${fx.amount}</span>
      <span class="mat-${healing?'heal':'int'}-change">${fx.before} → ${fx.after} INT</span>
      <span class="mat-${healing?'heal':'damage'}-track"><i></i></span>
    </div>`;
  }
  function renderMatGame(){
    if(openingSequence&&(openingSequence.match!==state||state.turnNumber!==1||!state.players?.[openingSequence.side]?.hand.some(c=>c.uid===openingSequence.uid)||state.players[openingSequence.side].hand.length!==openingSequence.expectedHandCount)){
      cancelOpeningSequence();
    }
    const vi=viewerIndex(),oi=opponentIndex();
    const p=localPlayer(),ai=remotePlayer(),active=state.players[state.activeIndex];
    const responses=responseOptions();
    const focus=state.matFocus||{type:'resonant',side:vi,id:p.team[0].template.id};
    const showPile=Object.hasOwn(VISIBLE_PILES,focus.type);
    const previousPile=showPile&&$app.querySelector(`[data-visible-pile="${focus.type}:${focus.side}"]`);
    const previousCards=previousPile&&previousPile.querySelector('.mat-discard-cards');
    const pileScroll={left:previousCards?.scrollLeft??0,top:previousCards?.scrollTop??0};
    const pileConsoleScroll=previousPile?$app.querySelector('.mat-console').scrollTop:0;
    const slot=(x,y,w,h,content,extra='',handKey='')=>`<div class="mat-slot ${extra}" ${handKey?`data-hand-key="${handKey}"`:''} style="left:${x}%;top:${y}%;width:${w}%;height:${h}%">${content}</div>`;
    const face=(id,attributes='',extraClass='')=>{
      const name=escapeHtml((cardTemplate(id)||resTemplate(id)||bannerTemplate(id))?.name||BANNER.name);
      return `<button class="mat-face ${extraClass} ${fieldIllustration(id)?'mat-illustration-face':''}" type="button" ${attributes} title="${name}"><img src="${fieldImage(id)}" alt="${name}"></button>`;
    };
    const preview=id=>`data-action="inspect-field" data-card-id="${id}"`;
    let pieces='';
    for(const [actualSide,owner] of state.players.entries()){
      const visualSide=toVisualSide(actualSide);
      const rows=FIELD_ROWS[visualSide];
      for(const [kind,{top,width,height}] of Object.entries(rows)){
        for(const [i,x] of RESONANT_CENTERS.entries()){
          const r=owner.team[i];
          const occupied=r&&(kind==='resonant'||r.artifacts.length);
          pieces+=slot(x-width/2,top,width,height,`<span class="mat-slot-type">${kind==='resonant'?'RESONANTE':'ARTEFACTO'}</span>`,`mat-clean-slot mat-clean-${kind} ${visualSide?'mat-slot-red':'mat-slot-blue'} ${occupied?'mat-slot-occupied':'mat-slot-empty'}`);
        }
      }
    }
    for(const [actualSide,owner] of [[oi,ai],[vi,p]]){
      const visualSide=toVisualSide(actualSide),isOppVisual=visualSide===1,side=actualSide;
      const {resonant,artifact}=FIELD_ROWS[visualSide];
      const bannerLeft=BANNER_CENTERS[visualSide]-resonant.width/2;
      const bannerTop=(resonant.top+artifact.top)/2;
      if(owner.banner){
        const banner=owner.banner;
        const label=escapeHtml(`Ampliar Estandarte ${isOppVisual?'del oponente':'del jugador'}: ${banner.name}`);
        const card=face(banner.id,`data-action="preview-card" data-card-id="${banner.id}" data-side="${side}" aria-label="${label}"`);
        pieces+=slot(bannerLeft,bannerTop,resonant.width,resonant.height,card,`mat-field-card mat-banner-slot${isOppVisual?' mat-opponent-field':''}`);
      }else{
        pieces+=slot(bannerLeft,bannerTop,resonant.width,resonant.height,'<span class="mat-slot-type">ESTANDARTE</span>',`mat-clean-slot mat-slot-empty ${isOppVisual?'mat-slot-red':'mat-slot-blue'}`);
      }
      owner.team.forEach((r,i)=>{
        const x=RESONANT_CENTERS[i],selected=focus.type==='resonant'&&focus.side===side&&focus.id===r.template.id;
        const eligible=resonantSelection?.options.includes(r);
        const matches=ref=>ref?.side===side&&ref.id===r.template.id;
        const incomingAttack=!isOppVisual&&state.response?.type==='attack'&&!state.response.cancelled&&
          state.response.attacker?.owner===ai&&state.response.defender?.resonant===r;
        const targetMarker=incomingAttack?'<span class="mat-incoming-target"><span class="mat-target-label">Objetivo del rival</span></span>':'';
        const hit=[...combatFX].reverse().find(f=>f.kind==='damage'&&matches(f.target)&&f.end>Date.now());
        const heal=[...combatFX].reverse().find(f=>f.kind==='heal'&&matches(f.target)&&f.end>Date.now());
        const block=[...combatFX].reverse().find(f=>f.kind==='block'&&matches(f.target)&&f.end>Date.now());
        const defeatFX=combatFX.some(f=>f.kind==='defeat'&&matches(f.target)&&f.end>Date.now());
        const attacking=combatFX.some(f=>f.kind==='declare'&&matches(f.attacker)&&f.end>Date.now());
        const stun=combatFX.find(f=>f.kind==='stun'&&matches(f.target)&&f.end>Date.now());
        const stunned=r.stunnedUntil&&!r.dead;
        const stunFX=stunned
          ? `<span class="mat-stun-fx" aria-hidden="true">${stun? `<span class="mat-stun-impact" style="animation-delay:${stun.start-Date.now()}ms"></span>`:''}</span><span class="mat-stun-chip">Aturdido</span>`
          : '';
        const exhausted = ethari.isExhausted(r);
        const stats=`${renderBurnCounter(r)}${renderFrostCounter(r)}${stunFX}${renderExhaustionStatus(r, exhausted)}<span class="mat-res-stats">
          ${[['attack','Ataque',atkNow(r)],['defense','Defensa',defNow(r)]].map(([kind,label,value])=>
            `<svg class="mat-stat-orb mat-stat-${kind}" viewBox="0 0 48 48" role="img" aria-label="${label}: ${value}">
              <circle class="mat-stat-shell" cx="24" cy="24" r="22"/>
              <path class="mat-stat-ring" d="M8 17a17.5 17.5 0 0 1 23-9M40 31a17.5 17.5 0 0 1-23 9"/>
              <path class="mat-stat-ticks" d="m35 10 3 3m-1-5 3 3M8 37l3 3m-1-5 3 3"/>
              <text class="mat-stat-value" x="24" y="24" text-anchor="middle" dominant-baseline="central" aria-hidden="true">${value}</text>
            </svg>`).join('')}
        </span>`;
        const abilityReady=!isOppVisual&&canUseResonantAbility(p,r);
        const abilityOpen=abilityReady&&state.fieldAbilityMenu?.type==='resonant'&&state.fieldAbilityMenu.id===r.template.id;
        const permanentOpen=!isOppVisual&&state.fieldAbilityMenu?.type==='permanent'&&state.fieldAbilityMenu.resId===r.template.id&&canRetirePermanent(p,r);
        const fieldActions=!isOppVisual&&!abilityOpen&&!permanentOpen&&canResonantAttack(p,r)?`<button class="btn primary" data-action="attack" data-id="${r.template.id}">Atacar</button>`:'';
        const abilityMenu=abilityOpen?renderFieldAbilityMenu(renderResonantActivation(p,r)):permanentOpen?renderFieldAbilityMenu(`<button class="btn" data-action="retire-permanent" data-id="${r.template.id}">Retirar Permanente</button>`):'';
        const channelCard=r.channel&&!r.dead?face(r.channel.cardId,
          `${preview(r.channel.cardId)} data-side="${side}" data-res-id="${r.template.id}" data-channel-uid="${r.channel.uid}" data-motion-key="${side}:${r.channel.uid}"
          aria-label="${escapeHtml(cardTemplate(r.channel.cardId).name)} · Canalizado por ${escapeHtml(r.template.name)}"
          style="left:${CHANNEL_OVERLAY.left}%;top:${CHANNEL_OVERLAY.top}%;width:${CHANNEL_OVERLAY.size}%;height:${CHANNEL_OVERLAY.size}%"`,
          `mat-channel-card${!isOppVisual&&canRetirePermanent(p,r)?' mat-ability-ready':''}`):'';
        const damageFX=renderIntegrityFX(hit,r.template.maxInt);
        const healFX=renderIntegrityFX(heal,r.template.maxInt);
        const blockFX=block?`<div class="mat-block-effect" aria-hidden="true" style="--fx-delay:${block.start-Date.now()}ms">
          <svg class="mat-ward" viewBox="0 0 100 110" fill="#06467ac9" stroke="#a7f6ff" stroke-width="3">
            <path d="M50 4 94 20C93 65 83 82 50 105 17 82 7 65 6 20Z"/>
            <path d="M50 13 86 26Q86 72 50 95 14 72 14 26Z" fill="none" stroke-width="1.4"/>
            <path d="M50 21 60 39 50 61 40 39Z" fill="#b6ffff"/>
          </svg>
          <span class="mat-block-badge">${escapeHtml(block.label||'BLOQUEADO')}</span></div>`:'';
        const previewBadge=(()=>{
          if(!eligible||resonantSelection?.meta?.kind!=='attack-target')return '';
          const result=previewCombat(resonantSelection.meta.attacker,r,{nyraPenalty:resonantSelection.meta.nyraPenalty});
          const label=result.target==='defender'
            ?(result.lethal?`Derrota (−${result.damage})`:`−${result.damage} INT`)
            :result.target==='attacker'
              ?(result.lethal?`Te derrota (−${result.damage})`:`Rebote −${result.damage}`)
              :'0 daño';
          const cls=result.target==='defender'?'is-favorable':result.target==='attacker'?'is-recoil':'is-neutral';
          return `<span class="mat-combat-preview ${cls}" role="status" aria-label="Resultado estimado: ${label}">${label}</span>`;
        })();
        pieces+=slot(x-resonant.width/2,resonant.top,resonant.width,resonant.height,`${face(r.template.id,`data-action="${eligible?'choose-resonant':'focus-mat'}" data-type="resonant" data-side="${side}" data-id="${r.template.id}" ${hit?`style="animation-delay:${hit.start-Date.now()}ms"`:''}`,abilityReady?'mat-ability-ready':'')}${channelCard}${stats}${renderIntegrityOrb(r,side)}${(r.desfase||r.desfaseFadeUntil>Date.now())&&!r.dead?`<span class="mat-desfase-echoes ${!r.desfase?'mat-desfase-ending':''}" ${!r.desfase?`style="animation-delay:${Math.min(0,r.desfaseFadeUntil-Date.now()-1000)}ms"`:''} aria-hidden="true">${[0,1,2,3].map(i=>`<img class="mat-desfase-echo echo-${i} ${fieldIllustration(r.template.id)?'mat-illustration-echo':''}" src="${fieldImage(r.template.id)}" alt="">`).join('')}</span>${r.desfase&&!r.desfasePaid?'<span class="mat-desfase-dot" role="img" aria-label="Desfase: pago de 1 Ether pendiente" title="Desfase: pago de 1 Ether pendiente"></span>':''}`:''}${targetMarker}${previewBadge}${damageFX}${healFX}${blockFX}${abilityMenu}${fieldActions?`<div class="mat-res-controls" role="group" aria-label="Acciones de ${r.template.name}">${fieldActions}</div>`:''}`,`mat-field-card ${exhausted?'mat-exhausted':''} ${isOppVisual?'mat-opponent-field':''} ${abilityOpen||permanentOpen?'mat-ability-menu-open':''} ${eligible?'mat-eligible':''} ${fieldActions?'mat-has-controls':''} ${attacking?'mat-attacking':''} ${hit?'mat-hit':''} ${heal?'mat-heal':''} ${block?'mat-blocked':''} ${defeatFX?'mat-defeat-burst':''} ${r.dead?'mat-defeated':''} ${r.desfase?'mat-phased':''} ${selected?'mat-selected':''}`);
        if(r.artifacts.length){
          const chosen=!isOppVisual&&state.fieldAbilityMenu?.type==='artifact'&&state.fieldAbilityMenu.resId===r.template.id?r.artifacts.find(a=>a.uid===state.fieldAbilityMenu.uid):null;
          const actions=chosen?renderEquippedArtifactActions(p,r,chosen):'';
          const artifactCards=r.artifacts.map((a,index)=>{
            const offset=artifactStackOffset(visualSide,r.artifacts.length,index);
            const classes=[offset?'mat-artifact-rear':'',!isOppVisual&&canUseArtifactAbility(p,r,a)?'mat-ability-ready':''].join(' ');
            return face(a.cardId,`${preview(a.cardId)} data-side="${side}" data-res-id="${r.template.id}" data-artifact-uid="${a.uid}" data-motion-key="${side}:${a.uid}" style="--artifact-offset:${offset}%"`,classes);
          }).join('');
          pieces+=slot(x-artifact.width/2,artifact.top,artifact.width,artifact.height,`${artifactCards}${renderFieldAbilityMenu(actions)}`,`mat-artifacts mat-field-card ${isOppVisual?'mat-opponent-field':''} ${actions?'mat-ability-menu-open':''}`);
        }
      });
      const alignedZone=(x,y,list,label,kind,width,height)=>{
        let cards='';
        if(Object.hasOwn(VISIBLE_PILES,kind)){
          const attrs=`data-action="focus-mat" data-type="${kind}" data-side="${side}" aria-controls="mat-detail" aria-expanded="${focus.type===kind&&focus.side===side}" aria-label="${VISIBLE_PILES[kind]} ${isOppVisual?'del rival':'del jugador'}, ${list.length} ${list.length===1?'carta':'cartas'}"`;
          cards=list.length?face(list.at(-1).cardId,attrs,'mat-discard-trigger'):`<button class="mat-face mat-discard-trigger" type="button" ${attrs}></button>`;
        }else if(list.length){
          const depth=Math.min(6,Math.ceil((list.length-1)/8));
          cards=`<svg class="mat-deck-volume" aria-hidden="true"></svg><div class="mat-deck-back mat-deck-top" data-deck-zone="${side}:deck" data-deck-depth="${depth}" aria-hidden="true"></div>`;
        }
        const isOpeningDeck=kind==='mat-resource-pile';
        const displayCount=isOpeningDeck&&openingSequence?.phase==='banner'&&openingSequence.side===side?list.length+1:list.length;
        const deckPulseClass=isOpeningDeck&&openingSequence?.deckPulseSide===side?' mat-opening-deck-pulse':'';
        const pileLabel=isOpeningDeck?'':`<span class="mat-pile-label">${label}<small>${isOppVisual?'OPONENTE':'JUGADOR'}</small></span>`;
        return slot(x,y,width,height,`<div class="mat-pile-frame ${kind}"></div>${cards}${pileLabel}<span class="mat-zone-count" aria-label="${label}: ${displayCount}">${displayCount}</span>`,`mat-zone ${isOppVisual?'mat-slot-red':'mat-slot-blue'}${displayCount?'':' mat-slot-empty'}${deckPulseClass}`);
      };
      const {width,height}=FIELD_CARD_SIZE;
      for(const {key,label,row} of RESOURCE_ROWS){
        const top=FIELD_ROWS[visualSide][row].top;
        if(key==='deck'){
          pieces+=alignedZone(RESOURCE_X[visualSide],top,owner.deck,label.toUpperCase(),'mat-resource-pile',width,height);
          continue;
        }
        const etherStack=(zone,list)=>{
          const card=list[0];
          const motionKey=card?.isResonant?`${side}:res:${card.cardId.replace(/^res-/,'')}`:`${side}:${card?.uid}`;
          return `<div class="mat-deck-back mat-ether-stack mat-ether-${zone}${card?'':' mat-ether-empty'}" data-ether-zone="${side}:${zone}"${list.length===1?` data-motion-key="${motionKey}"`:''} aria-hidden="true"></div>`;
        };
        const available=owner.reserve.length,paid=owner.exhausted.length;
        const counts=`<span class="mat-zone-count" aria-label="${available} Ether disponible, ${paid} Ether pagado" title="${available} disponible · ${paid} pagado"><span>${available}</span><span class="mat-ether-paid-count">${paid}</span></span>`;
        pieces+=slot(RESOURCE_X[visualSide],top,width,height,`<div class="mat-pile-frame"></div>${etherStack('exhausted',owner.exhausted)}${etherStack('reserve',owner.reserve)}${counts}`,`mat-zone mat-ether-slot ${isOppVisual?'mat-slot-red':'mat-slot-blue'}${available||paid?'':' mat-slot-empty'}`);
      }
      pieces+=alignedZone(STORAGE_X[visualSide],STORAGE_ROWS[visualSide].discard,owner.discard,'DESCARTE','discard',width,height)
        +alignedZone(STORAGE_X[visualSide],STORAGE_ROWS[visualSide].removed,owner.removed,'REMOCIÓN','removed',width,height);
    }
    const isPvpAttackResponder=isPvpMatch()&&state.response?.type==='attack'&&hasPvpResponsePriority();
    const responsePanel=state.response&&!state.responseChoicePending&&!state.cardSequence&&!state.effectSequence&&!resonantSelection&&$modal.hidden&&
      (isPvpAttackResponder||responses.hand.length||responses.discard.length||responses.abilities.length)
      ?renderResponse(state.response,responses):'';
    if(resonantSelection)pieces+=slot(28,46,46,7.5,`<div class="mat-target-prompt" role="status"><strong>${escapeHtml(resonantSelection.title)}</strong><span>Haz clic en un Resonante con borde verde.</span>${resonantSelection.cancelable?'<button class="btn" data-action="cancel-resonant-selection">Cancelar</button>':''}</div>`,'mat-target-prompt-slot');
    let handMenu='', playerHand='';
    const hidePlayerDraw=openingSequence&&openingSequence.side===vi&&(openingSequence.phase==='banner'||openingSequence.phase==='flying');
    const playerPreDrawCount=openingSequence?.phase==='banner'&&openingSequence.side===vi?Math.max(1,p.hand.length-1):p.hand.length;
    let playerVisibleIndex=0;
    p.hand.forEach((c,i)=>{
      const isOpeningCard=hidePlayerDraw&&c.uid===openingSequence.uid;
      const layoutCount=isOpeningCard?p.hand.length:playerPreDrawCount;
      const layoutIndex=isOpeningCard?i:playerVisibleIndex++;
      const {left,top,width,height}=handCardPosition(layoutCount,layoutIndex,0);
      const fanStyle=handFanStyle(layoutCount,layoutIndex);
      const t=cardTemplate(c.cardId);
      const canResource=humanTurnNow()&&state.phase==='inicio'&&!p.placedEther;
      const canPlay=state.screen==='game'&&legalCard(p,c)&&availableEther(p)>=effectiveCost(p,t);
      const canRespond=responses.hand.some(card=>card.uid===c.uid);
      const open=state.handMenu===c.uid&&(canResource||canPlay);
      if(open)handMenu=`<div class="mat-hand-menu" id="hand-actions-${c.uid}" role="group" aria-label="Acciones de ${escapeHtml(t.name)}">
        ${canResource?`<button class="btn" data-action="resource" data-id="${c.uid}">Poner como Ether</button>`: ''}
        ${canPlay?`<button class="btn primary" data-action="play" data-id="${c.uid}">Jugar carta</button>`: ''}
      </div>`;
      playerHand+=slot(left,top,width,height,`${face(c.cardId,`data-action="focus-mat" data-type="hand" data-id="${c.uid}" data-motion-key="${vi}:${c.uid}" data-hand-preview="${cardImage(c.cardId)}" style="${fanStyle}" aria-label="${escapeHtml(t.name)}${canRespond?' · Puedes responder':canPlay?' · Se puede jugar':''}" aria-expanded="${open}" ${open?`aria-controls="hand-actions-${c.uid}"`:''}`)}`,`mat-hand-slot ${canRespond?'mat-response-ready':canPlay?'mat-playable':''} ${focus.type==='hand'&&focus.id===c.uid?'mat-selected':''} ${open?'menu-open':''} ${isOpeningCard?'is-opening-hidden':''}`,`${vi}:${c.uid}`);
    });
    const hideAiDraw=openingSequence&&openingSequence.side===oi&&(openingSequence.phase==='banner'||openingSequence.phase==='flying');
    const aiPreDrawCount=openingSequence?.phase==='banner'&&openingSequence.side===oi?Math.max(1,ai.hand.length-1):ai.hand.length;
    let aiVisibleIndex=0;
    ai.hand.forEach((card,i)=>{
      const isOpeningCard=hideAiDraw&&card.uid===openingSequence.uid;
      const layoutCount=isOpeningCard?ai.hand.length:aiPreDrawCount;
      const layoutIndex=isOpeningCard?i:aiVisibleIndex++;
      const {left,top,width,height}=handCardPosition(layoutCount,layoutIndex,1);
      pieces+=slot(left,top,width,height,`<div class="mat-deck-back" data-motion-key="${oi}:${card.uid}" style="${handFanStyle(layoutCount,layoutIndex)}" aria-hidden="true"></div>`,`mat-opponent-hand-card ${isOpeningCard?'is-opening-hidden':''}`,`${oi}:${card.uid}`);
    });
    const aiHandDisplayCount=openingSequence?.phase==='banner'&&openingSequence.side===oi?Math.max(0,ai.hand.length-1):ai.hand.length;
    pieces+=slot(HAND_CENTER-10,3.4,20,2,`<span class="mat-hand-count">${aiHandDisplayCount} cartas en mano</span>`);
    pieces+=renderPhaseBar(active);
    let detail='';
    if(showPile){
      detail=renderPileGallery(focus.type,focus.side);
    }else if(focus.type==='field'){
      const t=cardTemplate(focus.id)||bannerTemplate(focus.id)||BANNER;
      const status=focus.opponentCancelled?'PROTOCOLO RIVAL CANCELADO'
        :focus.opponentPlayed?(t.kind==='artifact'?'EL OPONENTE VINCULA UN ARTEFACTO':'EL OPONENTE JUEGA'):'';
      detail=`${status?`<p class="eyebrow">${status}</p>`:''}<h3>${escapeHtml(t.name)}</h3>${renderSidebarCard(focus.id,t.name)}<p class="mat-effect">${escapeHtml(t.text)}</p>`;
    }else if(focus.type==='hand'){
      const card=p.hand.find(c=>c.uid===focus.id);
      if(card){const t=cardTemplate(card.cardId);detail=`<h3>${escapeHtml(t.name)}</h3>${renderSidebarCard(card.cardId,t.name)}<p class="small-note">${t.kind==='artifact'?'Artefacto':t.speed==='Rápido'?'Protocolo rápido':'Protocolo normal'} · ${effectiveCost(p,t)} Ether</p><p class="mat-effect">${t.text}</p>`;}
    }else{
      const owner=state.players[focus.side],r=byId(owner,focus.id);
      if(r){
        const statusBadges=[
          r.dead?'<span class="mat-status-chip is-dead">Derrotado</span>':'',
          r.desfase?`<span class="mat-status-chip is-desfase">Desfase${r.desfasePaid?' · peaje pagado':' · +1 Ether'}</span>`:'',
          (burnCount(r))>0?`<span class="mat-status-chip is-burn">Quemadura ×${burnCount(r)}</span>`:'',
          (frostCount(r))>0?`<span class="mat-status-chip is-frost">Escarcha ×${frostCount(r)} · Congelado</span>`:'',
          r.silenced?'<span class="mat-status-chip is-silenced">Silenciado</span>':'',
          ethari.isFreezeLocked(r)?'<span class="mat-status-chip is-frost">Congelación Permanente · Sin ataques, habilidades ni canalización</span>':'',
          r.stunnedUntil?'<span class="mat-status-chip is-silenced">Aturdido</span>':'',
          r.bleedCounters?`<span class="mat-status-chip is-burn">Sangrado ×${r.bleedCounters}</span>`:''
        ].filter(Boolean).join('');
        detail=`<h3>${r.template.name}</h3>${renderSidebarCard(r.template.id,r.template.name)}<p class="small-note">${renderBrandedText(owner.name)} · ${r.template.role}</p><div class="mat-live-stats"><span>${atkNow(r)} ATK</span><span>${defNow(r)} DEF</span><span>${r.int}/${r.template.maxInt} INT</span></div>${statusBadges?`<div class="mat-status-badges">${statusBadges}</div>`:''}<p class="small-note">${r.dead?'Derrotado':ethari.isExhausted(r)?'Agotado · No puede declarar ataques':ethari.attacksSpent(r)?'Sin ataques restantes':'Disponible'}${r.desfase?` · Desfase: ${r.desfasePaid?'peaje pagado':'próxima acción +1 Ether'}`:''} · ${r.channel?'Canal ocupado':'Canal disponible'}</p>`;
      }
    }
    const turnFX=[...combatFX].reverse().find(f=>f.kind==='turn'&&f.end>Date.now());
    const turnToast=turnFX?`<div class="mat-turn-toast ${turnFX.side===vi?'is-player':'is-rival'}" style="animation-delay:${turnFX.start-Date.now()}ms" role="status"><span>TURNO ${turnFX.turn}</span><strong>${turnFX.side===vi?'TU TURNO':'TURNO RIVAL'}</strong></div>`:'';
    const shaking=combatFX.some(f=>f.kind==='shake'&&f.end>Date.now())&&!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    $app.innerHTML=`<div class="mat-layout" data-player-faction="${escapeHtml(p.deckId||'')}">
      <div class="mat-stage${shaking?' is-shaking':''}">
        <div class="mat-board" data-player-faction="${escapeHtml(p.deckId||'')}" data-opponent-faction="${escapeHtml(ai.deckId||'')}" aria-label="Campo de batalla AETHELGATE">${pieces}</div>
        ${turnToast}${responsePanel}<div class="mat-player-hand">${playerHand}</div>
        <img class="mat-hand-zoom" alt="" aria-hidden="true">${handMenu}
      </div>
      <div class="mat-side-panel">
        ${renderMatchStatus()}
        <aside class="mat-console" aria-label="Panel de partida">
          ${renderMatchResources(p)}
          <section id="mat-detail" class="mat-console-section mat-detail">${detail||'<p class="small-note">Selecciona una carta del tablero para ver sus acciones.</p>'}</section>
          <details class="mat-history"><summary>Registro<span> de duelo</span></summary><div>${renderLog()}</div></details>
        </aside>
      </div>
    </div>`;
    if(previousPile){
      const list=$app.querySelector('.mat-discard-cards');
      if(list)list.scrollTo(pileScroll);
      $app.querySelector('.mat-console').scrollTop=pileConsoleScroll;
    }
    positionPlayerHand();
    positionHandMenu();
  }
  function positionPlayerHand(){
    const hand=$app.querySelector('.mat-player-hand');
    if(!hand)return;
    const board=hand.parentElement.querySelector('.mat-board');
    const project=globalThis.AethelgateCardMotion?.boardProjection(board);
    if(!project)return;
    const bounds=hand.getBoundingClientRect();
    const atBottom=getComputedStyle(hand).getPropertyValue('--hand-at-bottom').trim()==='1';
    const count=hand.children.length;
    for(const [index,slot] of Array.from(hand.children).entries()){
      const {left,top,width,height}=handCardPosition(count,index,0);
      const anchor=project({x:left+width/2,y:top+height,width});
      const face=slot.firstElementChild;
      const offset=Math.abs(parseFloat(face.style.getPropertyValue('--fan-y')));
      const angle=Math.abs(parseFloat(face.style.getPropertyValue('--fan-angle')))*Math.PI/180;
      const clearance=offset+Math.sin(angle)*anchor.width*1.397*1.1/2+6;
      Object.assign(slot.style,{
        left:`${anchor.x-bounds.left-anchor.width/2}px`,
        top:`${Math.min(atBottom?bounds.height:anchor.y-bounds.top,bounds.height-clearance)-1}px`,
        width:`${anchor.width}px`,
        height:'1px'
      });
    }
  }
  function humanTurnNow(){return state.screen==='game'&&state.activeIndex===viewerIndex()&&!state.busy&&!state.cardSequence&&!state.effectSequence;}
  function positionHandMenu(){
    const menu=$app.querySelector('.mat-hand-menu');
    if(!menu)return;
    const stage=menu.parentElement;
    const card=stage.querySelector('.mat-hand-slot.menu-open > .mat-face');
    if(!card)return;
    const bounds=stage.getBoundingClientRect(), face=card.getBoundingClientRect();
    const left=face.left+face.width/2-bounds.left-menu.offsetWidth/2;
    menu.style.left=`${Math.max(0,Math.min(left,bounds.width-menu.offsetWidth))}px`;
    menu.style.bottom=`${bounds.bottom-face.top+12}px`;
  }
  function showHandPreview(card){
    if(card.closest('.menu-open')||card.style.visibility==='hidden')return;
    const stage=card.closest('.mat-stage');
    const preview=stage.querySelector('.mat-hand-zoom');
    const bounds=stage.getBoundingClientRect(), face=card.getBoundingClientRect();
    const availableHeight=face.top-bounds.top-18;
    const width=Math.min(340,bounds.width*.65,availableHeight*.75);
    if(width<=0)return;
    preview.src=card.dataset.handPreview;
    preview.style.setProperty('--preview-x',`${face.left+face.width/2-bounds.left}px`);
    preview.style.setProperty('--preview-bottom',`${bounds.bottom-face.top+12}px`);
    preview.style.setProperty('--preview-width',`${width}px`);
    preview.classList.add('is-visible');
  }
  function renderChainStack(){
    const stack=chain.getStack();
    if(!stack.length)return '';
    const items=stack.slice().reverse().map((link,offset)=>{
      const order=stack.length-offset;
      const name=cardTemplate(link.cardId||link.originalCardId)?.name||'Acción';
      return `<li class="mat-chain-item${link.cancelled?' is-cancelled':''}">
        <span class="mat-chain-order">#${order}</span>
        <span class="mat-chain-name">${escapeHtml(name)}</span>
        <span class="mat-chain-badge${link.cancelled?' is-cancelled':''}">${link.cancelled?'Cancelado':'Pendiente'}</span>
      </li>`;
    }).join('');
    return `<div class="mat-chain-stack" aria-label="Cadena de resolución LIFO">
      <ol class="mat-chain-list">${items}</ol>
      <small class="mat-chain-hint">Resolución LIFO: último en entrar, primero en resolverse.</small>
    </div>`;
  }
  function renderResponse(r,options){
    const pvp=isPvpMatch(),rivalLabel=remotePlayer()?.name||'el rival';
    let title,summary='',action;
    if(r.type==='attack'){
      const attacker=r.attacker.resonant;
      const defender=r.defender.resonant;
      title='Respuesta al ataque';
      const combatant=(resonant,opponent,role,stat)=>{
        const swordBonus=drkoniaSwordBonus(resonant,opponent);
        return `<div class="mat-response-combatant">
        <img src="${cardImage(resonant.template.id)}" alt="">
        <div><small>${role}</small><span>${escapeHtml(resonant.template.name)}</span><strong>${stat}</strong><small class="mat-response-integrity">${resonant.int}/${resonant.template.maxInt} INT</small>${swordBonus?`<small>Espada de Drkonia · +${swordBonus} ATK</small>`:''}</div>
      </div>`;
      };
      summary=`<div class="mat-response-matchup">
        ${combatant(attacker,defender,'Atacante',atkNow(attacker,defender)+' ATK')}
        <span class="mat-response-arrow" aria-label="ataca a">→</span>
        ${combatant(defender,attacker,'Defensor',defNow(defender)+' DEF')}
      </div>`;
      action='Resolver combate';
    }else if(r.type==='final'){
      title=pvp?`Fase final de ${escapeHtml(rivalLabel)}`:'Fase final de la IA';
      action=pvp?`Terminar turno de ${escapeHtml(rivalLabel)}`:'Terminar turno de la IA';
    }else if(r.type==='counter'){
      title='Interferencia Direccional';
      action='Resolver Interferencia';
      const original=cardTemplate(r.originalCardId);
      if(original)summary=`<p class="mat-response-hint">${pvp?escapeHtml(rivalLabel):'La IA'} intenta cancelar ${escapeHtml(original.name)}.</p>`;
    }else if(r.type==='ability'){
      title='Respuesta a la habilidad';
      action='Resolver habilidad';
    }else{
      title='Respuesta al Protocolo';
      action='Resolver Protocolo';
      const card=cardTemplate(r.cardId);
      if(card)summary=`<p class="mat-response-hint">${escapeHtml(card.name)} tiene como objetivo a un Resonante aliado con Artefacto.</p>`;
    }
    const combat=r.type==='attack';
    const actions=options.abilities.map(ability=>({...ability,origin:'En mesa'}));
    if(combat||r.type==='protocol'||r.type==='counter'||r.type==='ability')for(const card of options.hand){
      const cost=effectiveCost(localPlayer(),cardTemplate(card.cardId));
      actions.push({cardId:card.cardId,handUid:card.uid,origin:'En mano',detail:`Protocolo rápido · ${cost} Ether`});
    }
    const passLabel=pvp?'Pasar prioridad':combat?'Resolver combate sin activar':options.abilities.length?'No activar y continuar':'Continuar sin responder';
    return `<section class="panel mat-response-float" aria-labelledby="mat-response-title">
      <p class="eyebrow mat-response-eyebrow">VENTANA DE RESPUESTA</p>
      <h3 id="mat-response-title">${title}</h3>
      ${summary}
      ${(r.type==='protocol'||r.type==='counter')?renderChainStack():''}
      ${r.type==='final'&&options.hand.length?'<p class="mat-response-hint">Puedes jugar una Acción Rápida.</p>':''}
      ${actions.length?`<h4 id="mat-response-actions-title">Acciones disponibles</h4>
        <div class="mat-response-abilities" role="region" aria-labelledby="mat-response-actions-title" tabindex="0">
          ${actions.map(a=>{
            const name=escapeHtml((cardTemplate(a.cardId)||resTemplate(a.cardId)).name);
            const art=FIELD_ILLUSTRATIONS[a.cardId];
            return `<div class="mat-response-card">
              <button class="mat-response-preview" type="button" data-action="preview-card" data-card-id="${a.cardId}" aria-label="Ampliar ${name}" title="Ver carta ampliada">
                <span class="mat-response-art${art?'':' from-card'}"><img src="${art||cardImage(a.cardId)}" alt=""></span>
                <span class="mat-response-card-copy">
                  <span>${name}</span>
                  <small>${escapeHtml([a.origin,a.detail].filter(Boolean).join(' · '))}</small>
                </span>
              </button>
              <button class="btn primary" type="button" ${a.handUid?`data-action="play" data-id="${a.handUid}"`:`data-action="response-ability" data-kind="${a.kind}"`} aria-label="Activar ${name}">Activar</button>
            </div>`;
          }).join('')}
        </div>`:''}
      <button class="btn mat-response-pass" type="button" data-action="resolve-response">
        <span>${passLabel}</span>${r.type==='attack'?'':`<small>${action}</small>`}
      </button>
    </section>`;
  }
  function renderLog(){return state.logs.map(l=>`<div class="log-entry ${l.kind||''}">${renderBrandedText(l.message)}</div>`).join('')||'<div class="empty">Aún no hay acciones.</div>';}
  function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function renderBrandedText(text){
    const wordmark='<img class="brand-inline" src="assets/icons/aethelgate-wordmark.svg" alt="AETHELGATE" width="853" height="82">';
    return escapeHtml(text).replace(/\bAETHELGATE\b/g,wordmark);
  }

  document.getElementById('leave-match').addEventListener('click',()=>{
    if(state.screen!=='game')return;
    const leave=()=>{
      if(isPvpMatch()){
        dispatchMatchAction('CONCEDE');
        setTimeout(()=>leavePvpRoom('setup'),60);
        return;
      }
      persistence.clear();
      // Recargar termina también las esperas de IA, efectos y animaciones pendientes.
      window.location.reload();
    };
    if(!$modal.hidden||state.cardSequence){
      if(window.confirm('¿Salir de la partida? Se perderá la partida actual y volverás a elegir deck.'))leave();
      return;
    }
    ask('¿Salir de la partida?',[
      {label:'Continuar duelo',detail:'Volver al tablero sin perder el progreso.'},
      {label:'Abandonar partida',detail:'Se perderá la partida actual y volverás a la selección de facción.'}
    ],i=>{if(i===1)leave();else render();});
  });
  window.addEventListener('resize',()=>{
    globalThis.AethelgateCardMotion?.layoutDeckVolumes($app.querySelector('.mat-board'));
    positionPlayerHand();
    positionHandMenu();
  });
  for(const event of ['pointerover','focusin']){
    $app.addEventListener(event,e=>{
      const card=e.target.closest('[data-hand-preview]');
      if(!card||card.contains(e.relatedTarget)||e.pointerType==='touch')return;
      if(event==='focusin'&&!card.matches(':focus-visible'))return;
      showHandPreview(card);
    });
  }
  for(const event of ['pointerout','focusout']){
    $app.addEventListener(event,e=>{
      const card=e.target.closest('[data-hand-preview]');
      if(!card||card.contains(e.relatedTarget))return;
      if(event==='pointerout'&&card.matches(':focus-visible'))return;
      if(event==='focusout'&&card.matches(':hover'))return;
      card.closest('.mat-stage').querySelector('.mat-hand-zoom').classList.remove('is-visible');
    });
  }
  $app.addEventListener('input',e=>{
    if(e.target.id==='deck-profile-name'){state.deckNameDraft=e.target.value;return;}
    if(e.target.id==='pvp-room-code'){
      const cleaned=String(e.target.value||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6);
      if(e.target.value!==cleaned)e.target.value=cleaned;
      pvpState.joinCode=cleaned;
      return;
    }
    if(e.target.closest('#auth-form')){
      if(e.target.name==='email')authState.email=e.target.value;
      if(e.target.name==='password')authState.password=e.target.value;
      if(e.target.name==='username')authState.username=e.target.value;
      return;
    }
    if(e.target.id!=='deck-collection-search')return;
    state.deckSearch=e.target.value;
    filterSidebarCollection(e.target);
    e.target.closest('.deck-sidebar-editing').querySelector('.deck-sidebar-content').scrollTop=0;
  });
  $app.addEventListener('submit',async e=>{
    if(e.target.id==='deck-name-form'&&state.screen==='deck-detail'&&state.deckNaming){
      e.preventDefault();
      saveDeckDraft(String(new FormData(e.target).get('deckName')||''));
      return;
    }
    const form=e.target.closest('#auth-form');
    if(!form||!accountClient||authState.busy)return;
    e.preventDefault();
    const mode=form.dataset.mode;
    const fd=new FormData(form);
    authState.email=String(fd.get('email')??authState.email??'').trim();
    authState.password=String(fd.get('password')??authState.password??'');
    if(fd.has('username'))authState.username=String(fd.get('username')??'').trim();
    authState.busy=true;authState.error='';render();
    try{
      let session;
      if(mode==='register'){
        session=await accountClient.register({email:authState.email,password:authState.password,username:authState.username});
      }else if(mode==='google'){
        const res=await accountClient.loginGoogle({email:authState.email,username:authState.username});
        if(res.needsUsername){
          authState.busy=false;
          authState.googleNeedsUsername=true;
          render();
          return;
        }
        session=res;
      }else{
        session=await accountClient.login({email:authState.email,password:authState.password});
      }
      authState.busy=false;authState.error='';authState.password='';authState.googleNeedsUsername=false;
      if(session?.account){
        syncAccountDecksToStorage(session.account);
        state=session.account.starterFaction?newSetupState():{...newSetupState(),screen:'onboarding'};
      }
      render();
    }catch(err){
      authState.busy=false;
      authState.error=err?.message||'No se pudo completar el acceso.';
      render();
    }
  });
  $app.addEventListener('change',e=>{
    if(e.target.id==='deck-profile'&&state.screen==='deck-detail'&&!state.deckEditing&&!state.deckNaming){
      const deck=selectedDeck(),library=readDeckLibrary();
      const collection=library[deck.id] ||= {active:'',items:[]};
      const id=e.target.value;
      if(id&&!collection.items.some(entry=>entry.id===id))return;
      collection.active=id;
      try{writeDeckLibrary(library);}
      catch{state.deckNotice='No se pudo cambiar de deck.';render();return;}
      openDeckManager(deck);
      $app.querySelector('#deck-profile')?.focus({preventScroll:true});
      return;
    }
    if(state.screen!=='setup')return;
    if(e.target.id==='ai-deck'&&rivalDecks.some(deck=>deck.id===e.target.value))state.aiDeckId=e.target.value;
    if(e.target.id==='ai-difficulty'&&Object.hasOwn(AI_DIFFICULTIES,e.target.value))state.aiDifficulty=e.target.value;
    if(e.target.id==='match-format'&&['bo1','bo3'].includes(e.target.value))state.matchFormat=e.target.value;
  });
  function executeLocalAction(action){
    if(!action||!action.type)return false;
    const p=localPlayer();
    switch(action.type){
      case 'RPS_MOVE': return playTurnOrderRound(action.move);
      case 'CHOOSE_FIRST_PLAYER': return prepareStartingHands(action.choice);
      case 'CONFIRM_MULLIGAN': return confirmMulligan();
      case 'PLACE_ETHER': {
        const c=p?.hand.find(x=>x.uid===action.uid);
        return placeEther(p,c);
      }
      case 'NEXT_PHASE': return nextPhase();
      case 'PLAY_CARD': {
        const c=p?.hand.find(x=>x.uid===action.uid);
        if(!c)return false;
        if(state.response)return runResponseChoice(()=>handleHumanPlay(c));
        return handleHumanPlay(c);
      }
      case 'DECLARE_ATTACK': {
        const r=p&&byId(p,action.resonantId);
        if(r)return startHumanAttack(r);
        return false;
      }
      case 'ACTIVATE_ABILITY': {
        const r=p&&byId(p,action.resonantId);
        if(!r)return false;
        if(state.response)return runResponseChoice(()=>activateResonant(p,r));
        return activateResonant(p,r);
      }
      case 'RESPOND_ABILITY':
        return runResponseChoice(()=>resolveHumanResponse(action.kind));
      case 'ACTIVATE_ARTIFACT': {
        const r=p&&byId(p,action.resonantId);
        const a=r?.artifacts.find(x=>x.cardId===action.cardId&&!x.used&&(!action.uid||x.uid===action.uid));
        if(!r||!a)return false;
        if(state.response)return runResponseChoice(()=>activateArtifact(p,r,a));
        return activateArtifact(p,r,a);
      }
      case 'RETIRE_PERMANENT': {
        const r=p&&byId(p,action.resonantId);
        if(canRetirePermanent(p,r))return retirePermanent(p,r);
        return false;
      }
      case 'PASS_RESPONSE':
        return runResponseChoice(completeResponse);
      case 'NEXT_SERIES_GAME':
        return startNextSeriesGame();
      default:
        return false;
    }
  }
  const localTransport = NetProtocol ? NetProtocol.createLocalTransport(executeLocalAction) : { mode:'local', dispatch:executeLocalAction };
  const pvpTransport = pvpClient ? pvpClient.createTransport() : null;
  matchTransport = localTransport;
  const dispatchMatchAction = (type, payload={}) => matchTransport.dispatch(NetProtocol ? NetProtocol.createAction(type, payload) : { type, ...payload });

  function clearPvpTimer(){
    if(pvpState.timerInterval){clearInterval(pvpState.timerInterval);pvpState.timerInterval=null;}
  }
  function syncPvpTimerLabel(){
    const el=document.getElementById('pvp-timer-label');
    if(!el)return;
    const info=getPvpTimerInfo();
    el.hidden=!info.text;
    el.textContent=info.text;
    el.classList.toggle('is-urgent',info.urgent);
  }
  function startPvpTimerTick(){
    clearPvpTimer();
    syncPvpTimerLabel();
    pvpState.timerInterval=setInterval(syncPvpTimerLabel,500);
  }
  function buildPvpLoadoutPayload(){
    const deck=selectedDeck(),cfg=getSavedDeckConfig(deck),acc=currentAccount();
    return {
      token:accountClient?.getState?.()?.token||undefined,
      name:acc?.username?`@${acc.username}`:'Jugador',
      deckId:state.deckId,
      team:state.selected.slice(),
      resonants:cfg.resonants.slice(),
      banner:state.selectedBanner||null,
      banners:cfg.banners.slice(),
      counts:{...cfg.counts},
      sideDeck:{...(cfg.sideDeck||defaultSideDeck(deck,cfg.counts))},
      format:state.matchFormat||'bo1'
    };
  }
  function leavePvpRoom(targetScreen='setup',preserved=null){
    clearPvpTimer();
    pvpClient?.leaveRoom();
    matchTransport=localTransport;
    Object.assign(pvpState,{
      code:'',
      seatIndex:null,
      roomStatus:'idle',
      waitingForOpponent:null,
      timers:null,
      busy:false,
      error:'',
      copied:false
    });
    const seed=preserved||{
      deckId:state.deckId||null,
      aiDeckId:state.aiDeckId||rivalDecks[0]?.id,
      aiDifficulty:state.aiDifficulty||'normal',
      matchFormat:state.matchFormat||'bo1',
      selected:Array.isArray(state.selected)?state.selected.slice():[],
      selectedBanner:state.selectedBanner||null
    };
    state=newSetupState();
    Object.assign(state,seed,{screen:targetScreen});
    resonantSelection=null;
    closeModal();
    render();
  }
  function applyPvpPrompt(prompt){
    if(!prompt){
      if(resonantSelection?.meta?.pvpPromptId){resonantSelection=null;render();}
      if(modalCallback?.pvpPromptId)closeModal();
      return;
    }
    const currentId=resonantSelection?.meta?.pvpPromptId||modalCallback?.pvpPromptId||null;
    if(currentId===prompt.id)return;
    if(prompt.kind==='target'){
      const targets=(prompt.options||[]).map(o=>state.players?.[o.side]?.team?.find(r=>r.template?.id===o.resonantId)).filter(Boolean);
      if(!targets.length)return;
      chooseResonant(prompt.title,targets,chosen=>{
        const side=state.players.findIndex(pl=>pl.team.includes(chosen));
        if(side>=0)dispatchMatchAction('CHOOSE_TARGET',{side,resonantId:chosen.template.id});
      },Boolean(prompt.cancelable),{pvpPromptId:prompt.id});
    }else if(prompt.kind==='modal'){
      const cb=idx=>dispatchMatchAction('CHOOSE_MODAL_OPTION',{optionIndex:idx});
      cb.pvpPromptId=prompt.id;
      ask(prompt.title,prompt.options||[],cb,prompt.sourceId||null);
    }
  }
  function presentPvpChanges(prev,next){
    if(prev.screen!=='game'||!['game','finished'].includes(next.screen))return;
    next.audioPhase=prev.audioPhase;
    if(next.screen==='game'&&next.turnNumber!==prev.turnNumber){
      addCombatFX('turn',{side:next.activeIndex,turn:next.turnNumber},1350);
    }
    for(const [side,player] of next.players.entries()){
      for(const r of player.team){
        const id=r.template.id,old=prev.players[side].team.find(item=>item.template.id===id);
        if(!old||old.dead)continue;
        const delta=r.int-old.int;
        if(delta){
          const healing=delta>0;
          addCombatFX(healing?'heal':'damage',{target:{side,id},amount:Math.abs(delta),before:old.int,after:r.int},healing?1500:1700);
          playAudio(healing?'heal':'strike');
          if(r.dead){
            addCombatFX('defeat',{target:{side,id}},1400);
            playAudio('defeat');
            triggerBoardShake();
          }
        }
        if(r.artifacts.some(a=>!old.artifacts.some(b=>a.uid===b.uid)))playAudio('equip');
      }
    }
    if(next.screen==='finished'&&next.winner!=='Empate')playAudio(next.winner===localPlayer().name?'victory':'loss');
  }
  if(pvpClient){
    pvpClient.onState(msg=>{
      const sess=pvpClient.getState();
      if(!sess||sess.status==='idle')return;
      pvpState.code=msg.code||sess.code||pvpState.code;
      pvpState.seatIndex=msg.seatIndex??sess.seatIndex??pvpState.seatIndex;
      pvpState.roomStatus=msg.roomStatus||'active';
      pvpState.waitingForOpponent=msg.waitingForOpponent||null;
      pvpState.timers=msg.timers||null;
      if(msg.timers?.serverNow)pvpState.clockOffset=msg.timers.serverNow-Date.now();
      pvpState.busy=false;
      pvpState.error='';
      const next=msg.state;
      if(!next){render();return;}
      if(next.response?.type==='attack'){
        for(const participant of [next.response.attacker,next.response.defender]){
          const owner=next.players[participant.side];
          const resonant=owner?.team.find(r=>r.template.id===participant.resonant?.template.id);
          if(resonant){participant.owner=owner;participant.resonant=resonant;}
        }
      }
      const prev=state;
      const prevPromptId=resonantSelection?.meta?.pvpPromptId||modalCallback?.pvpPromptId||null;
      if(!msg.prompt||msg.prompt.id!==prevPromptId){
        if(resonantSelection?.meta?.pvpPromptId)resonantSelection=null;
        if(modalCallback?.pvpPromptId)closeModal();
      }
      if(next.screen==='pvp-lobby'){
        state.screen='pvp-lobby';
        state.matchFormat=next.matchFormat||state.matchFormat;
        state.viewerIndex=msg.seatIndex??0;
        matchTransport=pvpTransport;
        clearPvpTimer();
        render();
        return;
      }
      const localDeckMeta={
        deckId:next.deckId||prev.deckId||null,
        aiDeckId:prev.aiDeckId||rivalDecks[0]?.id,
        aiDifficulty:prev.aiDifficulty||'normal',
        selected:Array.isArray(next.selected)&&next.selected.length?next.selected:(prev.selected||[]),
        selectedBanner:next.selectedBanner??prev.selectedBanner??null
      };
      const keepMulligan=prev.screen==='mulligan'&&next.screen==='mulligan'&&!next.mulliganUsed&&prev.mulliganSelected instanceof Set;
      next.mulliganSelected=keepMulligan?prev.mulliganSelected:(next.mulliganSelected instanceof Set?next.mulliganSelected:new Set());
      if(next.screen==='finished'&&prev.screen==='finished')next.finishedStatsOpen=Boolean(prev.finishedStatsOpen);
      const keepSideboard=prev.screen==='sideboard'&&next.screen==='finished'&&next.series?.gameNumber===prev.series?.gameNumber&&next.series?.winner===null;
      state=next;
      Object.assign(state,localDeckMeta);
      if(keepSideboard){state.screen='sideboard';state.sideboardDraft=prev.sideboardDraft;}
      state.viewerIndex=msg.seatIndex??0;
      matchTransport=pvpTransport;
      presentPvpChanges(prev,state);
      if(state.screen==='game')startPvpTimerTick();
      else clearPvpTimer();
      render();
      applyPvpPrompt(msg.prompt||null);
      if(msg.resolvedChain && !msg.prompt && state.screen==='game')presentChain(msg.resolvedChain,true);
    });
    pvpClient.onError(err=>{
      pvpState.busy=false;
      pvpState.error=err?.message||'Error en la sala PvP.';
      if(state.screen==='pvp-lobby'){render();return;}
      if(state.screen==='sideboard'&&state.sideboardDraft){state.sideboardDraft.error=pvpState.error;render();return;}
      if(Array.isArray(state.logs)){state.logs.unshift({message:pvpState.error,kind:'important'});render();}
    });
    pvpClient.onStatus(st=>{
      if(st.status==='reconnecting'){
        pvpState.waitingForOpponent='Reconectando con la sala PvP…';
        if(state.screen==='pvp-lobby'||state.screen==='game')render();
      }else if(st.status==='error'||st.status==='idle'){
        pvpState.busy=false;
      }
    });
  }
  $app.addEventListener('input',e=>{
    const slider=e.target.closest('#mat-mixer input[data-volume]');
    if(!slider)return;
    globalThis.AethelgateAudio.setVolume(slider.dataset.volume,slider.valueAsNumber);
    slider.nextElementSibling.value=slider.value+'%';
  });
  $app.addEventListener('change',e=>{
    if(e.target.matches('#mat-mixer [data-volume="effects"]'))playAudio('select');
  });
  $app.addEventListener('click',e=>{
    const levels=e.target.closest('[data-action="audio-levels"]');
    if(levels){
      mixerOpen=!mixerOpen;
      levels.setAttribute('aria-expanded',String(mixerOpen));
      $app.querySelector('#mat-mixer').hidden=!mixerOpen;
      return;
    }
    const toggle=e.target.closest('[data-action="toggle-music"],[data-action="toggle-sound"]');
    if(toggle){
      const audio=globalThis.AethelgateAudio;
      const action=toggle.dataset.action;
      if(action==='toggle-music')audio.setMusicMuted(!audio.musicMuted);
      else {audio.setMuted(!audio.muted);if(!audio.muted)playAudio('select');}
      toggle.closest('.mat-audio-controls').outerHTML=renderAudioControls();
      $app.querySelector(`[data-action="${action}"]`).focus({preventScroll:true});
      return;
    }
    if(e.target.closest('[data-action="open-rules"]')){
      const rulesModal=document.getElementById('rules-modal');
      if(rulesModal)rulesModal.hidden=false;
      return;
    }
    if(e.target.closest('[data-action="open-stats"]')){
      openStatsModal();
      return;
    }
    if(state.cardSequence||state.responseChoicePending)return;
    const b=e.target.closest('[data-action]');if(!b){if((state.handMenu||state.fieldAbilityMenu)&&!e.target.closest('.mat-hand-menu')&&!e.target.closest('.mat-field-ability-menu')){state.handMenu=null;state.fieldAbilityMenu=null;render();}return;}const act=b.dataset.action,id=b.dataset.id;
    if(state.effectSequence&&!['choose-resonant','inspect-field','focus-mat','preview-card','cancel-resonant-selection'].includes(act))return;
    if(['choose-deck','toggle-team','choose-match-banner','toggle-mulligan','choose-resonant','focus-mat','play-deck','preview-card'].includes(act))playAudio('select');
    if(resonantSelection){
      if(act==='choose-resonant'){
        const owner=state.players[Number(b.dataset.side)],r=owner&&byId(owner,id);
        if(!r||r.dead||!resonantSelection.options.includes(r))return;
        const callback=resonantSelection.callback;resonantSelection=null;callback(r);render();return;
      }
      if(act==='cancel-resonant-selection'&&resonantSelection.cancelable){resonantSelection=null;render();}
      return;
    }
    if(state.handMenu&&['resource','play','preview-card','next-phase'].includes(act)){state.handMenu=null;if(act!=='play'||!state.response)render();}
    if(['ability','artifact-ability','response-ability','retire-permanent','attack','play','next-phase'].includes(act))state.fieldAbilityMenu=null;
    if(act==='focus-mat'){
      const side=Number(b.dataset.side??viewerIndex()),type=b.dataset.type,r=type==='resonant'?byId(state.players[side],id):null;
      state.fieldAbilityMenu=r&&side===viewerIndex()&&canUseResonantAbility(localPlayer(),r)&&!(state.fieldAbilityMenu?.type==='resonant'&&state.fieldAbilityMenu.id===id)?{type:'resonant',id}:null;
      state.handMenu=type==='hand'&&state.handMenu!==id?id:null;state.matFocus={type,side,id};render();
      if(Object.hasOwn(VISIBLE_PILES,type)){
        $app.querySelector(`.mat-discard-trigger[data-type="${type}"][data-side="${side}"]`).focus({preventScroll:true});
        $app.querySelector('#mat-detail h3').scrollIntoView({block:'nearest'});
      }
    }
    else if(act==='close-field-ability'){state.fieldAbilityMenu=null;render();}
    else if(act==='inspect-field'){
      const side=Number(b.dataset.side??viewerIndex()),p=localPlayer(),r=side===viewerIndex()&&b.dataset.resId?byId(p,b.dataset.resId):null,a=r?.artifacts.find(a=>a.uid===b.dataset.artifactUid);
      const isPerm=Boolean(b.dataset.channelUid&&r?.channel?.uid===b.dataset.channelUid&&canRetirePermanent(p,r));
      state.fieldAbilityMenu=a&&canUseArtifactAbility(p,r,a)&&!(state.fieldAbilityMenu?.type==='artifact'&&state.fieldAbilityMenu.uid===a.uid)?{type:'artifact',resId:r.template.id,uid:a.uid}:isPerm&&!(state.fieldAbilityMenu?.type==='permanent'&&state.fieldAbilityMenu.uid===b.dataset.channelUid)?{type:'permanent',resId:r.template.id,uid:b.dataset.channelUid}:null;
      state.handMenu=null;state.matFocus={type:'field',id:b.dataset.cardId,side,resId:b.dataset.resId,artifactUid:b.dataset.artifactUid};render();
    }
    else if(act==='retire-permanent')dispatchMatchAction('RETIRE_PERMANENT',{resonantId:id});
    else if(act==='inspect-deck-card'&&state.screen==='deck-detail'){
      const cardId=b.dataset.cardId;
      if(!selectedDeck().ready){state.deckInspect=cardId;render();openCardPreview(cardId);}
      else{state.deckInspect=cardId;if(state.deckEditing)state.deckSideView='detail';render();}
    }
    else if(act==='preview-card')openCardPreview(b.dataset.cardId);
    else if(act==='choose-deck'&&state.screen==='decks'){
      if(!DECKS.some(deck=>deck.id===id))return;
      state.selected=[];openDeckManager(DECKS.find(d=>d.id===id));
    }
    else if(act==='resume-match'&&state.screen==='decks'){
      const restored=persistence.load();
      if(!restored){render();return;}
      state=restored.state;
      idSequence=Math.max(idSequence,restored.idSequence||0);
      resonantSelection=null;responseResolver=null;combatFX=[];closeModal();
      render();
      if(state.players[state.activeIndex]?.isAI&&!state.response)runAITurn();
    }
    else if(act==='discard-saved-match'&&state.screen==='decks'){
      persistence.clear();render();
    }
    else if(act==='back-deck-list'){if(state.deckEditing&&!window.confirm('¿Descartar los cambios sin guardar?'))return;state.screen='decks';state.deckEditing=false;render();}
    else if(act==='name-deck-copy'&&state.screen==='deck-detail'){
      state.deckNaming=true;state.deckNameDraft='';state.deckNotice='';render();
      $app.querySelector('#deck-profile-name')?.focus();
    }
    else if(act==='cancel-deck-name'&&state.screen==='deck-detail'){state.deckNaming=false;state.deckNotice='';render();}
    else if(act==='deck-side-view'&&state.screen==='deck-detail'&&state.deckEditing&&['collection','detail'].includes(b.dataset.view)){state.deckSideView=b.dataset.view;render();}
    else if(act==='deck-view'&&state.screen==='deck-detail'&&selectedDeck().ready&&['deck','collection'].includes(b.dataset.view)){state.deckView=b.dataset.view;render();}
    else if(act==='edit-deck'&&state.screen==='deck-detail'&&selectedDeck().ready){state.deckEditing=true;state.deckView='deck';state.deckSideView='collection';state.deckSearch='';state.deckNotice='';render();}
    else if(act==='cancel-deck-edit'&&state.screen==='deck-detail'){openDeckManager(selectedDeck());}
    else if(act==='auth-tab'&&state.screen==='auth'){
      const tab=b.dataset.tab;
      if(['login','register','google'].includes(tab)){
        authState.tab=tab;
        authState.googleNeedsUsername=false;
        authState.error='';
        render();
      }
    }
    else if(act==='enter-guest'){
      accountClient?.enterGuest();
      authState.error='';
      state=newSetupState();
      render();
    }
    else if(act==='pick-starter'&&state.screen==='onboarding'){
      if(['humanos','ethari'].includes(id)){
        authState.starterSelected=id;
        authState.error='';
        render();
      }
    }
    else if(act==='confirm-starter'&&state.screen==='onboarding'){
      if(!accountClient||authState.busy)return;
      authState.busy=true;authState.error='';render();
      accountClient.chooseStarter(authState.starterSelected).then(acc=>{
        authState.busy=false;
        syncAccountDecksToStorage(acc);
        state=newSetupState();
        render();
      }).catch(err=>{
        authState.busy=false;
        authState.error=err?.message||'No se pudo registrar tu facción inicial.';
        render();
      });
    }
    else if(act==='open-packs-modal'){
      openPacksModal();
    }
    else if(act==='deck-quantity'&&state.screen==='deck-detail'&&state.deckEditing){
      const deck=selectedDeck(),cfg=state.deckDraft,kind=b.dataset.kind,change=Number(b.dataset.change);
      if(![-1,1].includes(change))return;
      const owned=accountOwnedCount(kind,id);
      if(kind==='resonants'&&deck.resonants.includes(id)){const set=new Set(cfg.resonants);if(change>0){if(owned<=0){state.deckNotice='Aún no posees este Resonante en tu colección.';render();return;}if(set.size>=5&&!set.has(id)){state.deckNotice='Retira un Resonante de Tu deck antes de añadir su reemplazo.';render();return;}set.add(id);}else set.delete(id);cfg.resonants=[...set];}
      else if(kind==='banner'&&deck.banners.includes(id)){
        if(change<0)cfg.banners=cfg.banners.filter(banner=>banner!==id);
        else if(owned>0&&!cfg.banners.includes(id)&&cfg.banners.length<MAX_DECK_BANNERS)cfg.banners.push(id);
      }
      else if([...deck.artifacts,...deck.protocols].includes(id)){const c=cardTemplate(id);const maxCap=Math.min(c.unique?1:3,owned);cfg.counts[id]=Math.max(0,Math.min(maxCap,(cfg.counts[id]||0)+change));}
      state.deckNotice='';render();
    }
    else if(act==='save-deck'&&state.screen==='deck-detail'&&state.deckEditing&&!state.deckNaming){saveDeckDraft();}
    else if(act==='play-deck'&&state.screen==='deck-detail'&&selectedDeck().ready&&accountOwnsPlayableDeck(selectedDeck())&&!state.deckEditing&&!deckErrors(selectedDeck(),state.deckDraft,deckRuleOptions(selectedDeck())).length){state.selected=[];state.selectedBanner=null;state.screen='setup';render();}
    else if(act==='back-to-decks'&&state.screen==='setup'){
      state.selected=[];openDeckManager(selectedDeck());
    }
    else if(act==='toggle-field-illustrations'&&state.screen==='setup'){
      showFieldIllustrations=!showFieldIllustrations;
      try{localStorage.setItem(fieldIllustrationsKey,String(showFieldIllustrations));}catch{}
      b.setAttribute('aria-pressed',String(showFieldIllustrations));
      b.querySelector('strong').textContent=showFieldIllustrations?'Solo ilustración':'Carta completa';
    }
    else if(act==='choose-match-banner'&&state.screen==='setup'&&getSavedDeckConfig(selectedDeck()).banners.includes(id)){state.selectedBanner=id;render();}
    else if(act==='toggle-team'&&state.screen==='setup'&&getSavedDeckConfig(selectedDeck()).resonants.includes(id)){const s=new Set(state.selected);if(s.has(id))s.delete(id);else if(s.size<3)s.add(id);state.selected=[...s];render();}
    else if(act==='start-game'&&state.screen==='setup'){if(state.selected.length===3)startMatch();}
    else if(act==='open-pvp-lobby'&&state.screen==='setup'){
      const deck=selectedDeck(),cfg=deck&&getSavedDeckConfig(deck);
      if(!pvpClient||!deck?.ready||deck.localOnly||state.selected.length!==3||(cfg.banners.length&&!cfg.banners.includes(state.selectedBanner)))return;
      pvpState.error='';pvpState.copied=false;pvpState.busy=false;
      state.screen='pvp-lobby';render();
    }
    else if(act==='pvp-back'&&state.screen==='pvp-lobby'){
      leavePvpRoom('setup');
    }
    else if(act==='pvp-set-format'&&state.screen==='pvp-lobby'&&!pvpState.code&&!pvpState.busy&&(id==='bo1'||id==='bo3')){
      state.matchFormat=id;render();
    }
    else if(act==='pvp-create-room'&&state.screen==='pvp-lobby'){
      if(!pvpClient||pvpState.busy)return;
      pvpState.busy=true;pvpState.error='';pvpState.copied=false;render();
      pvpClient.createRoom(buildPvpLoadoutPayload()).catch(err=>{
        pvpState.busy=false;pvpState.error=err?.message||'No se pudo conectar con el servidor PvP.';render();
      });
    }
    else if(act==='pvp-copy-code'&&state.screen==='pvp-lobby'&&pvpState.code){
      navigator.clipboard?.writeText(pvpState.code).catch(()=>{});
      pvpState.copied=true;render();
    }
    else if(act==='pvp-join-room'&&state.screen==='pvp-lobby'){
      if(!pvpClient||pvpState.busy)return;
      const code=(pvpState.joinCode||document.getElementById('pvp-room-code')?.value||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
      pvpState.joinCode=code;
      if(code.length!==6){pvpState.error='Ingresa un código de sala válido de 6 caracteres.';render();return;}
      pvpState.busy=true;pvpState.error='';pvpState.copied=false;render();
      pvpClient.joinRoom(code,buildPvpLoadoutPayload()).catch(err=>{
        pvpState.busy=false;pvpState.error=err?.message||'No se pudo unir a la sala PvP.';render();
      });
    }
    else if(act==='turn-order-move')dispatchMatchAction('RPS_MOVE',{move:id});
    else if(act==='choose-first-player')dispatchMatchAction('CHOOSE_FIRST_PLAYER',{choice:id});
    else if(act==='back-to-squad'&&state.screen==='turn-order'){if(isPvpMatch()){leavePvpRoom('setup');return;}const resume=Boolean(state.turnOrder?.resumeSeries);state.turnOrder=null;state.screen=resume?'finished':'setup';render();}
    else if(act==='back-to-squad'&&(state.screen==='finished'||state.screen==='sideboard'))returnToSquadAfterGame();
    else if(act==='open-sideboard'&&state.screen==='finished'&&state.series?.format==='bo3'&&state.series.winner===null&&state.series.lastLoser===viewerIndex()){
      const side=state.series.sides[viewerIndex()];
      state.sideboardDraft={swapOut:null,swapIn:null,banner:side.banner,cardsOut:[],cardsIn:[],firstPlayer:viewerIndex(),error:''};
      state.screen='sideboard';render();
    }
    else if(act==='next-series-game'&&state.screen==='finished'&&state.series?.format==='bo3'&&state.series.winner===null&&state.series.lastLoser!==viewerIndex()){
      dispatchMatchAction('NEXT_SERIES_GAME');
    }
    else if(act==='sideboard-swap-out'&&state.screen==='sideboard'&&state.sideboardDraft){
      state.sideboardDraft.swapOut=state.sideboardDraft.swapOut===id?null:id;
      state.sideboardDraft.error='';render();
    }
    else if(act==='sideboard-swap-in'&&state.screen==='sideboard'&&state.sideboardDraft){
      state.sideboardDraft.swapIn=state.sideboardDraft.swapIn===id?null:id;
      state.sideboardDraft.error='';render();
    }
    else if(act==='sideboard-banner'&&state.screen==='sideboard'&&state.sideboardDraft){
      state.sideboardDraft.banner=id;
      state.sideboardDraft.error='';render();
    }
    else if(act==='sideboard-card-out'&&state.screen==='sideboard'&&state.sideboardDraft){
      const draft=state.sideboardDraft,side=state.series?.sides?.[viewerIndex()];
      const used=draft.cardsOut.filter(x=>x===id).length;
      if(side&&draft.cardsOut.length<Series.MAX_SIDE_SWAPS&&(side.mainCounts[id]||0)-used>0){
        draft.cardsOut.push(id);draft.error='';render();
      }
    }
    else if(act==='sideboard-card-in'&&state.screen==='sideboard'&&state.sideboardDraft){
      const draft=state.sideboardDraft,side=state.series?.sides?.[viewerIndex()];
      const used=draft.cardsIn.filter(x=>x===id).length;
      if(side&&draft.cardsIn.length<Series.MAX_SIDE_SWAPS&&(side.sideCounts[id]||0)-used>0){
        draft.cardsIn.push(id);draft.error='';render();
      }
    }
    else if(act==='sideboard-remove-out'&&state.screen==='sideboard'&&state.sideboardDraft){
      const idx=Number(b.dataset.index);
      if(Number.isInteger(idx)&&idx>=0&&idx<state.sideboardDraft.cardsOut.length){
        state.sideboardDraft.cardsOut.splice(idx,1);state.sideboardDraft.error='';render();
      }
    }
    else if(act==='sideboard-remove-in'&&state.screen==='sideboard'&&state.sideboardDraft){
      const idx=Number(b.dataset.index);
      if(Number.isInteger(idx)&&idx>=0&&idx<state.sideboardDraft.cardsIn.length){
        state.sideboardDraft.cardsIn.splice(idx,1);state.sideboardDraft.error='';render();
      }
    }
    else if(act==='sideboard-first-player'&&state.screen==='sideboard'&&state.sideboardDraft){
      state.sideboardDraft.firstPlayer=Number(id)===1?1:0;
      state.sideboardDraft.error='';render();
    }
    else if(act==='confirm-sideboard'&&state.screen==='sideboard'&&state.sideboardDraft){
      const draft=state.sideboardDraft;
      if(isPvpMatch()){
        dispatchMatchAction('APPLY_SIDEBOARD',{
          swapOutResonant:draft.swapOut,
          swapInResonant:draft.swapIn,
          newBanner:draft.banner,
          cardsOut:draft.cardsOut,
          cardsIn:draft.cardsIn,
          firstPlayerChoice:draft.firstPlayer
        });
        return;
      }
      const res=Series.applyLoserAdjustments(state.series,viewerIndex(),{
        swapOutResonant:draft.swapOut,
        swapInResonant:draft.swapIn,
        newBanner:draft.banner,
        cardsOut:draft.cardsOut,
        cardsIn:draft.cardsIn,
        firstPlayerChoice:draft.firstPlayer
      });
      if(!res.ok){draft.error=res.errors.join(' ');render();return;}
      startNextSeriesGame();
    }
    else if(act==='toggle-finished-stats'&&state.screen==='finished'){state.finishedStatsOpen=!state.finishedStatsOpen;render();}
    else if(act==='toggle-mulligan'){if(!state.mulliganUsed){state.mulliganSelected.has(id)?state.mulliganSelected.delete(id):state.mulliganSelected.add(id);render();}}
    else if(act==='confirm-mulligan')dispatchMatchAction('CONFIRM_MULLIGAN',{cardUids:[...state.mulliganSelected]});
    else if(act==='resource')dispatchMatchAction('PLACE_ETHER',{uid:id});
    else if(act==='next-phase')dispatchMatchAction('NEXT_PHASE');
    else if(act==='play')dispatchMatchAction('PLAY_CARD',{uid:id});
    else if(act==='attack')dispatchMatchAction('DECLARE_ATTACK',{resonantId:id});
    else if(act==='ability')dispatchMatchAction('ACTIVATE_ABILITY',{resonantId:id});
    else if(act==='response-ability')dispatchMatchAction('RESPOND_ABILITY',{kind:b.dataset.kind});
    else if(act==='artifact-ability')dispatchMatchAction('ACTIVATE_ARTIFACT',{resonantId:id,cardId:b.dataset.kind,uid:b.dataset.artifactUid});
    else if(act==='resolve-response')dispatchMatchAction('PASS_RESPONSE');
    else if(act==='restart'){if(isPvpMatch()){leavePvpRoom('decks');return;}state=newSetupState();resonantSelection=null;closeModal();render();}
  });
  $modal.addEventListener('click',e=>{const b=e.target.closest('[data-option]');if(state.cardSequence||!b||!modalCallback)return;const i=Number(b.dataset.option),cb=modalCallback;closeModal();cb(i);});
  document.getElementById('card-preview-close').addEventListener('click',closeCardPreview);
  $cardPreview.addEventListener('click',e=>{if(e.target===$cardPreview)closeCardPreview();});
  const $rulesModal=document.getElementById('rules-modal');
  const openRulesModal=()=>{if($rulesModal)$rulesModal.hidden=false;};
  const closeRulesModal=()=>{if($rulesModal)$rulesModal.hidden=true;};
  document.getElementById('rules-toggle')?.addEventListener('click',openRulesModal);
  document.getElementById('rules-modal-close')?.addEventListener('click',closeRulesModal);
  $rulesModal?.addEventListener('click',e=>{if(e.target===$rulesModal)closeRulesModal();});

  const $statsModal=document.getElementById('stats-modal');
  const $statsModalBody=document.getElementById('stats-modal-body');
  const formatStatsDuration=ms=>{
    const totalSec=Math.max(0,Math.floor((Number(ms)||0)/1000));
    return `${String(Math.floor(totalSec/60)).padStart(2,'0')}:${String(totalSec%60).padStart(2,'0')}`;
  };
  function renderStatsModal(){
    if(!$statsModalBody)return;
    const summary=progression.getSummary();
    if(!summary.played){
      $statsModalBody.innerHTML='<p class="small-note">Aún no registras partidas en este dispositivo. Completa un duelo para ver tu historial, rachas y estadísticas por facción.</p>';
      return;
    }
    const factionRows=Object.entries(summary.byFaction).map(([fid,bucket])=>{
      const name=DECKS.find(d=>d.id===fid)?.name||fid;
      const rate=bucket.played?Math.round((bucket.wins/bucket.played)*100):0;
      return `<tr><td>${escapeHtml(name)}</td><td>${bucket.wins}V / ${bucket.losses}D (${rate}%)</td></tr>`;
    }).join('');
    const diffRows=Object.entries(summary.byDifficulty).map(([did,bucket])=>{
      const label=AI_DIFFICULTIES[did]||did;
      const rate=bucket.played?Math.round((bucket.wins/bucket.played)*100):0;
      return `<tr><td>${escapeHtml(label)}</td><td>${bucket.wins}V / ${bucket.losses}D (${rate}%)</td></tr>`;
    }).join('');
    const historyItems=summary.history.slice(0,10).map(item=>{
      const resLabel=item.result==='win'?'Victoria':item.result==='loss'?'Derrota':'Empate';
      const deckName=DECKS.find(d=>d.id===item.deckId)?.name||item.deckId||'—';
      const rivalName=DECKS.find(d=>d.id===item.aiDeckId)?.name||item.aiDeckId||'IA';
      const diffLabel=AI_DIFFICULTIES[item.difficulty]||item.difficulty;
      return `<li class="stats-history-item is-${item.result}"><span><strong>${resLabel}</strong> · ${escapeHtml(deckName)} vs ${escapeHtml(rivalName)} (${escapeHtml(diffLabel)} · ${item.format==='bo3'?'Bo3':'Bo1'})</span><span>${item.turns} turnos · ${formatStatsDuration(item.durationMs)}</span></li>`;
    }).join('');
    $statsModalBody.innerHTML=`<div class="stats-kpis">
      <div class="stats-kpi"><span>Partidas</span><strong>${summary.played}</strong><small>${summary.wins}V · ${summary.losses}D${summary.draws?` · ${summary.draws}E`:''}</small></div>
      <div class="stats-kpi"><span>Tasa de victoria</span><strong>${summary.winRate}%</strong><small>Racha: ${summary.currentStreak} (máx. ${summary.bestStreak})</small></div>
      <div class="stats-kpi"><span>Promedio</span><strong>${formatStatsDuration(summary.avgDurationMs)}</strong><small>${summary.avgTurns} turnos / partida</small></div>
      ${summary.series.played?`<div class="stats-kpi"><span>Series Bo3</span><strong>${summary.series.wins}–${summary.series.losses}</strong><small>${summary.series.played} jugadas</small></div>`:''}
    </div>
    <div class="stats-columns">
      <div class="stats-box"><h3>Por facción</h3><table class="stats-table">${factionRows}</table></div>
      <div class="stats-box"><h3>Por dificultad</h3><table class="stats-table">${diffRows}</table></div>
    </div>
    <div class="stats-box"><h3>Últimas partidas</h3><ul class="stats-history-list">${historyItems}</ul></div>
    <div class="stats-modal-footer"><button class="btn danger" type="button" data-action="clear-stats">Reiniciar historial</button></div>`;
  }
  const openStatsModal=()=>{renderStatsModal();if($statsModal)$statsModal.hidden=false;};
  const closeStatsModal=()=>{if($statsModal)$statsModal.hidden=true;};
  document.getElementById('stats-toggle')?.addEventListener('click',openStatsModal);
  document.getElementById('stats-modal-close')?.addEventListener('click',closeStatsModal);
  $statsModal?.addEventListener('click',e=>{
    if(e.target===$statsModal){closeStatsModal();return;}
    if(e.target.closest('[data-action="clear-stats"]')){
      progression.clear();
      renderStatsModal();
      if(state.screen==='decks')render();
    }
  });
  const $packsModal=document.getElementById('packs-modal');
  const $packsModalTitle=document.getElementById('packs-modal-title');
  const $packsModalBody=document.getElementById('packs-modal-body');
  function renderPacksModal(){
    if(!$packsModalBody)return;
    const acc=currentAccount();
    if(!isAuthenticatedAccount()||!acc){
      if($packsModalTitle)$packsModalTitle.textContent='Modo Invitado';
      $packsModalBody.innerHTML=`<p class="small-note">Juegas en modo sin conexión solo contra la IA. Tus duelos en este modo no se registran en el historial ni acumulan Etherum o cartas permanentes.</p>
      <div class="packs-modal-actions"><button class="btn primary" type="button" data-action="switch-to-auth">Iniciar sesión o crear cuenta →</button></div>`;
      return;
    }
    if($packsModalTitle)$packsModalTitle.textContent=acc.username;
    const resCount=acc.inventory?.resonants?.length||0;
    const cardTotal=Object.values(acc.inventory?.cards||{}).reduce((s,n)=>s+(Number(n)||0),0);
    const packs=acc.packs||[];
    const nextPack=packs[0]||null;
    const starterDeckName=DECKS.find(d=>d.id===acc.starterFaction)?.name||acc.starterFaction||'Por elegir';
    const dealt=authState.packPhase==='dealt'&&Array.isArray(authState.packResult)&&authState.packResult.length>0;
    const totalCards=dealt?authState.packResult.length:0;
    const flippedCount=dealt?authState.packFlipped.filter(Boolean).length:0;
    const allFlipped=dealt&&flippedCount>=totalCards;
    const showEnvelope=Boolean(nextPack)&&(authState.packPhase==='idle'||authState.packPhase==='opening');
    const envelopeFaction=nextPack?.faction||acc.starterFaction||'humanos';
    const factionName=DECKS.find(d=>d.id===envelopeFaction)?.name||'AETHELGATE';
    const envelopeHtml=showEnvelope?`<div class="pack-envelope-stage">
      <button class="pack-envelope faction-${escapeHtml(envelopeFaction)}${authState.packPhase==='opening'?' is-opening':''}" type="button" data-action="open-welcome-pack" data-pack-id="${nextPack.id}" ${authState.packBusy?'disabled':''} aria-label="${escapeHtml(nextPack.label)}">
        <span class="pack-tear-strip" aria-hidden="true"><span>RASGAR SOBRE</span></span>
        <span class="pack-body">
          <img class="pack-emblem" src="assets/illustrations/app-emblem.webp" alt="">
          <img class="pack-wordmark" src="assets/icons/aethelgate-wordmark.svg" alt="AETHELGATE">
          <span class="pack-faction-tag">${escapeHtml(factionName.toUpperCase())} · ${nextPack.cardCount} CARTAS</span>
          <span class="pack-open-cta">${authState.packPhase==='opening'?'ABRIENDO…':'TOCA PARA ABRIR'}</span>
        </span>
        <span class="pack-burst" aria-hidden="true"></span>
      </button>
    </div>`:'';
    const openBarHtml=nextPack?`<div class="packs-open-bar">
      <span>${escapeHtml(nextPack.label)} (${nextPack.cardCount} cartas · ${packs.length} restantes)</span>
      <button class="btn primary" type="button" data-action="open-welcome-pack" data-pack-id="${nextPack.id}" ${authState.packBusy?'disabled':''}>${authState.packPhase==='opening'?'Abriendo sobre…':dealt?`Abrir siguiente (${packs.length})`:`Abrir sobre (${packs.length} restantes)`}</button>
    </div>`:(!dealt?'<p class="small-note">No tienes sobres sin abrir en este momento.</p>':'');
    const revealHtml=dealt?`<div class="packs-reveal-wrap">
      <div class="packs-reveal-head">
        <h3>Cartas del sobre · <span id="pack-reveal-progress">${flippedCount}/${totalCards} reveladas</span></h3>
        <button id="flip-all-pack-btn" class="btn primary" type="button" data-action="flip-all-pack-cards" ${allFlipped?'hidden':''}>Dar vuelta todas</button>
      </div>
      <div class="packs-reveal-grid">${authState.packResult.map((c,idx)=>{
        const flipped=Boolean(authState.packFlipped[idx]);
        const label=c.kind==='resonant'?'Resonante':`${c.kind==='artifact'?'Artefacto':'Protocolo'} · ${c.cost} Ether`;
        return `<button class="pack-pull-card pack-flip-card${flipped?' is-flipped':''}${c.isNew?' is-new':''}" type="button" data-action="flip-pack-card" data-index="${idx}" style="--deal-index:${idx}" aria-pressed="${flipped}" aria-label="${flipped?escapeHtml(c.name):`Carta ${idx+1} boca abajo, tocar para revelar`}">
          <span class="pack-flip-inner">
            <span class="pack-card-face pack-card-back">
              <img src="assets/cards/card-back.webp" alt="Carta boca abajo">
              <span class="pack-tap-hint">Toca para revelar</span>
            </span>
            <span class="pack-card-face pack-card-front">
              ${c.isNew?'<span class="pack-gold-sheen" aria-hidden="true"></span>':''}
              <span class="pack-badge ${c.isNew?'is-new':''}">${c.isNew?'¡NUEVA!':`×${c.ownedCount} en col.`}</span>
              <img src="${c.image}" alt="${escapeHtml(c.name)}">
              <strong>${escapeHtml(c.name)}</strong>
              <small>${escapeHtml(label)}</small>
            </span>
          </span>
        </button>`;
      }).join('')}</div>
    </div>`:'';
    const deleteBlock=authState.deleteConfirm
      ? `<div class="account-delete-confirm"><p class="small-note">¿Seguro? Se borrarán tu colección, Etherum, sobres y mazos de forma permanente.</p><div class="packs-modal-actions"><button class="btn danger" type="button" data-action="account-delete-confirm">Confirmar eliminación</button><button class="btn" type="button" data-action="account-delete-cancel">Cancelar</button></div></div>`
      : `<button class="btn danger" type="button" data-action="account-delete-ask">Eliminar cuenta</button>`;
    $packsModalBody.innerHTML=`<div class="stats-kpis account-kpis">
      <div class="stats-kpi"><span>Duelista</span><strong>@${escapeHtml(acc.username)}</strong><small>${escapeHtml(acc.email)}</small></div>
      <div class="stats-kpi"><span>Saldo</span><strong>◆ ${acc.wallet?.etherum||0} Etherum</strong><small>Facción inicial: ${escapeHtml(starterDeckName)}</small></div>
      <div class="stats-kpi"><span>Colección</span><strong>${resCount} Res. · ${cardTotal} Cartas</strong><small>Sobres pendientes: ${packs.length}</small></div>
    </div>
    ${authState.accountError?`<p class="auth-error" role="alert">${escapeHtml(authState.accountError)}</p>`:''}
    ${openBarHtml}
    ${envelopeHtml}
    ${revealHtml}
    <div class="packs-account-footer">
      <button class="btn" type="button" data-action="account-logout">Cerrar sesión</button>
      ${deleteBlock}
    </div>`;
  }
  function updatePackRevealUi(){
    if(!Array.isArray(authState.packResult))return;
    const total=authState.packResult.length;
    const flipped=authState.packFlipped.filter(Boolean).length;
    const progress=document.getElementById('pack-reveal-progress');
    if(progress)progress.textContent=`${flipped}/${total} reveladas`;
    const flipAllBtn=document.getElementById('flip-all-pack-btn');
    if(flipAllBtn)flipAllBtn.hidden=flipped>=total;
  }
  function revealSinglePackCard(idx){
    const cards=authState.packResult;
    if(!Array.isArray(cards)||idx<0||idx>=cards.length||authState.packFlipped[idx])return false;
    authState.packFlipped[idx]=true;
    const c=cards[idx];
    const el=$packsModalBody?.querySelector(`[data-action="flip-pack-card"][data-index="${idx}"]`);
    if(el){
      el.classList.add('is-flipped');
      el.setAttribute('aria-pressed','true');
      el.setAttribute('aria-label',c.name);
    }
    globalThis.AethelgateAudio?.play(c.isNew?'ether':'move');
    updatePackRevealUi();
    return true;
  }
  const openPacksModal=()=>{
    clearPackTimers();
    const acc=currentAccount();
    if(authState.packPhase==='dealt'&&authState.packFlipped.length&&authState.packFlipped.every(Boolean)&&acc?.packs?.length){
      authState.packPhase='idle';authState.packResult=null;authState.packFlipped=[];
    }
    authState.deleteConfirm=false;authState.accountError='';renderPacksModal();if($packsModal)$packsModal.hidden=false;
  };
  const closePacksModal=()=>{clearPackTimers();if($packsModal)$packsModal.hidden=true;authState.deleteConfirm=false;};
  const $shopModal=document.getElementById('shop-modal');
  const $shopModalTitle=document.getElementById('shop-modal-title');
  const $shopModalBody=document.getElementById('shop-modal-body');
  const shopState={
    tab:'packs',
    faction:'all',
    category:'all',
    busy:false,
    error:'',
    notice:'',
    lastBoughtPackId:null,
    catalog:null
  };
  function ownedQuantityInAccount(acc,item){
    if(!acc||!item)return 0;
    if(item.kind==='resonant')return acc.inventory?.resonants?.includes(item.id)?1:0;
    if(item.kind==='banner')return acc.inventory?.banners?.includes(item.id)?1:0;
    return Math.max(0,Number(acc.inventory?.cards?.[item.id])||0);
  }
  function renderShopModal(){
    if(!$shopModalBody)return;
    const acc=currentAccount();
    if(!isAuthenticatedAccount()||!acc){
      if($shopModalTitle)$shopModalTitle.textContent='Tienda (Modo Invitado)';
      $shopModalBody.innerHTML=`<p class="small-note">La tienda utiliza tu saldo de Etherum y guarda los sobres y cartas en tu colección permanente.</p>
      <div class="packs-modal-actions"><button class="btn primary" type="button" data-action="switch-to-auth">Iniciar sesión o crear cuenta →</button></div>`;
      return;
    }
    if($shopModalTitle)$shopModalTitle.textContent='Tienda de Etherum';
    const balance=Math.max(0,Number(acc.wallet?.etherum)||0);
    const tab=shopState.tab==='cards'?'cards':'packs';
    const noticeHtml=shopState.notice
      ? `<div class="shop-notice-bar" role="status"><span>${escapeHtml(shopState.notice)}</span>${shopState.lastBoughtPackId?`<button class="btn primary" type="button" data-action="shop-open-bought-pack" data-pack-id="${escapeHtml(shopState.lastBoughtPackId)}">Abrir sobre ahora →</button>`:''}</div>`
      : '';
    const errorHtml=shopState.error?`<p class="auth-error" role="alert">${escapeHtml(shopState.error)}</p>`:'';
    let contentHtml='<p class="small-note">Cargando catálogo de la tienda...</p>';
    if(shopState.catalog){
      if(tab==='packs'){
        const packs=(shopState.catalog.packs||[]).map(pack=>{
          const affordable=balance>=pack.price;
          return `<article class="shop-pack-card faction-${escapeHtml(pack.faction)}">
            <div class="shop-pack-media">
              <img src="${escapeHtml(pack.image)}" alt="${escapeHtml(pack.name)}" loading="lazy">
              <span class="shop-pack-count">${pack.cardCount} CARTAS</span>
            </div>
            <div class="shop-pack-info">
              <h3>${escapeHtml(pack.name)}</h3>
              <p class="small-note">${escapeHtml(pack.description)}</p>
            </div>
            <div class="shop-card-footer">
              <span class="shop-price-pill">◆ ${pack.price} Etherum</span>
              <button class="btn primary shop-buy-btn" type="button" data-action="shop-buy-pack" data-faction="${escapeHtml(pack.faction)}" ${shopState.busy||!affordable?'disabled':''}>${affordable?'Comprar sobre':'Saldo insuficiente'}</button>
            </div>
          </article>`;
        }).join('');
        contentHtml=`<div class="shop-packs-grid">${packs}</div>`;
      }else{
        const factionFilters=[['all','Todas'],['humanos','Humanos'],['ethari','Ethari']].map(([val,label])=>`<button class="btn shop-filter-chip${shopState.faction===val?' primary':''}" type="button" data-action="shop-filter-faction" data-value="${val}" aria-pressed="${shopState.faction===val}">${label}</button>`).join('');
        const categoryFilters=[['all','Todas'],['resonant','Resonantes'],['banner','Estandartes'],['artifact','Artefactos'],['protocol','Protocolos']].map(([val,label])=>`<button class="btn shop-filter-chip${shopState.category===val?' primary':''}" type="button" data-action="shop-filter-category" data-value="${val}" aria-pressed="${shopState.category===val}">${label}</button>`).join('');
        const filtered=(shopState.catalog.cards||[]).filter(item=>(shopState.faction==='all'||item.faction===shopState.faction)&&(shopState.category==='all'||item.kind===shopState.category));
        const cardsHtml=filtered.map(item=>{
          const owned=ownedQuantityInAccount(acc,item);
          const maxed=owned>=item.maxOwned;
          const affordable=balance>=item.price;
          const kindLabel=item.kind==='resonant'
            ? `${item.factionName} · Resonante · ${item.atk}/${item.def}/${item.maxInt}`
            : item.kind==='banner'
              ? `${item.factionName} · Estandarte`
              : `${item.factionName} · ${item.kind==='artifact'?'Artefacto':'Protocolo'} · ${item.cost} Ether${item.unique?' · Única':''}`;
          return `<article class="shop-card-item${maxed?' is-maxed':''}" data-card-id="${escapeHtml(item.id)}">
            <button class="shop-card-preview" type="button" data-action="preview-card" data-card-id="${escapeHtml(item.id)}" aria-label="Ampliar ${escapeHtml(item.name)}">
              <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" loading="lazy">
            </button>
            <div class="shop-card-body">
              <div class="shop-card-meta">
                <strong>${escapeHtml(item.name)}</strong>
                <small>${escapeHtml(kindLabel)}</small>
              </div>
              <div class="shop-card-stats">
                <span class="shop-owned-pill${maxed?' is-maxed':''}">${owned}/${item.maxOwned} en col.</span>
                <span class="shop-price-pill">◆ ${item.price}</span>
              </div>
              <button class="btn primary shop-buy-btn" type="button" data-action="shop-buy-card" data-id="${escapeHtml(item.id)}" ${shopState.busy||maxed||!affordable?'disabled':''}>${maxed?'Completo':!affordable?'Saldo insuficiente':'Comprar'}</button>
            </div>
          </article>`;
        }).join('');
        contentHtml=`<div class="shop-filters">
          <div class="shop-filter-group" role="group" aria-label="Filtrar por facción"><span class="shop-filter-label">Facción</span>${factionFilters}</div>
          <div class="shop-filter-group" role="group" aria-label="Filtrar por tipo"><span class="shop-filter-label">Tipo</span>${categoryFilters}</div>
        </div>
        <div class="shop-cards-grid">${cardsHtml||'<p class="small-note">No hay cartas para este filtro.</p>'}</div>`;
      }
    }
    $shopModalBody.innerHTML=`<div class="shop-header-bar">
      <div class="shop-balance-pill">Saldo disponible: <strong>◆ ${balance} Etherum</strong></div>
      <div class="shop-tabs" role="tablist" aria-label="Secciones de la tienda">
        <button class="btn${tab==='packs'?' primary':''}" type="button" role="tab" aria-selected="${tab==='packs'}" data-action="shop-tab" data-tab="packs">Sobres (${shopState.catalog?.prices?.pack??100})</button>
        <button class="btn${tab==='cards'?' primary':''}" type="button" role="tab" aria-selected="${tab==='cards'}" data-action="shop-tab" data-tab="cards">Cartas individuales</button>
      </div>
    </div>
    ${errorHtml}
    ${noticeHtml}
    ${contentHtml}
    <p class="small-note shop-rewards-hint">Recompensas por cada victoria vs IA: <strong>Fácil +40</strong> · <strong>Normal +60</strong> · <strong>Difícil +100 Etherum</strong> (en Bo3 recibes el premio por cada partida ganada).</p>`;
  }
  async function openShopModal(){
    shopState.error='';
    shopState.notice='';
    shopState.lastBoughtPackId=null;
    renderShopModal();
    if($shopModal)$shopModal.hidden=false;
    if(isAuthenticatedAccount()&&accountClient&&!shopState.catalog){
      try{
        shopState.catalog=await accountClient.getShopCatalog();
        renderShopModal();
      }catch(err){
        shopState.error=err?.message||'No se pudo cargar el catálogo de la tienda.';
        renderShopModal();
      }
    }
  }
  const closeShopModal=()=>{if($shopModal)$shopModal.hidden=true;shopState.error='';shopState.notice='';shopState.lastBoughtPackId=null;};
  document.getElementById('shop-modal-close')?.addEventListener('click',closeShopModal);
  $shopModal?.addEventListener('click',async e=>{
    if(e.target===$shopModal){closeShopModal();return;}
    const btn=e.target.closest('[data-action]');
    if(!btn)return;
    const act=btn.dataset.action;
    if(act==='preview-card'){openCardPreview(btn.dataset.cardId);return;}
    if(!accountClient)return;
    if(act==='switch-to-auth'){
      await accountClient.logout();
      closeShopModal();
      state={...newSetupState(),screen:'auth'};
      render();
      return;
    }
    if(act==='shop-tab'){
      shopState.tab=btn.dataset.tab==='cards'?'cards':'packs';
      shopState.error='';
      renderShopModal();
    }else if(act==='shop-filter-faction'){
      shopState.faction=btn.dataset.value||'all';
      renderShopModal();
    }else if(act==='shop-filter-category'){
      shopState.category=btn.dataset.value||'all';
      renderShopModal();
    }else if(act==='shop-open-bought-pack'){
      closeShopModal();
      authState.packPhase='idle';
      authState.packResult=null;
      authState.packFlipped=[];
      openPacksModal();
    }else if(act==='shop-buy-pack'&&!shopState.busy){
      shopState.busy=true;shopState.error='';shopState.notice='';shopState.lastBoughtPackId=null;
      renderShopModal();
      try{
        const res=await accountClient.buyPack(btn.dataset.faction);
        shopState.busy=false;
        shopState.notice=`Compraste ${res.pack?.label||'un sobre'} por ◆ ${res.cost} Etherum.`;
        shopState.lastBoughtPackId=res.pack?.id||null;
        syncAccountDecksToStorage(res.account);
        globalThis.AethelgateAudio?.play('ether');
        renderShopModal();
        renderAccountBar();
        if(['decks','deck-detail'].includes(state.screen))render();
      }catch(err){
        shopState.busy=false;
        shopState.error=err?.message||'No se pudo completar la compra del sobre.';
        renderShopModal();
      }
    }else if(act==='shop-buy-card'&&!shopState.busy){
      shopState.busy=true;shopState.error='';shopState.notice='';shopState.lastBoughtPackId=null;
      renderShopModal();
      try{
        const res=await accountClient.buyCard(btn.dataset.id);
        shopState.busy=false;
        shopState.notice=`Añadiste ${res.item?.name||btn.dataset.id} a tu colección (${res.ownedCount}/${res.item?.maxOwned||1}) por ◆ ${res.cost} Etherum.`;
        syncAccountDecksToStorage(res.account);
        globalThis.AethelgateAudio?.play('ether');
        renderShopModal();
        renderAccountBar();
        if(['decks','deck-detail'].includes(state.screen))render();
      }catch(err){
        shopState.busy=false;
        shopState.error=err?.message||'No se pudo comprar la carta.';
        renderShopModal();
      }
    }
  });
  document.getElementById('account-bar')?.addEventListener('click',e=>{
    if(e.target.closest('[data-action="open-shop-modal"]'))openShopModal();
    else if(e.target.closest('[data-action="open-packs-modal"]'))openPacksModal();
  });
  document.getElementById('packs-modal-close')?.addEventListener('click',closePacksModal);
  $packsModal?.addEventListener('click',async e=>{
    if(e.target===$packsModal){closePacksModal();return;}
    const btn=e.target.closest('[data-action]');
    if(!btn||!accountClient)return;
    const act=btn.dataset.action;
    if(act==='open-welcome-pack'&&!authState.packBusy&&authState.packPhase!=='opening'){
      clearPackTimers();
      const reduced=Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      authState.packBusy=true;authState.packPhase='opening';authState.packResult=null;authState.packFlipped=[];authState.accountError='';
      renderPacksModal();
      globalThis.AethelgateAudio?.play('ability');
      const delayMs=reduced?120:700;
      const animWait=new Promise(resolve=>{const t=setTimeout(resolve,delayMs);authState.packTimers.push(t);});
      try{
        const [res]=await Promise.all([accountClient.openPack(btn.dataset.packId),animWait]);
        authState.packBusy=false;
        authState.packPhase='dealt';
        authState.packResult=res.pulledCards;
        authState.packFlipped=res.pulledCards.map(()=>false);
        syncAccountDecksToStorage(res.account);
        globalThis.AethelgateAudio?.play('phase');
        renderPacksModal();
        renderAccountBar();
        if(['decks','deck-detail'].includes(state.screen))render();
      }catch(err){
        authState.packBusy=false;
        authState.packPhase='idle';
        authState.accountError=err?.message||'No se pudo abrir el sobre.';
        renderPacksModal();
      }
    }else if(act==='flip-pack-card'){
      const idx=Number(btn.dataset.index);
      if(!Array.isArray(authState.packResult)||!authState.packResult[idx])return;
      if(authState.packFlipped[idx]){openCardPreview(authState.packResult[idx].id);return;}
      revealSinglePackCard(idx);
    }else if(act==='flip-all-pack-cards'){
      if(!Array.isArray(authState.packResult))return;
      clearPackTimers();
      const pendingIdx=authState.packResult.map((_,i)=>i).filter(i=>!authState.packFlipped[i]);
      if(!pendingIdx.length)return;
      const reduced=Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      if(reduced){
        pendingIdx.forEach(i=>revealSinglePackCard(i));
        return;
      }
      pendingIdx.forEach((cardIndex,step)=>{
        const t=setTimeout(()=>revealSinglePackCard(cardIndex),step*95);
        authState.packTimers.push(t);
      });
    }else if(act==='switch-to-auth'){
      clearPackTimers();
      await accountClient.logout();
      authState.packResult=null;authState.packPhase='idle';authState.packFlipped=[];authState.error='';
      closePacksModal();
      closeShopModal();
      state={...newSetupState(),screen:'auth'};
      render();
    }else if(act==='account-logout'){
      clearPackTimers();
      await accountClient.logout();
      try{localStorage.removeItem(deckStorageKey);}catch{}
      persistence.clear();
      authState.packResult=null;authState.packPhase='idle';authState.packFlipped=[];authState.deleteConfirm=false;authState.error='';
      closePacksModal();
      closeShopModal();
      state={...newSetupState(),screen:'auth'};
      render();
    }else if(act==='account-delete-ask'){
      authState.deleteConfirm=true;renderPacksModal();
    }else if(act==='account-delete-cancel'){
      authState.deleteConfirm=false;renderPacksModal();
    }else if(act==='account-delete-confirm'){
      try{
        clearPackTimers();
        const libraryKey=deckLibraryKey();
        await accountClient.deleteAccount();
        try{localStorage.removeItem(deckStorageKey);localStorage.removeItem(libraryKey);}catch{}
        persistence.clear();
        authState.packResult=null;authState.packPhase='idle';authState.packFlipped=[];authState.deleteConfirm=false;authState.error='';
        closePacksModal();
        closeShopModal();
        state={...newSetupState(),screen:'auth'};
        render();
      }catch(err){
        authState.accountError=err?.message||'No se pudo eliminar la cuenta.';
        renderPacksModal();
      }
    }
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(!$cardPreview.hidden)closeCardPreview();else if($shopModal&&!$shopModal.hidden)closeShopModal();else if($packsModal&&!$packsModal.hidden)closePacksModal();else if($statsModal&&!$statsModal.hidden)closeStatsModal();else if($rulesModal&&!$rulesModal.hidden)closeRulesModal();else if(resonantSelection?.cancelable){resonantSelection=null;render();}else if(state.handMenu||state.fieldAbilityMenu){state.handMenu=null;state.fieldAbilityMenu=null;render();}}});
  async function boot(){
    renderAccountBar();
    const session=isPagesEdition
      ? accountClient.enterGuest()
      : accountClient?await accountClient.bootstrap():{mode:'guest',account:null};
    if(session.mode==='account'&&session.account){
      syncAccountDecksToStorage(session.account);
      if(!session.account.starterFaction)state={...newSetupState(),screen:'onboarding'};
      else state=newSetupState();
    }else if(session.mode==='guest'){
      state=newSetupState();
    }else{
      state={...newSetupState(),screen:'auth'};
    }
    renderAccountBar();
    render();
  }
  boot();
})();
