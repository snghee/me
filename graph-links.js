function buildWikiLinks(nodes, contentsByPath) {
  const normalizePath = value => {
    let decoded = String(value).trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {}
    return decoded
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.md$/i, '')
      .normalize('NFC')
      .toLocaleLowerCase('en-US');
  };
  const byPath = new Map();
  const byName = new Map();

  nodes.forEach(node => {
    const key = normalizePath(node.path);
    byPath.set(key, node);
    const name = key.split('/').at(-1);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(node);
  });

  function resolveTarget(target, source) {
    let value = target.split('|', 1)[0].trim();
    const headingIndex = value.indexOf('#');
    if (headingIndex >= 0) value = value.slice(0, headingIndex);
    if (!value || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) return null;

    let decoded = value;
    try {
      decoded = decodeURIComponent(decoded);
    } catch {}
    decoded = decoded.replace(/\\/g, '/');

    if (decoded.startsWith('./') || decoded.startsWith('../') || decoded.startsWith('/')) {
      const sourceFolder = source.path.split('/').slice(0, -1);
      const segments = decoded.startsWith('/') ? [] : sourceFolder;
      for (const segment of decoded.split('/')) {
        if (!segment || segment === '.') continue;
        if (segment === '..') {
          if (!segments.length) return null;
          segments.pop();
        } else {
          segments.push(segment);
        }
      }
      return byPath.get(normalizePath(segments.join('/'))) || null;
    }

    const key = normalizePath(decoded);
    if (decoded.includes('/')) return byPath.get(key) || null;

    const sourceFolder = normalizePath(source.path.split('/').slice(0, -1).join('/'));
    const localMatch = byPath.get(normalizePath(`${sourceFolder}/${decoded}`));
    if (localMatch) return localMatch;

    const candidates = byName.get(key) || [];
    if (candidates.length < 2) return candidates[0] || null;

    const sourceParts = sourceFolder ? sourceFolder.split('/') : [];
    const distanceFromSource = node => {
      const folderParts = normalizePath(node.path).split('/').slice(0, -1);
      let common = 0;
      while (
        common < sourceParts.length &&
        common < folderParts.length &&
        sourceParts[common] === folderParts[common]
      ) common++;
      return sourceParts.length + folderParts.length - 2 * common;
    };
    return candidates
      .slice()
      .sort((a, b) => distanceFromSource(a) - distanceFromSource(b) || a.path.localeCompare(b.path))[0];
  }

  function withoutCode(source) {
    let fenceCharacter = null;
    let fenceLength = 0;
    const lines = source.split(/\r?\n/).filter(line => {
      if (fenceCharacter) {
        if (new RegExp(`^ {0,3}${fenceCharacter}{${fenceLength},}\\s*$`).test(line)) {
          fenceCharacter = null;
          fenceLength = 0;
        }
        return false;
      }
      const opening = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (opening) {
        fenceCharacter = opening[1][0];
        fenceLength = opening[1].length;
        return false;
      }
      return true;
    });
    return lines.join('\n')
      .replace(/(`+)[^\n]*?\1/g, '')
      .replace(/<!--[\s\S]*?-->/g, '');
  }

  const links = [];
  const seen = new Set();
  for (const source of nodes) {
    let markdown = String(contentsByPath.get(source.path) || '');
    if (markdown.startsWith('---')) {
      markdown = markdown.replace(/^---\s*\r?\n[\s\S]*?\r?\n---(?:\s*\r?\n|$)/, '');
    }
    markdown = withoutCode(markdown);
    for (const match of markdown.matchAll(/!?\[\[([^\]]+)\]\]/g)) {
      const target = resolveTarget(match[1], source);
      if (!target || target.id === source.id) continue;
      const [left, right] = [source.id, target.id].sort();
      const key = `${left}||${right}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ source: source.id, target: target.id, type: 'wiki' });
    }
  }
  return links;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = buildWikiLinks;
}
