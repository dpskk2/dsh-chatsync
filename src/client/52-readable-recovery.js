// Use the host's own Markdown primitive when available, including code/list rendering.
let recoveryUi = {};
try {
  recoveryUi = require('@deepseek-ai/dsh-client-ui-primitives');
} catch {
  /* older hosts keep readable text */
}
function recoveryMarkdownLabels() {
  return {
    code: {
      copyLabel: translate('readable.copy'),
      copiedLabel: translate('readable.copied'),
      toolbarLabels: {
        codeLabel: translate('readable.code'),
        wrapLabel: translate('readable.wrap'),
        unwrapLabel: translate('readable.unwrap'),
      },
    },
    footnotes: translate('readable.footnotes'),
  };
}
function RecoveryMarkdown({ text }) {
  if (recoveryUi.MarkdownText)
    return e(recoveryUi.MarkdownText, { text, streaming: false, labels: recoveryMarkdownLabels() });
  return e('div', { className: 'dss-readable-text' }, text);
}

function recoveryMessage(message, difference, key) {
  return e(
    'article',
    {
      key,
      className:
        'dss-message dss-message-' +
        message.role +
        (difference ? ' dss-message-different dss-message-diff-' + difference : ''),
      'aria-label':
        (message.role === 'user' ? translate('readable.userMessage') : translate('readable.assistantReply')) +
        (difference ? translate('readable.differs') : ''),
    },
    e(
      'div',
      { className: 'dss-message-body' },
      message.content.map((part, i) =>
        part.type === 'text'
          ? message.role === 'assistant'
            ? e(RecoveryMarkdown, { key: i, text: part.text })
            : e('div', { key: i, className: 'dss-readable-text' }, part.text)
          : e(
              'div',
              { key: i, className: 'dss-file-preview' },
              e('span', { 'aria-hidden': true }, '▧'),
              e('span', null, part.name),
              part.bytes ? e('small', null, fmtBytes(part.bytes)) : null,
            ),
      ),
    ),
  );
}

function RecoveryReadableVersion({ value, onMore, loading }) {
  const presentation = value.presentation;
  if (value.missing || presentation?.kind === 'missing')
    return e('p', { className: 'dss-desc' }, translate('readable.noFile'));
  if (!presentation)
    return e('div', { className: 'dss-readable-text' }, value.text || value.hint || translate('readable.noPreview'));
  if (presentation.kind === 'conversation')
    return e(
      'div',
      { className: 'dss-transcript', 'aria-label': translate('readable.conversation') },
      presentation.messages.map((message, index) => recoveryMessage(message, false, message.id + ':' + index)),
      !presentation.total ? e('p', { className: 'dss-desc' }, translate('readable.noMessages')) : null,
      presentation.incomplete ? e('p', { className: 'dss-err' }, translate('readable.incomplete')) : null,
      presentation.hasMore
        ? e(
            'button',
            { type: 'button', className: 'dss-pill', disabled: loading, onClick: onMore },
            loading ? translate('readable.reading') : translate('readable.more'),
          )
        : null,
    );
  if (presentation.kind === 'fields')
    return e(
      'div',
      { className: 'dss-readable-fields' },
      presentation.note ? e('p', { className: 'dss-desc' }, presentation.note) : null,
      e(
        'dl',
        null,
        presentation.fields.map((field, i) =>
          e('div', { key: i, className: 'dss-readable-field' }, e('dt', null, field.name), e('dd', null, field.value)),
        ),
      ),
    );
  if (presentation.kind === 'projects')
    return e(
      'div',
      { className: 'dss-readable-projects' },
      presentation.projects.map(project =>
        e(
          'article',
          { key: project.id },
          e('strong', null, project.title),
          e('div', null, project.location),
          e('div', { className: 'dss-desc' }, translate('readable.sessions', { count: project.sessions })),
        ),
      ),
      e('p', { className: 'dss-desc' }, translate('readable.archived', { count: presentation.archived })),
    );
  if (presentation.kind === 'image')
    return e(
      'figure',
      { className: 'dss-readable-image' },
      e('img', { src: presentation.url, alt: presentation.name }),
      e('figcaption', null, presentation.name),
    );
  if (presentation.kind === 'file')
    return e(
      'div',
      { className: 'dss-file-preview' },
      e('span', { 'aria-hidden': true }, '▧'),
      e('strong', null, presentation.name),
      e('span', null, fmtBytes(presentation.bytes)),
      presentation.note ? e('p', { className: 'dss-desc' }, presentation.note) : null,
    );
  return e(
    'div',
    null,
    presentation.kind === 'markdown'
      ? e(RecoveryMarkdown, { text: presentation.text })
      : e('pre', { className: 'dss-readable-text' }, presentation.text),
    presentation.truncated ? e('p', { className: 'dss-desc' }, translate('readable.truncated')) : null,
  );
}

function RecoveryTranscriptComparison({ local, remote, headings, onMore, loading }) {
  const key = message => JSON.stringify([message.role, message.content]);
  const comparison = useMemo(
    () => alignRecoveryRows(local.messages.map(key), remote.messages.map(key)),
    [local.messages, remote.messages],
  );
  const hasMore = local.hasMore || remote.hasMore;
  const incomplete = local.incomplete || remote.incomplete;
  const rows = comparison.rows;
  // While paging, only compare through the last pair seen on both sides.
  // An apparent insertion after it may match a message on the next page.
  const lastMatch = hasMore
    ? rows.findLastIndex(([i, j, changed]) => !changed && i != null && j != null)
    : rows.length - 1;
  return e(
    'div',
    { className: 'dss-transcript-comparison' },
    e(
      'div',
      { className: 'dss-transcript-headings' },
      headings.map((label, i) => e('div', { key: i, className: 'dss-readable-heading' }, label)),
    ),
    comparison.limited || incomplete
      ? e(
          'div',
          { role: 'status' },
          comparison.limited ? translate('readable.longTranscript') : translate('readable.diffIncomplete'),
        )
      : null,
    e(
      'div',
      { className: 'dss-transcript-scroll', tabIndex: 0, 'aria-label': translate('readable.scrollCompare') },
      e(
        'div',
        { className: 'dss-transcript-grid' },
        rows.flatMap(([i, j, changed], row) =>
          [i, j].map((index, side) => {
            const version = side ? remote : local;
            const difference = changed && row <= lastMatch && !incomplete && (side ? 'add' : 'remove');
            return e(
              'div',
              { key: row + ':' + side, className: 'dss-transcript-cell' },
              index == null ? null : recoveryMessage(version.messages[index], difference),
            );
          }),
        ),
      ),
      !rows.length && !hasMore ? e('p', null, translate('readable.noPreviewRows')) : null,
      hasMore && !comparison.clipped
        ? pill(loading ? translate('readable.reading') : translate('readable.more'), () => onMore(), {
            disabled: loading,
          })
        : null,
    ),
  );
}

function RecoveryReadableComparison({
  preview,
  record,
  onMore,
  loading,
  headings = [translate('readable.local'), translate('readable.remote')],
}) {
  const single =
    record?.reason === 'local-project-unavailable' &&
    record.versions?.local?.sha256 &&
    record.versions.local.sha256 === record.versions?.remote?.sha256;
  const local = preview.local.presentation,
    remote = preview.remote.presentation;
  if (!single && local?.kind === 'conversation' && remote?.kind === 'conversation')
    return e(RecoveryTranscriptComparison, { local, remote, headings, onMore, loading });
  return e(
    'div',
    { className: 'dss-readable-comparison', style: single ? { gridTemplateColumns: 'minmax(0,1fr)' } : undefined },
    (single ? ['local'] : ['local', 'remote']).map(side =>
      e(
        'section',
        { key: side, className: 'dss-readable-side' },
        e(
          'div',
          { className: 'dss-readable-heading' },
          single ? translate('readable.migrated') : headings[side === 'local' ? 0 : 1],
        ),
        e(
          'div',
          { className: 'dss-readable-scroll', tabIndex: 0 },
          e(RecoveryReadableVersion, { value: preview[side], onMore: () => onMore?.(side), loading }),
        ),
      ),
    ),
  );
}
