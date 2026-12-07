function GenerationConflictPanel({ busy, revision, onChanged }) {
  const [conflicts, setConflicts] = useState(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const load = useCallback(() => {
    API.generationConflicts()
      .then(data => {
        if (!data.ok) {
          setError(data.error || '无法读取同代日志');
          setConflicts([]);
          return;
        }
        setError('');
        setConflicts(data.conflicts || []);
      })
      .catch(err => {
        setError(err.message || String(err));
        setConflicts([]);
      });
  }, []);
  useEffect(() => {
    load();
  }, [load, revision]);
  if (!conflicts?.length) return error ? e('div', { className: 'dss-err', role: 'alert' }, error) : null;
  return e(
    'div',
    { className: 'dss-guide', role: 'region', 'aria-label': '同代日志冲突' },
    e('div', { className: 'dss-h' }, '同一会话有多份当前日志'),
    e(
      'p',
      { className: 'dss-desc' },
      '同步不能自行决定保留哪一份。点「保留这份」后再点「立即同步」：选中的日志继续同步，其余移入同步仓库的恢复目录。本机文件不删除；没被选中的本机日志之后不会再上传。',
    ),
    conflicts.map(conflict =>
      e(
        'div',
        { key: conflict.sessionId },
        e('p', { className: 'dss-desc' }, conflict.sessionId + ' · 第 ' + conflict.generation + ' 代'),
        conflict.copies.map(copy =>
          e(
            'div',
            { className: 'dss-backup-row', key: copy.file },
            e(
              'span',
              null,
              (copy.local ? '本机正在使用 · ' : '仅在同步仓库 · ') + copy.workspace + ' · ' + fmtBytes(copy.bytes),
            ),
            e(
              'button',
              {
                type: 'button',
                className: 'dss-pill' + (conflict.choice === copy.file ? ' dss-primary' : ''),
                disabled: busy || pending === conflict.sessionId || conflict.choice === copy.file,
                onClick: async () => {
                  setPending(conflict.sessionId);
                  setError('');
                  try {
                    const data = await API.keepGeneration(conflict.sessionId, copy.file);
                    if (!data.ok) {
                      setError(data.error || '没能记下选择');
                      return;
                    }
                    setNote(data.hint || '已记下选择');
                    load();
                    onChanged?.();
                  } catch (err) {
                    setError(err.message || String(err));
                  } finally {
                    setPending('');
                  }
                },
              },
              pending === conflict.sessionId && conflict.choice !== copy.file
                ? '正在记下…'
                : conflict.choice === copy.file
                  ? '已选择这份'
                  : '保留这份',
            ),
          ),
        ),
      ),
    ),
    note ? e('p', { className: 'dss-desc', role: 'status' }, note) : null,
    error ? e('div', { className: 'dss-err', role: 'alert' }, error) : null,
  );
}
