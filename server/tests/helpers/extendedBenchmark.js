// Unlabelled arrivals compete for positions but never count as negative feedback.
export function extendedMetrics(rows) {
  const metrics = {};
  const labels = {
    'Deep reads': row => row.outcome?.attentionBucket >= 3,
    'Opened originals': row => row.outcome?.openedOriginalCount > 0,
    Saved: row => row.outcome?.savedInd === 1,
    'Positive probes': row => row.expected === 'positive'
  };
  for (const [label, matches] of Object.entries(labels)) {
    const targets = rows.filter(matches);
    metrics[label] = targets.length;
    for (const k of [10, 20, 50]) {
      metrics[label + ' in top ' + k] = targets.filter(row => row.rank <= k).length;
      metrics['Control ' + (label === 'Saved' ? label : label.toLowerCase()) + ' in top ' + k] =
        targets.filter(row => row.neutralRank <= k).length;
    }
  }
  return metrics;
}
