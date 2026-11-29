const parts = {
search:'<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
bookmark:'<path d="M6 4h12v17l-6-4-6 4z"/>',
briefcase:'<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V4h8v3M3 12q9 6 18 0M11 14h2"/>',
building:'<path d="M3 21h18M5 21V4h10v17m0-13h4v13M8 8h1m2 0h1M8 12h1m2 0h1M8 16h1m2 0h1"/>',
pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.3"/>',
calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5m10-5v5M3 11h18m-13 4h2m3 0h2"/>',
clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
bell:'<path d="M18 8a6 6 0 0 0-12 0c0 6-2 7-3 9h18c-1-2-3-3-3-9ZM10 20q2 2 4 0"/>',
chevron:'<path d="m8 10 4 4 4-4"/>',right:'<path d="m9 6 6 6-6 6"/>',left:'<path d="m15 6-6 6 6 6"/>',
sliders:'<path d="M3 7h5m5 0h8M3 17h10m5 0h3"/><circle cx="10.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
user:'<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
chart:'<path d="M4 4v16h17M8 15l4-5 4 2 5-7"/>',send:'<path d="m3 10 18-7-6 18-4-7zM11 14l10-11"/>',
layers:'<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5m-18 4 9 5 9-5"/>',
grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
gov:'<path d="m2 8 10-6 10 6zM4 21h16M6 11v7m6-7v7m6-7v7M3 18h18"/>',
message:'<path d="M4 4h16v13H9l-5 4z"/><path d="M8 9h8m-8 4h5"/>',
check:'<path d="m4 12 5 5L20 6"/>',close:'<path d="m5 5 14 14M19 5 5 19"/>',external:'<path d="M13 3h8v8m0-8L10 14m-1-9H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
book:'<path d="M3 5c4-1 6 0 9 2 3-2 5-3 9-2v14c-4-1-6 0-9 2-3-2-5-3-9-2zM12 7v14"/>',
sort:'<path d="M8 4v16m-4-4 4 4 4-4M16 20V4m-4 4 4-4 4 4"/>',
flag:'<path d="M5 21V4c6-4 8 4 15 0v10c-7 4-9-4-15 0"/>',
file:'<path d="M5 2h9l5 5v15H5zM14 2v6h5M8 12h8m-8 4h6"/>',
globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
star:'<path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>',
shield:'<path d="m12 2 8 3v6c0 6-5 9-8 11-3-2-8-5-8-11V5z"/><path d="m8 11 3 3 5-6"/>',
edit:'<path d="m14 5 5 5M4 20l5-1L21 7l-5-5L4 14z"/>',login:'<path d="M13 4h7v16h-7M3 12h12m-5-5 5 5-5 5"/>'
};
const aliases = {location:'pin',mapPin:'pin','map-pin':'pin','chevron-right':'right','chevron-left':'left','chevron-down':'chevron',filter:'sliders',company:'building',government:'gov',education:'book',users:'user',job:'briefcase',review:'message',heart:'bookmark',link:'external',x:'close','arrow-left':'left','building-2':'building',alert:'flag',list:'file',history:'clock'};
export function icon(name) {
  return '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+(parts[name]||parts[aliases[name]]||parts.file)+'</svg>';
}
