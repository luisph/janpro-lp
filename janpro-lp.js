/*!
 * Jan-Pro · LP de Serviços com estimativa (JS global, mora na VPS)
 * Carregado por todas as LPs de cidade. Cada LP aponta para o próprio JSON de configuração.
 *
 * Contrato com a página (bloco 1):
 *   #jp-conversa            contêiner, com data-config (URL do JSON), data-wpp-reserva e data-webhook-reserva
 *   form#pedir.jp-tel       primeira pergunta (WhatsApp), já vem pronta no HTML
 *   .jp-wpp / .jp-msg       campo do telefone e linha de aviso
 *   .jp-resto               onde a conversa continua
 *   [data-ir-form]          qualquer link que deve levar de volta à conversa
 *
 * Partes vindas do motor da skill (bloco0-base): IDs de clique na sessão, webhook com fetch keepalive
 * e beacon de reserva, máscara e validação de telefone BR, anti-robô, ?teste=1, WhatsApp só depois
 * do webhook e da tag (limite de 1,6 s). Bug nelas: corrigir aqui e no motor.
 */
(function () {
  'use strict';
  if (window.JanproLP) return;
  window.JanproLP = { versao: '1.3.0' };

  var raiz = document.getElementById('jp-conversa');
  if (!raiz) return;

  var TESTE = /[?&]teste=1/.test(location.search);
  var QS = new URLSearchParams(location.search);
  var INICIO = window.__jpInicio || Date.now();
  var LEAD_ID = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* ---------- utilidades ---------- */
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function fmt(s, vars) {
    return String(s || '').replace(/\{(\w+)\}/g, function (_, k) { return vars && vars[k] != null ? vars[k] : ''; });
  }
  var BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0, minimumFractionDigits: 0 });
  function dinheiro(v) { return BRL.format(Math.round(v)); }

  function idClique(k) {
    var v = QS.get(k) || '';
    try { if (v) sessionStorage.setItem('lp_' + k, v); else v = sessionStorage.getItem('lp_' + k) || ''; } catch (e) {}
    return v;
  }
  var IDS = { gclid: idClique('gclid'), gbraid: idClique('gbraid'), wbraid: idClique('wbraid') };
  var UTM = {};
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (k) { UTM[k] = idClique(k); });

  /* Telefone BR: celular (11 dígitos, 3º = 9) ou fixo (10 dígitos, 3º entre 2 e 5) */
  function digitos(v) { var d = v.replace(/\D/g, ''); if (d.length > 11 && d.indexOf('55') === 0) d = d.slice(2); return d.slice(0, 11); }
  function mascara(d) {
    var f = d;
    if (d.length > 2) f = '(' + d.slice(0, 2) + ') ' + d.slice(2);
    if (d.length > 6) f = d.length === 11 ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7) : '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
    return f;
  }
  function valido(d) {
    var ddd = parseInt(d.slice(0, 2), 10);
    return ddd >= 11 && ddd <= 99 && ((d.length === 11 && d.charAt(2) === '9') || (d.length === 10 && /[2-5]/.test(d.charAt(2))));
  }

  /* ---------- modo teste ---------- */
  var painel = null;
  function log(t) {
    if (!TESTE) return;
    if (!painel) { painel = el('div', 'jp-teste'); painel.setAttribute('role', 'status'); raiz.appendChild(painel); }
    painel.appendChild(el('p', null, 'Teste · ' + t));
  }

  /* ---------- webhook ---------- */
  function enviar(url, dados, rotulo, cb) {
    cb = cb || function () {};
    if (!url) { log(rotulo + ': sem URL configurada'); cb('sem URL'); return; }
    var p = new URLSearchParams();
    Object.keys(dados).forEach(function (k) { p.set(k, dados[k] == null ? '' : String(dados[k])); });
    var corpo = p.toString();
    function reserva(motivo) {
      var ok = false;
      try { ok = !!(navigator.sendBeacon && navigator.sendBeacon(url, new Blob([corpo], { type: 'application/x-www-form-urlencoded' }))); } catch (e) {}
      var st = 'fetch falhou (' + motivo + ')' + (ok ? ', reenviado por beacon' : ', beacon também falhou');
      log(rotulo + ': ' + st); cb(st);
    }
    try {
      fetch(url, { method: 'POST', body: corpo, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, mode: 'no-cors', keepalive: true })
        .then(function () { log(rotulo + ': Webhook ok'); cb('ok'); })
        .catch(function (err) { reserva(err && err.message ? err.message : String(err)); });
    } catch (e) { reserva(e && e.message ? e.message : String(e)); }
  }
  function base() {
    return {
      lead_id: LEAD_ID, lp: CFG ? CFG.lp : '', pagina: location.pathname,
      gclid: IDS.gclid, gbraid: IDS.gbraid, wbraid: IDS.wbraid,
      utm_source: UTM.utm_source, utm_medium: UTM.utm_medium, utm_campaign: UTM.utm_campaign, utm_term: UTM.utm_term, utm_content: UTM.utm_content,
      data_hora: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
      teste: TESTE ? '1' : '0'
    };
  }
  function evento(nome, extra, cb) {
    window.dataLayer = window.dataLayer || [];
    var o = { event: nome, lead_phone: '+55' + E.tel };
    if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
    if (cb) { o.eventCallback = cb; o.eventTimeout = 1500; }
    window.dataLayer.push(o);
    log('dataLayer: ' + nome);
  }

  /* ---------- estado ---------- */
  var CFG = null, falhouConfig = false;
  var E = { tel: '', seg: null, cidade: null, uf: null, funcs: null, resp: {}, insal: null, grau: null };
  var disparados = {};

  function func(id) { for (var i = 0; i < CFG.funcoes.length; i++) if (CFG.funcoes[i].id === id) return CFG.funcoes[i]; return null; }
  function opcao(p, v) { for (var i = 0; i < p.opcoes.length; i++) if (p.opcoes[i].v === v) return p.opcoes[i]; return null; }
  function perguntasAtivas(f) {
    var r = E.resp[f.id] || {};
    return f.perguntas.filter(function (p) {
      if (!p.pular_se) return true;
      return !Object.keys(p.pular_se).some(function (k) { return r[k] === p.pular_se[k]; });
    });
  }
  function destino() {
    if (!E.cidade) return null;
    if (E.cidade !== '__outra') return 'area';
    if (E.uf == null) return null;
    return E.uf ? 'mesma_uf' : 'fora_uf';
  }
  function precisaInsal() {
    return (E.funcs || []).some(function (id) { var f = func(id); return f && f.insalubre; });
  }

  /* Sequência de passos, recalculada a cada resposta. O ativo é o primeiro sem resposta. */
  function passos() {
    var T = CFG.textos, l = [];
    l.push({ id: 'seg', q: T.pergunta_segmento, feito: E.seg != null, resp: E.seg });
    l.push({ id: 'cidade', q: T.pergunta_cidade, feito: E.cidade != null, resp: E.cidade === '__outra' ? T.outra_cidade : E.cidade });
    if (E.cidade === '__outra') l.push({ id: 'uf', q: T.pergunta_uf, feito: E.uf != null, resp: E.uf ? 'Sim' : 'Não' });
    var d = destino();
    if (d && !CFG.destinos[d].mostra_preco) { l.push({ id: 'fim', feito: false }); return l; }
    l.push({ id: 'funcs', q: T.pergunta_funcoes, feito: E.funcs != null, resp: (E.funcs || []).map(function (id) { return func(id).nome; }).join(', ') });
    (E.funcs || []).forEach(function (id) {
      var f = func(id), r = E.resp[id] || {};
      l.push({ id: 'qtd', f: f, q: fmt(T.pergunta_qtd, { funcao: f.nome }), feito: r.qtd != null, resp: String(r.qtd) });
      perguntasAtivas(f).forEach(function (p) {
        var o = r[p.id] != null ? opcao(p, r[p.id]) : null;
        l.push({ id: 'p', f: f, p: p, q: p.texto, feito: !!o, resp: o ? o.r : '' });
      });
    });
    if (precisaInsal()) {
      var I = CFG.insalubridade;
      l.push({ id: 'insal', q: I.pergunta, feito: E.insal != null, resp: E.insal ? 'Sim' : 'Não' });
      if (E.insal) {
        var g = grauAtual();
        l.push({ id: 'grau', q: I.pergunta_grau, feito: !!g, resp: g ? g.r : '' });
      }
    }
    l.push({ id: 'fim', feito: false });
    return l;
  }
  function grauAtual() {
    if (!E.insal || !E.grau) return null;
    var gs = CFG.insalubridade.graus;
    for (var i = 0; i < gs.length; i++) if (gs[i].id === E.grau) return gs[i];
    return null;
  }

  /* ---------- cálculo ---------- */
  function linhas() {
    return (E.funcs || []).map(function (id) {
      var f = func(id), r = E.resp[id] || {}, ps = perguntasAtivas(f);
      var chave = ps.map(function (p) { return r[p.id]; }).join('|');
      var item = f.precos[chave];
      var g = f.insalubre ? grauAtual() : null;
      var unit = null;
      if (item) unit = g ? (item[g.chave] != null ? item[g.chave] : item.base * (1 + g.pct)) : item.base;
      var semana = null, h = null, n = null, resumo = [];
      ps.forEach(function (p) {
        var o = opcao(p, r[p.id]);
        if (!o) return;
        if (o.semana) semana = o.semana;
        if (o.h) h = o.h;
        if (o.dias_n) n = o.dias_n;
        resumo.push(o.s);
      });
      return { f: f, qtd: r.qtd, unit: unit, total: unit != null ? unit * r.qtd : null, semana: semana, h: h, n: n, resumo: resumo.join(', '), chave: chave };
    });
  }
  function visitaTecnica() {
    var vt = CFG.visita_tecnica || [];
    for (var i = 0; i < vt.length; i++) {
      var regra = vt[i], r = E.resp[regra.funcao];
      if (!r || (E.funcs || []).indexOf(regra.funcao) < 0 || r.qtd < regra.qtd_min) continue;
      var ok = Object.keys(regra.respostas || {}).every(function (k) { return r[k] === regra.respostas[k]; });
      if (ok) return regra.texto;
    }
    return null;
  }

  /* foco automático só para quem navega pelo teclado (no toque, o anel parecia opção marcada) */
  var teclado = false;
  document.addEventListener('keydown', function (e) { if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') teclado = true; }, true);
  document.addEventListener('pointerdown', function () { teclado = false; }, true);

  /* ---------- desenho ---------- */
  var resto = raiz.querySelector('.jp-resto');
  var formTel = raiz.querySelector('form.jp-tel');
  var inpTel = formTel.querySelector('.jp-wpp');
  var msgTel = formTel.querySelector('.jp-msg');
  var respTel = null;

  function balaoBot(texto) {
    var b = el('div', 'jp-bot');
    var av = el('span', 'jp-av'); av.setAttribute('aria-hidden', 'true');
    b.appendChild(av); b.appendChild(el('p', 'jp-balao', texto));
    return b;
  }
  function balaoEu(texto, aoAlterar) {
    var b = el('div', 'jp-eu');
    b.appendChild(el('p', 'jp-balao', texto));
    if (aoAlterar) {
      var a = el('button', 'jp-alterar', CFG ? CFG.textos.alterar : 'alterar');
      a.type = 'button';
      a.setAttribute('aria-label', 'Alterar resposta: ' + texto);
      a.addEventListener('click', aoAlterar);
      b.appendChild(a);
    }
    return b;
  }
  function chip(rotulo, sel, onClick, desc) {
    var c = el('button', 'jp-chip' + (desc ? ' jp-chip-desc' : ''));
    c.type = 'button';
    if (desc) { c.appendChild(el('strong', null, rotulo)); c.appendChild(el('span', null, desc)); }
    else c.textContent = rotulo;
    c.setAttribute('aria-pressed', sel ? 'true' : 'false');
    c.addEventListener('click', onClick);
    return c;
  }
  function grupoChips(itens, atual, aoEscolher, comDesc) {
    var g = el('div', 'jp-chips' + (comDesc ? ' jp-chips-col' : ''));
    var escolhido = false;
    itens.forEach(function (it) {
      var c = chip(it.r, atual === it.v, function () {
        if (escolhido) return; escolhido = true;
        /* marca a opção e espera um instante: o toque fica visível antes da conversa andar */
        g.querySelectorAll('.jp-chip').forEach(function (x) { x.setAttribute('aria-pressed', x === c ? 'true' : 'false'); });
        setTimeout(function () { aoEscolher(it.v); }, REDUZ ? 0 : 180);
      }, comDesc ? it.d : null);
      g.appendChild(c);
    });
    return g;
  }

  /* ---------- desenho incremental ----------
     A conversa não é redesenhada inteira a cada resposta (isso piscava).
     Compara o que está na tela com o que deveria estar e só mexe na diferença:
     a pergunta respondida vira histórico no lugar, e a próxima entra depois de um "digitando". */
  var REDUZ = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var vistos = [];   /* [{key, tipo, sk, node}] na ordem da tela */
  var geracao = 0;

  function limparDepois() { vistos = []; while (resto.firstChild) resto.removeChild(resto.firstChild); }
  function chaveDe(p) { return p.id + (p.f ? ':' + p.f.id : '') + (p.p ? ':' + p.p.id : ''); }

  function noHistorico(it) {
    var n = el('div', 'jp-item');
    n.appendChild(balaoBot(it.p.q));
    n.appendChild(balaoEu(it.p.resp, alterar(it.p)));
    return n;
  }
  function noAtivo(it) {
    var n = el('div', 'jp-item jp-ativo');
    if (it.p.id !== 'fim') n.appendChild(balaoBot(it.p.q));
    var ctl = el('div', 'jp-ctl');
    ctl.appendChild(controles(it.p));
    n.appendChild(ctl);
    return n;
  }
  function digitando() {
    var b = el('div', 'jp-bot jp-digitando');
    var av = el('span', 'jp-av'); av.setAttribute('aria-hidden', 'true');
    var bal = el('p', 'jp-balao');
    bal.setAttribute('aria-label', 'Digitando');
    bal.appendChild(el('i')); bal.appendChild(el('i')); bal.appendChild(el('i'));
    b.appendChild(av); b.appendChild(bal);
    return b;
  }
  function rolarAte(no, focar) {
    requestAnimationFrame(function () {
      var r = no.getBoundingClientRect(), vh = window.innerHeight || 600;
      if (r.bottom > vh - 80 || r.top < 0) no.scrollIntoView({ behavior: REDUZ ? 'auto' : 'smooth', block: r.height > vh * 0.8 ? 'start' : 'center' });
      if (focar && teclado) { var a = no.querySelector('.jp-ctl button, .jp-ctl input'); if (a) try { a.focus({ preventScroll: true }); } catch (e) {} }
    });
  }

  /* Botão travado no fim da conversa (opcional, #jp-trava no bloco 1): mostra onde a conversa termina
     e some quando o botão de verdade aparece. */
  var trava = document.getElementById('jp-trava');
  function travar(mostrar) { if (trava) trava.hidden = !mostrar; }

  function desenhar(focar, digitar) {
    var gen = ++geracao;
    travar(true);
    resto.querySelectorAll('.jp-digitando').forEach(function (d) { d.remove(); });
    if (!E.tel) { limparDepois(); return; }
    var T = CFG ? CFG.textos : null;

    if (!CFG && !falhouConfig) { limparDepois(); resto.appendChild(balaoBot('Carregando as opções...')); return; }
    if (falhouConfig || !CFG) {
      limparDepois(); travar(false);
      resto.appendChild(balaoBot(T ? T.erro_carregar : 'Não conseguimos carregar o simulador agora. Toque abaixo e a consultora te passa o valor pelo WhatsApp.'));
      resto.appendChild(botaoFinal({ whatsapp: raiz.dataset.wppReserva, botao: 'Falar com a consultora no WhatsApp', conta_mql: false, nome: '' }, null, 'reserva'));
      return;
    }
    if (vistos.length === 0 && resto.firstChild) limparDepois(); /* sai do "Carregando" */

    /* o que deveria estar na tela */
    var alvo = [{ key: 'intro', tipo: 'bot' }];
    var ps = passos();
    for (var i = 0; i < ps.length; i++) {
      var sk = chaveDe(ps[i]);
      if (ps[i].feito) { alvo.push({ key: 'h:' + sk + '=' + ps[i].resp, tipo: 'hist', sk: sk, p: ps[i] }); continue; }
      alvo.push({ key: 'a:' + sk, tipo: 'ativo', sk: sk, p: ps[i] });
      break;
    }

    /* mantém tudo que já está igual */
    var k = 0;
    while (k < vistos.length && k < alvo.length && vistos[k].key === alvo[k].key) k++;
    /* a pergunta que acabou de ser respondida vira histórico no mesmo lugar, sem piscar */
    if (k < vistos.length && k < alvo.length && vistos[k].tipo === 'ativo' && alvo[k].tipo === 'hist' && vistos[k].sk === alvo[k].sk) {
      var n = vistos[k].node, ctl = n.querySelector('.jp-ctl');
      if (ctl) ctl.remove();
      n.classList.remove('jp-ativo');
      var eu = balaoEu(alvo[k].p.resp, alterar(alvo[k].p));
      eu.classList.add('jp-eu-novo');
      n.appendChild(eu);
      vistos[k] = { key: alvo[k].key, tipo: 'hist', sk: alvo[k].sk, node: n };
      k++;
    }
    for (var j = vistos.length - 1; j >= k; j--) vistos[j].node.remove();
    vistos.length = k;
    if (vistos.some(function (v) { return v.key === 'a:fim'; })) travar(false);

    var novos = alvo.slice(k);
    (function proximo(idx) {
      if (gen !== geracao || idx >= novos.length) return;
      var it = novos[idx];
      if (it.tipo === 'hist') {
        var h = noHistorico(it);
        resto.appendChild(h); vistos.push({ key: it.key, tipo: 'hist', sk: it.sk, node: h });
        return proximo(idx + 1);
      }
      function mostrar() {
        if (gen !== geracao) return;
        resto.querySelectorAll('.jp-digitando').forEach(function (d) { d.remove(); });
        var no = it.tipo === 'bot' ? balaoBot(T.depois_whatsapp) : noAtivo(it);
        if (!REDUZ) no.classList.add('jp-surge');
        resto.appendChild(no); vistos.push({ key: it.key, tipo: it.tipo, sk: it.sk, node: no });
        if (it.tipo === 'ativo' && it.p.id === 'fim') travar(false);
        if (it.tipo === 'ativo') rolarAte(no, focar);
        proximo(idx + 1);
      }
      if (digitar && !REDUZ) {
        var d = digitando(); resto.appendChild(d);
        rolarAte(d, false);
        setTimeout(mostrar, it.tipo === 'bot' ? 450 : 550);
      } else mostrar();
    })(0);
  }

  function alterar(p) {
    return function () {
      if (p.id === 'seg') E.seg = null;
      else if (p.id === 'cidade') { E.cidade = null; E.uf = null; }
      else if (p.id === 'uf') E.uf = null;
      else if (p.id === 'funcs') { E.funcsAntes = E.funcs; E.funcs = null; }
      else if (p.id === 'qtd') { E.resp[p.f.id].qtdAntes = E.resp[p.f.id].qtd; delete E.resp[p.f.id].qtd; }
      else if (p.id === 'p') delete E.resp[p.f.id][p.p.id];
      else if (p.id === 'insal') { E.insal = null; E.grau = null; }
      else if (p.id === 'grau') E.grau = null;
      desenhar(true, false);
    };
  }
  function responder(fn) { return function (v) { fn(v); desenhar(true, true); }; }

  function controles(p) {
    var T = CFG.textos;
    if (p.id === 'seg') return grupoChips(CFG.segmentos.map(function (s) { return { v: s, r: s }; }), E.seg, responder(function (v) { E.seg = v; }));
    if (p.id === 'cidade') {
      var cs = CFG.area.cidades.map(function (c) { return { v: c, r: c }; });
      cs.push({ v: '__outra', r: T.outra_cidade });
      return grupoChips(cs, E.cidade, responder(function (v) { E.cidade = v; if (v !== '__outra') E.uf = null; }));
    }
    if (p.id === 'uf') return grupoChips([{ v: true, r: 'Sim' }, { v: false, r: 'Não' }], E.uf, responder(function (v) { E.uf = v; }));
    if (p.id === 'funcs') return multiFuncoes();
    if (p.id === 'qtd') return quantidade(p.f);
    if (p.id === 'p') {
      var r = E.resp[p.f.id] || (E.resp[p.f.id] = {});
      return grupoChips(p.p.opcoes, r[p.p.id], responder(function (v) { r[p.p.id] = v; }));
    }
    if (p.id === 'insal') return grupoChips([{ v: true, r: 'Sim' }, { v: false, r: 'Não' }], E.insal, responder(function (v) { E.insal = v; if (!v) E.grau = null; }));
    if (p.id === 'grau') return grupoChips(CFG.insalubridade.graus.map(function (g) { return { v: g.id, r: g.r, d: g.d }; }), E.grau, responder(function (v) { E.grau = v; }), true);
    if (p.id === 'fim') return fim();
    return el('div');
  }

  function multiFuncoes() {
    var T = CFG.textos, wrap = el('div', 'jp-multi');
    var sel = (E.funcs || E.funcsAntes || []).slice();
    var g = el('div', 'jp-chips');
    var msg = el('p', 'jp-msg');
    CFG.funcoes.forEach(function (f) {
      var c = chip(f.nome, sel.indexOf(f.id) >= 0, function () {
        var i = sel.indexOf(f.id);
        if (i >= 0) sel.splice(i, 1); else sel.push(f.id);
        c.setAttribute('aria-pressed', i >= 0 ? 'false' : 'true');
        msg.textContent = '';
      });
      g.appendChild(c);
    });
    var b = el('button', 'jp-btn jp-btn-sec', T.continuar + ' →');
    b.type = 'button';
    b.addEventListener('click', function () {
      if (!sel.length) { msg.textContent = T.erro_funcoes; return; }
      /* mantém a ordem da configuração */
      E.funcs = CFG.funcoes.map(function (f) { return f.id; }).filter(function (id) { return sel.indexOf(id) >= 0; });
      E.funcs.forEach(function (id) { if (!E.resp[id]) E.resp[id] = {}; });
      desenhar(true, true);
    });
    wrap.appendChild(g); wrap.appendChild(b); wrap.appendChild(msg);
    return wrap;
  }

  function quantidade(f) {
    var T = CFG.textos, r = E.resp[f.id] || (E.resp[f.id] = {});
    var n = r.qtd || r.qtdAntes || 1;
    var wrap = el('div', 'jp-qtd');
    var menos = el('button', 'jp-passo-btn', '−'); menos.type = 'button'; menos.setAttribute('aria-label', 'Menos uma pessoa');
    var mais = el('button', 'jp-passo-btn', '+'); mais.type = 'button'; mais.setAttribute('aria-label', 'Mais uma pessoa');
    var val = el('output', 'jp-qtd-n', String(n)); val.setAttribute('aria-live', 'polite');
    menos.addEventListener('click', function () { if (n > 1) { n--; val.textContent = String(n); } });
    mais.addEventListener('click', function () { if (n < 50) { n++; val.textContent = String(n); } });
    var linha = el('div', 'jp-qtd-linha');
    linha.appendChild(menos); linha.appendChild(val); linha.appendChild(mais);
    var b = el('button', 'jp-btn jp-btn-sec', T.continuar + ' →'); b.type = 'button';
    b.addEventListener('click', function () { r.qtd = n; desenhar(true, true); });
    wrap.appendChild(linha); wrap.appendChild(b);
    return wrap;
  }

  var DIAS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
  var DIAS_NOME = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
  function escala(l) {
    var wrap = el('div', 'jp-semana');
    var T = CFG.textos;
    var desc = [];
    for (var i = 0; i < 7; i++) {
      var c = el('span', 'jp-dia');
      c.appendChild(el('b', null, DIAS[i]));
      var on = false, hTxt = '';
      if (l.semana) { on = l.semana.charAt(i) === '1'; hTxt = Array.isArray(l.h) ? l.h[i] : (on ? (l.h || '') : ''); }
      else if (l.n) { on = i < l.n; hTxt = on ? (l.h || '') : ''; if (on) c.className += ' jp-dia-livre'; }
      if (on) { c.className += ' jp-dia-on'; desc.push(DIAS_NOME[i] + (hTxt ? ' ' + hTxt : '')); }
      c.appendChild(el('i', null, hTxt || ' '));
      c.setAttribute('aria-hidden', 'true');
      wrap.appendChild(c);
    }
    var sr = el('span', 'jp-sr', l.n ? (l.n + ' dias por semana, ' + T.dias_a_combinar + (l.h ? ', ' + l.h + ' por dia' : '')) : ('Escala: ' + desc.join(', ')));
    wrap.appendChild(sr);
    return wrap;
  }

  function fim() {
    var T = CFG.textos, dk = destino(), D = CFG.destinos[dk];
    var wrap = el('div', 'jp-fim');
    if (!D.mostra_preco) {
      wrap.appendChild(balaoBot(D.texto));
      wrap.appendChild(botaoFinal(D, null, dk));
      return wrap;
    }
    var ls = linhas();
    var total = 0, completo = true;
    ls.forEach(function (l) { if (l.total == null) completo = false; else total += l.total; });

    var card = el('div', 'jp-estimativa');
    card.appendChild(el('p', 'jp-est-tit', T.titulo_estimativa));
    ls.forEach(function (l) {
      var li = el('div', 'jp-est-linha');
      li.appendChild(el('p', 'jp-est-func', l.qtd + ' × ' + (l.qtd > 1 ? l.f.plural : l.f.nome.toLowerCase())));
      li.appendChild(el('p', 'jp-est-res', l.resumo + (l.n ? ' · ' + T.dias_a_combinar : '')));
      li.appendChild(escala(l));
      card.appendChild(li);
    });
    if (completo) {
      var pr = el('p', 'jp-est-preco');
      pr.appendChild(el('span', 'jp-est-pre', T.prefixo_preco + ' '));
      pr.appendChild(el('strong', null, dinheiro(total)));
      pr.appendChild(el('span', 'jp-est-suf', T.sufixo_preco));
      card.appendChild(pr);
    } else {
      log('combinação sem preço na tabela: ' + ls.filter(function (l) { return l.total == null; }).map(function (l) { return l.f.id + ' ' + l.chave; }).join('; '));
    }
    var vt = visitaTecnica();
    if (vt) card.appendChild(el('p', 'jp-est-vt', vt));
    if (T.aviso_estimativa) card.appendChild(el('p', 'jp-est-aviso', T.aviso_estimativa));
    wrap.appendChild(card);
    wrap.appendChild(botaoFinal(D, completo ? total : null, dk));
    if (completo) avisarOrcamento(D, dk, total);
    return wrap;
  }

  function mensagem(D, total) {
    var T = CFG ? CFG.textos : null, ls = [];
    if (!CFG) return 'Olá! Vim pelo site e quero um orçamento de limpeza.';
    ls.push(D.mostra_preco ? fmt(T.mensagem_inicio, { nome: D.nome }) : T.mensagem_inicio_sem_preco);
    if (E.seg) ls.push('Segmento: ' + E.seg);
    if (E.cidade) ls.push('Cidade: ' + (E.cidade === '__outra' ? (E.uf ? 'outra cidade de ' + CFG.area.uf : 'fora de ' + CFG.area.uf) : E.cidade));
    if (D.mostra_preco) {
      linhas().forEach(function (l) { ls.push(l.qtd + ' ' + (l.qtd > 1 ? l.f.plural : l.f.nome.toLowerCase()) + ': ' + l.resumo); });
      var g = grauAtual();
      if (precisaInsal()) ls.push('Insalubridade: ' + (g ? g.r.toLowerCase() : 'não'));
      if (total != null) ls.push('Estimativa: ' + T.prefixo_preco + ' ' + dinheiro(total) + T.sufixo_preco);
    }
    return ls.join('\n');
  }

  /* Abre o WhatsApp na janela principal. Dentro de iframe (pré-visualização do RD, por exemplo),
     trocar só o iframe dá "recusou a se conectar", porque o WhatsApp não abre dentro de outra página. */
  function navegar(url) {
    try { if (window.top && window.top !== window.self) { window.top.location.href = url; return; } } catch (e) {
      var w = window.open(url, '_blank', 'noopener'); if (w) return;
    }
    window.location.href = url;
  }

  function dadosLead(D, dk, total, etapa, wpp, texto) {
    var dados = base();
    dados.etapa = etapa;
    dados.telefone = '+55' + E.tel;
    dados.destino = dk; dados.destino_nome = D.nome || ''; dados.destino_whatsapp = wpp;
    dados.segmento = E.seg || ''; dados.cidade = E.cidade === '__outra' ? (E.uf ? 'outra cidade ' + (CFG ? CFG.area.uf : '') : 'fora da UF') : (E.cidade || '');
    dados.funcoes = CFG && D.mostra_preco ? linhas().map(function (l) { return l.qtd + ' ' + l.f.nome + ' (' + l.resumo + ')'; }).join('; ') : '';
    var g = CFG ? grauAtual() : null;
    dados.insalubridade = E.insal == null ? '' : (g ? g.id : 'nao');
    dados.estimativa = total != null ? Math.round(total) : '';
    dados.mensagem = texto;
    return dados;
  }

  /* Orçamento visto: avisa o n8n quando o valor aparece na tela, antes do clique no WhatsApp.
     Não é conversão. Só reenvia se a escala mudar (por exemplo, depois de um "alterar"). */
  var ultimoOrcamento = null;
  function avisarOrcamento(D, dk, total) {
    if (!CFG || total == null) return;
    var assinatura = JSON.stringify([E.seg, E.cidade, E.funcs, (E.funcs || []).map(function (id) { var r = E.resp[id] || {}; return Object.keys(r).filter(function (k) { return !/Antes$/.test(k); }).sort().map(function (k) { return k + '=' + r[k]; }); }), E.insal, E.grau]);
    if (assinatura === ultimoOrcamento) return;
    ultimoOrcamento = assinatura;
    var wpp = D.whatsapp || CFG.destinos.area.whatsapp;
    var url = CFG.webhook_mql || CFG.webhook_parcial || raiz.dataset.webhookReserva || '';
    enviar(url, dadosLead(D, dk, total, 'orcamento', wpp, mensagem(D, total)), 'webhook orcamento');
  }

  function botaoFinal(D, total, dk) {
    var wrap = el('div', 'jp-final');
    var b = el('button', 'jp-btn jp-btn-wpp');
    b.type = 'button';
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.8-1.2s.2-1.1.1-1.2l-.5-.2Z"/></svg>';
    b.appendChild(document.createTextNode(D.botao));
    var msg = el('p', 'jp-msg'); msg.setAttribute('role', 'status');
    var enviando = false;
    b.addEventListener('click', function () {
      if (enviando) return; enviando = true;
      var wpp = D.whatsapp || (CFG ? CFG.destinos.area.whatsapp : '') || raiz.dataset.wppReserva;
      var texto = mensagem(D, total);
      var url = 'https://api.whatsapp.com/send?phone=' + wpp + '&text=' + encodeURIComponent(texto);
      var foi = false;
      function abrir() {
        if (foi) return; foi = true; enviando = false;
        if (TESTE) { msg.textContent = 'Teste: o WhatsApp não abre. Abriria ' + url; log('mensagem:\n' + texto); return; }
        navegar(url);
      }
      msg.textContent = 'Abrindo o WhatsApp...';
      var mql = !!D.conta_mql;
      var dados = dadosLead(D, dk, total, mql ? 'mql' : (dk === 'reserva' ? 'reserva' : 'contato_sem_preco'), wpp, texto);
      var falta = 2; function pronto() { if (--falta <= 0) abrir(); }
      var url_wh = (CFG && (CFG.webhook_mql || CFG.webhook_parcial)) || raiz.dataset.webhookReserva || '';
      enviar(url_wh, dados, 'webhook ' + dados.etapa, function () { pronto(); });
      if (mql) evento(CFG.evento_mql, { lead_value: total != null ? Math.round(total) : 0, lead_id: LEAD_ID }, pronto);
      else { evento('lead_contato', { lead_id: LEAD_ID }); pronto(); }
      setTimeout(abrir, 1600);
    });
    wrap.appendChild(b);
    if (D.nota) wrap.appendChild(el('p', 'jp-nota', D.nota));
    wrap.appendChild(msg);
    return wrap;
  }

  /* ---------- primeira pergunta: WhatsApp ---------- */
  var humano = false;
  var isca = el('input');
  isca.type = 'text'; isca.name = 'empresa_site'; isca.tabIndex = -1; isca.autocomplete = 'off'; isca.setAttribute('aria-hidden', 'true');
  isca.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0';
  formTel.appendChild(isca);

  function marcaHumano(e) { if (e.isTrusted) humano = true; }
  inpTel.addEventListener('keydown', marcaHumano);
  inpTel.addEventListener('paste', marcaHumano);
  var auto = null;
  inpTel.addEventListener('input', function (e) {
    marcaHumano(e);
    inpTel.value = mascara(digitos(inpTel.value));
    msgTel.textContent = '';
    clearTimeout(auto);
    /* número completo e válido: segue sozinho, sem precisar tocar em Continuar */
    if (valido(digitos(inpTel.value))) auto = setTimeout(function () { confirmarTel(false); }, 700);
  });
  if (inpTel.value) inpTel.value = mascara(digitos(inpTel.value)); /* digitado antes do JS carregar */

  function barrado(motivo) { log('envio barrado (' + motivo + ')'); }

  function confirmarTel(clicou) {
    clearTimeout(auto);
    var d = digitos(inpTel.value);
    if (!valido(d)) {
      if (clicou) { msgTel.textContent = d.length ? 'Confira o número. Está faltando o DDD ou algum dígito.' : 'Digite o WhatsApp com DDD.'; inpTel.focus(); }
      return;
    }
    if (isca.value) return barrado('campo isca');
    if (navigator.webdriver) return barrado('navegador automatizado');
    if (Date.now() - INICIO < 3000) return barrado('rápido demais');
    if (!humano && inpTel.value.length && !window.__jpDigitou) return barrado('sem digitação');

    E.tel = d;
    if (!disparados[d]) {
      disparados[d] = true;
      var dados = base(); dados.etapa = 'whatsapp'; dados.telefone = '+55' + d;
      var url = (CFG && CFG.webhook_parcial) || raiz.dataset.webhookReserva || '';
      if (CFG || falhouConfig) { enviar(url, dados, 'webhook whatsapp'); evento((CFG && CFG.evento_parcial) || 'lead_whatsapp'); }
      else pendenteParcial = true;
    }
    mostrarTelRespondido();
    desenhar(true, true);
  }
  var pendenteParcial = false;

  function mostrarTelRespondido() {
    formTel.hidden = true;
    if (respTel) respTel.remove();
    respTel = balaoEu(mascara(E.tel), function () {
      respTel.remove(); respTel = null; formTel.hidden = false; E.tel = ''; desenhar(false, false);
      inpTel.focus();
    });
    formTel.parentNode.insertBefore(respTel, formTel.nextSibling);
  }

  formTel.addEventListener('submit', function (e) { e.preventDefault(); confirmarTel(true); });

  /* ---------- links e barra fixa ---------- */
  function irParaConversa(e) {
    if (e) e.preventDefault();
    var alvo = resto.querySelector('.jp-ativo') || (formTel.hidden ? resto : formTel);
    alvo.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(function () {
      var c = formTel.hidden ? alvo.querySelector('button, input') : inpTel;
      if (c) try { c.focus({ preventScroll: true }); } catch (x) {}
    }, 450);
  }
  document.querySelectorAll('[data-ir-form]').forEach(function (a) { a.addEventListener('click', irParaConversa); });
  var barra = document.getElementById('lp-barra');
  if (barra && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (es) { es.forEach(function (x) { barra.classList.toggle('on', !x.isIntersecting); }); }).observe(raiz);
  }

  /* ---------- configuração ---------- */
  function carregou(cfg) {
    CFG = cfg;
    if (!E.tel) return;
    if (pendenteParcial) {
      pendenteParcial = false;
      var dados = base(); dados.etapa = 'whatsapp'; dados.telefone = '+55' + E.tel;
      enviar(CFG ? CFG.webhook_parcial : (raiz.dataset.webhookReserva || ''), dados, 'webhook whatsapp');
      evento((CFG && CFG.evento_parcial) || 'lead_whatsapp');
    }
    desenhar(false, true);
  }
  var urlCfg = raiz.dataset.config;
  if (!urlCfg) { falhouConfig = true; log('data-config vazio'); }
  else {
    var ctl = 'AbortController' in window ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, 5000);
    fetch(urlCfg, { cache: 'no-cache', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (cfg) { clearTimeout(t); log('configuração ' + (cfg.versao || '') + ' carregada'); carregou(cfg); })
      .catch(function (err) { clearTimeout(t); falhouConfig = true; log('configuração não carregou (' + (err && err.message) + ')'); carregou(null); });
  }
})();
