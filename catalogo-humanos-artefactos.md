# AETHELGATE — Catálogo de cartas

## Facción Humana · Artefactos

Transcripción de la imagen **Artefactos humanos.jpg**. Los valores ATK/DEF se registran como bonificaciones del Artefacto mientras esté equipado y activo, según las reglas generales del reglamento 0.2.

Las aclaraciones de Remoción y del Rifle están consolidadas en [reglas-confirmadas.md](reglas-confirmadas.md).

### Regla aclarada: zona de Remoción

Remover una carta significa sacarla del juego y colocarla en la zona de Remoción. Las cartas en esa zona no vuelven al juego durante la partida actual; la zona se reinicia al comenzar una nueva partida.

| Carta | Coste | ATK | DEF | Rol por habilidad | Efecto transcrito |
|---|---:|---:|---:|---|---|
| Arnés de Acople Modular | 1 | 0 | 1 | Soporte | El Resonante vinculado puede tener hasta 2 Artefactos vinculados en total. Este efecto no es acumulable. Una vez por turno, paga 1 Ether: el Resonante vinculado obtiene +1 DEF hasta el final del turno. |
| Dron Médico MED-01 | 2 | 0 | 1 | Soporte | Una vez por turno puedes pagar 1 Ether: restaura 1 punto de Integridad al Resonante vinculado, sin superar su Integridad máxima. |
| Guanteletes Gravitatorios | 2 | 1 | 0 | Agresivo | Cuando el Resonante vinculado sea declarado atacante puedes enviar la carta superior de tu Memoria de Datos a tu Descarte; si lo haces, el Resonante vinculado obtiene +2 ATK hasta el final del combate. |
| Karambit de Ether | 1 | 1 | 0 | Agresivo | Cuando el Resonante vinculado ataque, si es el primer ataque que declaras este turno, obtiene +1 ATK durante ese combate. |
| Propulsor Gravitatorio | 2 | 1 | 1 | Defensivo | **Acoplamiento:** el Resonante vinculado puede vincular como máximo 1 Artefacto extra. Una vez por turno, cuando el Resonante vinculado sea objetivo de un ataque oponente, puedes descartar una carta de tu Mano para cancelar el ataque. |
| Rifle de Plasma Sónico | 3 | 1 | 0 | Agresivo | Una vez por turno, cuando el Resonante vinculado sea declarado atacante puedes remover una carta de Artefacto de tu Descarte. Si lo haces, suma al ATK actual del Resonante vinculado ATK igual al coste del Artefacto removido hasta el final del combate. |
| Escudo Cinético MK-02 | 2 | 0 | 1 | Defensivo | Una vez por turno, cuando el Resonante vinculado sea seleccionado como defensor, puedes pagar 1 Ether: obtiene +1 DEF hasta el final de ese combate. |
| Visor Térmico de Ether | 1 | 1 | 0 | Soporte | Cuando el Resonante vinculado ataque, mira la primera carta de tu Memoria de Datos. Puedes dejarla encima o colocarla en el fondo. |

## Notas para el prototipo

- Hay 8 identidades de Artefacto, con costes entre 1 y 3 Ether. La suma de costes de una copia de cada identidad es 14 Ether.
- Escudo Cinético MK-02 es la nueva identidad recibida en imagen; no está marcada como Única y puede incluirse hasta en 3 copias. La lista de 50 cartas prevista usa 2 copias.
- Según el reglamento, el ATK/DEF impreso del Artefacto se aplica persistentemente mientras siga vinculado y activo.
- El Arnés y el Propulsor conceden capacidad de equipamiento adicional. La regla general indica que permisos de Artefacto adicional no se acumulan; equipar ambos no debe habilitar un tercer espacio.
- El Propulsor cancela una declaración de ataque después de que se seleccione como objetivo al Resonante vinculado. Descartar la carta es un coste y no se recupera si la cancelación se contrarresta.
- Las cartas removidas van a la zona de Remoción y quedan fuera de la partida hasta que comience una nueva.
- Los Guanteletes, Karambit, Rifle y Visor tienen disparadores ligados a declarar atacante o atacar. La habilidad del Guantelete y del Karambit da una bonificación explícita hasta el final del combate; el Visor manipula la carta superior de la Memoria de Datos.

## Activación en el prototipo

- Arnés y Dron: durante Preparación o Recuperación propias, pagando 1 Ether, una vez por turno por cada copia vinculada. Usarlo en Preparación consume también su disponibilidad para Recuperación de ese turno.
- Un borde morado intermitente indica las habilidades disponibles. Al seleccionar el Artefacto equipado, su botón de activación aparece sobre esa carta en el tablero. El brillo desaparece al usar la habilidad o si no hay Ether disponible.

