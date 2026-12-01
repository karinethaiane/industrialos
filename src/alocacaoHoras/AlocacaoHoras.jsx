import { useState, useMemo, useEffect, useRef } from 'react'
import * as XLSX from 'xlsx'
import './alocacaoHoras.css'
import {
  GERENCIA_ALVO, TAGS_MANUAIS, ST_LABEL, ST_CURTO, ST_COR, TD,
  fmtH, fmtDif, ymLabel, nomePlanilhaAlocacao, ymToPcp, dmy, dmyFull, colLetra, notaKey, sinal,
  interpretarPcp, interpretarRelatorio, interpretarMetasProjetos, calcular, ordenar, mesesDisponiveis, semanasDoMes,
  capturar, stSnap, cobertura, distSnap, metaPct, analisarEvolucao, montarResumo, semanaCorrenteInfo,
} from './calculo'
import { lerTodasAbas, lerPrimeiraAba, dataDoArquivo } from './leitorXlsx'
import * as arm from './armazenamento'

// true  = só quem é admin da plataforma pode salvar notas e registrar posições
// false = qualquer usuário logado pode
const SOMENTE_ADMIN_EDITA = true
const IS_LOCALHOST = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
const FORMATTER_URL = import.meta.env.VITE_ALOCACAO_FORMATTER_URL || (IS_LOCALHOST ? 'http://localhost:8001/formatar-relatorio' : '/api/formatar-relatorio')

// Guarda as planilhas importadas enquanto a página não for recarregada
// (assim, ao trocar de tela e voltar, não precisa importar de novo)
const MEMORIA = { pcp: null, rel: null, fonte: { pcp: '', rel: '' }, dataRel: null, metasProjetos: null }

const hojeISO = () => new Date().toISOString().slice(0, 10)
const Svg = ({ children, size = 13, sw = 2 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round">{children}</svg>
)

// ─────────────────────────────────────────────────────────────────────────────
//  Pedaços pequenos de tela
// ─────────────────────────────────────────────────────────────────────────────
function Cartoes({ itens }) {
  return (
    <div className="stats">
      {itens.map(([cor, valor, rotulo, extra]) => (
        <div className="stat" key={rotulo}>
          <div className="v" style={{ color: cor }}>{valor}{extra ? <small>{extra}</small> : null}</div>
          <div className="l">{rotulo}</div>
          <div className="bar" style={{ background: cor }} />
        </div>
      ))}
    </div>
  )
}

function Importador({ res, onFile }) {
  return (
    <>
      <label className="drop">
        <b>1. Planilha PCP (.xlsx)</b>
        <span>Arquivo com a aba de colaboradores/planejado e, opcionalmente, uma aba adicional de metas por projeto.</span>
        <input type="file" accept=".xlsx" onChange={e => { const f = e.target.files[0]; if (f) onFile('pcp', f); e.target.value = '' }} />
        {res.pcp && <div className={'res' + (res.pcp.ok === false ? ' err' : '')}>{res.pcp.msg}</div>}
      </label>
      <label className="drop">
        <b>2. Relatório de alocações do sistema (.xlsx)</b>
        <span>Usa a 1ª aba (Alocacoes). Pode conter vários meses e outras áreas.</span>
        <input type="file" accept=".xlsx" onChange={e => { const f = e.target.files[0]; if (f) onFile('rel', f); e.target.value = '' }} />
        {res.rel && <div className={'res' + (res.rel.ok === false ? ' err' : '')}>{res.rel.msg}</div>}
      </label>
    </>
  )
}

function GraficoLinha({ snaps, ym, modo }) {
  const W = 640, H = 250, L = 42, R = 18, T = 14, B = 34
  const [y, m] = ym.split('-').map(Number)
  const ini = Date.UTC(y, m - 1, 1), fim = Date.UTC(y, m, 0)
  const ts = snaps.map(s => Date.parse(s.data))
  const x0 = Math.min(ini, ...ts) - 2 * 864e5, x1 = Math.max(fim, ...ts) + 2 * 864e5
  const covs = snaps.map(s => cobertura(s) * 100)
  const ymax = Math.max(100, Math.ceil(Math.max(...covs) / 25) * 25)
  const X = t => L + (t - x0) / (x1 - x0) * (W - L - R)
  const Y = v => T + (1 - v / ymax) * (H - T - B)
  const grade = []; for (let v = 0; v <= ymax; v += 25) grade.push(v)
  const meta = []
  for (let d = ini; d <= fim; d += 864e5) meta.push(`${X(d).toFixed(1)},${Y(metaPct(new Date(d).toISOString().slice(0, 10), ym, modo) * 100).toFixed(1)}`)
  const pts = snaps.map((s, i) => `${X(ts[i]).toFixed(1)},${Y(covs[i]).toFixed(1)}`)
  const minLabelGap = Math.max(68, (W - L - R) / Math.max(1, Math.min(snaps.length, 4)))
  let lastShownX = -Infinity
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Evolução do status de alocação por data de extração do relatório">
        {grade.map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} style={{ stroke: v === 100 ? 'var(--border2)' : 'var(--border)' }} strokeDasharray={v === 100 ? '2 3' : undefined} />
            <text x={L - 7} y={Y(v) + 3} textAnchor="end">{v}%</text>
          </g>
        ))}
        <rect x={X(ini)} y={T} width={X(fim) - X(ini)} height={H - T - B} style={{ fill: 'var(--teal)' }} opacity=".05" />
        <text x={X(ini) + 4} y={T + 11} style={{ fill: 'var(--teal)' }}>{ymLabel(ym)}</text>
        <polyline points={meta.join(' ')} fill="none" style={{ stroke: 'var(--muted)' }} strokeWidth="1.4" strokeDasharray="5 4" />
        {snaps.length > 1 && <polyline points={pts.join(' ')} fill="none" style={{ stroke: 'var(--teal)' }} strokeWidth="2.4" strokeLinejoin="round" />}
        {snaps.map((s, i) => {
          const x = X(ts[i])
          const mostrarData = i === 0 || i === snaps.length - 1 || x - lastShownX >= minLabelGap
          if (mostrarData) lastShownX = x
          return (
            <g key={s.data}>
              <circle cx={x} cy={Y(covs[i])} r="4.5" style={{ fill: 'var(--surface)', stroke: 'var(--teal)' }} strokeWidth="2.2">
                <title>{dmyFull(s.data)} · {covs[i].toFixed(1)}% do planejado</title>
              </circle>
              <text x={x} y={Y(covs[i]) - 10} textAnchor="middle" style={{ fill: 'var(--text)', fontWeight: 500 }}>{Math.round(covs[i])}%</text>
              {mostrarData && <text x={x} y={H - 14} textAnchor="middle" style={{ fill: 'var(--muted)', fontSize: 10 }}>{dmy(s.data)}</text>}
            </g>
          )
        })}
      </svg>
      <div className="legend">
        <span><i style={{ background: 'var(--teal)' }} />Status de alocação</span>
        <span><i style={{ background: 'var(--muted)' }} />Meta de referência ({modo === 'd7' ? 'até o 7º dia' : 'linear'})</span>
      </div>
    </>
  )
}

function GraficoBarras({ snaps, ym }) {
  const W = 420, H = 250, L = 8, R = 8, T = 22, B = 34
  const n = snaps.length
  const slot = (W - L - R) / Math.max(1, n), bw = Math.min(46, slot * 0.62)
  const dists = snaps.map(s => distSnap(s, ym))
  const tot = Math.max(1, ...dists.map(d => d.sem + d.abaixo + d.ok + d.acima))
  const faixas = [['sem', 'var(--red)', 'Sem alocação'], ['abaixo', 'var(--amber)', 'Abaixo do planejado'], ['ok', 'var(--green)', 'Estável'], ['acima', 'var(--purple)', 'Acima do planejado']]
  const saltoRotulo = Math.max(1, Math.ceil(n / 4))
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Distribuição por situação">
      {snaps.map((s, i) => {
        const d = dists[i], cx = L + slot * i + slot / 2
        const mostrarData = i === 0 || i === snaps.length - 1 || i % saltoRotulo === 0
        let yb = H - B
        return (
          <g key={s.data}>
            {faixas.map(([k, cor, lb]) => {
              const h = d[k] / tot * (H - T - B)
              if (!h) return null
              const yTopo = yb - h; const yTxt = yb - h / 2 + 3.5
              yb -= h
              return (
                <g key={k}>
                  <rect x={cx - bw / 2} y={yTopo} width={bw} height={h} style={{ fill: cor }} rx="2" opacity=".9"><title>{dmyFull(s.data)} · {lb}: {d[k]}</title></rect>
                  {h > 13 && <text x={cx} y={yTxt} textAnchor="middle" style={{ fill: '#fff', fontWeight: 500 }}>{d[k]}</text>}
                </g>
              )
            })}
            {mostrarData && <text x={cx} y={H - 14} textAnchor="middle">{dmy(s.data)}</text>}
          </g>
        )
      })}
    </svg>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
//  TELA PRINCIPAL
// ─────────────────────────────────────────────────────────────────────────────
export default function AlocacaoHoras({ isAdmin = false }) {
  const podeEditar = SOMENTE_ADMIN_EDITA ? isAdmin : true

  // dados importados
  const [pcp, setPcp] = useState(MEMORIA.pcp)
  const [rel, setRel] = useState(MEMORIA.rel)
  const [fonte, setFonte] = useState(MEMORIA.fonte)
  const [dataRel, setDataRel] = useState(MEMORIA.dataRel)
  const [resImp, setResImp] = useState({ pcp: null, rel: null })
  const [modalImp, setModalImp] = useState(false)

  // posição atual
  const [ym, setYm] = useState(null)
  const [filtro, setFiltro] = useState('todos')
  const [busca, setBusca] = useState('')
  const [incNI, setIncNI] = useState(false)
  const [incFora, setIncFora] = useState(false)
  const [semanas, setSemanas] = useState(false)
  const [sort, setSort] = useState({ col: 'sev', dir: 1 })
  const [view, setView] = useState('pos')
  const [notas, setNotas] = useState({})
  const [modoLocal, setModoLocal] = useState(false)

  // detalhe + nota
  const [detId, setDetId] = useState(null)
  const [detTag, setDetTag] = useState('')
  const [detTexto, setDetTexto] = useState('')

  // evolução semanal
  const [evYm, setEvYm] = useState(null)
  const [evMeta, setEvMeta] = useState('linear')
  const [evFiltro, setEvFiltro] = useState('todos')
  const [evBusca, setEvBusca] = useState('')
  const [snaps, setSnaps] = useState([])
  const [dataSnap, setDataSnap] = useState('')

  const [toastMsg, setToastMsg] = useState('')
  const toastTimer = useRef(null)
  function toast(msg) {
    setToastMsg(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToastMsg(''), 2400)
  }

  // ── meses e dados calculados ──────────────────────────────────────────────
  const meses = useMemo(() => mesesDisponiveis(pcp, rel), [pcp, rel])
  const escolherMes = ms => { const h = hojeISO().slice(0, 7); return ms.includes(h) ? h : ms[ms.length - 1] }
  const ymAtivo = ym && meses.includes(ym) ? ym : (meses.length ? escolherMes(meses) : null)
  const evYmAtivo = evYm && meses.includes(evYm) ? evYm : ymAtivo

  const { linhas: todas, info } = useMemo(
    () => calcular({ pcp, rel, ym: ymAtivo, incNI, incFora, notas }),
    [pcp, rel, ymAtivo, incNI, incFora, notas]
  )

  // carrega as notas do mês
  useEffect(() => {
    if (!ymAtivo) return
    let vivo = true
    arm.carregarNotas(ymAtivo).then(n => { if (vivo) { setNotas(n); setModoLocal(arm.estaEmModoLocal()) } })
    return () => { vivo = false }
  }, [ymAtivo])

  // carrega as posições semanais quando abre a aba de evolução
  useEffect(() => {
    if (view !== 'evo' || !evYmAtivo) return
    let vivo = true
    arm.carregarSnaps(evYmAtivo).then(s => { if (vivo) { setSnaps(s); setModoLocal(arm.estaEmModoLocal()) } })
    return () => { vivo = false }
  }, [view, evYmAtivo])

  // Esc fecha as janelas
  useEffect(() => {
    const f = e => { if (e.key === 'Escape') { setDetId(null); setModalImp(false) } }
    document.addEventListener('keydown', f)
    return () => document.removeEventListener('keydown', f)
  }, [])

  async function registrarPosicaoAtual(dataOverride = null) {
    if (!pcp || !rel || !ymAtivo) return
    const data = dataOverride || dataRel || hojeISO()
    const notasDoMes = evYmAtivo === ymAtivo ? notas : await arm.carregarNotas(ymAtivo)
    const rows = capturar({ pcp, rel, ym: ymAtivo, notas: notasDoMes })
    await arm.salvarSnap(ymAtivo, data, rows)
    setSnaps(await arm.carregarSnaps(ymAtivo))
    setDataSnap(data)
    setModoLocal(arm.estaEmModoLocal())
  }

  // ── importação ────────────────────────────────────────────────────────────
  async function importar(tipo, file) {
    setResImp(r => ({ ...r, [tipo]: { ok: null, msg: 'Processando…' } }))
    await new Promise(r => setTimeout(r, 30))   // deixa a mensagem aparecer antes do trabalho pesado
    try {
      const t0 = performance.now()
      const { linhas, abas } = tipo === 'pcp'
        ? await lerTodasAbas(file)
        : await lerPrimeiraAba(file)
      if (tipo === 'pcp') {
        const p = interpretarPcp(linhas)
        for (const [nomeAba, matrizAba] of Object.entries(abas || {})) {
          if (/meta/i.test(nomeAba) || /projet/i.test(nomeAba) || /^I\./i.test(nomeAba)) {
            // Todas as abas relevantes ficam disponíveis para o cruzamento de metas.
          }
        }
        MEMORIA.metasProjetos = abas || null
        MEMORIA.pcp = p; MEMORIA.fonte = { ...MEMORIA.fonte, pcp: file.name }
        setPcp(p); setFonte(f => ({ ...f, pcp: file.name }))
        const n = p.rows.filter(r => r.gerencia === GERENCIA_ALVO).length
        setResImp(r => ({ ...r, pcp: { ok: true, msg: `✓ ${file.name} · ${p.rows.length} colaboradores (${n} em ${GERENCIA_ALVO}) · ${Object.keys(p.labels).length} meses` } }))
        if (rel && ymAtivo) await registrarPosicaoAtual(dataRel || hojeISO())
      } else {
        const m = interpretarRelatorio(linhas)
        const d = dataDoArquivo(file)
        MEMORIA.rel = m; MEMORIA.fonte = { ...MEMORIA.fonte, rel: file.name }; MEMORIA.dataRel = d
        setRel(m); setFonte(f => ({ ...f, rel: file.name })); setDataRel(d); setDataSnap('')
        setResImp(r => ({ ...r, rel: { ok: true, msg: `✓ ${file.name} · ${m.total.toLocaleString('pt-BR')} lançamentos · ${m.users.size} colaboradores · ${m.meses.size} meses (${((performance.now() - t0) / 1000).toFixed(1)}s)` } }))
        if (pcp && ymAtivo) await registrarPosicaoAtual(d)
      }
    } catch (err) {
      console.error(err)
      setResImp(r => ({ ...r, [tipo]: { ok: false, msg: '✕ ' + err.message } }))
    }
  }

  // ── filtros e tabela ──────────────────────────────────────────────────────
  const cnt = s => todas.filter(l => l.status === s).length
  const mon = todas.filter(l => ['sem', 'abaixo', 'ok', 'acima'].includes(l.status))
  const somaP = mon.reduce((a, l) => a + (l.planejado || 0), 0)
  const somaA = mon.reduce((a, l) => a + l.alocado, 0)

  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase()
    let vis = todas.filter(l => filtro === 'todos' || (filtro === 'fora' ? ['desl', 'afast'].includes(l.status) : l.status === filtro))
    if (q) vis = vis.filter(l => `${l.nome} ${l.funcao} ${l.mat}`.toLowerCase().includes(q))
    return ordenar(vis, sort)
  }, [todas, filtro, busca, sort])

  const wks = ymAtivo ? semanasDoMes(ymAtivo) : []
  const semanaRef = ymAtivo ? semanaCorrenteInfo(ymAtivo) : null
  const semanaRefEvo = evYmAtivo ? semanaCorrenteInfo(evYmAtivo) : null
  const seta = c => sort.col === c ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''
  const ordenarPor = c => setSort(s => s.col === c ? { col: c, dir: -s.dir } : { col: c, dir: 1 })
  const th = (c, rotulo, cls = '') => <th className={`sortable ${cls}`} onClick={() => ordenarPor(c)}>{rotulo}{seta(c)}</th>

  // ── detalhe + nota ────────────────────────────────────────────────────────
  const linhaDet = detId ? todas.find(l => l.id === detId) : null
  function abrirDetalhe(l) { setDetId(l.id); setDetTag(l.nota.tag || ''); setDetTexto(l.nota.texto || '') }
  async function salvarNota(limpar = false) {
    const tag = limpar ? '' : detTag, texto = limpar ? '' : detTexto.trim()
    await arm.salvarNota(ymAtivo, detId, { tag, texto })
    const k = notaKey(ymAtivo, detId)
    setNotas(n => { const c = { ...n }; if (!tag && !texto) delete c[k]; else c[k] = { tag, texto }; return c })
    setModoLocal(arm.estaEmModoLocal()); setDetId(null); toast('Nota salva.')
  }

  // ── exportar Excel ────────────────────────────────────────────────────────
  async function exportar() {
    try {
      const cab = ['Gerência', 'Colaborador', 'Função', 'Projeto', 'Planejado (h)', 'Alocado (h)', '% Alocado', 'Situação', ...wks.map(w => `${w.label} (${w.faixa})`), 'Nota']
      const idxSituacao = cab.indexOf('Situação')
      const idxNota = cab.length - 1
      const dados = visiveis.map(l => {
      const nota = (l.nota && (l.nota.tag || l.nota.texto)) ? `${l.nota.tag ? `[${l.nota.tag}] ` : ''}${l.nota.texto || ''}` : (l.alertas && l.alertas.length ? l.alertas.map(a => a[1]).join(' | ') : '')
      const projetos = l.agg ? Object.entries(l.agg.projetos).sort((a, b) => b[1] - a[1]).map(([p]) => p).filter(p => p && p !== '—') : []
      return [
        l.gerencia,
        l.nome,
        l.funcao,
        projetos.join(' | ') || '—',
        l.planejado,
        l.alocado,
        l.pct == null ? null : +(l.pct / 100).toFixed(4),
        l.status === 'afast' ? (l.nota.tag || 'Afastado') : ST_LABEL[l.status],
        ...l.semanasH.map(h => +h.toFixed(2)),
        nota,
      ]
      })

    const normNome = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
    const nomesTicsPcp = new Set((pcp?.rows || []).filter(p => /^TIC/i.test(p.gerencia)).map(p => normNome(p.nome)))

    const metasInfo = interpretarMetasProjetos(MEMORIA.metasProjetos, ymAtivo)
    const metasMes = metasInfo.porYm.get(ymAtivo) || new Map()

    const projectMap = new Map()
    for (const [projeto, meta] of metasMes) {
      projectMap.set(projeto, { alocado: 0, meta: meta || 0, pessoas: new Set(), observacoes: metasInfo.observacoes.get(projeto) || '' })
    }

    for (const l of todas) {
      if (l.gerencia !== GERENCIA_ALVO || !l.agg) continue
      for (const [projeto, horas] of Object.entries(l.agg.projetos)) {
        if (!projeto || projeto === '—') continue
        const item = projectMap.get(projeto) || { alocado: 0, meta: metasMes.get(projeto) || 0, pessoas: new Set(), observacoes: metasInfo.observacoes.get(projeto) || '' }
        item.alocado += horas
        item.pessoas.add(l.nome)
        projectMap.set(projeto, item)
      }
    }

    const frevoPorProjeto = new Map()
    for (const [k, agg] of (rel.meses.get(ymAtivo) || new Map())) {
      const u = rel.users.get(k)
      if (!u) continue
      for (const [projeto, horas] of Object.entries(agg.projetos)) {
        if (!projeto || projeto === '—') continue
        if (!frevoPorProjeto.has(projeto)) frevoPorProjeto.set(projeto, [])
        frevoPorProjeto.get(projeto).push({ nome: u.nome, horas })
      }
    }

    const outrasAtividadesTics = new Map()
    for (const [k, agg] of (rel.meses.get(ymAtivo) || new Map())) {
      const u = rel.users.get(k)
      const interno = u && nomesTicsPcp.has(normNome(u.nome))
      if (!interno || !agg.atividades) continue
      for (const [atividade, horas] of Object.entries(agg.atividades)) {
        outrasAtividadesTics.set(atividade, (outrasAtividadesTics.get(atividade) || 0) + horas)
      }
    }
    const totalOutrasAtividadesTics = [...outrasAtividadesTics.values()].reduce((a, h) => a + h, 0)

    const projetosDados = [...projectMap.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR')).map(([projeto, item]) => {
      const colaboradoresIpcp = new Set(item.pessoas)
      const externos = (frevoPorProjeto.get(projeto) || []).filter(p => {
        const nomeNormalizado = normNome(p.nome)
        return !nomesTicsPcp.has(nomeNormalizado) && !colaboradoresIpcp.has(p.nome)
      }).filter(p => p.horas > 0)
      const obsPartes = []
      if (item.observacoes) obsPartes.push(item.observacoes)
      if (externos.length) obsPartes.push(`Excluídas ${externos.reduce((a, p) => a + p.horas, 0).toFixed(1)} h de pessoas fora da base ISI TICs: ${externos.map(p => `${p.nome} (${p.horas.toFixed(1)} h)`).join('; ')}`)
      if (!obsPartes.length) obsPartes.push('Somente colaboradores ISI TICs considerados')
      const obs = obsPartes.join(' | ')
      const diferenca = item.alocado - item.meta
      const outrasAtividades = [...outrasAtividadesTics.entries()].filter(([, h]) => h > 0).reduce((a, [, h]) => a + h, 0)
      return [projeto, +(item.meta.toFixed(2)), +(item.alocado.toFixed(2)), +(diferenca.toFixed(2)), +(outrasAtividades.toFixed(2)), obs]
    })

    for (const [projeto, lancamentos] of frevoPorProjeto) {
      if (projectMap.has(projeto)) continue
      const externos = lancamentos.filter(p => p.horas > 0)
      projetosDados.push([
        projeto,
        null,
        0,
        null,
        +(totalOutrasAtividadesTics.toFixed(2)),
        externos.length ? `Nenhum colaborador ISI TICs alocado. FREVO: ${externos.map(p => `${p.nome} (${p.horas.toFixed(1)} h)`).join('; ')}` : 'Nenhum colaborador ISI TICs alocado.',
      ])
    }

    const wb = XLSX.utils.book_new()
    const ws = XLSX.utils.aoa_to_sheet([cab, ...dados])
    const sheetName = nomePlanilhaAlocacao(ymAtivo)
    const nomeArquivo = `alocacao-horas-${GERENCIA_ALVO}-${ymAtivo}.xlsx`

    ws['!cols'] = Array(cab.length).fill({ wch: 13 })
    ws['!freeze'] = 'C13'

    const range = XLSX.utils.decode_range(ws['!ref'])
    for (let r = 0; r <= range.e.r; r++) {
      for (let c = 0; c <= range.e.c; c++) {
        const ref = XLSX.utils.encode_cell({ r, c })
        if (!ws[ref]) continue

        if (r === 0) {
          ws[ref].s = {
            font: { bold: true, color: { rgb: 'FFFFFFFF' }, sz: 10 },
            fill: { fgColor: { rgb: 'FF1F3864' } },
            alignment: { vertical: 'center', horizontal: c === 1 || c === 2 || c === idxNota ? 'left' : 'center' }
          }
          continue
        }

        const isAlt = r % 2 === 0
        const numCol = c === 4 || c === 5 || c === 6 || (c > idxSituacao && c < idxNota)
        ws[ref].s = {
          font: { color: { rgb: 'FF262626' }, sz: 9.5, bold: c === 1 || c === 2 ? true : false },
          fill: { fgColor: { rgb: isAlt ? 'FFF4F6FA' : 'FFFFFFFF' } },
          alignment: {
            vertical: 'center',
            horizontal: c === 1 || c === 2 || c === idxNota ? 'left' : c === idxSituacao ? 'center' : numCol ? 'right' : 'center'
          }
        }
      }
    }

    const pctIdx = cab.indexOf('% Alocado')
    for (let r = 1; r <= dados.length; r++) {
      const pctRef = XLSX.utils.encode_cell({ r, c: pctIdx })
      if (ws[pctRef] && typeof ws[pctRef].v === 'number') ws[pctRef].z = '0%'
    }

    XLSX.utils.book_append_sheet(wb, ws, sheetName)

      const projetosCab = ['Projeto', 'Meta (h) ISI TICs', 'Alocado em projeto (h) ISI TICs', 'Diferença (h)', 'Outras atividades (h) ISI TICs', 'Observações']
      const wsProjetos = XLSX.utils.aoa_to_sheet([projetosCab, ...projetosDados])
    wsProjetos['!cols'] = [{ wch: 34 }, { wch: 24 }, { wch: 28 }, { wch: 18 }, { wch: 30 }, { wch: 100 }]
    wsProjetos['!freeze'] = 'A2'
    wsProjetos['!autofilter'] = { ref: `A1:F${projetosDados.length + 1}` }
    XLSX.utils.book_append_sheet(wb, wsProjetos, 'Projetos')

      const rawBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
      const rawBlob = new Blob([rawBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })

      const formData = new FormData()
      formData.append('arquivo', rawBlob, nomeArquivo)

      try {
        const response = await fetch(FORMATTER_URL, {
        method: 'POST',
        body: formData,
        })

        if (!response.ok) {
          throw new Error('Formato do relatório não respondeu corretamente.')
        }

        const formattedBlob = await response.blob()
        const formattedBuffer = await formattedBlob.arrayBuffer()
        const wbFormatado = XLSX.read(formattedBuffer, { type: 'array' })
        if (!wbFormatado.SheetNames.includes(sheetName)) {
          throw new Error('O formatter respondeu, mas sem a aba principal esperada pelo modelo.')
        }

        const downloadUrl = URL.createObjectURL(new Blob([formattedBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
        const anchor = document.createElement('a')
        anchor.href = downloadUrl
        anchor.download = nomeArquivo.replace(/\.xlsx$/, '_formatado.xlsx')
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        URL.revokeObjectURL(downloadUrl)
        toast('Relatório formatado enviado ao usuário.')
        return
      } catch (err) {
        console.error(err)
        if (!IS_LOCALHOST) {
          const fallbackUrl = URL.createObjectURL(rawBlob)
          const anchor = document.createElement('a')
          anchor.href = fallbackUrl
          anchor.download = nomeArquivo.replace(/\.xlsx$/, '_base.xlsx')
          document.body.appendChild(anchor)
          anchor.click()
          anchor.remove()
          URL.revokeObjectURL(fallbackUrl)
          toast('Formatter indisponível neste ambiente. Relatório base exportado.')
          alert('O serviço de formatação oficial não respondeu neste ambiente. O relatório base foi exportado para não interromper sua operação.')
          return
        }

        toast('Falha na formatação. Inicie o formatador com: npm run api:formatar-relatorio')
        alert('Não foi possível gerar o relatório no layout oficial. Ative o formatador local (npm run api:formatar-relatorio) e exporte novamente.')
      }
    } catch (err) {
      console.error(err)
      toast('Falha ao preparar o Excel para exportação.')
      alert('Ocorreu um erro ao preparar o arquivo Excel. Abra o console para detalhes e tente novamente.')
    }
  }

  // ── evolução ──────────────────────────────────────────────────────────────
  const dataSugerida = dataSnap || dataRel || hojeISO()
  async function registrarPosicao() {
    if (!dataSugerida) { toast('Informe a data da extração.'); return }
    const notasDoMes = evYmAtivo === ymAtivo ? notas : await arm.carregarNotas(evYmAtivo)
    const rows = capturar({ pcp, rel, ym: evYmAtivo, notas: notasDoMes })
    await arm.salvarSnap(evYmAtivo, dataSugerida, rows)
    setSnaps(await arm.carregarSnaps(evYmAtivo))
    setModoLocal(arm.estaEmModoLocal())
    toast(`Posição de ${dmyFull(dataSugerida)} registrada.`)
  }
  async function removerPosicao(data) {
    if (!confirm(`Remover a posição de ${dmyFull(data)}?`)) return
    await arm.removerSnap(evYmAtivo, data)
    setSnaps(await arm.carregarSnaps(evYmAtivo))
  }

  const A = snaps.length ? analisarEvolucao(snaps, evYmAtivo) : null
  const ultimaPosicao = useMemo(
    () => (snaps.length ? [...snaps].sort((a, b) => a.data.localeCompare(b.data)).at(-1) : null),
    [snaps]
  )
  const ultimaCobertura = ultimaPosicao ? Math.round(cobertura(ultimaPosicao) * 100) : null
  const ultimaStatus = !ultimaPosicao
    ? 'Sem análise registrada'
    : ultimaCobertura >= 90
      ? 'Conforme plano'
      : ultimaCobertura >= 70
        ? 'Em acompanhamento'
        : 'Atenção'
  const ultimaStatusCor = !ultimaPosicao
    ? 'var(--muted)'
    : ultimaCobertura >= 90
      ? 'var(--green)'
      : ultimaCobertura >= 70
        ? 'var(--amber)'
        : 'var(--red)'
  const resumo = A ? montarResumo(evYmAtivo, A) : ''
  function copiarResumo() {
    const ok = () => toast('Resumo copiado.')
    if (navigator.clipboard) navigator.clipboard.writeText(resumo).then(ok).catch(() => toast('Não foi possível copiar.'))
    else toast('Não foi possível copiar.')
  }
  const evVisiveis = A
    ? A.pes.filter(p => (evFiltro === 'todos' || p.t === evFiltro) && (!evBusca.trim() || p.nome.toLowerCase().includes(evBusca.trim().toLowerCase())))
        .sort((a, b) => TD[a.t][2] - TD[b.t][2] || a.nome.localeCompare(b.nome, 'pt-BR'))
    : []

  // ═════════════════════════════════════════════════════════════════════════
  //  RENDER
  // ═════════════════════════════════════════════════════════════════════════
  const botoesTopo = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', marginBottom: 14 }}>
      <button className="btn-ghost" onClick={() => setModalImp(true)}>
        <Svg><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></Svg>
        Importar planilhas
      </button>
      {pcp && rel && (
        <button className="btn" onClick={exportar}>
          <Svg sw={2.4}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></Svg>
          Exportar Excel
        </button>
      )}
    </div>
  )

  // Ainda sem planilhas
  if (!pcp || !rel || !ymAtivo) {
    return (
      <div className="aloc">
        <div className="card" style={{ maxWidth: 640 }}>
          <h4 style={{ fontSize: 14, marginBottom: 4 }}>Alocação de Horas · {GERENCIA_ALVO}</h4>
          <div className="hint" style={{ marginBottom: 14 }}>Importe as duas planilhas para ver o comparativo entre planejado e alocado. O processamento é feito no seu navegador; nada é enviado.</div>
          <Importador res={resImp} onFile={importar} />
          {pcp && rel && !ymAtivo && (
            <div className="banner sim">Nenhum mês aparece nas duas planilhas ao mesmo tempo. Confira se o PCP tem a coluna "Planejado" do mês e se o relatório traz esse mês.</div>
          )}
        </div>
      </div>
    )
  }

  const chips = [['todos', 'Todos', todas.length, ''], ['sem', 'Sem alocação', cnt('sem'), 'c-sem'], ['abaixo', 'Abaixo', cnt('abaixo'), 'c-abaixo'], ['ok', 'Estável', cnt('ok'), 'c-ok'], ['acima', 'Acima', cnt('acima'), 'c-acima'], ['semplan', 'Sem planejamento', cnt('semplan'), ''], ['fora', 'Desligados / afastados', cnt('desl') + cnt('afast'), '']]
  const extra = []
  if (cnt('semplan')) extra.push(`${cnt('semplan')} sem planejamento`)
  if (cnt('desl')) extra.push(`${cnt('desl')} desligados`)
  if (cnt('afast')) extra.push(`${cnt('afast')} afastados/férias`)
  const nColspan = 10 + (semanas ? wks.length : 0)

  return (
    <div className="aloc">
      {botoesTopo}

      {modoLocal && (
        <div className="banner sim">
          <b>Atenção:</b> as tabelas do Supabase ainda não foram criadas, então notas e posições estão sendo guardadas só neste computador. Rode o arquivo <code>alocacao_tabelas.sql</code> no Supabase para guardar para todos.
        </div>
      )}

      {ultimaPosicao ? (
        <div className="card" style={{ marginBottom: 16, padding: '16px 18px', background: 'linear-gradient(135deg, rgba(20,184,166,.08), rgba(59,130,246,.04))' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div className="hint" style={{ marginBottom: 6 }}>Última análise registrada</div>
              <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-.02em' }}>{dmyFull(ultimaPosicao.data)}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="badge" style={{ background: `color-mix(in srgb, ${ultimaStatusCor} 14%, transparent)`, color: ultimaStatusCor }}>{ultimaStatus}</span>
              <span className="pill teal"><b>{ultimaCobertura}%</b> de cobertura</span>
            </div>
          </div>
          <div className="hint" style={{ marginTop: 8 }}>Essa é a última fotografia do mês atual e serve como referência rápida para o status da equipe.</div>
        </div>
      ) : (
        <div className="banner info" style={{ marginBottom: 16 }}>
          Ainda não há análise registrada para este mês. Importe o relatório e clique em <b>Registrar posição</b> para deixar a última fotografia visível aqui.
        </div>
      )}

      <div className="subnav">
        <button className={view === 'pos' ? 'on' : ''} onClick={() => setView('pos')}>Posição atual</button>
        <button className={view === 'evo' ? 'on' : ''} onClick={() => setView('evo')}>Evolução semanal</button>
      </div>

      {/* ═════════════════ POSIÇÃO ATUAL ═════════════════ */}
      {view === 'pos' && (
        <>
          <div className="ctx">
            <label htmlFor="selMes">Mês de referência</label>
            <select className="sel" id="selMes" value={ymAtivo} onChange={e => { setYm(e.target.value); setFiltro('todos') }}>
              {meses.map(m => <option key={m} value={m}>{ymLabel(m)}</option>)}
            </select>
            <label style={{ marginLeft: 6 }}>Gerência</label>
            <select className="sel" disabled title="Fixo: TICs"><option>{GERENCIA_ALVO}</option></select>
            <span className="pill teal">{info.coluna ? <>Planejado lido da coluna <b className="mono">{colLetra(info.coluna)}</b> · {ymToPcp(ymAtivo)}</> : 'Planejado: —'}</span>
            <span className="pill">Relatório: <b>{info.nColab}</b> colaboradores com horas em {ymLabel(ymAtivo)}</span>
            {semanaRef && <span className="pill">Semana corrente: <b>{semanaRef.label}</b> de {semanaRef.total} · {semanaRef.faixa}</span>}
            <span className="pill">Fonte: <b>{fonte.pcp === fonte.rel ? fonte.pcp : `PCP: ${fonte.pcp} · Sistema: ${fonte.rel}`}</b></span>
          </div>

          <Cartoes itens={[
            ['var(--blue)', mon.length, 'Colaboradores monitorados', ''],
            ['var(--teal)', fmtH(somaP), 'Planejado (h)', ''],
            ['var(--teal)', fmtH(somaA), 'Alocado (h)', somaP ? `${Math.round(somaA / somaP * 100)}%` : ''],
            ['var(--red)', cnt('sem'), 'Sem alocação', ''],
            ['var(--amber)', cnt('abaixo'), 'Abaixo do planejado', ''],
            ['var(--green)', cnt('ok'), 'Estáveis no planejado', ''],
            ['var(--purple)', cnt('acima'), 'Acima do planejado', ''],
          ]} />
          <div className="statnote">Base de monitoria: a leitura segue uma faixa semanal esperada do mês (dias úteis). Quem está dentro da faixa da semana fica como Estável, sem penalização antecipada.</div>
          <div className="statnote">{extra.length ? `Fora dos indicadores: ${extra.join(' · ')}.` : ''}</div>

          <div className="toolbar">
            <input className="search" placeholder="Buscar colaborador, função ou matrícula..." value={busca} onChange={e => setBusca(e.target.value)} />
            <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {chips.map(([id, l, n, c]) => (
                <button key={id} className={`chip ${c} ${filtro === id ? 'on' : ''}`} onClick={() => setFiltro(id)}>{l} <span className="n">{n}</span></button>
              ))}
            </span>
            <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)' }}>{visiveis.length} de {todas.length} colaboradores</span>
          </div>

          <div className="opts">
            <label><input type="checkbox" checked={semanas} onChange={e => setSemanas(e.target.checked)} /> Mostrar horas por semana</label>
            {info.niN > 0 && <label><input type="checkbox" checked={incNI} onChange={e => setIncNI(e.target.checked)} /> Incluir gerência "não identificada" no PCP <span className="info">({info.niN})</span></label>}
            <label><input type="checkbox" checked={incFora} onChange={e => setIncFora(e.target.checked)} /> Incluir quem aloca no sistema (vertical TICs) mas não está no PCP <span className="info">({info.foraN})</span></label>
          </div>

          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Gerência</th>
                  {th('nome', 'Colaborador')}
                  {th('funcao', 'Função')}
                  {th('proj', 'Projeto')}
                  {th('plan', 'Planejado', 'num')}
                  {th('aloc', 'Alocado', 'num')}
                  {semanas && wks.map(w => <th key={w.key} className="num" title={w.faixa}>{w.label}</th>)}
                  {th('dif', 'Diferença', 'num')}
                  {th('pct', '% Alocado')}
                  {th('st', 'Situação')}
                  <th>Nota</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map(l => {
                  const cor = ST_COR[l.status], pctN = l.pct == null ? null : Math.round(l.pct)
                  const stTxt = l.status === 'afast' ? (l.nota.tag || 'Afastado') : ST_CURTO[l.status]
                  const gerCor = l.gerencia === GERENCIA_ALVO ? 'var(--teal)' : (l.gerencia.startsWith('TICs') ? 'var(--muted)' : 'var(--amber)')
                  const origemBadge = l.fora ? 'Fora do PCP' : (l.gerencia === 'Não identificada' ? 'Não identificada' : null)
                  const gerLabel = l.fora ? 'Sistema sem PCP' : l.gerencia
                  return (
                    <tr key={l.id} style={l.fora ? { background: 'rgba(245, 158, 11, 0.04)' } : undefined}>
                      <td><span className="ger" style={{ color: l.fora ? 'var(--amber)' : gerCor }}>{gerLabel}</span></td>
                      <td className="nome">
                        {origemBadge && (
                          <span className="badge" style={{ display: 'inline-block', marginBottom: 6, background: l.fora ? 'rgba(245,158,11,.12)' : 'rgba(239,68,68,.12)', color: l.fora ? 'var(--amber)' : 'var(--red)' }}>
                            {origemBadge}
                          </span>
                        )}
                        <div>{l.nome}{l.mat ? <span className="mat">{l.mat}</span> : null}</div>
                      </td>
                      <td className="func">{l.funcao || '—'}</td>
                      <td className="func">{(() => {
                        const projetos = l.agg ? Object.entries(l.agg.projetos).sort((a, b) => b[1] - a[1]).map(([p]) => p).filter(p => p && p !== '—') : []
                        return projetos.length ? projetos.join(' | ') : '—'
                      })()}</td>
                      <td className="num">{fmtH(l.planejado)}</td>
                      <td className="num" style={{ color: 'var(--text)', fontWeight: 500 }}>{fmtH(l.alocado)}</td>
                      {semanas && l.semanasH.map((h, i) => <td key={i} className="num wk">{h ? fmtH(h) : <span className="dim">·</span>}</td>)}
                      <td className="num" style={{ color: l.dif == null ? 'var(--muted)' : l.dif < 0 ? 'var(--red)' : l.dif > 0 ? 'var(--purple)' : 'var(--green)' }}>{fmtDif(l.dif)}</td>
                      <td>
                        {pctN == null ? <span className="dim">—</span> : (
                          <div className="pct">
                            <div className="track"><div className="fill" style={{ width: `${Math.min(100, pctN)}%`, background: cor }} /></div>
                            <span className="val" style={{ color: cor }}>{pctN}%</span>
                          </div>
                        )}
                      </td>
                      <td><span className="badge" style={{ background: `color-mix(in srgb, ${cor} 14%, transparent)`, color: cor }}>● {stTxt}</span></td>
                      <td className="notacell" onClick={() => abrirDetalhe(l)}>
                        {l.alertas.slice(0, 2).map(([t, x], i) => <span key={i} className={`alert a-${t}`}>{x}</span>)}
                        {l.alertas.length > 2 && <span className="alert a-mute">+{l.alertas.length - 2}</span>}
                        {l.nota.texto ? <div className="nota">{l.nota.texto}</div> : (!l.alertas.length && podeEditar ? <span className="add">+ nota</span> : null)}
                      </td>
                      <td><button className="btn-det" onClick={() => abrirDetalhe(l)}>Detalhes</button></td>
                    </tr>
                  )
                })}
                {!visiveis.length && <tr><td colSpan={nColspan} className="empty">Nenhum colaborador para os filtros atuais.</td></tr>}
              </tbody>
            </table>
          </div>

          <details className="regras">
            <summary>Regras do cruzamento (PCP × relatório do sistema)</summary>
            <ol>
              <li><b>Equipe:</b> colaboradores da planilha PCP com <code>GERÊNCIA = TICs</code> (linhas "A CONTRATAR/TBD" são ignoradas).</li>
              <li><b>Planejado:</b> no PCP, a coluna <code>Planejado</code> do bloco do mês escolhido é localizada pelo cabeçalho (ex.: <code>NOV/26</code> → coluna <code>X</code>). Muda sozinha ao trocar o mês.</li>
              <li><b>Alocado:</b> 1ª aba do relatório do FREVO (<code>Alocacoes</code>), somando <code>Horas</code> das linhas cujo <code>Ano/Mês</code> = mês de referência. Pessoas de outras unidades são mantidas na visão detalhada do FREVO, mas excluídas da análise principal de colaboradores ISI TICs.</li>
              <li><b>Vínculo entre as planilhas:</b> pelo nome (sem acento/caixa). Se o nome estiver abreviado ou com pequena divergência de grafia no sistema, vincula por aproximação (somente quando houver um único candidato) e registra um alerta.</li>
              <li><b>Faixa esperada da semana:</b> para cada mês, os dias úteis são distribuídos por semana (S1, S2...). Em cada data, o sistema calcula o intervalo esperado acumulado até o fim da semana corrente.</li>
              <li><b>Situação:</b> <i>Sem alocação</i> (0 h com planejamento) · <i>Abaixo</i> (abaixo do início da faixa semanal) · <i>Estável</i> (dentro da faixa semanal) · <i>Acima</i> (acima do teto da faixa da semana) · <i>Sem planejamento</i> (PCP vazio/0 no mês).</li>
              <li><b>Fora dos indicadores:</b> desligados (status do PCP) e afastados/férias/licença (marcados manualmente na nota) — continuam listados, mas não entram nos totais.</li>
              <li><b>Alertas automáticos:</b> desligado, divergência PCP × FREVO, não localizado no FREVO, sem planejamento, alocação sem planejamento, nome por aproximação.</li>
            </ol>
          </details>
        </>
      )}

      {/* ═════════════════ EVOLUÇÃO SEMANAL ═════════════════ */}
      {view === 'evo' && (
        <>
          <div className="ctx">
            <label htmlFor="evoMes">Mês</label>
            <select className="sel" id="evoMes" value={evYmAtivo} onChange={e => { setEvYm(e.target.value); setEvFiltro('todos'); setSnaps([]) }}>
              {meses.map(m => <option key={m} value={m}>{ymLabel(m)}</option>)}
            </select>
            <label htmlFor="evoMeta" style={{ marginLeft: 6 }}>Meta de referência</label>
            <select className="sel" id="evoMeta" value={evMeta} onChange={e => setEvMeta(e.target.value)}>
              <option value="linear">Linear pelos dias úteis</option>
              <option value="d7">Tudo alocado até o 7º dia</option>
            </select>
            <span className="pill teal"><b>{snaps.length}</b> {snaps.length === 1 ? 'posição registrada' : 'posições registradas'}</span>
            {semanaRefEvo && <span className="pill">Semana corrente: <b>{semanaRefEvo.label}</b> de {semanaRefEvo.total} · {semanaRefEvo.faixa}</span>}
          </div>

          {snaps.length < 2 && (
            <div className="banner info">
              {snaps.length === 0
                ? <>Ainda não há posição registrada de {ymLabel(evYmAtivo)}. Importe o relatório e clique em <b>&nbsp;Registrar posição</b>.</>
                : <>Só há 1 posição registrada de {ymLabel(evYmAtivo)}. A evolução aparece a partir da 2ª extração: na próxima semana, importe o relatório novo e clique em <b>&nbsp;Registrar posição</b>.</>}
            </div>
          )}

          <div className="snapbar">
            <span className="lbl">Posições</span>
            {snaps.map(s => (
              <span className="snap" key={s.data}>{dmyFull(s.data)} {podeEditar && <button title="Remover esta posição" onClick={() => removerPosicao(s.data)}>×</button>}</span>
            ))}
            {!snaps.length && <span style={{ fontSize: 12, color: 'var(--muted)' }}>nenhuma ainda</span>}
            {podeEditar && (
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
                <span className="lbl">Extração de</span>
                <input type="date" className="sel" value={dataSugerida} onChange={e => setDataSnap(e.target.value)} />
                <button className="btn" onClick={registrarPosicao}>Registrar posição</button>
              </span>
            )}
          </div>

          {A && (
            <>
              <Cartoes itens={[
                ['var(--teal)', `${Math.round(A.cov)}%`, 'Cobertura atual', A.covPrev == null ? '' : `${sinal(A.cov - A.covPrev)} pp`],
                ['var(--blue)', A.n > 1 ? `${A.horasAdd >= 0 ? '+' : ''}${fmtH(A.horasAdd)}` : '—', 'Horas na última semana', ''],
                ['var(--teal)', A.n > 1 ? A.comecaram : '—', 'Começaram a alocar', ''],
                ['var(--amber)', A.c('up') + A.c('stall'), 'Recuperação/estável', ''],
                ['var(--red)', A.c('zero'), 'Sem alocação', ''],
                ['var(--green)', A.c('ok'), 'Conforme plano', A.pes.length ? `${Math.round(A.c('ok') / A.pes.length * 100)}%` : ''],
              ]} />
              <div className="statnote">{A.pen ? `Comparando a posição de ${dmyFull(A.ult.data)} com a de ${dmyFull(A.pen.data)}.` : `Posição de ${dmyFull(A.ult.data)}.`}</div>

              <div className="evo-grid">
                <div className="card">
                  <h4>Status de alocação por data do relatório</h4>
                  <div className="hint">Cada ponto representa uma extração do relatório e o nível de alocação é avaliado conforme a data da coleta. A linha tracejada mostra a meta esperada para esse mesmo ponto de referência.</div>
                  <GraficoLinha snaps={snaps} ym={evYmAtivo} modo={evMeta} />
                </div>
                <div className="card">
                  <h4>Colaboradores por situação</h4>
                  <div className="hint">Somente colaboradores monitorados em cada extração, usando a mesma regra semanal da tabela.</div>
                  <GraficoBarras snaps={snaps} ym={evYmAtivo} />
                  <div className="legend">
                    <span><i style={{ background: 'var(--red)' }} />Sem alocação</span>
                    <span><i style={{ background: 'var(--amber)' }} />Abaixo do planejado</span>
                    <span><i style={{ background: 'var(--green)' }} />Estável</span>
                    <span><i style={{ background: 'var(--purple)' }} />Acima do planejado</span>
                  </div>
                </div>
              </div>

              <div className="card resumo" style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <h4>Resumo para o report semanal</h4>
                    <div className="hint" style={{ marginBottom: 0 }}>Texto gerado a partir da última extração; copie e cole no e-mail ou no chat.</div>
                  </div>
                  <button className="btn-sm" onClick={copiarResumo}>Copiar</button>
                </div>
                <pre>{resumo}</pre>
              </div>

              <div className="toolbar">
                <input className="search" placeholder="Buscar colaborador..." value={evBusca} onChange={e => setEvBusca(e.target.value)} />
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[['todos', 'Todos', A.pes.length, ''], ['zero', 'Sem alocação', A.c('zero'), 'c-sem'], ['stall', 'Ritmo estável', A.c('stall'), 'c-abaixo'], ['up', 'Recuperação de ritmo', A.c('up'), 'c-ok'], ['ok', 'Conforme plano', A.c('ok'), 'c-ok']].map(([id, l, k, cl]) => (
                    <button key={id} className={`chip ${cl} ${evFiltro === id ? 'on' : ''}`} onClick={() => setEvFiltro(id)}>{l} <span className="n">{k}</span></button>
                  ))}
                </span>
                <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)' }}>{evVisiveis.length} de {A.pes.length} colaboradores</span>
              </div>

              <div className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      <th>Colaborador</th><th>Função</th><th className="num">Planejado</th>
                      {snaps.map(s => <th key={s.data} className="num" title={dmyFull(s.data)}>{dmy(s.data)}</th>)}
                      <th className="num">Δ semana</th><th>Tendência</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evVisiveis.map(p => {
                      const [lb, cor] = TD[p.t]
                      const corSt = { sem: 'var(--red)', abaixo: 'var(--amber)', ok: 'var(--green)', acima: 'var(--purple)', x: 'var(--muted)' }
                      return (
                        <tr key={p.id}>
                          <td className="nome">{p.nome}</td>
                          <td className="func">{p.funcao || '—'}</td>
                          <td className="num">{fmtH(p.plano)}</td>
                          {p.snapsRows.map((r, i) => {
                            if (!r) return <td key={i} className="num"><span className="dim">—</span></td>
                            const cc = corSt[stSnap(r, evYmAtivo, snaps[i]?.data)]
                            return (
                              <td key={i} className="num">
                                <span className="hc" style={{ background: `color-mix(in srgb, ${cc} 13%, transparent)`, color: cc }} title={r.p ? `${Math.round(r.a / r.p * 100)}% de ${fmtH(r.p)} h` : ''}>{fmtH(r.a)}</span>
                              </td>
                            )
                          })}
                          <td className="num dlt" style={{ color: p.delta == null ? 'var(--muted)' : p.delta > 0 ? 'var(--green)' : p.delta < 0 ? 'var(--red)' : 'var(--muted)' }}>{p.delta == null ? '—' : (p.delta > 0 ? '+' : '') + fmtH(p.delta)}</td>
                          <td><span className="badge" style={{ background: `color-mix(in srgb, ${cor} 14%, transparent)`, color: cor }}>{p.t === 'up' ? '↑ ' : p.t === 'down' ? '↓ ' : p.t === 'stall' ? '■ ' : '● '}{lb}</span></td>
                        </tr>
                      )
                    })}
                    {!evVisiveis.length && <tr><td colSpan={6 + A.n} className="empty">Nenhum colaborador para os filtros atuais.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <details className="regras">
            <summary>Como a evolução é calculada</summary>
            <ol>
              <li>O sistema não guarda histórico. Por isso, <b>a cada semana</b> você importa o relatório novo e clica em <i>Registrar posição</i>: isso grava uma "foto" (planejado e alocado de cada pessoa) com a data da extração.</li>
              <li>A data da extração é lida do nome do arquivo (ex.: <code>relatorio-alocacoes-1793875403193</code> = 05/11/2026) e pode ser corrigida no campo de data.</li>
              <li>O planejado também é gravado em cada foto, porque o PCP pode mudar durante o mês.</li>
              <li><b>Tendência</b> compara a última foto com a anterior: <i>Conforme plano</i> (estável ou acima da faixa da semana) · <i>Recuperação de ritmo</i> (+horas) · <i>Ritmo estável</i> (ainda abaixo, sem evolução ou com ajuste pontual) · <i>Sem alocação</i> (0 h em todas as fotos).</li>
              <li>As fotos ficam guardadas na tabela <code>alocacao_snapshots</code> do Supabase.</li>
            </ol>
          </details>
        </>
      )}

      {/* ═════════════════ JANELA: DETALHE + NOTA ═════════════════ */}
      {linhaDet && (() => {
        const l = linhaDet, cor = ST_COR[l.status], maxW = Math.max(1, ...l.semanasH)
        const proj = l.agg ? Object.entries(l.agg.projetos).sort((a, b) => b[1] - a[1]) : []
        const horasProj = l.agg ? (l.agg.tipos['projeto'] || 0) : 0
        return (
          <div className="modal open" onClick={e => { if (e.target === e.currentTarget) setDetId(null) }}>
            <div className="mbox mbox-wide">
              <div className="mhead">
                <div>
                  <div className="mtitle">{l.nome}</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>{l.funcao || '—'} · {l.gerencia}{l.mat ? ` · mat. ${l.mat}` : ''}</div>
                </div>
                <button className="mx" onClick={() => setDetId(null)}>×</button>
              </div>
              <div className="grid3">
                <div className="mini"><div className="l">Planejado</div><div className="v">{fmtH(l.planejado)} h</div></div>
                <div className="mini"><div className="l">Alocado</div><div className="v">{fmtH(l.alocado)} h</div></div>
                <div className="mini"><div className="l">Situação</div>
                  <div className="v" style={{ fontSize: 12.5, fontFamily: 'inherit', color: cor, fontWeight: 600, paddingTop: 3 }}>
                    ● {l.status === 'afast' ? (l.nota.tag || 'Afastado') : ST_LABEL[l.status]}{l.pct != null ? ` · ${Math.round(l.pct)}%` : ''}
                  </div>
                </div>
              </div>

              {l.alertas.length > 0 && (<>
                <div className="sec">Alertas automáticos</div>
                <div>{l.alertas.map(([t, x], i) => <span key={i} className={`alert a-${t}`}>{x}</span>)}</div>
              </>)}

              <div className="sec">Horas por semana — {ymLabel(ymAtivo)}</div>
              {wks.map((w, i) => (
                <div className="wkrow" key={w.key}>
                  <span>{w.label} <span style={{ color: 'var(--muted)' }}>{w.faixa}</span></span>
                  <div className="t"><i style={{ width: `${l.semanasH[i] / maxW * 100}%` }} /></div>
                  <span className="h">{fmtH(l.semanasH[i])} h</span>
                </div>
              ))}

              <div className="sec">Composição</div>
              {l.agg ? (<>
                <div className="kv"><span>Dias com lançamento</span><span>{l.agg.dias.size}</span></div>
                <div className="kv"><span>Horas em projetos</span><span>{fmtH(horasProj)} h</span></div>
                <div className="kv"><span>Horas em outras atividades (timesheet)</span><span>{fmtH(l.alocado - horasProj)} h</span></div>
                {proj.length > 0 && <div className="sec">Principais projetos / atividades</div>}
                {proj.slice(0, 6).map(([p, h]) => <div className="kv" key={p}><span>{p}</span><span>{fmtH(h)} h</span></div>)}
              </>) : <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Sem lançamentos no relatório para este mês.</div>}

              <div className="sec">Nota gerencial</div>
              {podeEditar && <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>Marcar como (tira o colaborador dos indicadores):</div>}
              <div className="tags">
                {TAGS_MANUAIS.map(t => (
                  <button key={t} className={`chip ${detTag === t ? 'on c-ok' : ''}`} disabled={!podeEditar} onClick={() => setDetTag(detTag === t ? '' : t)}>{t}</button>
                ))}
              </div>
              <textarea
                value={detTexto} readOnly={!podeEditar} onChange={e => setDetTexto(e.target.value)}
                placeholder="Ex.: afastado (INSS) desde 20/10; retorna em dezembro · aguardando abertura de projeto · em ferramenta de outro time..."
              />
              <div className="row">
                {podeEditar && <button className="btn-sm" onClick={() => salvarNota(true)}>Limpar nota</button>}
                <button className="btn-ghost" onClick={() => setDetId(null)}>{podeEditar ? 'Cancelar' : 'Fechar'}</button>
                {podeEditar && <button className="btn" onClick={() => salvarNota(false)}>Salvar nota</button>}
              </div>
            </div>
          </div>
        )
      })()}

      {/* ═════════════════ JANELA: IMPORTAR ═════════════════ */}
      {modalImp && (
        <div className="modal open" onClick={e => { if (e.target === e.currentTarget) setModalImp(false) }}>
          <div className="mbox">
            <div className="mhead">
              <div>
                <div className="mtitle">Importar planilhas</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>O processamento é feito no próprio navegador; nada é enviado.</div>
              </div>
              <button className="mx" onClick={() => setModalImp(false)}>×</button>
            </div>
            <Importador res={resImp} onFile={importar} />
            <div className="row"><button className="btn" onClick={() => setModalImp(false)}>Concluir</button></div>
          </div>
        </div>
      )}

      {toastMsg && <div className="toast" style={{ display: 'block' }}>{toastMsg}</div>}
    </div>
  )
}

