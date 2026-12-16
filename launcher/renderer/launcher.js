// Fude Launcher: a tela é uma cena de visual novel. Só desenha o estado que o processo principal manda.
// Todo texto vindo de fora (notas, mensagens, pastas) entra por textContent, nunca como HTML.
'use strict';

(() => {
  const api = window.fudeLauncher;
  const $ = (id) => document.getElementById(id);
  const EDITION = { full: 'completa', lite: 'sem gerador de imagens' };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const mb = (n) => {
    const value = n / 1048576;
    return value < 0.1 ? 'menos de 0,1 MB' : `${value.toFixed(value < 10 ? 1 : 0).replace('.', ',')} MB`;
  };
  let typing, spoken = '';

  // A fala aparece letra por letra; leitores de tela recebem a frase inteira de uma vez.
  function say(text) {
    if (text === spoken) return;
    spoken = text;
    clearInterval(typing);
    $('lineFull').textContent = text;
    if (still.matches) { $('line').textContent = text; return; }
    let n = 0;
    $('line').textContent = '';
    typing = setInterval(() => {
      n += 1;
      $('line').textContent = text.slice(0, n);
      if (n >= text.length) clearInterval(typing);
    }, 16);
  }
  $('line').parentElement.addEventListener('click', () => {
    clearInterval(typing);
    $('line').textContent = spoken;
  });

  function act(name) {
    const src = `fude/${name}.webp`;
    const actor = $('actor');
    if (actor.getAttribute('src') === src) return;
    actor.setAttribute('src', src);
    actor.classList.remove('enter');
    void actor.offsetWidth;
    actor.classList.add('enter');
  }

  // null esconde a pincelada; NaN mostra que está trabalhando sem prazo.
  function paint(fraction) {
    $('stroke').toggleAttribute('hidden', fraction === null);
    $('stroke').classList.toggle('waiting', Number.isNaN(fraction));
    $('paint').style.strokeDasharray = fraction === null || Number.isNaN(fraction) ? '' : `${Math.max(0.1, fraction * 100)} 200`;
  }

  // Não recria botões iguais: durante o download isso roubaria o foco do teclado.
  let shown = '';
  function choose(...items) {
    const list = items.filter(Boolean);
    const key = JSON.stringify(list.map(({ label, hint }) => [label, hint]));
    if (key === shown) return;
    shown = key;
    const hadFocus = $('choices').contains(document.activeElement);
    $('choices').replaceChildren(...list.map(({ label, hint, run, quiet }, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      if (hint) {
        const small = document.createElement('small');
        small.textContent = hint;
        button.append(small);
      }
      button.classList.toggle('main', i === 0 && !quiet);
      button.addEventListener('click', () => Promise.resolve(run()).catch(fail));
      return button;
    }));
    if (hadFocus) $('choices').firstElementChild?.focus();
  }

  function more(text, strong) {
    $('more').textContent = text || '';
    if (strong) {
      const b = document.createElement('b');
      b.textContent = strong;
      $('more').append(b);
    }
  }
  const fail = (error) => render({ phase: 'error', detail: String(error?.message || error) });

  function render(state) {
    const working = !['ready', 'error'].includes(state.phase);
    $('recheck').disabled = working;
    $('openNotes').disabled = working;
    $('choices').setAttribute('aria-busy', String(working));
    scenes[state.phase]?.(state);
  }

  const scenes = {
    checking() {
      act('procurando');
      say('Vou ver se tem novidade para você.');
      more('');
      paint(NaN);
      choose();
    },
    downloading({ product, received, total }) {
      act('desenhando');
      say(product === 'launcher' ? 'Baixando o launcher novo.' : 'Baixando o Fude VN Engine.');
      more(total ? `${mb(received)} de ${mb(total)}` : 'Começando…');
      paint(total ? received / total : NaN);
      choose({ label: 'Cancelar download', quiet: true, run: api.cancel });
    },
    verifying() {
      act('desenhando');
      say('Conferindo se chegou tudo certo.');
      more('');
      paint(NaN);
      choose();
    },
    'waiting-app'() {
      act('ola');
      say('Salve seu trabalho: vou fechar a engine para atualizar.');
      more('Se a engine fizer alguma pergunta, responda na janela dela.');
      paint(NaN);
      choose();
    },
    installing({ product }) {
      act('desenhando');
      say(product === 'launcher' ? 'Trocando o launcher. Eu já volto.' : 'Instalando. Falta pouco.');
      more('Não desligue o computador agora.');
      paint(NaN);
      choose();
    },
    error({ canceled, detail }) {
      act(canceled ? 'ola' : 'erro');
      say(canceled ? 'Download cancelado. Nada foi mudado.' : 'Não consegui terminar.');
      more(canceled ? '' : detail);
      paint(null);
      choose({ label: canceled ? 'Voltar' : 'Tentar de novo', run: api.check });
    },
    ready,
  };

  function ready(state) {
    const { detect, offer, latest, launcherUpdate, finished } = state;
    paint(null);
    $('installed').textContent = detect.kind === 'ok' ? `Versão ${detect.version}, ${EDITION[detect.edition]}` : detect.kind === 'none' ? 'Engine não instalada' : 'Instalação não identificada';
    $('openNotes').hidden = !latest?.notes;
    if (latest?.notes) {
      $('openNotes').textContent = `Novidades da ${latest.version}`;
      $('notesTitle').textContent = `Novidades da versão ${latest.version}`;
      $('notes').textContent = latest.notes;
    }
    const open = { label: 'Abrir a engine', run: api.openApp };
    const launcher = launcherUpdate && {
      label: 'Atualizar o launcher', hint: `Versão ${launcherUpdate.version}, ${mb(launcherUpdate.size)}`, run: api.updateLauncher,
    };

    if (detect.kind === 'ambiguous') {
      act('erro');
      say('Achei uma instalação que não reconheço, então não vou mexer nela.');
      more(detect.reason);
      choose({ label: 'Procurar de novo', run: api.check }, launcher);
    } else if (detect.kind === 'none') {
      const version = offer?.version || state.embeddedLite;
      if (!version) {
        act('offline');
        say('Não achei nada para instalar agora.');
        more(state.note || 'Confira a internet e tente de novo.');
        choose({ label: 'Tentar de novo', run: api.check }, launcher);
        return;
      }
      act(state.folderError ? 'pasta' : 'ola');
      say(state.folderError ? 'Essa pasta não serve.' : 'Oi! A engine ainda não está neste computador. Instalo aqui?');
      if (state.folderError) more(state.folderError);
      else more('Pasta: ', state.folder);
      choose(
        { label: `Instalar a versão ${version}`, hint: offer ? `Download de ${mb(offer.size)}` : 'Já veio com o launcher, não precisa de internet', run: api.install },
        { label: 'Escolher outra pasta', run: api.chooseFolder },
        launcher,
      );
      if (state.folderError) $('more').append(' A pasta escolhida agora é ', Object.assign(document.createElement('b'), { textContent: state.folder }), '.');
    } else if (offer) {
      act('ola');
      say(`Saiu a versão ${offer.version}! Vamos atualizar?`);
      more(offer.partial ? 'Só troco os arquivos que mudaram. Seus projetos e preferências ficam como estão.' : 'Seus projetos e preferências ficam como estão.');
      choose({ label: `Atualizar para ${offer.version}`, hint: `Download de ${mb(offer.size)}`, run: api.install }, open, launcher);
    } else if (finished) {
      act('pronto');
      say(finished.first ? 'Pronto! Que história a gente vai contar?' : `Pronto! Você está na versão ${finished.version}.`);
      more(finished.first ? 'Criei um atalho na área de trabalho e no menu Iniciar.' : '');
      choose(open, launcher);
    } else {
      act(state.offline ? 'offline' : 'pronto');
      say(state.offline ? 'Não consegui procurar atualizações agora.' : 'Está tudo em dia. Vamos criar?');
      more(state.note || (state.offline ? 'Você pode usar a engine sem internet.' : ''));
      choose(open, launcher);
    }
  }

  if (!api) {
    say('Abra este arquivo pelo Fude Launcher.');
    return;
  }
  $('recheck').addEventListener('click', () => api.check().catch(fail));
  $('openNotes').addEventListener('click', () => $('notesBox').showModal());
  $('closeNotes').addEventListener('click', () => $('notesBox').close());
  api.version().then((v) => { $('lver').textContent = `Launcher ${v}`; }).catch(() => {});
  api.onState(render);
  api.state().then(render).catch(fail);
})();
