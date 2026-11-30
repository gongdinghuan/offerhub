const entities = {
  amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' ', rsquo:'’', lsquo:'‘',
  ndash:'–', mdash:'—', ldquo:'“', rdquo:'”', bull:'•', hellip:'…'
};

function decode(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, key) => {
    if (key[0] !== '#') return entities[key.toLowerCase()] ?? match;
    const value = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
  });
}

// The boards supply HTML. Only plain text is stored or displayed.
const listStart = '\u0002list';
const listEnd = '\u0002end';
const headingStart = '\u0002heading';
function lines(content, boundaries = false) {
  if (typeof content !== 'string') return [];
  const html = /&lt;(?:div|p|ul|h\d|li|br|strong)\b/i.test(content) && !/<(?:div|p|ul|h\d|li|br|strong)\b/i.test(content)
    ? decode(content) : content;
  let body = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
  if (boundaries) {
    // Greenhouse adds employer-wide boilerplate in its content-conclusion wrapper.
    body = body.split(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bcontent-conclusion\b/i, 1)[0]
      .replace(/<(\/?)(?:ul|ol)\b[^>]*>/gi, (_, end) => '\n' + (end ? listEnd : listStart) + '\n')
      .replace(/<h[1-6]\b[^>]*>/gi, '\n' + headingStart + '\n');
  }
  return body
    .replace(/<\/?(?:p|li|div|ul|ol|h[1-6]|br)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '').split('\n')
    .map(line => decode(line).replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function section(label) {
  const key = label.toLowerCase().replace(/[’‘]/g, "'").replace(/[.：:\s]+$/g, '');
  if (/^(?:(?:core |key |job |role )?responsibilit(?:y|ies)|you will|what (?:you'll|you will) (?:do|be doing(?: at zenni)?)|岗位职责|工作职责|工作内容)$/.test(key)) return 'duties';
  if (/^(?:(?:job |minimum |required |basic )?(?:qualifications?|requirements?)|you (?:are|have)|what (?:we're looking for|you will need|you bring)|the ideal candidate would possess|任职要求|任职资格|岗位要求)$/.test(key)) return 'requirements';
  if (/^(?:bonus points|plus if|nice to have|preferred qualifications?|加分项)$/.test(key)) return 'preferred';
  if (/^(?:about .+|perks(?: & benefits)?|benefits|zenni offers you|join us|who we are|we look forward to hearing from you!|equal opportunity.*|薪资福利|关于我们)$/.test(key)) return 'end';
  return '';
}

export function postingSections(content, lists) {
  const output = { duties: [], requirements: [] };
  function add(kind, text) {
    if (kind === 'preferred') output.requirements.push('加分项：' + text);
    else if (kind === 'duties' || kind === 'requirements') output[kind].push(text);
  }
  if (Array.isArray(lists)) {
    for (const list of lists) {
      const kind = section(lines(list?.text).join(' '));
      for (const text of lines(list?.content)) add(kind, text);
    }
  } else {
    let current = '', depth = 0, pastList = false;
    for (const text of lines(content, true)) {
      if (text === listStart) { depth++; pastList = false; continue; }
      if (text === listEnd) { depth = Math.max(0, depth - 1); pastList = depth === 0; continue; }
      if (text === headingStart) { current = ''; continue; }
      const heading = section(text);
      if (heading) { current = heading; pastList = false; }
      else if (!pastList) add(current, text);
    }
  }
  return output;
}

// Older records may have an editor's translated title and no stored original.
export function displayTitle(current, previous, source) {
  if (previous?.title && (!source?.sourceTitle || source.sourceTitle === current)) return previous.title;
  return current;
}

// Keep curated descriptions where the upstream has never supplied that field.
// Subsequent snapshots can also clear a previously imported section.
export function descriptionFields(sections, previous, source) {
  const supplied = Object.keys(sections).filter(key => sections[key].length);
  const fields = Object.fromEntries(Object.entries(sections).map(([key, value]) => [
    key, value.length || source?.suppliedSections?.includes(key) ? value : previous?.[key] || []
  ]));
  return { fields, supplied };
}
