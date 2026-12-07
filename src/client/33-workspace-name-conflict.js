function WorkspaceNameConflictButton({ busy, revision, onChanged }) {
  const [conflicts, setConflicts] = useState(null);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const load = useCallback(() => {
    API.workspaceNameConflicts()
      .then(data => {
        if (!data.ok) {
          setError(data.error || '无法读取同名项目');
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
  const close = () => {
    setOpen(false);
    setConfirm(null);
    setNote('');
    setError('');
  };
  const run = async (key, body) => {
    if (busy || pending) return;
    setPending(key);
    setError('');
    try {
      const data = await API.resolveWorkspaceNameConflict(body);
      if (!data.ok) {
        setError(data.error || '没能记下选择');
        return;
      }
      setNote(data.hint || '已记下选择');
      setConfirm(null);
      load();
      onChanged?.();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setPending('');
    }
  };
  if (!conflicts?.length && !error && !open) return null;
  const dialog = !open
    ? null
    : e(
        Modal,
        { title: '处理同名项目', wide: true, onClose: close },
        dialogBody(
          e(
            'p',
            { className: 'dss-desc' },
            '这些项目的显示名称相同，工作区编号不同。合并只把会话登记到选中的项目，不改会话正文，也不改会话原来的目录。保留则继续当作不同项目，这台电脑不再询问这一组。',
          ),
          confirm
            ? e(
                'div',
                null,
                e('h3', { className: 'dss-subtitle' }, '合并到「' + confirm.project.title + '」'),
                e('p', { className: 'dss-desc' }, confirm.project.path),
                e(
                  'p',
                  { className: 'dss-desc' },
                  '其余同名项目的登记会去掉，它们的会话改记在这个项目下。请完全退出并重新打开，侧栏才会更新；退出前不要新建或修改项目。目录和这个项目不同的会话，重新打开后可能出现在未分组。',
                ),
              )
            : conflicts.map(group =>
                e(
                  'div',
                  { key: group.ids.join('\n') },
                  e('h3', { className: 'dss-subtitle' }, '「' + group.title + '」'),
                  group.projects.map(project =>
                    e(
                      'div',
                      { className: 'dss-backup-row', key: project.id },
                      e(
                        'span',
                        null,
                        project.path + ' · ' + project.sessions + ' 条会话 · 编号 ' + project.id.slice(0, 8),
                      ),
                      e(
                        'button',
                        {
                          type: 'button',
                          className: 'dss-pill',
                          disabled: busy || Boolean(pending),
                          onClick: () => setConfirm({ group, project }),
                        },
                        '合并到此项目',
                      ),
                    ),
                  ),
                  e(
                    'button',
                    {
                      type: 'button',
                      className: 'dss-pill',
                      disabled: busy || Boolean(pending),
                      onClick: () => run(group.ids.join('\n'), { action: 'keep', ids: group.ids }),
                    },
                    pending === group.ids.join('\n') ? '正在记下…' : '保留为不同项目',
                  ),
                ),
              ),
          note ? e('p', { className: 'dss-desc', role: 'status' }, note) : null,
          error ? e('div', { className: 'dss-err', role: 'alert' }, error) : null,
        ),
        dialogActions(
          '',
          confirm
            ? pill('返回', () => setConfirm(null), { disabled: busy || Boolean(pending) })
            : null,
          confirm
            ? pill(
                pending === 'merge' ? '正在合并…' : '确认合并',
                () =>
                  run('merge', {
                    action: 'merge',
                    survivorId: confirm.project.id,
                    ids: confirm.group.ids,
                  }),
                { disabled: busy || Boolean(pending), kind: 'primary' },
              )
            : null,
          pill('关闭', close, { disabled: Boolean(pending) }),
        ),
      );
  return e(
    'div',
    { className: 'dss-sec', id: 'dss-name-conflicts' },
    conflicts?.length
      ? e(
          'div',
          { className: 'dss-storage-head' },
          e(
            'div',
            { className: 'dss-rowtext' },
            e('h2', { className: 'dss-section-title' }, '同名项目'),
            e('p', { className: 'dss-desc' }, '名称相同、编号不同。可以合并，也可以保留为不同项目。'),
          ),
          e(
            'button',
            {
              type: 'button',
              className: 'dss-pill dss-primary',
              disabled: busy,
              onClick: () => {
                setOpen(true);
                setConfirm(null);
                setNote('');
                setError('');
              },
            },
            '处理同名项目',
          ),
        )
      : null,
    error && !conflicts?.length ? e('div', { className: 'dss-err', role: 'alert' }, error) : null,
    dialog,
  );
}
