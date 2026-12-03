/**
 * Client half: the settings card.
 *
 * Registers one card into the shared "plugin settings" list so the user can
 * enter the API key and the spend limits. The card talks to the Host half's
 * `/plugins/dsh-scapi-media/*` routes; it never holds the key beyond the moment
 * the user submits it.
 */
window.__ModuleLoader__.load({
  id: 'dsh-scapi-media',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const BASE = '/plugins/dsh-scapi-media'
    const SECTION_SLOT = 'settings.section'
    const SECTION_ID = 'plugin-settings'
    const SECTION_LABEL = '\u63d2\u4ef6\u8bbe\u7f6e'
    const ITEM_SLOT = 'plugin-settings.item'
    const ITEM_ID = 'dsh-scapi-media'

    const STRINGS = {
      zh: {
        cardTitle: 'SCAPI \u5a92\u4f53\u751f\u6210',
        cardSubtitle: '\u901a\u8fc7 api.scapi.net \u751f\u6210\u56fe\u7247\u4e0e\u89c6\u9891',
        keyHeading: 'API \u5bc6\u94a5',
        keyHint: '\u4fdd\u5b58\u5728 DSH \u51ed\u8bc1\u5e93\u4e2d\uff0c\u4e0d\u4f1a\u5199\u5165\u4efb\u4f55\u914d\u7f6e\u6587\u4ef6\u3002',
        keyConfigured: '\u5df2\u914d\u7f6e',
        keyNotConfigured: '\u672a\u914d\u7f6e',
        keySource: '\u6765\u6e90\uff1a{source}',
        keyPlaceholder: '\u7c98\u8d34 api.scapi.net/user/key \u9875\u9762\u4e0a\u7684\u5bc6\u94a5',
        keySave: '\u4fdd\u5b58\u5bc6\u94a5',
        keySaving: '\u4fdd\u5b58\u4e2d\u2026',
        keyClear: '\u79fb\u9664\u5bc6\u94a5',
        keyClearing: '\u79fb\u9664\u4e2d\u2026',
        keyCancel: '\u53d6\u6d88',
        keyEdit: '\u586b\u5199\u5bc6\u94a5',
        signup: '\u6ce8\u518c\u8d26\u53f7',
        keyPage: '\u83b7\u53d6 API \u5bc6\u94a5',
        limitsHeading: '\u82b1\u8d39\u4e0a\u9650',
        limitsHint: '\u91d1\u989d\u5355\u4f4d\u4e3a\u4eba\u6c11\u5e01\u5143\u3002\u9884\u4f30\u8d85\u8fc7\u4e0a\u9650\u7684\u8c03\u7528\u4f1a\u5728\u53d1\u51fa\u524d\u88ab\u62d2\u7edd\u3002',
        budgetPerCall: '\u5355\u6b21\u4e0a\u9650',
        budgetPerSession: '\u4f1a\u8bdd\u4e0a\u9650',
        maxVideoDuration: '\u89c6\u9891\u6700\u957f\u65f6\u957f\uff08\u79d2\uff09',
        allowVideo: '\u5141\u8bb8\u751f\u6210\u89c6\u9891',
        modelsHeading: '\u9ed8\u8ba4\u6a21\u578b',
        imageModel: '\u56fe\u7247\u6a21\u578b',
        videoModel: '\u89c6\u9891\u6a21\u578b',
        advancedHeading: '\u9ad8\u7ea7',
        outputDir: '\u8f93\u51fa\u76ee\u5f55',
        outputDirHint: '\u76f8\u5bf9\u4e8e\u4f1a\u8bdd\u5de5\u4f5c\u76ee\u5f55\u3002',
        save: '\u4fdd\u5b58\u8bbe\u7f6e',
        saving: '\u4fdd\u5b58\u4e2d\u2026',
        saved: '\u5df2\u4fdd\u5b58',
        loadFailed: '\u8bfb\u53d6\u8bbe\u7f6e\u5931\u8d25\uff1a{message}',
        saveFailed: '\u4fdd\u5b58\u5931\u8d25\uff1a{message}',
        keySaveFailed: '\u4fdd\u5b58\u5bc6\u94a5\u5931\u8d25\uff1a{message}',
        keyClearFailed: '\u79fb\u9664\u5bc6\u94a5\u5931\u8d25\uff1a{message}',
        spent: '\u672c\u4f1a\u8bdd\u5df2\u63d0\u4ea4\uff1a{amount} \u5143',
        callsEmpty: '\u672c\u4f1a\u8bdd\u8fd8\u6ca1\u6709\u8c03\u7528\u8fc7\u4ed8\u8d39\u63a5\u53e3\u3002',
        callRefused: '\u5df2\u62d2\u7edd\uff08\u672a\u6263\u8d39\uff09',
        callSubmitted: '\u5df2\u63d0\u4ea4',
        callSucceeded: '\u5df2\u5b8c\u6210',
        callFailed: '\u5931\u8d25',
        callImage: '\u56fe\u7247',
        callVideo: '\u89c6\u9891',
        dockSummary: '\u672c\u4f1a\u8bdd\uff1a\u56fe\u7247 {images} \u00b7 \u89c6\u9891 {videos}',
        dockSummarySpend: ' \u00b7 {amount} \u5143',
        dockEmpty: '\u672c\u4f1a\u8bdd\u5c1a\u672a\u8c03\u7528\u751f\u6210\u63a5\u53e3',
        dockTitle: '\u672c\u4f1a\u8bdd\u8c03\u7528\u60c5\u51b5',
        dockRefused: '\u88ab\u62d2\u7edd',
        dockClose: '\u5173\u95ed',
        statusRunning: '\u751f\u6210\u4e2d',
        statusSucceeded: '\u751f\u6210\u5b8c\u6210',
        statusFailed: '\u751f\u6210\u5931\u8d25',
        statusRefused: '\u5df2\u62d2\u7edd',
        statusSubmitted: '\u5df2\u63d0\u4ea4',
        previewLoading: '\u9884\u89c8\u52a0\u8f7d\u4e2d\u2026',
        previewNone: '\u6682\u65e0\u9884\u89c8',
        previewVideo: '\u89c6\u9891\u5df2\u5b8c\u6210\uff0c\u70b9\u51fb\u64ad\u653e',
        openFile: '\u6587\u4ef6\uff1a{path}',
        dialogSubtitle: '\u672c\u4f1a\u8bdd\u56fe\u7247 {images} \u00b7 \u89c6\u9891 {videos} \u00b7 \u5171 {amount} \u5143',
        loading: '\u52a0\u8f7d\u4e2d\u2026',
        retry: '\u91cd\u8bd5',
      },
      en: {
        cardTitle: 'SCAPI media',
        cardSubtitle: 'Image and video generation through api.scapi.net',
        keyHeading: 'API key',
        keyHint: 'Stored in the DSH credential store, never in a config file.',
        keyConfigured: 'Configured',
        keyNotConfigured: 'Not configured',
        keySource: 'Source: {source}',
        keyPlaceholder: 'Paste the key from api.scapi.net/user/key',
        keySave: 'Save key',
        keySaving: 'Saving\u2026',
        keyClear: 'Remove key',
        keyClearing: 'Removing\u2026',
        keyCancel: 'Cancel',
        keyEdit: 'Set key',
        signup: 'Create an account',
        keyPage: 'Get an API key',
        limitsHeading: 'Spend limits',
        limitsHint: 'Amounts are in CNY. A call estimated above a limit is refused before it is sent.',
        budgetPerCall: 'Per-call cap',
        budgetPerSession: 'Session cap',
        maxVideoDuration: 'Max video length (seconds)',
        allowVideo: 'Allow video generation',
        modelsHeading: 'Default models',
        imageModel: 'Image model',
        videoModel: 'Video model',
        advancedHeading: 'Advanced',
        outputDir: 'Output folder',
        outputDirHint: 'Relative to the session workspace.',
        save: 'Save settings',
        saving: 'Saving\u2026',
        saved: 'Saved',
        loadFailed: 'Could not read settings: {message}',
        saveFailed: 'Could not save: {message}',
        keySaveFailed: 'Could not store the key: {message}',
        keyClearFailed: 'Could not remove the key: {message}',
        spent: 'Committed this session: {amount} CNY',
        callsEmpty: 'No paid calls yet in this session.',
        callRefused: 'Refused (not charged)',
        callSubmitted: 'Submitted',
        callSucceeded: 'Completed',
        callFailed: 'Failed',
        callImage: 'image',
        callVideo: 'video',
        dockSummary: 'This session: {images} images \u00b7 {videos} videos',
        dockSummarySpend: ' \u00b7 {amount} CNY',
        dockEmpty: 'No generation calls yet in this session',
        dockTitle: 'This session\u2019s calls',
        dockRefused: 'refused',
        dockClose: 'Close',
        statusRunning: 'Generating',
        statusSucceeded: 'Done',
        statusFailed: 'Failed',
        statusRefused: 'Refused',
        statusSubmitted: 'Submitted',
        previewLoading: 'Loading preview\u2026',
        previewNone: 'No preview',
        previewVideo: 'Video ready, click to play',
        openFile: 'File: {path}',
        dialogSubtitle: '{images} images \u00b7 {videos} videos \u00b7 {amount} CNY total',
        loading: 'Loading\u2026',
        retry: 'Retry',
      },
    }

    /** Locale accessor: prefer the Host locale service, fall back to the browser. */
    function makeLocaleReader(ctx) {
      return function activeLocale() {
        try {
          const service = ctx.get('locale')
          const snapshot = service?.getSnapshot?.()
          const active = snapshot?.active
          if (active === 'zh' || active === 'en') return active
        } catch { /* fall through */ }
        try {
          const languages = navigator.languages ?? [navigator.language]
          for (const language of languages) {
            if (typeof language === 'string' && language.toLowerCase().startsWith('zh')) return 'zh'
          }
        } catch { /* fall through */ }
        return 'en'
      }
    }

    function translate(locale, key, params) {
      const table = STRINGS[locale] ?? STRINGS.en
      let text = table[key] ?? STRINGS.en[key] ?? key
      if (params) {
        for (const [name, value] of Object.entries(params)) {
          text = text.split('{' + name + '}').join(String(value))
        }
      }
      return text
    }

    const STYLE_ID = 'dsh-scapi-media-style'

    const CSS = `
      .scapi-card{border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-panel,12px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);overflow:hidden}
      .scapi-head{display:flex;align-items:center;gap:10px;width:100%;padding:14px 16px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
      .scapi-head:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
      .scapi-head-text{display:flex;flex-direction:column;min-width:0}
      .scapi-title{font-size:14px;font-weight:600}
      .scapi-sub{color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:2px}
      .scapi-chev{margin-left:auto;flex:none;color:var(--dsw-alias-label-secondary);transition:transform .15s ease;display:inline-block}
      .scapi-chev.scapi-open{transform:rotate(90deg)}
      .scapi-badge{font-size:11px;padding:2px 8px;border-radius:99px;border:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:nowrap;flex:none}
      .scapi-badge.scapi-badge-ok{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
      .scapi-body{padding:2px 16px 16px;display:flex;flex-direction:column;gap:14px;font-size:13px}
      .scapi-group{display:flex;flex-direction:column;gap:8px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1)}
      .scapi-group:first-child{padding-top:0;border-top:none}
      .scapi-group-title{font-weight:600;font-size:13px}
      .scapi-hint{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5;margin:0}
      .scapi-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}
      .scapi-field{display:flex;flex-direction:column;gap:4px}
      .scapi-field > label{font-size:12px;color:var(--dsw-alias-label-secondary)}
      .scapi-input{width:100%;box-sizing:border-box;padding:6px 8px;font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:6px}
      .scapi-input:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px}
      .scapi-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .scapi-btn{padding:6px 12px;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;cursor:pointer}
      .scapi-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary)}
      .scapi-btn:disabled{opacity:.55;cursor:default}
      .scapi-btn-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
      .scapi-btn-danger{color:var(--dsw-alias-state-error-primary)}
      .scapi-status{display:inline-flex;align-items:center;gap:6px;font-size:12px}
      .scapi-dot{width:7px;height:7px;border-radius:50%;display:inline-block;flex:none}
      .scapi-dot-ok{background:var(--dsw-alias-state-success-primary)}
      .scapi-dot-idle{background:var(--dsw-alias-state-idle-primary)}
      .scapi-dot-load{background:var(--dsw-alias-state-warn-primary)}
      .scapi-msg{font-size:12px;line-height:1.5;margin:0}
      .scapi-msg-ok{color:var(--dsw-alias-state-success-primary)}
      .scapi-msg-err{color:var(--dsw-alias-state-error-primary)}
      .scapi-links{display:flex;gap:12px;flex-wrap:wrap}
      .scapi-link{color:var(--dsw-alias-brand-primary);font-size:12px;text-decoration:none}
      .scapi-link:hover{text-decoration:underline}
      .scapi-check{display:flex;align-items:center;gap:8px;font-size:12px}
      .scapi-check input{width:15px;height:15px;margin:0;accent-color:var(--dsw-alias-brand-primary)}
      .scapi-log{display:flex;flex-direction:column;gap:6px}
      .scapi-log-row{display:flex;align-items:baseline;gap:8px;font-size:12px;line-height:1.5;padding:5px 0;border-top:1px solid var(--dsw-alias-border-l1)}
      .scapi-log-row:first-child{border-top:none}
      .scapi-log-when{flex:none;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
      .scapi-log-what{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .scapi-log-amount{flex:none;font-variant-numeric:tabular-nums}
      .scapi-log-refused{color:var(--dsw-alias-state-warn-primary)}
      .scapi-log-failed{color:var(--dsw-alias-state-error-primary)}
      @media(prefers-reduced-motion:reduce){.scapi-chev{transition:none}}
      .scapi-dock{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}
      .scapi-dock-btn{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);background:transparent;border:0.5px solid transparent;border-radius:99px;cursor:pointer;line-height:1.5}
      .scapi-dock-btn:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}
      .scapi-dock-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
      .scapi-dock-btn-idle{opacity:.75}
      .scapi-dock-text{white-space:nowrap;font-variant-numeric:tabular-nums}
      .scapi-dlg-backdrop{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.38);display:flex;align-items:center;justify-content:center;padding:24px}
      .scapi-dlg{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;width:min(680px,92vw);max-height:min(78vh,720px);padding:16px 18px;background:var(--dsw-alias-bg-overlay);border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-panel,12px);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary);font-size:13px}
      .scapi-dlg-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex:none}
      .scapi-dlg-titles{display:flex;flex-direction:column;gap:2px;min-width:0}
      .scapi-dlg-title{font-size:15px;font-weight:600}
      .scapi-dlg-sub{font-size:12px;color:var(--dsw-alias-label-secondary)}
      .scapi-dlg-actions{display:flex;gap:8px;flex:none}
      .scapi-dlg-empty{margin:0;padding:24px 0;text-align:center}
      .scapi-dlg-list{display:flex;flex-direction:column;gap:10px;overflow:auto;padding-right:2px}
      .scapi-dlg-row{display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-top:1px solid var(--dsw-alias-border-l1)}
      .scapi-dlg-row:first-child{border-top:none;padding-top:0}
      .scapi-dlg-thumbs{display:flex;gap:6px;flex:none;flex-wrap:wrap;max-width:200px}
      .scapi-dlg-thumb-link{position:relative;display:block;flex:none}
      .scapi-dlg-thumb{display:block;width:92px;height:92px;object-fit:cover;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:0.5px solid var(--dsw-alias-border-l1)}
      .scapi-dlg-thumb-empty{display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--dsw-alias-label-secondary);text-align:center}
      .scapi-dlg-thumb-hint{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--dsw-alias-label-secondary)}
      .scapi-dlg-body{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
      .scapi-dlg-line1{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
      .scapi-dlg-status{font-size:11px;font-weight:600;padding:1px 7px;border-radius:99px;border:0.5px solid currentColor;white-space:nowrap}
      .scapi-status-ok{color:var(--dsw-alias-state-success-primary)}
      .scapi-status-running{color:var(--dsw-alias-brand-primary)}
      .scapi-status-failed{color:var(--dsw-alias-state-error-primary)}
      .scapi-status-refused{color:var(--dsw-alias-state-warn-primary)}
      .scapi-dlg-kind{font-size:12px;color:var(--dsw-alias-label-secondary)}
      .scapi-dlg-amount{font-size:12px;font-variant-numeric:tabular-nums}
      .scapi-dlg-when{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
      .scapi-dlg-prompt{font-size:12px;line-height:1.5;overflow-wrap:anywhere}
      .scapi-dlg-note{font-size:12px;line-height:1.5;color:var(--dsw-alias-state-warn-primary);overflow-wrap:anywhere}
      .scapi-dlg-task{font-size:11px;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}
      @media(prefers-reduced-motion:reduce){.scapi-chev{transition:none}}
    `

    /** The card. Collapsed by default; the header toggles it. */
    function ScapiCard({ locale }) {
      const t = useCallback((key, params) => translate(locale, key, params), [locale])
      const [open, setOpen] = useState(false)
      const [state, setState] = useState(null)
      const [loadError, setLoadError] = useState(null)
      const [draft, setDraft] = useState(null)
      const [busy, setBusy] = useState(null)
      const [message, setMessage] = useState(null)
      const [editingKey, setEditingKey] = useState(false)
      const [keyInput, setKeyInput] = useState('')
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false }
      }, [])

      const load = useCallback(async () => {
        setLoadError(null)
        try {
          const response = await fetch(BASE + '/state', { credentials: 'same-origin', headers: { accept: 'application/json' } })
          if (!response.ok) throw new Error('HTTP ' + response.status)
          const body = await response.json()
          if (!mounted.current) return
          setState(body)
          setDraft({
            defaultImageModel: body.config.defaultImageModel,
            defaultVideoModel: body.config.defaultVideoModel,
            outputDir: body.config.outputDir,
            budgetPerCallCny: String(body.config.budgetPerCallCny),
            budgetPerSessionCny: String(body.config.budgetPerSessionCny),
            maxVideoDuration: String(body.config.maxVideoDuration),
            allowVideo: body.config.allowVideo,
          })
        } catch (error) {
          if (mounted.current) setLoadError(String(error?.message ?? error))
        }
      }, [])

      useEffect(() => { void load() }, [load])

      const saveConfig = async () => {
        if (draft === null || busy !== null) return
        setBusy('save'); setMessage(null)
        try {
          const payload = {
            defaultImageModel: draft.defaultImageModel,
            defaultVideoModel: draft.defaultVideoModel,
            outputDir: draft.outputDir,
            budgetPerCallCny: Number(draft.budgetPerCallCny),
            budgetPerSessionCny: Number(draft.budgetPerSessionCny),
            maxVideoDuration: Number(draft.maxVideoDuration),
            allowVideo: draft.allowVideo === true,
          }
          const response = await fetch(BASE + '/config', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(payload),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || body?.ok !== true) {
            throw new Error(body?.error ?? ('HTTP ' + response.status))
          }
          if (!mounted.current) return
          setState(body.state)
          setMessage({ kind: 'ok', text: t('saved') })
        } catch (error) {
          if (mounted.current) setMessage({ kind: 'err', text: t('saveFailed', { message: String(error?.message ?? error) }) })
        } finally {
          if (mounted.current) setBusy(null)
        }
      }

      const saveKey = async (event) => {
        event?.preventDefault?.()
        const value = keyInput.trim()
        if (value.length === 0 || busy !== null) return
        setBusy('key'); setMessage(null)
        try {
          const response = await fetch(BASE + '/credential', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ value }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || body?.ok !== true) {
            throw new Error(body?.error ?? ('HTTP ' + response.status))
          }
          if (!mounted.current) return
          setState(body.state)
          setKeyInput('')
          setEditingKey(false)
          setMessage({ kind: 'ok', text: t('keyConfigured') })
        } catch (error) {
          if (mounted.current) setMessage({ kind: 'err', text: t('keySaveFailed', { message: String(error?.message ?? error) }) })
        } finally {
          if (mounted.current) setBusy(null)
        }
      }

      const clearKey = async () => {
        if (busy !== null) return
        setBusy('clear'); setMessage(null)
        try {
          const response = await fetch(BASE + '/credential', { method: 'DELETE', credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (!response.ok || body?.ok !== true) {
            throw new Error(body?.error ?? ('HTTP ' + response.status))
          }
          if (!mounted.current) return
          setState(body.state)
          setMessage({ kind: 'ok', text: t('keyNotConfigured') })
        } catch (error) {
          if (mounted.current) setMessage({ kind: 'err', text: t('keyClearFailed', { message: String(error?.message ?? error) }) })
        } finally {
          if (mounted.current) setBusy(null)
        }
      }

      const style = h('style', { key: 'style' }, CSS)

      // The header is shared by every state, so the card stays collapsible even
      // while loading or after a failed load.
      const header = (badge) => h('button', {
        type: 'button',
        className: 'scapi-head',
        'aria-expanded': open,
        onClick: () => setOpen((value) => !value),
      },
        h('span', { className: 'scapi-head-text' },
          h('span', { className: 'scapi-title' }, t('cardTitle')),
          h('span', { className: 'scapi-sub' }, t('cardSubtitle'))),
        badge,
        h('span', { className: 'scapi-chev' + (open ? ' scapi-open' : ''), 'aria-hidden': 'true' }, '\u203a'))

      if (loadError !== null) {
        return h('div', { className: 'scapi-card' }, style, header(null),
          open
            ? h('div', { className: 'scapi-body' },
                h('p', { className: 'scapi-msg scapi-msg-err', role: 'alert' }, t('loadFailed', { message: loadError })),
                h('div', { className: 'scapi-actions' },
                  h('button', { type: 'button', className: 'scapi-btn', onClick: () => void load() }, t('retry'))))
            : null)
      }

      if (state === null || draft === null) {
        return h('div', { className: 'scapi-card' }, style,
          header(h('span', { className: 'scapi-status' },
            h('span', { className: 'scapi-dot scapi-dot-load' }),
            h('span', { className: 'scapi-hint' }, t('loading')))),
          open ? h('div', { className: 'scapi-body' }, h('p', { className: 'scapi-hint' }, t('loading'))) : null)
      }

      const credential = state.credential ?? { configured: false }
      const imageModels = state.models.filter((model) => model.kind === 'image')
      const videoModels = state.models.filter((model) => model.kind === 'video')

      // The collapsed header still answers the one question that matters:
      // is this plugin ready to use?
      const badge = h('span', { className: 'scapi-badge' + (credential.configured ? ' scapi-badge-ok' : '') },
        credential.configured ? t('keyConfigured') : t('keyNotConfigured'))

      const selectField = (label, value, options, onChange) =>
        h('div', { className: 'scapi-field' },
          h('label', null, label),
          h('select', { className: 'scapi-input', value, onChange: (event) => onChange(event.target.value) },
            ...options.map((option) => h('option', { key: option.id, value: option.id },
              option.label + ' \u2014 ' + option.price))))

      const numberField = (label, value, onChange, step) =>
        h('div', { className: 'scapi-field' },
          h('label', null, label),
          h('input', {
            className: 'scapi-input',
            type: 'number',
            min: '0',
            step: step ?? '1',
            value,
            onChange: (event) => onChange(event.target.value),
          }))

      // The call log lives in the composer dock beside the input, not here: this
      // card is for configuration only.

      return h('div', { className: 'scapi-card' },
        style,
        header(badge),

        open
          ? h('div', { className: 'scapi-body' },
              // --- API key ---
              h('div', { className: 'scapi-group' },
                h('div', { className: 'scapi-group-title' }, t('keyHeading')),
                h('div', { className: 'scapi-status' },
                  h('span', { className: 'scapi-dot ' + (credential.configured ? 'scapi-dot-ok' : 'scapi-dot-idle') }),
                  h('span', null, credential.configured ? t('keyConfigured') : t('keyNotConfigured')),
                  credential.configured && credential.source
                    ? h('span', { className: 'scapi-hint' }, ' \u00b7 ' + t('keySource', { source: credential.source }))
                    : null),

                editingKey
                  ? h('form', { className: 'scapi-field', onSubmit: saveKey, autoComplete: 'off' },
                      h('input', {
                        className: 'scapi-input',
                        type: 'password',
                        autoFocus: true,
                        value: keyInput,
                        placeholder: t('keyPlaceholder'),
                        autoComplete: 'new-password',
                        'data-lpignore': 'true',
                        'data-1p-ignore': 'true',
                        onChange: (event) => setKeyInput(event.target.value),
                      }),
                      h('div', { className: 'scapi-actions' },
                        h('button', { type: 'submit', className: 'scapi-btn scapi-btn-primary', disabled: busy !== null || keyInput.trim().length === 0 },
                          busy === 'key' ? t('keySaving') : t('keySave')),
                        h('button', { type: 'button', className: 'scapi-btn', disabled: busy !== null,
                          onClick: () => { setEditingKey(false); setKeyInput('') } }, t('keyCancel'))))
                  : h('div', { className: 'scapi-actions' },
                      h('button', { type: 'button', className: 'scapi-btn', disabled: busy !== null,
                        onClick: () => setEditingKey(true) }, t('keyEdit')),
                      credential.configured
                        ? h('button', { type: 'button', className: 'scapi-btn scapi-btn-danger', disabled: busy !== null, onClick: () => void clearKey() },
                            busy === 'clear' ? t('keyClearing') : t('keyClear'))
                        : null),

                h('p', { className: 'scapi-hint' }, t('keyHint')),
                h('div', { className: 'scapi-links' },
                  h('a', { className: 'scapi-link', href: state.signupUrl, target: '_blank', rel: 'noreferrer' }, t('signup')),
                  h('a', { className: 'scapi-link', href: state.keyPageUrl, target: '_blank', rel: 'noreferrer' }, t('keyPage')))),

              // --- spend limits ---
              h('div', { className: 'scapi-group' },
                h('div', { className: 'scapi-group-title' }, t('limitsHeading')),
                h('p', { className: 'scapi-hint' }, t('limitsHint')),
                h('div', { className: 'scapi-row' },
                  numberField(t('budgetPerCall'), draft.budgetPerCallCny, (value) => setDraft({ ...draft, budgetPerCallCny: value }), '0.5'),
                  numberField(t('budgetPerSession'), draft.budgetPerSessionCny, (value) => setDraft({ ...draft, budgetPerSessionCny: value }), '5')),
                h('div', { className: 'scapi-row' },
                  numberField(t('maxVideoDuration'), draft.maxVideoDuration, (value) => setDraft({ ...draft, maxVideoDuration: value }))),
                h('label', { className: 'scapi-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: draft.allowVideo === true,
                    'aria-label': t('allowVideo'),
                    onChange: (event) => setDraft({ ...draft, allowVideo: event.target.checked }),
                  }),
                  h('span', null, t('allowVideo'))),
                state.sessionSpentCny !== undefined
                  ? h('p', { className: 'scapi-hint' }, t('spent', { amount: Number(state.sessionSpentCny).toFixed(2) }))
                  : null),

              // --- default models ---
              h('div', { className: 'scapi-group' },
                h('div', { className: 'scapi-group-title' }, t('modelsHeading')),
                h('div', { className: 'scapi-row' },
                  selectField(t('imageModel'), draft.defaultImageModel, imageModels,
                    (value) => setDraft({ ...draft, defaultImageModel: value })),
                  selectField(t('videoModel'), draft.defaultVideoModel, videoModels,
                    (value) => setDraft({ ...draft, defaultVideoModel: value })))),

              // --- advanced ---
              h('div', { className: 'scapi-group' },
                h('div', { className: 'scapi-group-title' }, t('advancedHeading')),
                h('div', { className: 'scapi-field' },
                  h('label', null, t('outputDir')),
                  h('input', {
                    className: 'scapi-input',
                    value: draft.outputDir,
                    onChange: (event) => setDraft({ ...draft, outputDir: event.target.value }),
                  }),
                  h('p', { className: 'scapi-hint' }, t('outputDirHint')))),

              message !== null
                ? h('p', { className: 'scapi-msg ' + (message.kind === 'ok' ? 'scapi-msg-ok' : 'scapi-msg-err'), role: message.kind === 'err' ? 'alert' : 'status' }, message.text)
                : null,

              h('div', { className: 'scapi-actions' },
                h('button', { type: 'button', className: 'scapi-btn scapi-btn-primary', disabled: busy !== null, onClick: () => void saveConfig() },
                  busy === 'save' ? t('saving') : t('save'))))
          : null)
    }

    /**
     * Composer dock: one compact button above the input, showing how many
     * images and videos this session has generated, plus the spend. Clicking it
     * opens the per-call log so the user can audit what the agent did.
     */
    function ScapiDock({ locale, sessionId }) {
      const t = useCallback((key, params) => translate(locale, key, params), [locale])
      const [state, setState] = useState(null)
      const [open, setOpen] = useState(false)
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false }
      }, [])

      const load = useCallback(async () => {
        if (typeof sessionId !== 'string' || sessionId.length === 0) return
        try {
          const response = await fetch(
            BASE + '/session?sessionId=' + encodeURIComponent(sessionId),
            { credentials: 'same-origin', headers: { accept: 'application/json' } },
          )
          if (!response.ok) return
          const body = await response.json()
          if (mounted.current) setState(body)
        } catch {
          // A failed read just leaves the last known counts on screen.
        }
      }, [sessionId])

      // Refresh on mount and whenever the log panel is opened. Polling is
      // deliberately avoided: the counts change only when a tool call lands,
      // and a stale second is harmless.
      useEffect(() => { void load() }, [load])
      useEffect(() => { if (open) void load() }, [open, load])

      // A paid call can land while the panel is open, so refresh after a short
      // beat when the panel is visible.
      useEffect(() => {
        if (!open) return undefined
        const timer = setInterval(() => { void load() }, 5000)
        return () => clearInterval(timer)
      }, [open, load])

      const images = state?.images ?? 0
      const videos = state?.videos ?? 0
      const spent = Number(state?.spentCny ?? 0)
      const hasAny = images > 0 || videos > 0

      const summary = hasAny
        ? t('dockSummary', { images: String(images), videos: String(videos) })
          + (spent > 0 ? t('dockSummarySpend', { amount: spent.toFixed(2) }) : '')
        : t('dockEmpty')

      // One label per outcome, so a row reads as a status rather than a word.
      const statusOf = (entry) => {
        const outcome = entry.outcome
        if (outcome === 'refused') return { label: t('statusRefused'), className: 'scapi-status-refused' }
        if (outcome === 'failed') return { label: t('statusFailed'), className: 'scapi-status-failed' }
        if (outcome === 'succeeded') return { label: t('statusSucceeded'), className: 'scapi-status-ok' }
        // A submitted task that the session never collected is still generating.
        return { label: t('statusRunning'), className: 'scapi-status-running' }
      }

      const entries = Array.isArray(state?.log) ? [...state.log].reverse() : []

      return h('div', { className: 'scapi-dock' },
        h('style', null, CSS),
        h('button', {
          type: 'button',
          className: 'scapi-dock-btn' + (hasAny ? '' : ' scapi-dock-btn-idle'),
          'aria-haspopup': 'dialog',
          'aria-label': t('dockTitle') + ': ' + summary,
          title: t('dockTitle'),
          onClick: () => setOpen(true),
        },
          h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
            h('rect', { x: 1.5, y: 3.5, width: 13, height: 9, rx: 2, stroke: 'currentColor', strokeWidth: 1.3 }),
            h('circle', { cx: 5.6, cy: 6.9, r: 1.05, fill: 'currentColor' }),
            h('path', { d: 'M2.6 11.2l3.1-2.9 2.2 2.1 2.3-2.6 3.2 3.4', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' })),
          h('span', { className: 'scapi-dock-text' }, summary)),

        open
          ? h(ScapiDialog, {
              t,
              sessionId,
              state,
              entries,
              statusOf,
              subtitle: t('dialogSubtitle', {
                images: String(images),
                videos: String(videos),
                amount: spent.toFixed(2),
              }),
              onClose: () => setOpen(false),
              onRefresh: () => void load(),
            })
          : null)
    }

    /**
     * The call dialog: every paid attempt this session, with its status and a
     * preview of what came back.
     *
     * Rendered into the document body rather than in place, because the composer
     * card clips its children and a dialog anchored inside it would be cut off.
     */
    function ScapiDialog({ t, sessionId, state, entries, statusOf, subtitle, onClose, onRefresh }) {
      const closeRef = useRef(null)

      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key === 'Escape') { event.stopPropagation(); onClose() }
        }
        document.addEventListener('keydown', onKeyDown)
        // Move focus into the dialog so Escape and screen readers work.
        try { closeRef.current?.focus({ preventScroll: true }) } catch { /* ignore */ }
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [onClose])

      const mediaUrl = (entry, file) =>
        BASE + '/media?sessionId=' + encodeURIComponent(String(sessionId ?? ''))
          + '&path=' + encodeURIComponent(String(file))

      const content = h('div', {
        className: 'scapi-dlg-backdrop',
        role: 'presentation',
        onClick: (event) => { if (event.target === event.currentTarget) onClose() },
      },
        h('div', {
          className: 'scapi-dlg',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('dockTitle'),
        },
          h('div', { className: 'scapi-dlg-head' },
            h('div', { className: 'scapi-dlg-titles' },
              h('span', { className: 'scapi-dlg-title' }, t('dockTitle')),
              h('span', { className: 'scapi-dlg-sub' }, subtitle)),
            h('div', { className: 'scapi-dlg-actions' },
              h('button', { type: 'button', className: 'scapi-btn', onClick: onRefresh }, t('retry')),
              h('button', { type: 'button', className: 'scapi-btn', onClick: onClose, ref: closeRef }, t('dockClose')))),

          entries.length === 0
            ? h('p', { className: 'scapi-hint scapi-dlg-empty' }, t('callsEmpty'))
            : h('div', { className: 'scapi-dlg-list' },
                ...entries.slice(0, 40).map((entry, index) => {
                  const status = statusOf(entry)
                  const when = String(entry.at ?? '').slice(11, 19)
                  const kindLabel = entry.kind === 'video' ? t('callVideo') : t('callImage')
                  const amount = typeof entry.estimatedCny === 'number' ? Number(entry.estimatedCny).toFixed(2) : '?'
                  const files = Array.isArray(entry.files) ? entry.files : []

                  return h('div', { className: 'scapi-dlg-row', key: String(entry.at ?? '') + ':' + index },
                    // A failed or refused call has nothing to show, so it stays
                    // text-only instead of leaving an empty preview box.
                    files.length > 0
                      ? h('div', { className: 'scapi-dlg-thumbs' },
                          ...files.slice(0, 4).map((file, fileIndex) => h(ScapiPreview, {
                            key: String(file) + ':' + fileIndex,
                            url: mediaUrl(entry, file),
                            kind: entry.kind,
                            t,
                          })))
                      : null,
                    h('div', { className: 'scapi-dlg-body' },
                      h('div', { className: 'scapi-dlg-line1' },
                        h('span', { className: 'scapi-dlg-status ' + status.className }, status.label),
                        h('span', { className: 'scapi-dlg-kind' }, kindLabel + ' \u00b7 ' + (entry.model ?? '?')),
                        h('span', { className: 'scapi-dlg-amount' }, amount + ' \u00a5'),
                        h('span', { className: 'scapi-dlg-when' }, when)),
                      entry.prompt ? h('div', { className: 'scapi-dlg-prompt' }, entry.prompt) : null,
                      entry.note ? h('div', { className: 'scapi-dlg-note' }, entry.note) : null,
                      entry.taskId ? h('div', { className: 'scapi-dlg-task' }, entry.taskId) : null))
                }))))

      return typeof window !== 'undefined' && document.body
        ? require('react-dom')?.createPortal
          ? require('react-dom').createPortal(content, document.body)
          : content
        : content
    }

    /** One preview thumbnail: an image, or a video with a play affordance. */
    function ScapiPreview({ url, kind, t }) {
      const [failed, setFailed] = useState(false)
      const [loaded, setLoaded] = useState(false)

      if (failed) return h('span', { className: 'scapi-dlg-thumb scapi-dlg-thumb-empty' }, t('previewNone'))

      if (kind === 'video') {
        return h('video', {
          className: 'scapi-dlg-thumb',
          src: url,
          controls: true,
          preload: 'metadata',
          onError: () => setFailed(true),
          onLoadedData: () => setLoaded(true),
          'aria-label': t('previewVideo'),
        })
      }

      return h('a', { className: 'scapi-dlg-thumb-link', href: url, target: '_blank', rel: 'noreferrer' },
        loaded ? null : h('span', { className: 'scapi-dlg-thumb-hint' }, t('previewLoading')),
        h('img', {
          className: 'scapi-dlg-thumb',
          src: url,
          alt: '',
          loading: 'lazy',
          onLoad: () => setLoaded(true),
          onError: () => setFailed(true),
        }))
    }

    /** The container that hosts the shared plugin-settings list. */
    function PluginSettingsSection(props) {
      return h('ul', {
        style: { display: 'flex', flexDirection: 'column', gap: 6, padding: 0, listStyle: 'none' },
      }, props.renderSlot(ITEM_SLOT, {}))
    }

    const inject = ['slots']

    function apply(ctx) {
      const activeLocale = makeLocaleReader(ctx)

      // The composer dock sits with the input, so the user sees this session's
      // call counts without opening settings.
      try {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'scapi-media-usage',
          order: 6,
        }, (props) => h(ScapiDock, { locale: activeLocale(), sessionId: props?.sessionId })))
      } catch (error) {
        console.error('[dsh-scapi-media] could not register the composer dock:', error)
      }

      try {
        ctx.slots.inject(SECTION_SLOT, () => {
          // Attach to an existing container when another plugin already owns it;
          // only declare it ourselves when nothing else has.
          const ownsSection = () => (ctx.slots.entries(SECTION_SLOT) ?? [])
            .some((entry) => entry.options?.id === SECTION_ID)

          const registerContainer = () => {
            if (ownsSection()) return undefined
            try {
              return ctx.slots.register({
                name: SECTION_SLOT,
                id: SECTION_ID,
                order: 900,
                label: () => SECTION_LABEL,
                children: { [ITEM_SLOT]: { kind: 'list', scope: 'root' } },
              }, PluginSettingsSection)
            } catch {
              // Another plugin won the race; its container will host our card.
              return undefined
            }
          }

          const disposeItem = ctx.slots.inject(ITEM_SLOT, () => ctx.slots.register({
            name: ITEM_SLOT,
            id: ITEM_ID,
            order: 60,
          }, () => h(ScapiCard, { locale: activeLocale() })))

          let disposeContainer = registerContainer()
          const unsubscribe = ctx.slots.subscribe(SECTION_SLOT, () => {
            disposeContainer = registerContainer() ?? disposeContainer
          })

          return () => {
            try { unsubscribe() } catch { /* ignore */ }
            try { disposeItem() } catch { /* ignore */ }
            try { disposeContainer?.() } catch { /* ignore */ }
          }
        })
      } catch (error) {
        console.error('[dsh-scapi-media] could not register the settings card:', error)
      }
    }

    return { inject, apply }
  },
})
