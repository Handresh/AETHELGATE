(() => {
  'use strict';

  const RESONANTS = [
    { id:'astra', name:'Astra Keene Nastra', role:'Artillero', atk:3, def:3, maxInt:9 },
    { id:'darek', name:'Darek Volkoy Ibarra', role:'Protector', atk:2, def:4, maxInt:11 },
    { id:'kaeila', name:'Kaeila Voss Rainer', role:'Espectro', atk:4, def:3, maxInt:10 },
    { id:'kaira', name:'Kaira Mercer', role:'Ingeniero', atk:2, def:3, maxInt:9 },
    { id:'nyra', name:'Nyra Calder Sato', role:'Espectro', atk:4, def:3, maxInt:9 }
  ];

  const ETHARI_RESONANTS = [
    {id:'thaelkora',name:'Thaelkora, Espada del Orden Eterno',faction:'Ethari',role:'Guardián',atk:4,def:2,maxInt:10,text:'Paga 1 Ether: Una vez por combate, si este Resonante batalla contra un Resonante oponente con Desfase, este Resonante obtiene +1 ATK hasta el final del combate.'},
    {id:'aethyr',name:'Aethyr, Guardián del Ether Primordial',faction:'Ethari',role:'Guardián',atk:1,def:4,maxInt:10,text:'Una vez por turno, si uno de tus demás Resonantes aliados es declarado como objetivo de un ataque, puedes pagar 1 Ether para que Aethyr obtenga Provocación hasta el final del combate.'},
    {id:'aethlysiel',name:'Aethlysiel, Tecnomante Abisal',faction:'Ethari',role:'Tecnomante',atk:2,def:4,maxInt:9,text:'Legado (Mientras tengas al menos 1 Resonante Ethari convertido en Ether, 1 vez por turno, después de que este Resonante canalice un Protocolo, recupera 1 Ether pagado). Paga 1 Ether: Una vez en tu turno, puedes aplicar Desfase a un Resonante oponente hasta el final del turno.'},
    {id:'ilyrion',name:'Ilyrion, Heraldo de la Convergencia',faction:'Ethari',role:'Tecnomante',atk:1,def:3,maxInt:9,text:'Convergencia (mientras controles al menos 3 Ethari, 1 vez por turno, el primer Protocolo que Canalice reduce su coste en 1 Ether). Baraja 1 carta de tu mano en tu Memoria de Datos: El próximo Protocolo que canalice cuesta 1 Ether menos hasta un mínimo de 1.'},
    {id:'saevelyn',name:'Saevelyn, Oráculo del Legado',faction:'Ethari',role:'Tecnomante',atk:1,def:4,maxInt:10,text:'Legado (Mientras tengas al menos 1 Resonante Ethari convertido en Ether, este Resonante obtiene +1 DEF). Remueve 1 carta de tu descarte: Mira las 2 cartas superiores de tu Memoria de Datos; devuelve una arriba y otra abajo.'},
    {id:'vaelthara',name:'Vaelthara, Custodia del Umbral',faction:'Ethari',role:'Guardián',atk:3,def:3,maxInt:9,text:'Impulso (Mientras controles 3 o más Ether, este Resonante obtiene +1 ATK durante su primer combate de cada turno). Descarta una carta de tu Mano: Una vez por combate, si este Resonante batalla contra un Resonante oponente con Desfase, este Resonante obtiene +1 ATK hasta el final del combate.'}
  ];

  const DRKONIC_RESONANTS = [
    {id:'vaechara',name:'Vaechara del Fuego Primordial',faction:'Drkónic',role:'Etheromante',affinity:'Fuego',atk:3,def:3,maxInt:10,text:'Una vez por turno, Vaechara puede absorber todos los contadores de Quemadura en juego para obtener +2 ATK por cada contador absorbido hasta el final del turno.'},
    {id:'kryssara',name:'Kryssara, Encantadora de Escarcha',faction:'Drkónic',role:'Etheromante',atk:2,def:4,maxInt:10,text:'Autoinflige 1 punto de daño: Una vez por turno puedes disipar todos los contadores de Escarcha en juego para que este Resonante obtenga +1 ATK por cada contador de Escarcha disipado por esta habilidad hasta el final del combate.'},
    {id:'ashira',name:'Ashira, Canalizadora Ígnea del Ether',faction:'Drkónic',role:'Etheromante',atk:3,def:3,maxInt:9,text:'Autoinflige 1 punto de daño: Escoge a un Resonante aliado. Ese Resonante obtiene +2 ATK hasta el final del turno.'},
    {id:'nyrak',name:'Nyrak, Bastión de la Escarcha',faction:'Drkónic',role:'Bastión',atk:2,def:5,maxInt:11,text:'Autoinflige 1 punto de daño: Una vez por turno, al final del cálculo de daño, cuando un Resonante aliado fuera a recibir daño por combate, puedes reducir ese daño en hasta 2 puntos.'},
    {id:'nuren',name:'Nuren, Tejedora de Mareas',faction:'Drkónic',role:'Etheromante',atk:1,def:3,maxInt:10,text:'Una vez por turno, cuando un Resonante oponente declare un ataque puedes pagar 1 Ether y aplicar 1 contador de Escarcha sobre el Resonante atacante.'},
    {id:'rhazak',name:'Rhazak, Furia Llameante',faction:'Drkónic',role:'Berserker',atk:4,def:2,maxInt:8,text:'Contraataque: Cuando Rhazak reciba daño de batalla, al final del cálculo de daño puede atacar al Resonante atacante oponente. El combate se resuelve de manera normal hasta el final del cálculo de daño.'},
    {id:'vekar',name:'Vekar, Garra del Viento Abisal',faction:'Drkónic',role:'Berserker',atk:4,def:1,maxInt:9,text:'Una vez por turno durante la Fase de Batalla y si Vekar tiene 8 o menos puntos de Integridad, puedes pagar 1 Ether para que Vekar obtenga +2 ATK hasta el final del combate.'}
  ];

  const ALL_RESONANTS = [...RESONANTS, ...ETHARI_RESONANTS, ...DRKONIC_RESONANTS];

  const ARTIFACTS = [
    {id:'arnes',name:'Arnés de Acople Modular',cost:1,atk:0,def:1,copies:3,role:'Soporte',text:'Capacidad total de hasta 2 Artefactos (no acumulable). Una vez por turno, paga 1 Ether: +1 DEF hasta el final del turno.'},
    {id:'dron',name:'Dron Médico MED-01',cost:2,atk:0,def:1,copies:3,role:'Soporte',text:'Una vez por turno, paga 1 Ether: restaura 1 INT al Resonante vinculado.'},
    {id:'guanteletes',name:'Guanteletes Gravitatorios',cost:2,atk:1,def:0,copies:3,role:'Agresivo',text:'Cuando el Resonante vinculado sea declarado atacante puedes enviar la carta superior de tu Memoria de Datos a tu Descarte; si lo haces, el Resonante vinculado obtiene +2 ATK hasta el final del combate.'},
    {id:'karambit',name:'Karambit de Ether',cost:1,atk:1,def:0,copies:3,role:'Agresivo',text:'Si este es tu primer ataque del turno, +1 ATK durante ese combate.'},
    {id:'propulsor',name:'Propulsor Gravitatorio',cost:2,atk:1,def:1,copies:3,role:'Defensivo',text:'Concede un Artefacto extra (no acumulable). Una vez por turno, al ser objetivo de un ataque, descarta una carta para cancelarlo.'},
    {id:'rifle',name:'Rifle de Plasma Sónico',cost:3,atk:1,def:0,copies:3,role:'Agresivo',text:'Una vez por turno, al declarar atacante, puedes remover un Artefacto del Descarte: suma su coste al ATK durante el combate.'},
    {id:'visor',name:'Visor Térmico de Ether',cost:1,atk:1,def:0,copies:3,role:'Soporte',text:'Al atacar, mira la primera carta del mazo. Puedes dejarla arriba o colocarla al fondo.'},
    {id:'escudo-cinetico',name:'Escudo Cinético MK-02',cost:2,atk:0,def:1,copies:3,role:'Defensivo',text:'Una vez por turno, al ser seleccionado como defensor, puedes pagar 1 Ether: +1 DEF durante ese combate.'}
  ];

  const ETHARI_ARTIFACTS = [
    {id:'archivo-legado',name:'Archivo del Legado',faction:'Ethari',cost:2,atk:0,def:1,copies:3,text:'Una vez por turno, en tu Fase de Preparación, cuando el Resonante vinculado resuelva una de sus habilidades y el oponente tenga al menos 1 Resonante con Desfase, puedes buscar en tu Memoria de Datos un Protocolo de coste 2 o menor y ponerlo en tu Mano. Si lo haces, el Resonante vinculado no puede declarar ataque este turno.'},
    {id:'baculo-fase',name:'Báculo de Proyección de Fase',faction:'Ethari',cost:2,atk:0,def:1,copies:3,text:'1 vez por turno, cuando el Resonante vinculado sea objetivo de un ataque enemigo, aplica Desfase al atacante.'},
    {id:'catalizador-saelys',name:'Catalizador Saelys',faction:'Ethari',cost:2,atk:0,def:1,copies:3,text:'Una vez por turno, después de que el Resonante vinculado resuelva un Protocolo Normal, puedes colocar 1 carta de tu mano en la parte inferior de tu Memoria de Datos para robar 1 carta del tope de tu Memoria de Datos.'},
    {id:'egida-vaelica',name:'Égida Vaelica',faction:'Ethari',cost:3,atk:0,def:3,copies:3,text:'Mientras el oponente controle un Resonante con Desfase, el Resonante vinculado obtiene +1 DEF adicional.'},
    {id:'guanteletes-concentracion',name:'Guanteletes de Concentración de Ether',faction:'Ethari',cost:2,atk:2,def:0,copies:3,text:'Una vez por turno, cuando el Resonante vinculado inflija daño de batalla a un Resonante oponente, aplícale Desfase.'},
    {id:'manto-refraccion',name:'Manto de Refracción',faction:'Ethari',cost:3,atk:0,def:2,copies:3,text:'Una vez por turno, cuando este Resonante sea objetivo de un ataque, reduce en 1 el coste del próximo Protocolo que canalice este turno.'},
    {id:'martillo-ethari',name:'Martillo de Guerra Ethari',faction:'Ethari',cost:3,atk:2,def:0,copies:3,text:'Una vez por turno, cuando el Resonante vinculado haga daño de batalla a un Resonante oponente, aumenta el daño en 1 durante el cálculo de daño.'},
    {id:'matriz-convergencia',name:'Matriz de Convergencia',faction:'Ethari',cost:1,atk:0,def:1,copies:3,text:'Una vez por turno cuando un Resonante oponente declare un ataque y mientras controles 3 Ethari, puedes pagar 1 Ether para que tus demás Ethari obtengan +1 DEF hasta el final del turno.'},
    {id:'espada-pesada',name:'Espada Pesada',faction:'Ethari',cost:2,atk:2,def:0,copies:3,defaultCopies:0,text:'Una vez por turno, cuando el Resonante vinculado declare un ataque contra un Resonante oponente con Desfase, puedes remover una carta de tu Descarte para que el Resonante vinculado obtenga +1 ATK hasta el final del combate.'},
    {id:'nexo-primer-ether',name:'Nexo del Primer Ether',faction:'Ethari',cost:5,atk:0,def:3,copies:1,unique:true,text:'Única. Una vez por turno, después de canalizar un Protocolo de coste original 3 o mayor, recupera 1 Ether pagado. El primer Protocolo que canalices cada turno que interactúe con un Resonante con Desfase reduce su coste en 1 hasta un mínimo de 1.'}
  ];

  const DRKONIC_ARTIFACTS = [
    {id:'dagas-dobles',name:'Dagas Dobles',faction:'Drkónic',cost:1,atk:1,def:0,copies:3,text:'Una vez por turno, si el Resonante vinculado hace daño por batalla a un Resonante oponente, pon 1 contador de Sangrado sobre ese Resonante. El Resonante con Sangrado recibe 1 punto de daño directo en la próxima acción que realice.'},
    {id:'garras-de-veyrath',name:'Garras de Veyrath',faction:'Drkónic',cost:2,atk:1,def:0,copies:3,text:'Si el turno anterior el Resonante vinculado recibió daño por batalla, por efecto o habilidad de una carta, el Resonante vinculado obtiene +2 ATK hasta el final de su primer combate.'},
    {id:'nucleo-de-sobrecarga',name:'Núcleo de Sobrecarga',faction:'Drkónic',cost:2,atk:0,def:1,copies:3,text:'Una vez por turno puedes hacer que el Resonante vinculado obtenga -1 INT para que obtenga +2 ATK hasta el final del turno.'},
    {id:'grimorio-de-los-secretos',name:'Grimorio de los Secretos',faction:'Drkónic',cost:2,atk:0,def:1,copies:3,text:'En tu fase de Preparación y una vez por turno, puedes pagar 1 Ether para que el Resonante aliado con menor Integridad obtenga +1 INT.'},
    {id:'lanza-llameante',name:'Lanza Llameante',faction:'Drkónic',cost:2,atk:1,def:1,copies:3,text:'Una vez por turno, si el Resonante vinculado hace daño por batalla a un Resonante oponente, aplica 1 contador de Quemadura. Al final del turno, el Resonante quemado recibe 1 punto de daño directo por cada contador de Quemadura que posea.'},
    {id:'gran-martillo-de-guerra',name:'Gran Martillo de Guerra',faction:'Drkónic',cost:2,atk:1,def:0,copies:3,text:'Una vez por turno, si el Resonante vinculado hace daño por batalla a un Resonante oponente, aplica Aturdimiento sobre ese Resonante hasta el final del próximo turno. Un Resonante aturdido no puede activar habilidades.'},
    {id:'espada-de-drkonia',name:'Espada de Drkonia',faction:'Drkónic',cost:2,atk:1,def:0,copies:3,text:'El Resonante vinculado obtiene +2 ATK cada vez que entre en combate con un Resonante oponente de raza Humano o Ethari, hasta el final del combate.'},
    {id:'manto-de-proteccion',name:'Manto de Protección',faction:'Drkónic',cost:1,atk:0,def:1,copies:3,text:'Al final de cada turno, disipa todos los estados alterados y contadores sobre el Resonante vinculado.'},
    {id:'hombreras-de-adamantita',name:'Hombreras de Adamantita',faction:'Drkónic',cost:2,atk:1,def:1,copies:3,text:'Mientras el Resonante vinculado tenga 4 puntos de INT o menos, obtiene +1 ATK y +1 DEF.'}
  ];

  const PROTOCOLS = [
    {id:'actualizacion',name:'Actualización de Software',cost:2,copies:3,speed:'Normal',text:'Roba 2 cartas y descarta 1. Cuesta 1 menos si controlas 2 o más Artefactos.'},
    {id:'cobertura',name:'Cobertura Reactiva',cost:1,copies:3,speed:'Rápido',text:'En respuesta a un ataque: un defensor aliado obtiene +1 DEF; +2 si tiene Artefacto.'},
    {id:'eleccion',name:'Elección de Armamento',cost:1,copies:3,speed:'Normal',text:'Busca en tu mazo un Artefacto de coste 2 o menos, muéstralo y añádelo a tu mano. Baraja.'},
    {id:'entrega',name:'Entrega de Arsenal',cost:3,copies:1,unique:true,speed:'Normal',text:'Busca un Artefacto de coste 2 o menos en mazo o Descarte y equípalo sin pagar su coste. Baraja si buscaste en el mazo.'},
    {id:'escudo-ultima',name:'Escudo de Última Instancia',cost:3,copies:1,unique:true,speed:'Rápido',text:'En respuesta a un ataque, previene hasta 4 puntos de daño durante ese combate. Si el defensor tiene 2 Artefactos, roba 1.'},
    {id:'fuego',name:'Fuego Coordinado',cost:1,copies:3,speed:'Normal',text:'Un Resonante aliado obtiene +1 ATK hasta el final del turno; +2 si tiene un Artefacto.'},
    {id:'ofensiva',name:'Ofensiva Convergente',cost:4,copies:1,unique:true,speed:'Normal',text:'Hasta 2 Resonantes aliados con Artefactos obtienen +2 ATK este turno; +3 si controlas 3 o más Artefactos.'},
    {id:'interferencia',name:'Interferencia Direccional',cost:2,copies:3,speed:'Rápido',text:'Cancela un Protocolo enemigo que tenga como objetivo a un Resonante aliado con Artefacto.'},
    {id:'restauracion',name:'Restauración de Componentes',cost:2,copies:3,speed:'Normal',text:'Devuelve un Artefacto del Descarte a tu mano. Cuesta 1 menos si controlas 2 o más Artefactos.'},
    {id:'reparacion',name:'Reparación de Campo',cost:2,copies:3,speed:'Rápido',text:'En la Fase Final rival, elige un Resonante aliado que perdió INT este turno: restaura 2 INT, o 3 si tiene Artefacto.'},
    {id:'sabotaje',name:'Sabotaje',cost:2,copies:3,speed:'Normal',text:'Busca un Artefacto de coste 2 o menos en el mazo rival y envíalo al Descarte. El juego baraja ese mazo.'}
  ];

  const ETHARI_PROTOCOLS = [
    {id:'absorcion-ether',name:'Absorción de Ether',faction:'Ethari',cost:0,copies:3,speed:'Normal',text:'Remueve una carta de tu Descarte: Recupera 1 Ether de tu zona de Ether pagado a tu Reserva de Ether.'},
    {id:'agotamiento-desfase',name:'Agotamiento por Desfase',faction:'Ethari',cost:2,copies:3,speed:'Rápido',text:'Un Resonante con Desfase obtiene -2 ATK hasta el final del turno.'},
    {id:'anomalia-armonica',name:'Anomalía Armónica',faction:'Ethari',cost:3,copies:3,speed:'Normal',text:'Aplica Desfase a hasta 2 Resonantes oponentes hasta el final del turno.'},
    {id:'barrera-convergencia',name:'Barrera de Convergencia',faction:'Ethari',cost:3,copies:3,speed:'Rápido',text:'Reduce el coste de este protocolo en 1 por cada Ether en tu zona de Ether pagado hasta un mínimo de 1. El resonante canalizador obtiene +3 DEF hasta el final del combate.'},
    {id:'bateria-ether',name:'Batería de Ether',faction:'Ethari',cost:0,copies:3,speed:'Normal',text:'Descarta una carta de tu mano: Reduce en 1 el coste del próximo protocolo que canalice alguno de tus Resonantes hasta un mínimo de 1.'},
    {id:'contrafase',name:'Contrafase',faction:'Ethari',cost:1,copies:3,speed:'Rápido',text:'Cuando el oponente active un Protocolo o una habilidad en respuesta a uno de tus Protocolos, si el origen de esa activación es un Resonante con Desfase: cancela esa activación.'},
    {id:'defensa-desfasada',name:'Defensa Desfasada',faction:'Ethari',cost:1,copies:3,defaultCopies:0,speed:'Rápido',text:'Un Resonante con Desfase obtiene -2 DEF hasta el final del combate.'},
    {id:'desfase-realidad',name:'Desfase de Realidad',faction:'Ethari',cost:2,copies:3,speed:'Rápido',text:'Cuando un Resonante oponente declare un ataque, aplica Desfase al atacante hasta el final del turno. El Resonante defensor obtiene +1 DEF hasta el final del combate.'},
    {id:'desfase-temporal-protocolo',name:'Desfase Temporal',faction:'Ethari',cost:1,copies:3,defaultCopies:0,speed:'Normal',text:'Aplica Desfase a un Resonante aliado para que recupere 2 puntos de Integridad.'},
    {id:'ecos-legado',name:'Ecos de Legado',faction:'Ethari',cost:6,copies:1,unique:true,speed:'Rápido',text:'Única. Reduce el coste de este Protocolo en 1 por cada Ethari convertido en Ether. El canalizador obtiene +2 ATK por cada Ethari convertido en Ether y puede atacar una vez adicional a Resonantes oponentes con Desfase.'},
    {id:'eleccion-arcana',name:'Elección Arcana',faction:'Ethari',cost:1,copies:3,defaultCopies:0,speed:'Normal',text:'Descarta una carta de tu Mano: Roba dos cartas del tope de tu Memoria de Datos.'},
    {id:'furia-ethari',name:'Furia Ethari',faction:'Ethari',cost:2,copies:3,speed:'Rápido',text:'Solo puedes canalizar este Protocolo si controlas 5 o más Ether. El Resonante canalizador puede atacar 2 veces este turno a Resonantes oponentes que tengan Desfase.'},
    {id:'potenciacion-primordial',name:'Potenciación Primordial',faction:'Ethari',cost:4,copies:3,speed:'Normal',text:'El Resonante canalizador obtiene +3 ATK hasta el final del turno. Si controlas 6 o más Ether, obtiene +4 ATK en su lugar.'},
    {id:'sello-desfase',name:'Sello de Desfase',faction:'Ethari',cost:1,copies:3,speed:'Rápido',text:'Aplica Desfase a 1 Resonante oponente.'},
    {id:'sincronizacion-ethari',name:'Sincronización Ethari',faction:'Ethari',cost:5,copies:1,unique:true,speed:'Normal',text:'Única. Hasta el final del turno todos tus Resonantes obtienen +2 ATK y pueden atacar dos veces a Resonantes oponentes con Desfase.'},
    {id:'vision-eterea',name:'Visión Ethérea',faction:'Ethari',cost:1,copies:3,speed:'Normal',text:'Mira las 3 cartas superiores de tu Memoria de Datos. Puedes agregar 1 Protocolo Normal entre ellas a tu mano; luego coloca las demás en la parte inferior de tu Memoria de Datos.'}
  ];

  const DRKONIC_PROTOCOLS = [
    {id:'rayo-termico-de-ether',name:'Rayo Térmico de Ether',faction:'Drkónic',cost:1,copies:3,defaultCopies:0,speed:'Rápido',text:'Inflige 1 punto de daño directo a un Resonante oponente y aplica 1 contador de Quemadura sobre él.'},
    {id:'encinerar-la-tierra',name:'Encinerar la Tierra',faction:'Drkónic',cost:3,copies:3,defaultCopies:0,speed:'Rápido',text:'Aplica 1 contador de Quemadura a todos los Resonantes oponentes. Todos los Resonantes en juego con afinidad al Fuego obtienen +1 ATK hasta el final del turno.'},
    {id:'producir-terremoto',name:'Producir Terremoto',faction:'Drkónic',cost:3,copies:3,defaultCopies:0,speed:'Rápido',text:'Aplica Aturdimiento a todos los Resonantes oponentes. Todos los Resonantes en juego con afinidad a la Tierra obtienen +1 DEF hasta el final del turno.'},
    {id:'sobrecarga-de-ether',name:'Sobrecarga de Ether',faction:'Drkónic',cost:2,copies:3,defaultCopies:0,speed:'Rápido',text:'Autoinflige 1 punto de daño al Resonante canalizador. El canalizador obtiene +2 ATK hasta el final del combate. Si hace daño por batalla, aplica 1 contador de Quemadura al Resonante oponente que recibió el daño.'},
    {id:'congelar-la-mente',name:'Congelar la Mente',faction:'Drkónic',cost:1,copies:3,defaultCopies:0,speed:'Rápido',text:'Niega la activación de una habilidad de un Resonante Congelado.'},
    {id:'metal-escarchado',name:'Metal Escarchado',faction:'Drkónic',cost:1,copies:3,defaultCopies:0,speed:'Normal',text:'Selecciona un Artefacto en juego, luego disipa tantos contadores de Escarcha como coste tenga el Artefacto seleccionado y destrúyelo.'},
    {id:'congelacion-permanente',name:'Congelación Permanente',faction:'Drkónic',cost:3,copies:3,defaultCopies:1,speed:'Normal',text:'Aplica 3 contadores de Escarcha a un Resonante oponente. Ese Resonante no puede atacar, activar habilidades ni canalizar Protocolos hasta el final del próximo turno.'},
    {id:'tormenta-de-escarcha',name:'Tormenta de Escarcha',faction:'Drkónic',cost:2,copies:3,defaultCopies:1,speed:'Rápido',text:'Aplica 1 contador de Escarcha a todos los Resonantes oponentes.'},
    {id:'carambano-de-hielo',name:'Carámbano de Hielo',faction:'Drkónic',cost:1,copies:3,defaultCopies:1,speed:'Rápido',text:'Aplica 1 contador de Escarcha a un Resonante oponente.'},
    {id:'barrera-de-escarcha',name:'Barrera de Escarcha',faction:'Drkónic',cost:3,copies:3,speed:'Rápido',text:'En respuesta a la declaración de un ataque enemigo, cancela la Fase de Batalla oponente y todos tus Resonantes aliados obtienen +1 INT.'},
    {id:'cicatrices-de-guerra',name:'Cicatrices de Guerra',faction:'Drkónic',cost:3,copies:1,unique:true,speed:'Permanente',text:'Única. Cada vez que un Resonante Drkónic en tu lado del campo reciba daño, ese Resonante obtiene +1 DEF permanente mientras "Cicatrices de Guerra" esté en juego.'},
    {id:'embate-igneo',name:'Embate Ígneo',faction:'Drkónic',cost:1,copies:3,defaultCopies:2,speed:'Normal',text:'Aplica Quemadura a un Resonante oponente.'},
    {id:'herida-voluntaria',name:'Herida Voluntaria',faction:'Drkónic',cost:1,copies:3,defaultCopies:2,speed:'Normal',text:'El Resonante canalizador obtiene -1 INT. Hasta el final del turno el Resonante canalizador obtiene +2 ATK.'},
    {id:'intercepcion-oportuna',name:'Intercepción Oportuna',faction:'Drkónic',cost:1,copies:3,speed:'Rápido',text:'En respuesta a que uno de tus Resonantes aliados fuera a ser derrotado en batalla, ese Resonante no recibe daño por batalla este turno y redirige todo el daño hacia el Resonante aliado con mayor Integridad.'},
    {id:'juramento-a-veyrath',name:'Juramento a Veyrath',faction:'Drkónic',cost:4,copies:1,unique:true,speed:'Permanente',text:'Única. Cada vez que un Resonante Drkónic en tu lado del campo reciba daño, ese Resonante obtiene +1 ATK permanente mientras "Juramento a Veyrath" esté en juego.'},
    {id:'levantamiento-de-marea',name:'Levantamiento de Marea',faction:'Drkónic',cost:1,copies:3,speed:'Normal',text:'Un Resonante aliado obtiene +2 INT.'},
    {id:'respuesta-instintiva',name:'Respuesta Instintiva',faction:'Drkónic',cost:2,copies:3,speed:'Rápido',text:'En respuesta a que un Drkónic aliado sea objetivo de un ataque, ese Resonante obtiene +2 DEF hasta el final del combate y aplica Quemadura al Resonante atacante.'},
    {id:'suelo-de-escarcha',name:'Suelo de Escarcha',faction:'Drkónic',cost:1,copies:3,defaultCopies:2,speed:'Rápido',text:'Un Resonante oponente obtiene -1 ATK hasta el final del combate; si está congelado obtiene -2 ATK en su lugar.'}
  ];

  const BANNER = {id:'doctrina',name:'Doctrina de Asalto',text:'El primer Resonante que ataque en tu turno obtiene +1 ATK durante ese combate.'};
  const ETHARI_BANNER = {id:'desfase-temporal',name:'Estandarte de Desfase Temporal',text:'Una vez por turno, durante tu turno, si el oponente tiene al menos 1 Resonante con Desfase, tus Ethari obtienen +1 ATK hasta el final del turno. Una vez por turno, durante el turno del oponente, si el oponente tiene al menos 1 Resonante con Desfase, tus Ethari obtienen +1 DEF hasta el final del turno.'};
  const bannerTemplate = id => [BANNER, ETHARI_BANNER].find(b => b.id === id);

  const CARD_IMAGES = {thaelkora:"assets/cards/ethari/resonants/thaelkora.webp",aethyr:"assets/cards/ethari/resonants/aethyr.webp",'desfase-temporal':'assets/cards/ethari/banners/desfase-temporal.webp',
    aethlysiel:'assets/cards/ethari/resonants/aethlysiel.webp',ilyrion:'assets/cards/ethari/resonants/ilyrion.webp',saevelyn:'assets/cards/ethari/resonants/saevelyn.webp',vaelthara:'assets/cards/ethari/resonants/vaelthara.webp',
    astra:'assets/cards/resonants/astra.webp',darek:'assets/cards/resonants/darek.webp',kaeila:'assets/cards/resonants/kaeila.webp',kaira:'assets/cards/resonants/kaira.webp',nyra:'assets/cards/resonants/nyra.webp',kryssara:'assets/cards/drkonic/resonants/kryssara.webp',ashira:'assets/cards/drkonic/resonants/ashira.webp',nyrak:'assets/cards/drkonic/resonants/nyrak.webp',nuren:'assets/cards/drkonic/resonants/nuren.webp',rhazak:'assets/cards/drkonic/resonants/rhazak.webp',vekar:'assets/cards/drkonic/resonants/vekar.webp',
    arnes:'assets/cards/artifacts/arnes.webp',dron:'assets/cards/artifacts/dron.webp',guanteletes:'assets/cards/artifacts/guanteletes.webp',karambit:'assets/cards/artifacts/karambit.webp',propulsor:'assets/cards/artifacts/propulsor.webp',rifle:'assets/cards/artifacts/rifle.webp',visor:'assets/cards/artifacts/visor.webp','escudo-cinetico':'assets/cards/artifacts/escudo-cinetico.webp',
    actualizacion:'assets/cards/protocols/actualizacion.webp',cobertura:'assets/cards/protocols/cobertura.webp',eleccion:'assets/cards/protocols/eleccion.webp',entrega:'assets/cards/protocols/entrega.webp','escudo-ultima':'assets/cards/protocols/escudo-ultima.webp',fuego:'assets/cards/protocols/fuego.webp',ofensiva:'assets/cards/protocols/ofensiva.webp',interferencia:'assets/cards/protocols/interferencia.webp',restauracion:'assets/cards/protocols/restauracion.webp',reparacion:'assets/cards/protocols/reparacion.webp',sabotaje:'assets/cards/protocols/sabotaje.webp',doctrina:'assets/cards/doctrina-asalto.webp'
  };
  CARD_IMAGES.vaechara = 'assets/cards/drkonic/resonants/vaechara.webp';
  for (const artifact of ETHARI_ARTIFACTS) CARD_IMAGES[artifact.id] = `assets/cards/ethari/artifacts/${artifact.id}.webp`;
  for (const artifact of DRKONIC_ARTIFACTS) CARD_IMAGES[artifact.id] = `assets/cards/drkonic/artifacts/${artifact.id}.webp`;
  for (const protocol of ETHARI_PROTOCOLS) CARD_IMAGES[protocol.id] = `assets/cards/ethari/protocols/${protocol.id}.webp`;
  for (const protocol of DRKONIC_PROTOCOLS) CARD_IMAGES[protocol.id] = `assets/cards/drkonic/protocols/${protocol.id}.webp`;

  const FIELD_ILLUSTRATIONS = {
    thaelkora: 'assets/illustrations/resonants/thaelkora.webp',
    aethyr: 'assets/illustrations/resonants/aethyr.webp',
    aethlysiel: 'assets/illustrations/resonants/aethlysiel.webp'
  };

  const ALL_CARDS = [
    ...ARTIFACTS.map(x => ({...x, kind:'artifact'})),
    ...ETHARI_ARTIFACTS.map(x => ({...x, kind:'artifact'})),
    ...DRKONIC_ARTIFACTS.map(x => ({...x, kind:'artifact'})),
    ...PROTOCOLS.map(x => ({...x, kind:'protocol'})),
    ...ETHARI_PROTOCOLS.map(x => ({...x, kind:'protocol'})),
    ...DRKONIC_PROTOCOLS.map(x => ({...x, kind:'protocol'}))
  ];

  const DECKS = [
    {id:'humanos',name:'Humanos',ready:true,resonants:RESONANTS.map(r=>r.id),artifacts:ARTIFACTS.map(a=>a.id),protocols:PROTOCOLS.map(p=>p.id),banners:[BANNER.id],aiTeam:['darek','nyra','kaira'],cover:'assets/illustrations/humanos.webp',description:'Artefactos y ataques coordinados',
      lore:'En el frente, sus ingenieros convierten el Ether en armaduras y artefactos que mantienen unida a la escuadra.'},
    {id:'ethari',name:'Ethari',ready:true,resonants:ETHARI_RESONANTS.map(r=>r.id),artifacts:ETHARI_ARTIFACTS.map(a=>a.id),protocols:ETHARI_PROTOCOLS.map(p=>p.id),banners:[ETHARI_BANNER.id],aiTeam:['aethyr','aethlysiel','vaelthara'],cover:'assets/illustrations/ethari.webp',description:'Desfase, Legado y Convergencia',
      lore:'Para los Ethari, los caídos siguen presentes en el Ether. Sus guardianes invocan ese legado y combaten entre desfases.'},
    {id:'drkonic',name:'Drkónics',ready:true,localOnly:true,resonants:DRKONIC_RESONANTS.map(r=>r.id),artifacts:DRKONIC_ARTIFACTS.map(a=>a.id),protocols:DRKONIC_PROTOCOLS.map(p=>p.id),banners:[],aiTeam:['ashira','nyrak','rhazak'],cover:'assets/illustrations/drkonic.webp',description:'Furia, Quemadura y Escarcha',
      lore:'Forjados entre llamas y hielo, los Drkónics convierten cada herida en poder y desatan contraataques implacables.'}
  ];

  const MAX_DECK_BANNERS = 3;
  const deckStorageKey = 'aethelgate-decks-v1';
  const AI_DIFFICULTIES = {easy:'Fácil',normal:'Normal',hard:'Difícil'};
  const STARTING_HAND_SIZE = 5;
  const TURN_ORDER_MOVES = ['Piedra', 'Papel', 'Tijeras'];

  const resTemplate = id => ALL_RESONANTS.find(r => r.id === id);
  const cardTemplate = id => ALL_CARDS.find(c => c.id === id);
  const cardImage = id => CARD_IMAGES[id] || '';
  const artifactInfo = a => cardTemplate(a.cardId);
  const protocolInfo = c => cardTemplate(c.cardId);

  const Catalog = {
    RESONANTS, ETHARI_RESONANTS, DRKONIC_RESONANTS, ALL_RESONANTS,
    ARTIFACTS, ETHARI_ARTIFACTS, DRKONIC_ARTIFACTS, PROTOCOLS, ETHARI_PROTOCOLS, DRKONIC_PROTOCOLS, ALL_CARDS,
    BANNER, ETHARI_BANNER, CARD_IMAGES, FIELD_ILLUSTRATIONS,
    DECKS, MAX_DECK_BANNERS, deckStorageKey, AI_DIFFICULTIES, STARTING_HAND_SIZE, TURN_ORDER_MOVES,
    bannerTemplate, resTemplate, cardTemplate, cardImage, artifactInfo, protocolInfo
  };

  globalThis.Aethelgate = globalThis.Aethelgate || {};
  globalThis.Aethelgate.Catalog = Catalog;
  if (typeof module === 'object' && module.exports) module.exports = Catalog;
})();
