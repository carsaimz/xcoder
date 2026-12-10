# Plano de divulgação do XCoder

> Contexto: 59 releases publicadas, ~10 estrelas. O produto já está maduro — o
> gargalo é **distribuição**, não funcionalidade. Este plano ordena os canais
> pelo retorno esperado, começando pelo público mais quente: quem já usa um
> editor mobile (Acode) e quem já sofre com os problemas que o XCoder resolve
> (anúncios, falta de agente que executa, terminal).

## Princípios

1. **Uma mensagem por canal.** Não cross-postar o mesmo texto: a conversa do
   Discord do Acode é informal, o Show HN é técnico, o Reddit quer uma demo.
2. **Demo primeiro, link depois.** Um vídeo/GIF de 30 segundos mostrando o
   agente corrigindo um teste no terminal real vale mais que qualquer texto.
3. **Nunca spam.** Em comunidades de terceiros (Acode etc.), só mencionar o
   XCoder quando a conversa pedir (perguntas sobre anúncios, IA, terminal).
4. **Medir cada canal.** GitHub → Insights → Traffic (referrers) mostra de
   onde vieram as visitas; a página `/download` do site serve de landing com
   analytics.

## Fase 0 — Fundação (antes de divulgar)

- [x] Social preview com logo oficial (feito na v1.8.60).
- [ ] **Capturas de tela reais** no README e no site (pendente — usuário vai
      disponibilizar). É o item mais crítico: sem screenshot, quem chega não
      entende o que é um APK.
- [ ] Ajustar **descrição e topics** do repositório (ver abaixo).
- [ ] Página `/download` do site com o guia "Como instalar o APK".

### Descrição sugerida para o repo (About)

```text
Android code editor — an Acode fork with a Claude Code-style AI agent that
drives a real Linux terminal. Offline-first, no ads, no account required.
```

### Topics sugeridos (adicionar aos 15 existentes)

`acode-fork` · `ai-assistant` · `offline-first` · `terminal` · `open-source`

## Fase 1 — Público mais quente: usuários do Acode (semanas 1–2)

Os usuários do Acode já sabem exatamente o que é um editor mobile — a
conversão deles é a mais barata que existe.

1. **Comunidade oficial do Acode** (site acode.app, Discussions do
   repositório e o servidor Discord indexado em
   [answeroverflow](https://www.answeroverflow.com/c/1176905763248156712)) —
   participar respondendo perguntas reais ("tem como tirar os anúncios?",
   "tem IA que edita sozinha?") e citar o fork quando fizer sentido.
2. **Reddit** — r/androidapps e r/programming, post com vídeo de 30s:
   "I forked Acode and added a Claude Code-style AI agent that drives a real
   Linux terminal — no ads". (draft abaixo)
3. **Shorts/Reels/TikTok (PT e EN)** — o momento uau de 30s: abrir projeto →
   pedir ao agente → agente roda `npm test` no terminal → corrige → passa.
4. **Show HN** — `Show HN: I forked Acode and turned it into a mobile IDE
   with a terminal-driving AI agent` (EN, manhã de terça nos EUA).

### Draft de post (Reddit / HN, EN)

> Hi! Over the last months I've been maintaining a fork of Acode (the popular
> Android code editor) called **XCoder**. The pitch: the same editor you
> already know, plus a Claude Code-style AI agent that actually *runs* things
> — it reads your project, edits files, drives a real Alpine Linux terminal
> (proot), sees the output and decides the next step. There's a built-in
> keyless provider so you can try it in 30 seconds, real Git, LSP, SFTP/FTP
> and 30 UI languages. No ads, no telemetry, MIT. APKs on GitHub Releases.

### Draft curto (Discord/Telegram, PT)

> Fiz um fork do Acode com um agente de IA estilo Claude Code que comanda o
> terminal Linux real dentro do celular — Git completo, LSP, sem anúncios e
> com provedor grátis sem chave. APK: github.com/carsaimz/xcoder/releases

## Fase 2 — Devs Android e FOSS (semanas 3–4)

1. **F-Droid** — submeter o app. É MIT, sem telemetria e sem dependências
   proprietárias no fluxo principal; o Acode já está lá
   ([com.foxdebug.acode](https://f-droid.org/en/packages/com.foxdebug.acode)),
   ou seja o público-alvo inteiro navega no catálogo. O repo já tem diretório
   `fastlane/` para metadata.
2. **Play Store** — o AAB assinado já sai em cada release; usar as mesmas
   capturas do README. Play traz usuários que nunca abririam uma página de
   release no GitHub.
3. **Artigo técnico** no dev.to/Medium: "How I turned an Android code editor
   into a Claude Code-style agent host" (arquitetura do agente, executores do
   terminal, proot). Conteúdo técnico ranqueia no Google por "android ai code
   editor" e atrai contribuidores.
4. **r/androiddev** — ângulo técnico: Cordova + Rspack + agent loop num app
   de editor.

## Fase 3 — Português / Moçambique (contínuo)

1. Comunidades dev PT-BR e moçambicanas (Discords, grupos de WhatsApp/Telegram
   de tecnologia) com o draft curto em PT.
2. LinkedIn/X com clipes de 30s e o ângulo local: "um editor de código
   profissional que roda offline num Android barato" — perfeito para quem
   não tem notebook.
3. Blog do site (`xcoder-web/content`) já é um canal próprio: publicar
   changelogs narrados e tutoriais ("o agente no dia a dia") para SEO.

## Fase 4 — Compostos (mês 2+)

1. **Marketplace de plugins como canal**: cada autor de plugin leva sua
   audiência — convidar devs com post no fórum e template de plugin.
2. **Comparativos honestos** no blog/YouTube: "XCoder vs Acode",
   "editores mobile com IA em 2027".
3. **Crédito no changelog** para quem reportar bugs/testar (o repo já tem
   automação de agradecimentos) — transforma usuários em divulgadores.

## Métricas (revisar a cada 2 semanas)

| Métrica | Onde ver | Meta inicial |
|---|---|---|
| Visitas e referrers | GitHub Insights → Traffic | identificar os 2 melhores canais |
| Downloads por release | API de releases / site | crescer semana a semana |
| Estrelas | repo | +50 em 90 dias |
| Instalações ativas | verificador de atualizações (opcional) | tendência de alta |

## Decisões de nome em aberto (requerem decisão do dono)

A pesquisa por "xcoder" hoje retorna aiXcoder-7B (2k+ estrelas), um wrapper
Ruby, ferramentas de modding e o `xcoder-ide` antes deste projeto. Mitigado em
parte com a seção "Sobre o nome" do README + descrição/topics. Opções de
longo prazo, em ordem de esforço:

1. **Manter o nome** e vencer por SEO de longo prazo (artigos, F-Droid,
   Play Store — a busca por "code editor android" importa mais que "xcoder").
2. **Renomear o `xcoder-ide`** (projeto Kotlin) para remover o conflito de
   atenção com o editor Android.
3. **Renomear o app** para um nome único e memorável — custo alto (59
   releases, deep link `xcoder://`, site, marketplace) e só vale a pena se o
   canal F-Droid/Play não resolver a descoberta.
