/* ---------- 设置分节:网络连接(Git 走哪个代理 + 仓库连通测试;直连时给出可复制的代理命令) ---------- */
const PROXY_SOURCES = {
  'git-config': 'net.source.git',
  manual: 'net.source.manual',
  env: 'net.source.env',
  system: 'net.source.system',
};
/* 本机代理只显示端口,其他主机显示 主机:端口 */
function proxyShort(url) {
  try {
    const u = new URL(url);
    return (/^(?:127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname) ? '' : u.hostname) + ':' + u.port;
  } catch {
    return url;
  }
}
function CopyCommand({ label, command }) {
  const [state, setState] = useState('');
  const copy = async () => {
    try {
      await window.navigator.clipboard.writeText(command);
      setState(translate('net.copied'));
    } catch {
      setState(translate('net.copyManual'));
    }
  };
  return e(
    'div',
    { className: 'dss-net-command' },
    e('span', { className: 'dss-net-label' }, label),
    e('code', null, command),
    e('button', { type: 'button', className: 'dss-pill', onClick: copy }, state || translate('net.copy')),
  );
}
function NetworkStatus({ busy, remote, candidate }) {
  const [data, setData] = useState(null);
  const [checking, setChecking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showDetails, setShowDetails] = useState(true);
  const pendingRemote = candidate?.remote && candidate.remote !== remote ? candidate.remote : null;
  useEffect(() => {
    let alive = true;
    const provider = candidate?.config?.remoteWeb?.label;
    if (pendingRemote && !attempt) {
      setData({ ok: true, candidate: true, provider });
      setChecking(false);
      return;
    }
    setChecking(true);
    const request = pendingRemote
      ? API.saveConnection({
          remote: pendingRemote,
          expectedRemote: candidate.expectedRemote,
          expectedBranch: candidate.expectedBranch,
          expectedAutoRepo: candidate.expectedAutoRepo,
          validateOnly: true,
        }).then(answer => ({ ok: answer.ok, candidate: true, provider, error: answer.error }))
      : API.network();
    request
      .then(d => alive && setData(d))
      .catch(err => alive && setData({ ok: false, error: err.message || String(err) }))
      .finally(() => alive && setChecking(false));
    return () => {
      alive = false;
    };
  }, [attempt, remote, candidate, pendingRemote]);
  const ok = Boolean(data?.ok);
  const probe = ok ? data.probe : null;
  const route = !data
    ? translate('net.checking')
    : !ok
      ? translate('net.detectFailed', { error: data.error || translate('net.unknownReason') })
      : data.candidate
        ? data.provider
        : data.route === 'proxy'
          ? translate(PROXY_SOURCES[data.source] || 'net.proxy') + ' ' + proxyShort(data.proxy)
          : data.route === 'ssh'
            ? 'SSH'
            : translate('net.direct');
  const result =
    ok && data.candidate
      ? translate('net.verified')
      : !probe
        ? ''
        : probe.ok
          ? probe.ms + ' ms'
          : translate('net.connectFailed', { title: probe.title });
  const commands = ok && data.commands;
  const hasDetails = Boolean(commands || (probe && !probe.ok));
  return e(
    'div',
    { className: 'dss-net' },
    e(
      'div',
      { className: 'dss-net-row' },
      e(
        'button',
        {
          type: 'button',
          className: 'dss-net-trigger',
          title: translate('net.recheckTitle'),
          'aria-label': [
            translate('net.label'),
            checking ? translate('net.checkingShort') : route,
            !checking && result,
            translate('net.recheck'),
          ]
            .filter(Boolean)
            .join(translate('net.ariaSeparator')),
          disabled: checking || busy,
          onClick: () => {
            setShowDetails(true);
            setAttempt(n => n + 1);
          },
        },
        e('span', { className: 'dss-net-dot', 'data-route': ok ? data.route : 'unknown', 'aria-hidden': true }),
        e(
          'span',
          { className: 'dss-net-text' },
          e('span', null, translate('net.label')),
          e('b', null, checking ? translate('net.checking') : route),
          !checking && result
            ? e('span', { className: probe?.ok || data?.candidate ? 'dss-desc' : 'dss-err' }, result)
            : null,
        ),
      ),
      hasDetails
        ? e(
            'button',
            {
              className: 'dss-link',
              type: 'button',
              'aria-expanded': showDetails,
              'aria-label': showDetails ? translate('net.collapse') : translate('net.expand'),
              onClick: () => setShowDetails(value => !value),
            },
            e('span', { 'aria-hidden': true }, showDetails ? '▾' : '▸'),
          )
        : null,
    ),
    hasDetails && showDetails
      ? e(
          'div',
          { className: 'dss-net-detail' },
          probe && !probe.ok ? e('div', { className: 'dss-err' }, probe.reason + '。' + probe.action) : null,
          commands ? e(CopyCommand, { label: translate('net.set'), command: commands.set }) : null,
          commands ? e(CopyCommand, { label: translate('net.unset'), command: commands.unset }) : null,
          commands?.placeholder ? e('div', { className: 'dss-desc' }, translate('net.portHint')) : null,
        )
      : null,
  );
}
