# The Last Tie

Jogo 3D de ação e aventura em mundo aberto que roda direto no navegador. Você é um cavaleiro solitário em uma terra devastada: siga a luz verde, enfrente criaturas aladas que cospem fogo, lace-as e leve-as vivas ao altar vermelho.

![Cavaleiro de arco em punho enquanto uma criatura alada cospe fogo](docs/preview.jpg)

**Jogar:** https://gabriellima05.github.io/the-last-tie/

Projeto de fã, sem fins comerciais, inspirado em *Nimian Hunter* (2006), da Protopop Games. Código, modelos, sons e textos são originais; não há arquivos do jogo de 2006 aqui.

## Controles

| Tecla | Ação |
| --- | --- |
| `W` / `S` ou `↑` / `↓` | acelerar (trote, depois galope) / frear e recuar |
| `A` / `D` ou `←` / `→` | virar |
| `Shift` | disparada, gasta vigor |
| `Espaço` | saltar pedras |
| Mouse | olhar e mirar |
| Segurar clique ou `F` | puxar o arco; solte para atirar |
| Clique ou `F` | lançar o laço, quando a criatura estiver enfraquecida |
| `C` ou botão direito | olhar para a criatura laçada |
| `Esc` ou `P` | pausar e abrir as configurações |
| `M` | ligar ou desligar o som |

Em telas de toque aparecem um direcional e botões virtuais.

**O combate:** as criaturas cospem fogo, e um anel no chão mostra onde ele vai cair. Acerte flechas até a vida delas passar da marca dourada (30%): só então o laço funciona. Se a corda romper, a criatura foge e recupera parte da vida. A sua vida volta sozinha depois de alguns segundos sem levar dano.

**A corda:** ela se rompe quando a tensão chega ao máximo. Disparar durante um puxão, bater de frente em um tronco ou deixar a corda enroscada em uma árvore aumentam a tensão.

## Rodar no seu computador

Precisa do [Node.js](https://nodejs.org) 22.12 ou mais novo.

```bash
npm install
npm run dev      # abre em http://localhost:5173
npm run build    # verifica os tipos e gera a pasta dist/
npm run preview  # serve a pasta dist/ para conferir o build
```

## Publicação

Cada `push` no `main` compila e publica o jogo no GitHub Pages. Acompanhe na aba **Actions**.

## Como o código está organizado

| Pasta | Conteúdo |
| --- | --- |
| `src/core` | motor, estados, entrada, câmera, áudio, combate, sequência de caçadas e `Config.ts` com todas as constantes |
| `src/world` | terreno, céu, altar, faróis, vegetação, limites do mapa, partículas |
| `src/entities` | cavalo e cavaleiro, criaturas, flechas e fogo, corda, entidade |
| `src/ui` | bússola, barras, mira, falas, menus, controles de toque |
| `src/assets` | `AssetFactory.ts` e `heroes.ts`, que geram todos os modelos por código |

Não há modelos, texturas nem áudios externos. Para trocar um modelo por um `.glb`, devolva em `AssetFactory.ts` um rig com os mesmos nós.

## Andamento

- [x] **Fase 1:** mundo aberto, cavalo, laço com tensão, Caçadas 1 e 2, áudio procedural
- [x] **Batalha:** arco, fogo, barras de vida e novos modelos do cavalo e do cavaleiro
- [ ] **Fase 2:** Vale dos Ossos Gigantes e a Dracozid
- [ ] **Fase 3:** montaria aérea, escalada da corda, voo e a Crystal Flyer
- [ ] **Fase 4:** escolha final, confronto com a entidade, dois finais

Feito com [Three.js](https://threejs.org), TypeScript e Vite.
