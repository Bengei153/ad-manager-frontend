import { useEffect, useMemo, useRef, useState } from 'react'
import { animate, onScroll } from 'animejs'
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { api, ApiError, type Asset, type CalendarItem, type Campaign, type GenerationHistoryEntry, type Project, type Strategy, type UsageEntry, type User, type VideoModel, type Workspace } from './api'
import { LineChart, Line } from './components/charts/line-chart'
import { Grid } from './components/charts/grid'
import { XAxis } from './components/charts/x-axis'
import './App.css'
import './App-extra.css'
import './App-refresh.css'
import ShaderBackdrop from './effects/ShaderBackdrop'

const navigation = [
  { label: 'Overview', icon: '◫' },
  { label: 'Projects', icon: '▦' },
  { label: 'Strategy', icon: '⌁' },
  { label: 'Content calendar', icon: '▤' },
  { label: 'Campaigns', icon: '◉' },
  { label: 'Creative studio', icon: '✳' },
  { label: 'Analytics', icon: '↗' },
  { label: 'Settings', icon: '⚙' },
]

type StudioDraft = { prompt: string; contentItemId: string | null }

const VIDEO_PROMPT_MARKER = 'Video prompt:'

/** Monday 00:00 UTC of the current week, and seven days later, as ISO strings. */
function weekRange() {
  const start = new Date(); start.setUTCHours(0, 0, 0, 0); start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7))
  const end = new Date(start); end.setUTCDate(end.getUTCDate() + 7)
  return { from: start.toISOString(), to: end.toISOString() }
}

function providerName(provider?: string) { return provider === 'Higgsfield' ? 'Higgsfield' : 'fal' }

/** The visual prompt the content pack wrote for a reel, if this item has one. */
function videoPromptOf(item: CalendarItem) {
  const index = item.brief?.indexOf(VIDEO_PROMPT_MARKER) ?? -1
  return index >= 0 && item.brief ? item.brief.slice(index + VIDEO_PROMPT_MARKER.length).trim() || null : null
}

function MotionCursor() {
  const reducedMotion = useReducedMotion()
  const x = useSpring(useMotionValue(-100), { stiffness: 260, damping: 28, mass: 0.45 })
  const y = useSpring(useMotionValue(-100), { stiffness: 260, damping: 28, mass: 0.45 })
  const opacity = useMotionValue(0)
  useEffect(() => {
    const move = (event: Event) => { const point = (event as CustomEvent<{x:number;y:number}>).detail; x.set(point.x); y.set(point.y) }
    const visible = (event: Event) => opacity.set((event as CustomEvent<boolean>).detail ? 1 : 0)
    window.addEventListener('hero-pointer', move)
    window.addEventListener('hero-pointer-visible', visible)
    return () => { window.removeEventListener('hero-pointer', move); window.removeEventListener('hero-pointer-visible', visible) }
  }, [opacity, x, y])
  if (reducedMotion) return null
  return <motion.div className="liquid-cursor" style={{ x, y, opacity }} aria-hidden="true" />
}

function CreativeStudioPanel({ projectId, assets, history, draft, onDraftUsed, onRefresh, onError }: {
  projectId: string; assets: Asset[]; history: GenerationHistoryEntry[]; draft: StudioDraft | null; onDraftUsed: () => void; onRefresh: () => Promise<void>; onError: (message: string) => void
}) {
  const [mode, setMode] = useState<'video' | 'image'>('video')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [generationError, setGenerationError] = useState('')
  const [videoModels, setVideoModels] = useState<VideoModel[]>([])
  const [modelKey, setModelKey] = useState('')
  const [clipSeconds, setClipSeconds] = useState(8)
  const [aspectRatio, setAspectRatio] = useState('16:9')
  const videoModel = videoModels.find(model => model.key === modelKey)
  const videoEstimate = videoModel ? videoModel.usdPerSecond * clipSeconds + 0.05 : 0

  useEffect(() => {
    api.videoModels().then(models => {
      setVideoModels(models)
      setModelKey(models.find(model => model.isDefault)?.key ?? models[0]?.key ?? '')
    }).catch(() => { /* the form falls back to the server's default model */ })
  }, [])

  function chooseVideoModel(key: string) {
    setModelKey(key)
    const next = videoModels.find(model => model.key === key)
    if (next && !next.durations.includes(clipSeconds)) setClipSeconds(next.durations[next.durations.length - 1])
    if (next && !next.aspectRatios.includes(aspectRatio)) setAspectRatio(next.aspectRatios[0])
  }

  function chooseMode(nextMode: 'video' | 'image') {
    setMode(nextMode)
    setMessage('')
    setGenerationError('')
    if (nextMode === 'video' && !(videoModel?.aspectRatios ?? ['16:9', '9:16']).includes(aspectRatio))
      setAspectRatio(videoModel?.aspectRatios[0] ?? '16:9')
    if (nextMode === 'image' && !['1:1', '4:5', '9:16', '16:9', '3:2'].includes(aspectRatio))
      setAspectRatio('1:1')
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    setBusy(true); onError(''); setGenerationError(''); setMessage(mode === 'video' ? 'Starting your video workflow…' : 'Starting image generation…')
    try {
      const created = mode === 'video'
        ? await api.generateMotionVideo(projectId, String(form.get('prompt')), String(form.get('aspectRatio')), Number(form.get('durationSeconds')), form.get('confirmCost') === 'on', crypto.randomUUID(), modelKey || undefined, draft?.contentItemId ?? undefined)
        : await api.generateImage(projectId, String(form.get('prompt')), String(form.get('aspectRatio')), form.get('confirmCost') === 'on', crypto.randomUUID())
      const attempts = mode === 'video' ? 450 : 150
      for (let attempt = 0; attempt < attempts; attempt++) {
        const status = await api.generationStatus(created.generationRequestId)
        if (status.status === 'Completed') {
          await onRefresh()
          setMessage(mode === 'video' ? 'Your finished video is ready in the asset library.' : 'Your image is ready in the asset library.')
          formElement.reset()
          onDraftUsed()
          return
        }
        if (status.status === 'Failed' || status.status === 'Cancelled') throw new Error(status.error ?? 'Generation failed.')
        setMessage(mode === 'video'
          ? status.progressPercent < 10 ? 'Step 1 of 4 · Claude is directing the shot and writing the copy…' : status.progressPercent < 60 ? `Step 2 of 4 · ${videoModel?.label ?? 'fal'} is generating clean footage…` : status.progressPercent < 80 ? 'Step 3 of 4 · Claude is watching the footage and designing the motion…' : 'Step 4 of 4 · rendering your finished video…'
          : status.status === 'Processing' ? 'Generating your image…' : 'Image generation is queued…')
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
      setMessage('Generation is still running. Check the asset library shortly; you can safely leave this page.')
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Generation failed.'
      onError(detail)
      setGenerationError(detail)
      setMessage('')
    }
    finally { setBusy(false) }
  }

  return <section className="panel feature-panel creative-studio">
    <div className="feature-heading"><div><p className="dialog-kicker">CREATIVE STUDIO</p><h2>Turn a brief into a campaign asset</h2><p>One guided workflow: {providerName(videoModel?.provider)} creates the footage, then Claude designs timed, brand-aware motion graphics and the app renders the final video.</p></div></div>
    <div className="studio-mode-switch" role="group" aria-label="Choose a creative workflow">
      <button type="button" aria-pressed={mode === 'video'} className={mode === 'video' ? 'studio-mode-active' : ''} onClick={() => chooseMode('video')}>✦ <span><strong>Motion video</strong><small>{providerName(videoModel?.provider)} + Claude · recommended</small></span></button>
      <button type="button" aria-pressed={mode === 'image'} className={mode === 'image' ? 'studio-mode-active' : ''} onClick={() => chooseMode('image')}>◈ <span><strong>Image</strong><small>fal image generation</small></span></button>
    </div>
    <div className="studio-workflow" aria-label="Video workflow steps"><span className="workflow-step"><b>01</b> Direct the shot <i>Claude</i></span><span className="workflow-connector"/><span className="workflow-step"><b>02</b> Generate footage <i>{providerName(videoModel?.provider)}</i></span><span className="workflow-connector"/><span className="workflow-step"><b>03</b> Design motion <i>Claude</i></span><span className="workflow-connector"/><span className="workflow-step"><b>04</b> Render & save <i>MP4</i></span></div>
    <form className="image-form" onSubmit={submit}>
      <label htmlFor="visual-prompt">{mode === 'video' ? 'What should happen in the video?' : 'Describe your image'}</label>
      <textarea key={draft?.prompt ?? 'blank'} defaultValue={draft?.prompt ?? ''} id="visual-prompt" name="prompt" rows={4} maxLength={mode === 'video' ? 3000 : 4000} required placeholder={mode === 'video' ? 'Describe the product or subject, action, setting, mood and intended audience. Put any exact on-screen copy (headline, benefit, call to action) in quotes. Claude adds it as animated typography after the footage is made.' : 'Describe the subject, setting, mood, lighting and composition. Put any exact text you need in quotes.'}/>
      {draft && <p className="field-hint">Pre-filled from your content calendar. The finished video is saved against that calendar item.</p>}
      <p className="field-hint">{mode === 'video' ? 'Claude uses your project brand and audience to plan concise, timed overlays. The video provider generates a clean base clip without baked-in text.' : 'We create the image with only the exact quoted text you request; otherwise it stays text-free for cleaner results.'}</p>
      <div className="image-controls">
        <div><label htmlFor="aspect-ratio">Aspect ratio</label><select id="aspect-ratio" name="aspectRatio" value={aspectRatio} onChange={event => setAspectRatio(event.target.value)}>{(mode === 'image' ? ['1:1', '4:5', '9:16', '16:9', '3:2'] : videoModel?.aspectRatios ?? ['16:9', '9:16']).map(ratio => <option key={ratio}>{ratio}</option>)}</select></div>
        {mode === 'video' && videoModels.length > 0 && <div><label htmlFor="video-model">Video model</label><select id="video-model" name="modelKey" value={modelKey} onChange={event => chooseVideoModel(event.target.value)}>{videoModels.map(model => <option key={model.key} value={model.key}>{model.label} · ${model.usdPerSecond.toFixed(2)}/sec</option>)}</select></div>}
        {mode === 'video' && <div><label htmlFor="clip-duration">Clip length</label><select id="clip-duration" name="durationSeconds" value={clipSeconds} onChange={event => setClipSeconds(Number(event.target.value))}>{(videoModel?.durations ?? [6, 8]).map(seconds => <option key={seconds} value={seconds}>{seconds} seconds</option>)}</select></div>}
        <div className="cost-confirm"><strong>{mode === 'video' ? <>Estimated total: about ${videoEstimate.toFixed(2)} for {clipSeconds}s · {videoModel?.label ?? 'fal video'} at ${(videoModel?.usdPerSecond ?? 0).toFixed(2)}/sec, plus about $0.05 for Claude's direction and motion design{videoModel?.provider === 'Higgsfield' && '. Higgsfield rates here are starting rates; confirm them in your Higgsfield console'} · <a href={videoModel?.pricingUrl ?? 'https://fal.ai/pricing'} target="_blank" rel="noreferrer">pricing details</a></> : <>Estimated cost: about $0.03 for 1MP · <a href="https://fal.ai/models/fal-ai/flux-2-pro" target="_blank" rel="noreferrer">fal pricing</a></>}</strong><label><input type="checkbox" name="confirmCost" required/> I approve this estimated generation cost.</label></div>
        <button className="primary-button" disabled={busy}>{busy ? mode === 'video' ? 'Creating video…' : 'Generating…' : mode === 'video' ? 'Create motion video' : 'Generate image'} <span>→</span></button>
      </div>
    </form>
    {message && <p className="settings-success" role="status" aria-live="polite">{message}</p>}
    {generationError && <p className="creative-generation-error" role="alert">The generation did not finish. {generationError}</p>}
    <div className="asset-grid">{assets.map(asset => <div className="asset-card" key={asset.id}>{asset.assetType === 'video' ? <video src={asset.downloadUrl} controls preload="metadata" aria-label={asset.name}/> : <img src={asset.downloadUrl} alt={asset.name}/>}<span><a href={asset.downloadUrl} download>{asset.name}</a> · {asset.assetType}</span></div>)}{!assets.length && <p className="asset-empty">Your finished images and videos will appear here.</p>}</div>
    <div className="generation-history"><h3>Generation history</h3>{history.map(item => <article key={item.id}><div><strong>{item.operationType} · {item.status}</strong><span>{new Date(item.createdAt).toLocaleString()} · {item.provider}</span><p>{item.prompt}</p></div><span className="generation-status">{item.status === 'Completed' ? 'Ready' : item.status === 'Failed' ? 'Failed' : `${item.progressPercent}%`}</span></article>)}{!history.length && <p className="asset-empty">Your generation requests will be listed here.</p>}</div>
  </section>
}

function App() {
  const [active, setActive] = useState('Overview')
  const [showDialog, setShowDialog] = useState(false)
  const [notice, setNotice] = useState('')
  const [user, setUser] = useState<User | null>(null)
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [workspaceId, setWorkspaceId] = useState('')
  const [authMode, setAuthMode] = useState<'login' | 'register' | null>(null)
  const [busy, setBusy] = useState(false)
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [strategy, setStrategy] = useState<Strategy | null>(null)
  const [calendar, setCalendar] = useState<CalendarItem[]>([])
  const [pageError, setPageError] = useState('')
  const [assets, setAssets] = useState<Asset[]>([])
  const [editingContentId, setEditingContentId] = useState('')
  const [editingCopy, setEditingCopy] = useState('')
  const [rejectingContentId, setRejectingContentId] = useState('')
  const [rejectionReason, setRejectionReason] = useState('')
  const [usage, setUsage] = useState<UsageEntry[]>([])
  const [generationHistory, setGenerationHistory] = useState<GenerationHistoryEntry[]>([])
  const [studioDraft, setStudioDraft] = useState<StudioDraft | null>(null)
  const heroRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const hero = heroRef.current
    const path = hero?.querySelector<SVGPathElement>('.hero-orbit-path')
    if (!hero || !path || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const length = path.getTotalLength()
    path.style.strokeDasharray = `${length}`
    path.style.strokeDashoffset = `${length}`
    const animation = animate(path, { strokeDashoffset: [length, 0], autoplay: onScroll({ target: hero, sync: true }) })
    return () => { animation.revert() }
  }, [])

  async function refreshWorkspace() {
    const list = await api.workspaces()
    let selected = workspaces.find((item) => item.id === workspaceId) ?? list[0]
    if (!selected) {
      const created = await api.createWorkspace('My workspace')
      const updated = await api.workspaces()
      selected = updated.find((item) => item.id === created.id) ?? updated[0]
      setWorkspaces(updated)
    } else setWorkspaces(list)
    if (selected) {
      setWorkspaceId(selected.id)
      const rows = await api.projects(selected.id)
      setProjects(rows)
      if (!rows.some(p => p.id === selectedProjectId)) setSelectedProjectId(rows[0]?.id ?? '')
    }
  }

  useEffect(() => {
    api.me().then(async (current) => { setUser(current); await refreshWorkspace() }).catch((error) => {
      if (error instanceof ApiError && error.status === 401) setAuthMode('login')
      else setPageError(error instanceof Error ? error.message : 'Could not connect to Ad Manager.')
    })
  }, [])

  useEffect(() => {
    if (!selectedProjectId) { setStrategy(null); setCalendar([]); return }
    if (active === 'Strategy') api.strategy(selectedProjectId).then(setStrategy).catch(e => setPageError(e.message))
    if (active === 'Creative studio') {
      api.assets(selectedProjectId).then(setAssets).catch(e => setPageError(e.message))
      api.generations(selectedProjectId).then(setGenerationHistory).catch(e => setPageError(e.message))
    }
    if (active === 'Content calendar' || active === 'Overview') {
      const { from, to } = weekRange()
      api.calendar(selectedProjectId, from, to).then(setCalendar).catch(e => setPageError(e.message))
    }
    if (active === 'Overview') api.usage().then(setUsage).catch(e => setPageError(e.message))
  }, [active, selectedProjectId])

  async function generateStrategy() {
    if (!selectedProjectId) return
    setBusy(true); setPageError('')
    try { await api.generateStrategy(selectedProjectId); setStrategy(await api.strategy(selectedProjectId)) }
    catch (error) { setPageError(error instanceof Error ? error.message : 'Could not generate strategy.') }
    finally { setBusy(false) }
  }

  async function planCalendar() {
    if (!selectedProjectId) return
    setBusy(true); setPageError('')
    try { const { from, to } = weekRange(); await api.planCalendar(selectedProjectId, from); setCalendar(await api.calendar(selectedProjectId, from, to)) }
    catch (error) { setPageError(error instanceof Error ? error.message : 'Could not plan the calendar.') }
    finally { setBusy(false) }
  }

  async function approveStrategy() {
    if (!strategy) return
    setBusy(true); setPageError('')
    try { await api.approveStrategy(strategy.id); setStrategy({ ...strategy, isActive: true }) }
    catch (error) { setPageError(error instanceof Error ? error.message : 'Could not approve strategy.') }
    finally { setBusy(false) }
  }

  async function reloadCalendar() {
    if (!selectedProjectId) return
    const { from, to } = weekRange()
    setCalendar(await api.calendar(selectedProjectId, from, to))
  }

  async function contentAction(action: 'approve' | 'export', id: string) {
    setBusy(true); setPageError('')
    try {
      if (action === 'approve') await api.approveContent(id)
      else {
        const item = calendar.find(row => row.id === id)
        if (!item?.copy) throw new Error('Add copy before exporting this content.')
        await navigator.clipboard.writeText(item.copy)
        await api.exportContent(id)
      }
      await reloadCalendar()
    }
    catch (error) { setPageError(error instanceof Error ? error.message : 'Could not update content.') }
    finally { setBusy(false) }
  }

  async function saveContentCopy(id: string) {
    setBusy(true); setPageError('')
    try { await api.updateCopy(id, editingCopy); setEditingContentId(''); await reloadCalendar() }
    catch (error) { setPageError(error instanceof Error ? error.message : 'Could not save the copy.') }
    finally { setBusy(false) }
  }

  async function rejectContent(id:string) {
    setBusy(true); setPageError('')
    try { await api.rejectContent(id,rejectionReason); setRejectingContentId(''); setRejectionReason(''); await reloadCalendar() }
    catch (error) { setPageError(error instanceof Error?error.message:'Could not reject this content.') }
    finally { setBusy(false) }
  }

  async function submitProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (!workspaceId) { setNotice('Choose a workspace before creating a project.'); return }
    setBusy(true)
    try {
      const created = await api.createProject(workspaceId, String(form.get('name')), String(form.get('type')), String(form.get('description') ?? ''))
      setSelectedProjectId(created.id)
      await refreshWorkspace()
      setShowDialog(false)
      setNotice('Project created and saved.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not create the project.') }
    finally { setBusy(false) }
  }

  if (authMode) return <AuthScreen mode={authMode} onMode={setAuthMode} onSuccess={async () => { const current = await api.me(); setUser(current); setAuthMode(null); await refreshWorkspace() }} />

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview" aria-label="Ad Manager home">
          <span className="brand-mark">a<span>.</span></span>
          <span>admanager</span>
        </a>
        <div className="workspace-switcher">
          <div className="workspace-avatar">{workspaces[0]?.name?.[0] ?? 'W'}</div>
          <div className="workspace-copy"><strong>{workspaces[0]?.name ?? 'Workspace'}</strong><span>{user?.email ?? 'Personal workspace'}</span></div>
          <span className="chevron">⌄</span>
        </div>
        <p className="nav-caption">WORKSPACE</p>
        <nav aria-label="Main navigation">
          {navigation.map((item) => <button key={item.label} className={`nav-item ${active === item.label ? 'selected' : ''}`} onClick={() => setActive(item.label)}><span className="nav-icon">{item.icon}</span>{item.label}{item.label === 'Projects' && <span className="nav-count">{projects.length}</span>}</button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon">?</span><strong>Getting started</strong><p>{projects.length ? 'Keep your project profile and provider key up to date.' : 'Create a project to get started.'}</p><button onClick={() => setActive('Projects')}>{projects.length ? 'Edit project details' : 'Set up a project'} <span>→</span></button></div>
          <div className="profile"><div className="profile-avatar">{user?.email?.[0]?.toUpperCase() ?? 'U'}</div><div className="profile-copy"><strong>{user?.email ?? 'Your account'}</strong><span>Workspace member</span></div></div>
        </div>
      </aside>

      <main className="main-area" id="overview">
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> {active}</div><div className="top-actions"><span className="workspace-privacy">Private project workspace</span></div></header>
        <div className="content-wrap">
          <section className="welcome-row"><div><div className="date-line"><span className="status-dot"/> YOUR MARKETING WORKSPACE</div><h1>{active === 'Overview' ? 'Your workspace.' : active}</h1><p className="welcome-copy">Your ideas, strategy and content all start here.</p></div><button className="primary-button" onClick={() => { setShowDialog(true); setNotice('') }}><span>＋</span> Create project</button></section>

          <section ref={heroRef} className="setup-banner" onPointerMove={event => { if (event.pointerType !== 'touch') window.dispatchEvent(new CustomEvent('hero-pointer', { detail: { x: event.clientX, y: event.clientY } })) }} onPointerEnter={() => window.dispatchEvent(new CustomEvent('hero-pointer-visible', { detail: true }))} onPointerLeave={() => window.dispatchEvent(new CustomEvent('hero-pointer-visible', { detail: false }))}><ShaderBackdrop/><div className="banner-icon" aria-hidden="true">✳</div><div className="banner-copy"><strong>{projects.length ? 'Build out your project profile' : 'Let’s get your first project off the ground'}</strong><p>Tell Ad Manager about your business. Your strategy, content plan and creative will be tailored to each project.</p></div><button onClick={() => projects.length ? setActive('Projects') : (setShowDialog(true), setNotice(''))}>{projects.length ? 'Edit project details' : 'Set up a project'} <span>→</span></button><div className="banner-art" aria-hidden="true"><i/><i/><i/><i/></div><svg className="hero-orbit" viewBox="0 0 280 160" aria-hidden="true"><path className="hero-orbit-path" d="M8 132 C58 145 70 44 125 50 S188 143 264 21" fill="none"/></svg><MotionCursor/></section>

          <div className="section-heading"><div><h2>At a glance</h2><p>Current project activity and recorded usage.</p></div><span className="period-select">This month</span></div>
          <section className="metrics-grid" aria-label="Workspace metrics">
            <Metric title="Active projects" value={String(projects.filter((project) => !project.isArchived).length)} note="In this workspace" icon="▦" />
            <Metric title="Content planned" value={selectedProjectId ? String(calendar.length) : '—'} note={selectedProjectId ? 'Next 7 days' : 'Select a project'} icon="▤" />
            <Metric title="Needs your review" value={selectedProjectId ? String(calendar.filter(item => item.status === 'AwaitingApproval').length) : '—'} note="Awaiting approval" icon="✓" />
            <Metric title="AI usage this month" value={`$${usage.filter(item => new Date(item.createdAt) >= new Date(new Date().getFullYear(), new Date().getMonth(), 1)).reduce((total, item) => total + (item.estimatedCostUsd ?? 0), 0).toFixed(2)}`} note="Your own provider spend" icon="✳" />
          </section>

          {pageError && <div className="page-error" role="alert">{pageError}<button onClick={() => setPageError('')}>Dismiss</button></div>}
          {active === 'Strategy' ? <section className="panel feature-panel"><div className="feature-heading"><div><p className="dialog-kicker">PROJECT STRATEGY</p><h2>{strategy ? `Strategy · version ${strategy.version}` : 'Build your marketing strategy'}</h2><p>Grounded in this project’s brand, audience and goals. Estimated provider cost: about $0.05 per request.</p></div><button className="primary-button" disabled={!selectedProjectId || busy} onClick={generateStrategy}>{busy ? 'Generating…' : strategy ? 'Regenerate strategy' : 'Generate strategy'}</button></div>{!selectedProjectId ? <EmptyFeature text="Create a project to generate its strategy."/> : strategy ? <><div className="strategy-grid">{[['Positioning',strategy.positioning],['Audience',strategy.audienceAnalysis],['Pain points',strategy.painPoints],['Value proposition',strategy.valueProposition],['Objectives',strategy.objectives],['Platform strategy',strategy.platformStrategy],['Brand voice',strategy.brandVoice],['Growth',strategy.growthStrategy],['Acquisition',strategy.acquisitionStrategy],['Engagement',strategy.engagementStrategy],['Conversion',strategy.conversionStrategy],['Recommended formats',strategy.recommendedFormats]].map(([label,value])=><article key={label}><h3>{label}</h3><p>{value}</p></article>)}</div><div className="pillar-list"><h3>Content pillars</h3>{strategy.pillars.map(p=><div key={p.id} className="pillar-row"><strong>{p.name}</strong><span>{p.description}</span><b>{p.percentage}%</b></div>)}</div><div className="feature-actions"><span>{strategy.isActive?'Approved strategy':'Draft · Review before using'}</span>{!strategy.isActive&&<button className="primary-button" disabled={busy} onClick={approveStrategy}>Approve strategy</button>}</div></> : <EmptyFeature text="Add your business basics, then generate a tailored strategy."/>}</section>
            : active === 'Content calendar' ? <section className="panel feature-panel">
                <div className="feature-heading"><div><p className="dialog-kicker">CONTENT OPERATIONS</p><h2>This week’s calendar</h2><p>AI plans native content slots around your goals. Estimated provider cost: about $0.03 per request.</p></div><button className="primary-button" disabled={!selectedProjectId || busy} onClick={planCalendar}>{busy ? 'Planning…' : 'Plan this week'}</button></div>
                {selectedProjectId && <ContentPackForm projectId={selectedProjectId} onCreated={reloadCalendar} onError={setPageError}/>}
                {!selectedProjectId ? <EmptyFeature text="Create a project before planning content."/> : calendar.length ? <div className="calendar-list">{calendar.map(item => <article className="calendar-row" key={item.id}>
                  <div className="calendar-date">{item.scheduledAt ? new Date(item.scheduledAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }) : 'Unscheduled'}</div>
                  <div className="calendar-copy"><strong>{item.title}</strong><span>{item.platform} · {item.format ?? item.category ?? 'Post'} · {item.status}{item.sourceContentItemId ? ' · repurposed from the article' : ''}</span>
                    {editingContentId === item.id ? <><textarea aria-label={`Edit copy for ${item.title}`} value={editingCopy} onChange={e => setEditingCopy(e.target.value)} rows={5}/><div className="calendar-actions"><button disabled={busy} onClick={() => void saveContentCopy(item.id)}>Save copy</button><button onClick={() => setEditingContentId('')}>Cancel</button></div></> : item.copy && <p>{item.copy}</p>}
                    {rejectingContentId === item.id && <><textarea aria-label={`Reason for rejecting ${item.title}`} value={rejectionReason} onChange={e => setRejectionReason(e.target.value)} rows={2} placeholder="Why should this recommendation be rejected?"/><div className="calendar-actions"><button disabled={busy || !rejectionReason.trim()} onClick={() => void rejectContent(item.id)}>Confirm rejection</button><button onClick={() => { setRejectingContentId(''); setRejectionReason('') }}>Cancel</button></div></>}
                    <div className="calendar-actions">{editingContentId !== item.id && <button onClick={() => { setEditingContentId(item.id); setEditingCopy(item.copy ?? '') }}>Edit copy</button>}{!['Approved', 'Exported', 'Rejected'].includes(item.status) && <><button disabled={busy} onClick={() => void contentAction('approve', item.id)}>Approve</button><button onClick={() => { setRejectingContentId(item.id); setRejectionReason('') }}>Reject</button></>}{item.status === 'Approved' && <button disabled={busy} onClick={() => void contentAction('export', item.id)}>Copy & mark exported</button>}{videoPromptOf(item) && <button onClick={() => { setStudioDraft({ prompt: videoPromptOf(item) ?? '', contentItemId: item.id }); setActive('Creative studio') }}>Make video</button>}</div>
                    {item.brief && <details className="calendar-brief"><summary>{videoPromptOf(item) ? 'Hooks, script and video prompt' : 'Notes for this item'}</summary><p>{item.brief}</p></details>}
                  </div>
                </article>)}</div> : <EmptyFeature text="No content is planned for this week yet."/>}
              </section>
            : active === 'Projects' ? <ProjectSetupPanel projectId={selectedProjectId} onError={setPageError}/>
            : active === 'Campaigns' ? <CampaignsPanel projectId={selectedProjectId} onError={setPageError}/>
            : active === 'Analytics' ? <AnalyticsPanel projectId={selectedProjectId} onError={setPageError}/>
            : active === 'Creative studio' ? !selectedProjectId ? <section className="panel feature-panel"><EmptyFeature text="Create a project before generating creative assets."/></section> : <CreativeStudioPanel projectId={selectedProjectId} assets={assets} history={generationHistory} draft={studioDraft} onDraftUsed={() => setStudioDraft(null)} onRefresh={async () => { setAssets(await api.assets(selectedProjectId)); setGenerationHistory(await api.generations(selectedProjectId)) }} onError={setPageError}/>
            : active === 'Settings' ? <SettingsPanel onError={setPageError}/>
            : <section className="lower-grid"><div className="panel projects-panel"><div className="panel-heading"><div><h2>Your projects</h2><p>Each project has its own strategy and brand.</p></div><button className="text-button" onClick={() => setActive('Projects')}>View all <span>→</span></button></div>{projects.length ? <div className="project-list">{projects.map(project => <button key={project.id} className={`project-row ${selectedProjectId===project.id?'project-row-active':''}`} onClick={() => {setSelectedProjectId(project.id);setActive('Overview')}}><span className="project-symbol">{project.name.slice(0,1).toUpperCase()}</span><span className="project-row-copy"><strong>{project.name}</strong><span>{project.type} · {project.isArchived ? 'Archived' : 'Active'}</span></span><span className="check-arrow">→</span></button>)}</div> : <div className="empty-projects"><div className="empty-illustration"><div className="empty-sheet"><span/><span/><span/><b>＋</b></div><div className="spark spark-a">✳</div><div className="spark spark-b">✦</div></div><strong>No projects yet</strong><p>Create your first project to build a marketing strategy and plan content around your goals.</p><button className="secondary-button" onClick={() => { setShowDialog(true); setNotice('') }}>Create your first project <span>→</span></button></div>}</div>
            <div className="panel checklist-panel"><div className="panel-heading"><div><h2>Getting started</h2><p>A few steps to make this workspace yours.</p></div><span className="progress-label">{projects.length? '1':'0'} of 3</span></div><div className="checklist"><ChecklistItem icon="01" title="Create a project" detail="Add your business and goals" onClick={() => setShowDialog(true)} /><ChecklistItem icon="02" title="Add your brand details" detail="Set your voice, colors and audience" /><ChecklistItem icon="03" title="Connect an AI provider" detail="Use your own API key" onClick={()=>setActive('Settings')}/></div><div className="checklist-foot"><span className="lock-icon">♧</span> Your provider keys are private to you.</div></div></section>}

          <footer className="footer"><span>Ad Manager <span className="footer-dot">·</span> Your marketing, in one place.</span><button className="logout-button" onClick={async () => { await api.logout(); setUser(null); setAuthMode('login') }}>Sign out</button><span>Built for thoughtful growth <span className="heart">♥</span></span></footer>
        </div>
      </main>

      {showDialog && <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowDialog(false) }}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><button className="dialog-close" onClick={() => setShowDialog(false)} aria-label="Close">×</button><div className="dialog-mark">＋</div><p className="dialog-kicker">NEW PROJECT</p><h2 id="dialog-title">Start with the basics</h2><p className="dialog-intro">You can add your brand, audience and goals at any time.</p><form onSubmit={submitProject}><label htmlFor="project-name">Project name <span>Required</span></label><input id="project-name" name="name" placeholder="e.g. Northstar Coffee" required maxLength={200}/><label htmlFor="project-type">What best describes it?</label><select id="project-type" name="type" defaultValue="Startup"><option value="Startup">Startup</option><option value="Software">Software</option><option value="PersonalBrand">Personal brand</option><option value="Ecommerce">E-commerce</option><option value="Service">Service</option><option value="PhysicalProduct">Physical product</option><option value="Education">Education</option><option value="Event">Event</option><option value="Organization">Organization</option><option value="MobileApp">Mobile app</option></select><label htmlFor="project-description">A little about it <span>Optional</span></label><textarea id="project-description" name="description" rows={3} placeholder="What do you offer, and who is it for?"/>{notice && <div className="form-notice" role="status">{notice}</div>}<div className="dialog-actions"><button type="button" className="cancel-button" onClick={() => setShowDialog(false)}>Cancel</button><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Create project'} <span>→</span></button></div></form></section></div>}
    </div>
  )
}

function Metric({ title, value, note, icon }: { title: string; value: string; note: string; icon: string }) { return <article className="metric-card"><div className="metric-top"><span>{title}</span><span className="metric-icon">{icon}</span></div><strong className="metric-value">{value}</strong><span className="metric-note">{note}</span></article> }
function ChecklistItem({ icon, title, detail, onClick }: { icon: string; title: string; detail: string; onClick?: () => void }) { return <button className="check-item" onClick={onClick}><span className="check-number">{icon}</span><span className="check-copy"><strong>{title}</strong><span>{detail}</span></span><span className="check-arrow">→</span></button> }
function EmptyFeature({ text }: { text: string }) { return <div className="feature-empty"><div className="empty-illustration"><div className="empty-sheet"><span/><span/><span/><b>＋</b></div><div className="spark spark-a">✳</div></div><strong>Nothing here yet</strong><p>{text}</p></div> }

function ContentPackForm({ projectId, onCreated, onError }: { projectId: string; onCreated: () => Promise<void>; onError: (error: string) => void }) {
  const [topics, setTopics] = useState([{ title: '', notes: '' }])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  function update(index: number, patch: Partial<{ title: string; notes: string }>) { setTopics(rows => rows.map((row, position) => position === index ? { ...row, ...patch } : row)) }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const filled = topics.filter(row => row.title.trim())
    if (!filled.length) return
    setBusy(true); setMessage(''); onError('')
    try {
      const result = await api.contentPack(projectId, weekRange().from, filled.map(row => ({ title: row.title.trim(), notes: row.notes.trim() || null })))
      await onCreated()
      setTopics([{ title: '', notes: '' }])
      setMessage(`Created ${result.created} items for this week. Review, edit and approve them below.`)
    } catch (error) { onError(error instanceof Error ? error.message : 'Could not build the content pack.') }
    finally { setBusy(false) }
  }
  return <form className="content-pack" onSubmit={submit}>
    <div><h3>Weekly content pack</h3><p>Add up to 5 topics. Each becomes a website article plus LinkedIn, WhatsApp and Instagram versions, with hooks, a video script and a video prompt for the reel. Estimated provider cost: about $0.15 per request.</p></div>
    {topics.map((row, index) => <div className="pack-topic" key={index}>
      <label>Topic {index + 1}<input value={row.title} maxLength={200} onChange={event => update(index, { title: event.target.value })} placeholder="e.g. Three ways students can use AI for research"/></label>
      <label>Notes for the writer <span>Optional</span><input value={row.notes} maxLength={1000} onChange={event => update(index, { notes: event.target.value })} placeholder="Angle, tool names or links to cover"/></label>
      {topics.length > 1 && <button type="button" className="secondary-button" onClick={() => setTopics(rows => rows.filter((_, position) => position !== index))}>Remove</button>}
    </div>)}
    <div className="calendar-actions">
      {topics.length < 5 && <button type="button" onClick={() => setTopics(rows => [...rows, { title: '', notes: '' }])}>Add topic</button>}
      <button className="primary-button" disabled={busy || !topics.some(row => row.title.trim())}>{busy ? 'Building the pack…' : 'Build content pack'}</button>
    </div>
    {message && <p className="settings-success" role="status" aria-live="polite">{message}</p>}
  </form>
}

function ProjectSetupPanel({ projectId, onError }: { projectId: string; onError: (error: string) => void }) {
  const [project, setProject] = useState<import('./api').ProjectDetail | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  async function load() { if (!projectId) return; try { setProject(await api.project(projectId)) } catch (e) { onError(e instanceof Error ? e.message : 'Could not load project details.') } }
  useEffect(() => { setProject(null); void load() }, [projectId])
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!project) return
    const form = new FormData(event.currentTarget); setBusy(true); setNotice(''); onError('')
    const val = (key: string) => String(form.get(key) ?? '').trim() || null
    try {
      await api.updateOnboarding(project.id, { description: val('description'), industry: val('industry'), website: val('website'), targetAudienceSummary: val('audience'), objectivesSummary: val('objectives'), brandIdentityNotes: val('brandNotes'), marketingBudget: val('budget') ? Number(form.get('budget')) : null, preferredPostsPerWeek: val('frequency') ? Number(form.get('frequency')) : null })
      await api.updateBrand(project.id, { primaryColor: val('primaryColor'), secondaryColor: val('secondaryColor'), accentColor: val('accentColor'), typography: val('typography'), personality: val('personality'), toneOfVoice: val('tone'), preferredAdStyles: val('adStyles') })
      await load(); setNotice('Project profile saved.')
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save project details.') }
    finally { setBusy(false) }
  }
  if (!projectId) return <section className="panel feature-panel"><EmptyFeature text="Create a project to add business, audience and brand details."/></section>
  if (!project) return <section className="panel feature-panel">Loading project details…</section>
  return <section className="panel feature-panel"><div className="feature-heading"><div><p className="dialog-kicker">PROJECT SETUP</p><h2>{project.name}</h2><p>Complete the profile that strategy and creative generation use.</p></div></div>{project.missingInformation.length>0&&<div className="missing-info"><strong>Still useful to add</strong>{project.missingInformation.map(item=><p key={item.field}><b>{item.field}</b> — {item.whyItMatters}</p>)}</div>}<form className="project-setup-form" onSubmit={save}><label>Description<textarea name="description" defaultValue={project.description??''} rows={2}/></label><div className="form-columns"><label>Industry<input name="industry" defaultValue={project.industry??''}/></label><label>Website<input name="website" type="url" placeholder="https://" defaultValue={project.website??''}/></label></div><label>Target audience<textarea name="audience" defaultValue={project.targetAudienceSummary??''} rows={2} placeholder="Who do you serve?"/></label><label>Objectives<textarea name="objectives" defaultValue={project.objectivesSummary??''} rows={2} placeholder="What business outcomes matter?"/></label><label>Brand identity notes<textarea name="brandNotes" defaultValue={project.brandIdentityNotes??''} rows={2}/></label><div className="form-columns"><label>Monthly marketing budget (USD)<input name="budget" type="number" min="0" step="0.01" defaultValue={project.marketingBudget??''}/></label><label>Posts per week (1–7)<input name="frequency" type="number" min="1" max="7" defaultValue={project.preferredPostsPerWeek??''}/></label></div><h3 className="form-section-title">Brand profile</h3><div className="form-columns"><label>Primary color<input name="primaryColor" type="color" defaultValue={project.brand?.primaryColor??'#507653'}/></label><label>Secondary color<input name="secondaryColor" type="color" defaultValue={project.brand?.secondaryColor??'#e8eee5'}/></label><label>Accent color<input name="accentColor" type="color" defaultValue={project.brand?.accentColor??'#d5b565'}/></label><label>Typography<input name="typography" defaultValue={project.brand?.typography??''}/></label></div><label>Personality<input name="personality" defaultValue={project.brand?.personality??''}/></label><label>Tone of voice<textarea name="tone" defaultValue={project.brand?.toneOfVoice??''} rows={2}/></label><label>Preferred ad styles<input name="adStyles" defaultValue={project.brand?.preferredAdStyles??''}/></label>{notice&&<p className="settings-success" role="status">{notice}</p>}<button className="primary-button" disabled={busy}>{busy?'Saving…':'Save project profile'}</button></form></section>
}

function CampaignsPanel({ projectId, onError }: { projectId:string; onError:(error:string)=>void }) {
  const [campaigns,setCampaigns]=useState<Campaign[]>([])
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  async function load(){if(!projectId){setCampaigns([]);return}try{setCampaigns(await api.campaigns(projectId))}catch(e){onError(e instanceof Error?e.message:'Could not load campaigns.')}}
  useEffect(()=>{void load()},[projectId])
  async function submit(event:React.FormEvent<HTMLFormElement>){event.preventDefault();const formElement=event.currentTarget;const form=new FormData(formElement);setBusy(true);setNotice('');onError('');try{await api.createCampaign(projectId,String(form.get('name')),String(form.get('objective')),String(form.get('kpis')??''),form.get('budget')?Number(form.get('budget')):null);await load();formElement.reset();setNotice('Campaign saved.')}catch(e){onError(e instanceof Error?e.message:'Could not save campaign.')}finally{setBusy(false)}}
  if(!projectId)return <section className="panel feature-panel"><EmptyFeature text="Select a project before creating a campaign."/></section>
  return <section className="panel feature-panel"><div className="feature-heading"><div><p className="dialog-kicker">MARKETING OPERATIONS</p><h2>Campaigns</h2><p>Define a focused objective, success measures and a budget.</p></div></div><form className="campaign-form" onSubmit={submit}><label>Campaign name<input name="name" required maxLength={200} placeholder="Spring product launch"/></label><label>Objective<textarea name="objective" required maxLength={2000} rows={2} placeholder="What should this campaign achieve?"/></label><div className="form-columns"><label>Key performance indicators<input name="kpis" placeholder="Leads, sign-ups, reach…" maxLength={500}/></label><label>Budget (USD)<input name="budget" type="number" min="0" step="0.01"/></label></div><button className="primary-button" disabled={busy}>{busy?'Saving…':'Create campaign'}</button></form>{notice&&<p className="settings-success" role="status">{notice}</p>}<div className="campaign-list">{campaigns.map(campaign=><article key={campaign.id}><div><strong>{campaign.name}</strong><p>{campaign.objective}</p><span>{campaign.kpis?`KPIs: ${campaign.kpis}`:'No KPIs added'}{campaign.budget!==null?` · Budget $${campaign.budget.toFixed(2)}`:''}</span></div></article>)}{!campaigns.length&&<p className="asset-empty">No campaigns for this project yet.</p>}</div></section>
}

function AnalyticsPanel({ projectId, onError }: { projectId: string; onError: (error: string) => void }) {
  const [rows, setRows] = useState<import('./api').AnalyticsMetric[]>([])
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [metricName, setMetricName] = useState('')
  async function load() { if (!projectId) { setRows([]); return }; try { setRows(await api.analytics(projectId)) } catch (e) { onError(e instanceof Error ? e.message : 'Could not load analytics.') } }
  useEffect(() => { void load() }, [projectId])
  const metrics = useMemo(() => [...new Set(rows.map(row => row.metricName))], [rows])
  const chosenMetric = metrics.includes(metricName) ? metricName : metrics[0] ?? ''
  const chartRows = useMemo(() => rows.filter(row => row.metricName === chosenMetric).map(row => ({ date: new Date(row.periodStart), value: row.metricValue })).sort((a, b) => a.date.getTime() - b.date.getTime()), [rows, chosenMetric])
  async function submit(event: React.FormEvent<HTMLFormElement>) { event.preventDefault(); const form=new FormData(event.currentTarget); setBusy(true); setNotice(''); onError(''); try { await api.recordMetric(projectId,{ platform:String(form.get('platform')), metricName:String(form.get('metricName')), metricValue:Number(form.get('value')), periodStart:new Date(String(form.get('periodStart'))).toISOString(), periodEnd:new Date(String(form.get('periodEnd'))).toISOString(), notes:String(form.get('notes')??'')||null }); await load(); event.currentTarget.reset(); setNotice('Metric recorded as manually entered data.') } catch(e) { onError(e instanceof Error?e.message:'Could not record metric.') } finally { setBusy(false) } }
  function exportVideo() {
    if (chartRows.length < 2 || !('MediaRecorder' in window)) return
    setExporting(true); setNotice('Preparing a short video from the recorded values…')
    const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720
    const ctx = canvas.getContext('2d'); if (!ctx) { setExporting(false); return }
    const stream = canvas.captureStream(30)
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type))
    if (!mimeType) { stream.getTracks().forEach(track => track.stop()); setExporting(false); setNotice('Video export is not supported by this browser.'); return }
    const recorder = new MediaRecorder(stream, { mimeType }); const chunks: BlobPart[] = []
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    recorder.onstop = () => { const url = URL.createObjectURL(new Blob(chunks, { type: mimeType })); const link = document.createElement('a'); link.href = url; link.download = `ad-manager-${chosenMetric.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.webm`; link.click(); URL.revokeObjectURL(url); stream.getTracks().forEach(track => track.stop()); setExporting(false); setNotice('Video downloaded. It contains the manually recorded values shown in this chart.') }
    const started = performance.now(); const duration = 4200; const max = Math.max(...chartRows.map(row => row.value), 1); const min = Math.min(...chartRows.map(row => row.value), 0); const range = Math.max(1, max - min)
    recorder.start()
    const draw = (now: number) => {
      const progress = Math.min(1, (now - started) / duration); const count = Math.max(2, Math.ceil(progress * chartRows.length)); const left = 110, top = 145, width = 1060, height = 440
      ctx.fillStyle = '#f5f7f3'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#163e2c'; ctx.font = '600 28px DM Sans, sans-serif'; ctx.fillText('AD MANAGER  /  PROJECT ANALYTICS', left, 72); ctx.font = '700 42px Manrope, sans-serif'; ctx.fillText(chosenMetric, left, 124)
      ctx.strokeStyle = '#dfe7de'; ctx.lineWidth = 2; for (let i = 0; i < 5; i++) { const y = top + i * height / 4; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke() }
      ctx.strokeStyle = '#397950'; ctx.lineWidth = 7; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.beginPath()
      chartRows.slice(0, count).forEach((point, index) => { const x = left + (chartRows.length === 1 ? 0 : index / (chartRows.length - 1)) * width; const y = top + height - ((point.value - min) / range) * height; if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) }); ctx.stroke()
      ctx.fillStyle = '#526356'; ctx.font = '500 18px DM Sans, sans-serif'; chartRows.forEach((point, index) => { const x = left + index / (chartRows.length - 1) * width; ctx.fillText(point.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), x - 28, top + height + 38) })
      ctx.fillStyle = '#78867b'; ctx.font = '16px DM Sans, sans-serif'; ctx.fillText('Observed data · manually entered', left, 670)
      if (progress < 1) requestAnimationFrame(draw); else setTimeout(() => recorder.stop(), 400)
    }
    requestAnimationFrame(draw)
  }
  if (!projectId) return <section className="panel feature-panel"><EmptyFeature text="Select a project before recording performance metrics."/></section>
  return <section className="panel feature-panel"><div className="feature-heading"><div><p className="dialog-kicker">MEASURED PERFORMANCE</p><h2>Project analytics</h2><p>Manual entries are clearly labeled until a supported data connection is available.</p></div></div><form className="analytics-form" onSubmit={submit}><label>Platform<select name="platform"><option>Instagram</option><option>TikTok</option><option>LinkedIn</option><option>Facebook</option><option>X</option><option>YouTube</option><option>WhatsApp</option></select></label><label>Metric<input name="metricName" placeholder="Reach, clicks, conversions…" required maxLength={100}/></label><label>Value<input name="value" type="number" min="0" step="any" required/></label><label>Period start<input name="periodStart" type="date" required/></label><label>Period end<input name="periodEnd" type="date" required/></label><label>Notes<input name="notes" maxLength={1000}/></label><button className="primary-button" disabled={busy}>{busy?'Saving…':'Record metric'}</button></form>{notice&&<p className="settings-success" role="status">{notice}</p>}<section className="analytics-chart-card" aria-label={`${chosenMetric || 'Performance'} chart`}><div className="analytics-chart-heading"><div><span>RECORDED TREND</span><h3>{chosenMetric || 'Your metrics'}</h3><p>{chartRows.length ? `${chartRows.length} recorded observations · manual data` : 'Record at least two values to see a trend.'}</p></div><div className="chart-tools">{metrics.length > 1 && <label>Metric<select aria-label="Choose a metric to chart" value={chosenMetric} onChange={event => setMetricName(event.target.value)}>{metrics.map(name => <option key={name}>{name}</option>)}</select></label>}<button className="secondary-button" type="button" disabled={exporting || chartRows.length < 2 || !('MediaRecorder' in window)} onClick={exportVideo}>{exporting ? 'Rendering video…' : 'Export video'}</button></div></div>{chartRows.length >= 2 ? <LineChart data={chartRows} xDataKey="date" aspectRatio="3.3 / 1" margin={{ top: 26, right: 30, bottom: 46, left: 36 }} yScaleDomainMax={Math.max(...chartRows.map(point => point.value), 1)}><Grid horizontal numTicksRows={4} stroke="var(--chart-grid)" strokeDasharray="2,5"/><Line dataKey="value" stroke="#397950" strokeWidth={3} glow={{ blur: 8, opacity: 0.12 }} showMarkers markers={{ radius: 4 }}/><XAxis numTicks={5}/></LineChart> : <div className="chart-empty"><span aria-hidden="true">↗</span><strong>Not enough observations yet</strong><p>Add a second period for this metric to reveal its trend.</p></div>}</section><div className="analytics-table"><div className="analytics-row analytics-head"><span>Metric</span><span>Value</span><span>Platform</span><span>Period</span><span>Source</span></div>{rows.map(row=><div className="analytics-row" key={row.id}><span>{row.metricName}{row.notes&&<small>{row.notes}</small>}</span><strong>{row.metricValue.toLocaleString()}</strong><span>{row.platform}</span><span>{new Date(row.periodStart).toLocaleDateString()} – {new Date(row.periodEnd).toLocaleDateString()}</span><span className="source-label">{row.dataSource==='Manual'?'Observed · manual':'Observed'}</span></div>)}{!rows.length&&<p className="asset-empty">No metrics recorded for this project yet.</p>}</div></section>
}

function SettingsPanel({ onError }: { onError: (error: string) => void }) {
  const [keys, setKeys] = useState<{provider:string;lastFour:string}[]>([])
  const [provider, setProvider] = useState('Anthropic')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function load() { try { setKeys(await api.providerKeys()) } catch(e) { onError(e instanceof Error?e.message:'Could not load provider keys.') } }
  useEffect(()=>{void load()},[])
  async function save(event: React.FormEvent<HTMLFormElement>) { event.preventDefault(); setBusy(true); setMessage(''); onError(''); try { await api.saveProviderKey(provider,apiKey); setApiKey(''); await load(); setMessage(`${provider} key saved securely.`) } catch(e) { onError(e instanceof Error?e.message:'Could not save key.') } finally { setBusy(false) } }
  async function remove(name:string) { setBusy(true); setMessage(''); try { await api.deleteProviderKey(name); await load(); setMessage(`${name} key removed.`) } catch(e) { onError(e instanceof Error?e.message:'Could not remove key.') } finally { setBusy(false) } }
  return <section className="panel feature-panel"><div className="feature-heading"><div><p className="dialog-kicker">ACCOUNT SETTINGS</p><h2>AI and media provider keys</h2><p>Each provider request uses your account and your own billing.</p></div></div><div className="settings-content"><div className="settings-explainer"><span className="lock-icon">♧</span><div><strong>Your keys stay private</strong><p>Keys are encrypted on the server and shown here only by their last four characters. Workspace members and owners cannot view them.</p></div></div><p className="provider-support-note">Text generation currently uses Anthropic. OpenAI and Gemini key storage is available, but their generation adapters are not connected yet. Image generation uses fal. Video footage uses fal or Higgsfield, whichever model you choose in the Creative studio.</p><form className="provider-form" onSubmit={save}><label htmlFor="provider">Provider</label><select id="provider" value={provider} onChange={e=>setProvider(e.target.value)}><option>Anthropic</option><option>OpenAi</option><option>Gemini</option><option>Fal</option><option>Higgsfield</option></select><label htmlFor="provider-key">API key</label><input id="provider-key" type="password" autoComplete="new-password" value={apiKey} onChange={e=>setApiKey(e.target.value)} placeholder={provider === 'Higgsfield' ? 'KEY_ID:KEY_SECRET' : 'Paste your provider key'} required minLength={8}/><button className="primary-button" disabled={busy}>{busy?'Saving…':'Save key'} <span>→</span></button></form>{provider === 'Higgsfield' && <p className="provider-support-note">Create a key in the Higgsfield API console (console.higgsfield.ai) and paste it here as KEY_ID:KEY_SECRET. The Higgsfield API has its own US dollar balance and is billed separately from any higgsfield.ai plan.</p>}{message&&<p className="settings-success" role="status">{message}</p>}<SpendingLimitPanel onError={onError}/><div className="connected-keys"><h3>Connected providers</h3>{keys.length?keys.map(key=><div className="key-row" key={key.provider}><span className="provider-dot"/><strong>{key.provider}</strong><span>•••• {key.lastFour}</span><button disabled={busy} onClick={()=>remove(key.provider)}>Remove</button></div>):<p>No provider keys connected. Connect Anthropic for text generation, and fal or Higgsfield for video.</p>}</div></div></section>
}

function SpendingLimitPanel({ onError }: { onError: (error:string)=>void }) {
  const [limit,setLimit]=useState<{softLimitUsd:number|null;hardLimitUsd:number|null}>({softLimitUsd:null,hardLimitUsd:null})
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  useEffect(()=>{api.spendingLimit().then(setLimit).catch(e=>onError(e instanceof Error?e.message:'Could not load spending limits.'))},[])
  async function save(event:React.FormEvent<HTMLFormElement>){event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setNotice('');onError('');const soft=Number(form.get('soft')),hard=Number(form.get('hard'));try{await api.setSpendingLimit(soft,hard);setLimit({softLimitUsd:soft,hardLimitUsd:hard});setNotice('Monthly limit saved.')}catch(e){onError(e instanceof Error?e.message:'Could not save the limit.')}finally{setBusy(false)}}
  return <div className="spending-limits"><h3>Monthly AI and media budget</h3><p>Soft limits warn you; hard limits stop new paid requests.</p><form onSubmit={save}><label>Soft limit (USD)<input name="soft" type="number" min="0" step="0.01" required value={limit.softLimitUsd??''} onChange={e=>setLimit(current=>({...current,softLimitUsd:e.target.value===''?null:Number(e.target.value)}))}/></label><label>Hard limit (USD)<input name="hard" type="number" min="0" step="0.01" required value={limit.hardLimitUsd??''} onChange={e=>setLimit(current=>({...current,hardLimitUsd:e.target.value===''?null:Number(e.target.value)}))}/></label><button className="secondary-button" disabled={busy}>{busy?'Saving…':'Save limits'}</button></form>{notice&&<span className="settings-success" role="status">{notice}</span>}{limit.hardLimitUsd===null&&<small>No monthly spending limits set.</small>}</div>
}

function AuthScreen({ mode, onMode, onSuccess }: { mode: 'login' | 'register'; onMode: (mode: 'login' | 'register') => void; onSuccess: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setSaving(true)
    const form = new FormData(event.currentTarget)
    try {
      const email = String(form.get('email')); const password = String(form.get('password'))
      if (mode === 'register') await api.register(email, password, String(form.get('workspace')))
      else await api.login(email, password)
      await onSuccess()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Sign-in failed.') }
    finally { setSaving(false) }
  }
  return <main className="auth-screen"><section className="auth-card"><a className="brand auth-brand" href="#"><span className="brand-mark">a<span>.</span></span><span>admanager</span></a><p className="dialog-kicker">YOUR MARKETING WORKSPACE</p><h1>{mode === 'login' ? 'Welcome back.' : 'Build your workspace.'}</h1><p className="dialog-intro">{mode === 'login' ? 'Sign in to continue to your projects.' : 'Create your account to get started.'}</p><form onSubmit={submit}><label htmlFor="auth-email">Email</label><input id="auth-email" name="email" type="email" autoComplete="email" required/><label htmlFor="auth-password">Password</label><input id="auth-password" name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 10 : undefined} required/>{mode === 'register' && <><label htmlFor="auth-workspace">Workspace name</label><input id="auth-workspace" name="workspace" defaultValue="My workspace" required maxLength={200}/><small>Use at least 10 characters with uppercase, lowercase, number and symbol.</small></>}{error && <div className="form-notice" role="alert">{error}</div>}<button className="primary-button auth-submit" disabled={saving}>{saving ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} <span>→</span></button></form><p className="auth-switch">{mode === 'login' ? 'New to Ad Manager?' : 'Already have an account?'} <button onClick={() => { setError(''); onMode(mode === 'login' ? 'register' : 'login') }}>{mode === 'login' ? 'Create account' : 'Sign in'}</button></p></section></main>
}

export default App
