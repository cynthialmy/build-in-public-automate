export function dirty(version) {
  return version?.drafts.some((text, i) => text !== version.saved[i]) ?? false
}

export function source(item) {
  const c = item.comparison
  const label = c
    ? ['Repo', item.sourceLabel, c.head.slice(0, 8)].filter(Boolean).join(' · ')
    : 'MP4 · ' + (item.sourceLabel || item.name)
  return (
    label +
    ' · ' +
    ({ original: 'Original audio', music: 'Studio music' }[item.audioMode] ||
      'Audio unspecified')
  )
}

export function versions(items) {
  return items
    .filter((item) => item.hash && !item.error)
    .sort((a, b) => a.created - b.created || a.name.localeCompare(b.name))
    .map((item, index) => {
      const drafts = [0, 1].map((i) => item.drafts[i]?.text ?? '')
      return {
        ...item,
        id: index + 1,
        src: source(item),
        drafts,
        saved: [...drafts],
        pending: [false, false],
        status: ['', ''],
      }
    })
    .reverse()
}

export async function saveDraft(version, i, post) {
  const text = version.drafts[i]
  if (version.pending[i]) return
  if (!text.trim()) {
    version.status[i] = 'Enter draft text.'
    return
  }
  version.pending[i] = true
  version.status[i] = 'Saving…'
  try {
    await post({
      name: version.name,
      hash: version.hash,
      platform: ['x', 'linkedin'][i],
      text,
    })
    version.saved[i] = text
    version.status[i] = 'Saved to #' + version.id
  } catch (error) {
    version.status[i] = 'Save failed. ' + error.message
  } finally {
    version.pending[i] = false
  }
}
