/* ---------- 同步状态共享(含实时进度轮询) ---------- */
function fmtElapsed(ms) {
  const s = Math.max(0, Math.round(ms / 100) / 10);
  if (s < 60) return (s % 1 === 0 ? String(s) : s.toFixed(1)) + 's';
  return translate('time.minutesSeconds', { minutes: Math.floor(s / 60), seconds: Math.round(s % 60) });
}
function fmtSpeed(bps) {
  if (!bps && bps !== 0) return '';
  const m = bps / 1048576;
  if (m >= 1) return m.toFixed(2) + ' MiB/s';
  return (bps / 1024).toFixed(1) + ' KiB/s';
}
/* 已用时:独立 1s 走秒(整秒),避免 500ms 轮询重渲染时数字逐帧变化 → 视觉闪动 */
function ElapsedText(props) {
  const startedAt = props.startedAt;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!startedAt) return null;
  return e(
    'span',
    { className: props.className || null },
    (props.prefix || '') + fmtElapsed(Math.floor((now - startedAt) / 1000) * 1000),
  );
}

/* 实时传输行:仓库 + 方向 + 字节 + 速度 + 百分比进度条(数据来自 /api/progress 的 transfer,
   由宿主端解析 git --progress 的 stderr 得到) */
function TransferLine(props) {
  const t = props.t;
  if (!t) return null;
  const dir = t.op === 'push' ? translate('transfer.push') : translate('transfer.fetch');
  const parts = [];
  if (t.label) parts.push(t.label + ':');
  if (t.size != null) parts.push(dir + ' ' + fmtBytes(t.size));
  if (t.speed != null) parts.push(fmtSpeed(t.speed));
  if (t.pct != null) parts.push(t.pct + '%');
  if (t.done != null && t.total != null) parts.push(translate('transfer.objects', { done: t.done, total: t.total }));
  const bar =
    t.pct != null
      ? e(
          'div',
          {
            className: 'dss-bar',
            role: 'progressbar',
            'aria-label': translate('transfer.progressAria', { dir }),
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': Math.max(0, Math.min(100, t.pct)),
          },
          e('div', { className: 'dss-bar-in', style: { width: Math.max(0, Math.min(100, t.pct)) + '%' } }),
        )
      : null;
  return e('div', { className: 'dss-tx' }, parts.join(' · '), bar);
}
function useSync() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [progress, setProgress] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [runError, setRunError] = useState(null);
  const [review, setReview] = useState(null);
  const pollRef = useRef(null);
  const runStartedAt = useRef(0);
  const stopPoll = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);
  const startPoll = useCallback(() => {
    stopPoll();
    const tick = () =>
      API.progress()
        .then(setProgress)
        .catch(() => {});
    tick();
    // 1s 轮询:阶段标签/传输条本身有 CSS 过渡,1s 足够跟手;
    // 侧栏按钮与设置分节各有一份 useSync,500ms 时两边合计每秒 4 次请求
    pollRef.current = setInterval(tick, 1000);
  }, [stopPoll]);
  const refresh = useCallback(() => {
    return API.status()
      .then(d => {
        if (!d || !d.ok) throw new Error((d && d.error) || translate('error.readStatus'));
        const notice = syncMessagePresentation(d.lastMessage, d.lastOk, d.lastDetail);
        setStatus(notice.current ? { ...d, lastOk: true } : d);
        setStatusError('');
        setReview(d.lastDetail?.needsReview && !d.lastDetail.privacy ? d.lastDetail.review : null);
      })
      .catch(err => setStatusError(translate('error.readStatusDetail', { error: err.message || String(err) })));
  }, []);
  const run = useCallback(
    async (approval, expectedConnection) => {
      if (busy) return;
      runStartedAt.current = Date.now();
      setBusy(true);
      setRunError(null);
      setProgress(null);
      startPoll();
      try {
        const d = await API.run(approval, expectedConnection);
        setReview(d?.detail?.needsReview && !d.detail.privacy ? d.detail.review : null);
        if (!d?.ok && !d?.detail) {
          setRunError({ message: d?.error || translate('error.startSync'), startedAt: runStartedAt.current });
        }
        return d;
      } catch (err) {
        const message = err.message || String(err);
        setRunError({ message, startedAt: runStartedAt.current });
        return { ok: false, error: message };
      } finally {
        stopPoll();
        await refresh();
        setProgress(null);
        setBusy(false);
        API.progress()
          .then(setProgress)
          .catch(() => {});
      }
    },
    [busy, refresh, startPoll, stopPoll],
  );
  useEffect(() => {
    refresh();
    // Also observe automatic syncs and runs started from the other slot.
    const timer = setInterval(() => {
      refresh();
      API.progress()
        .then(setProgress)
        .catch(() => {});
    }, 3000);
    return () => {
      clearInterval(timer);
      stopPoll();
    };
  }, [refresh, stopPoll]);
  // The previous run's finished record can answer before the server starts this one;
  // while this slot is starting a run, time it from the click instead of that old start.
  const current =
    busy && !(progress && progress.running)
      ? { running: true, stage: 'prepare', label: translate('section.preparing'), startedAt: runStartedAt.current }
      : progress;
  return {
    busy: busy || Boolean(progress && progress.running),
    status,
    statusError,
    runError: runError && !(status?.lastSyncAt >= runError.startedAt) ? runError : null,
    progress: current,
    refresh,
    run,
    review: review || (status?.lastDetail?.needsReview && !status.lastDetail.privacy ? status.lastDetail.review : null),
  };
}

// Shared request for the sidebar and settings; never poll alongside sync progress.
let updateRequest = null,
  updateRequestExpires = 0;
const updateShown = new Set();
function loadUpdate() {
  if (!updateRequest || Date.now() >= updateRequestExpires) {
    updateRequestExpires = Date.now() + 6 * 60 * 60 * 1000;
    updateRequest = API.update()
      .then(data => {
        if (!data || !data.ok) updateRequestExpires = Date.now() + 10 * 60 * 1000;
        return data;
      })
      .catch(() => {
        updateRequestExpires = Date.now() + 10 * 60 * 1000;
        return null;
      });
  }
  return updateRequest;
}
