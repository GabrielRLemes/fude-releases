// Fude Launcher: UI. So desenha o estado que o processo principal manda (window.fudeLauncher).
// Todo texto vindo de fora (notas, mensagens) entra por textContent, nunca como HTML.
'use strict';

(() => {
  const api = window.fudeLauncher;
  const $ = (id) => document.getElementById(id);
  const el = {
    lver: $('lver'), installed: $('installed'), latest: $('latest'), status: $('status'),
    progress: $('progress'), bar: $('bar'), note: $('note'),
    primary: $('primary'), secondary: $('secondary'), recheck: $('recheck'),
    detailBox: $('detailBox'), detail: $('detail'),
    notesBox: $('notesBox'), notesVer: $('notesVer'), notes: $('notes'),
    selfUpdate: $('selfUpdate'), selfUpdateText: $('selfUpdateText'), selfUpdateBtn: $('selfUpdateBtn'),
  };

  const EDITION = { full: 'completa', lite: 'sem gerador' };
  const PRODUCT = { 'app-full': 'Fude VN Engine (completa)', 'app-lite': 'Fude VN Engine', launcher: 'Fude Launcher' };
  const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

  if (!api) {
    el.status.textContent = 'Abra este arquivo pelo Fude Launcher.';
    el.recheck.hidden = true;
    return;
  }

  let primaryAction = null;
  let secondaryAction = null;
  let busy = false;

  const act = (fn) => async () => {
    if (busy || !fn) return;
    try {
      await fn();
    } catch (e) {
      render({ phase: 'error', message: 'Algo deu errado.', detail: String((e && e.message) || e) });
    }
  };
  el.primary.addEventListener('click', act(() => primaryAction && primaryAction()));
  el.secondary.addEventListener('click', () => secondaryAction && secondaryAction());
  el.recheck.addEventListener('click', act(() => api.check()));
  el.selfUpdateBtn.addEventListener('click', act(() => api.updateLauncher()));

  function setPrimary(label, fn, enabled = true) {
    el.primary.textContent = label;
    el.primary.disabled = !enabled || !fn;
    el.primary.hidden = false;
    primaryAction = fn;
  }
  function setSecondary(label, fn) {
    el.secondary.hidden = !label;
    el.secondary.textContent = label || '';
    secondaryAction = fn || null;
  }
  function setNote(text, isErr = false) {
    el.note.hidden = !text;
    el.note.textContent = text || '';
    el.note.classList.toggle('err', isErr);
  }
  function setProgress(fraction) {
    // null = escondida; NaN = indeterminada
    el.progress.hidden = fraction === null;
    el.progress.classList.toggle('indeterminate', fraction !== null && Number.isNaN(fraction));
    el.bar.style.width = fraction !== null && !Number.isNaN(fraction) ? `${Math.round(fraction * 100)}%` : '';
  }
  function describe(d) {
    if (!d) return '…';
    if (d.kind === 'none') return 'nada instalado';
    if (d.kind === 'ambiguous') return 'não identificado';
    return `${d.version} (${EDITION[d.edition] || d.edition})`;
  }

  function render(s) {
    busy = !['ready', 'done', 'error'].includes(s.phase);
    el.recheck.disabled = busy;
    el.selfUpdateBtn.disabled = busy;
    if (s.phase !== 'ready') el.selfUpdate.hidden = true;
    el.detailBox.hidden = true;
    setNote('');
    setSecondary(null);

    switch (s.phase) {
      case 'checking':
        el.status.textContent = 'Procurando atualizações…';
        setProgress(NaN);
        setPrimary('…', null, false);
        return;

      case 'downloading': {
        const f = s.total > 0 ? s.received / s.total : NaN;
        el.status.textContent = `Baixando ${PRODUCT[s.product] || s.product}… ${s.total > 0 ? `${mb(s.received)} de ${mb(s.total)}` : ''}`;
        setProgress(f);
        setPrimary('Baixando…', null, false);
        setSecondary('Cancelar', () => api.cancel());
        return;
      }
      case 'verifying':
        el.status.textContent = 'Conferindo o arquivo baixado…';
        setProgress(NaN);
        setPrimary('Conferindo…', null, false);
        return;
      case 'waiting-app':
        el.status.textContent = 'Pedi ao Fude para salvar e fechar. Se ele perguntar algo, responda lá.';
        setProgress(NaN);
        setPrimary('Esperando o Fude fechar…', null, false);
        return;
      case 'installing':
        el.status.textContent = `Instalando ${PRODUCT[s.product] || s.product}…`;
        setProgress(NaN);
        setPrimary('Instalando…', null, false);
        return;

      case 'done':
        el.status.textContent = s.message;
        setProgress(null);
        setPrimary('Abrir Fude', () => api.openApp());
        return;

      case 'error':
        el.status.textContent = s.message;
        setProgress(null);
        setNote('Verifique a instalação antes de tentar de novo.', false);
        if (s.detail) {
          el.detailBox.hidden = false;
          el.detail.textContent = s.detail;
        }
        setPrimary('Tentar de novo', () => api.check());
        return;

      case 'ready':
        return renderReady(s);
    }
  }

  function renderReady(s) {
    const d = s.detect;
    setProgress(null);
    el.installed.textContent = describe(d);
    el.latest.textContent = s.latest ? s.latest.version : s.offline ? 'não consultado' : '—';

    if (s.latest && s.latest.notes) {
      el.notesBox.hidden = false;
      el.notesVer.textContent = s.latest.version;
      el.notes.textContent = s.latest.notes;
    } else el.notesBox.hidden = true;

    el.selfUpdate.hidden = !s.launcherUpdate;
    if (s.launcherUpdate) el.selfUpdateText.textContent = `Launcher ${s.launcherUpdate.version} disponível (${mb(s.launcherUpdate.size)}).`;

    if (s.note) setNote(s.note, true);

    const install = () => api.install();
    if (d.kind === 'ambiguous') {
      el.status.textContent = 'Não consegui identificar a instalação do Fude, então não vou mexer nela.';
      setNote(d.reason || s.note || '', true);
      setPrimary('Instalação não identificada', null);
      return;
    }
    if (d.kind === 'none') {
      if (s.offer) {
        el.status.textContent = `Pronto para instalar a versão ${s.offer.version} (${mb(s.offer.size)}).`;
        setPrimary('Instalar Fude VN Engine', install);
      } else if (s.embeddedLite) {
        el.status.textContent = s.offline
          ? `Não consegui consultar o GitHub agora; dá para instalar a versão ${s.embeddedLite}, que veio junto com o launcher.`
          : `Instale a versão ${s.embeddedLite}, que veio junto com o launcher.`;
        setPrimary('Instalar Fude VN Engine', install);
      } else {
        el.status.textContent = 'Não achei nada para instalar agora. Verifique a conexão e tente de novo.';
        setPrimary('Instalar Fude VN Engine', null, false);
      }
      return;
    }
    // instalado
    if (s.offer) {
      el.status.textContent = `Versão ${s.offer.version} disponível (${mb(s.offer.size)}). Seus projetos e preferências ficam como estão.`;
      setPrimary(`Atualizar para ${s.offer.version}`, install);
      setSecondary('Abrir Fude', () => api.openApp());
    } else {
      el.status.textContent = s.offline ? 'Não consegui procurar atualizações agora. O motivo está abaixo.' : 'Você já tem a última versão.';
      setPrimary('Abrir Fude', () => api.openApp());
    }
  }

  api.version().then((v) => (el.lver.textContent = v)).catch(() => {});
  api.onState(render);
  api.state().then(render).catch((e) => render({ phase: 'error', message: 'O launcher não respondeu.', detail: String(e) }));
})();
