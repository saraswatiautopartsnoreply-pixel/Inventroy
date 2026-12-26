export function createFitmentSourceServices(dependencies, state, services) {
  const { host } = dependencies;

  function preferredPartSearchRank(url) {
    try {
      const host = new URL(url).hostname.toLocaleLowerCase().replace(/^www\./, '');
      if (host === 'boodmo.com' || host.endsWith('.boodmo.com')) return 0;
      if (host === 'spareto.com' || host.endsWith('.spareto.com')) return 1;
      if (/^(?:[^.]+\.)?autodoc\.[a-z.]+$/.test(host) || host.endsWith('.autodoc.com')) return 2;
      if (host === 'mann-filter.com' || host.endsWith('.mann-filter.com')) return 3;
      if (host === 'teknorot.com' || host.endsWith('.teknorot.com')) return 4;
    } catch { /* Invalid URLs rank as general web results. */ }
    return 5;
  }
  function prioritizePartSearchSources(sources) {
    return [...sources].sort((left, right) => preferredPartSearchRank(left.url) - preferredPartSearchRank(right.url));
  }

  return { preferredPartSearchRank, prioritizePartSearchSources };
}
