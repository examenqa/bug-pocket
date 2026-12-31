const $ = selector => document.querySelector(selector)
const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const paths = {
  dots: 'M5 12h.2M12 12h.2M19 12h.2',
  share: 'M12 15V3m-5 5 5-5 5 5M5 11H3v10h18V11h-2',
  code: 'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  star: 'M12 2l3 6.6 7 .8-5.2 5 1.4 7-6.2-3.5-6.2 3.5 1.4-7-5.2-5 7-.8Z',
  plus: 'M5 12h14M12 5v14',
  down: 'M6 9l6 6 6-6', back: 'M20 12H4m7-7-7 7 7 7',
  panel: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1M9 4v16',
  x: 'M6 6l12 12M18 6 6 18',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  layers: 'M2 8l10-5 10 5-10 5ZM2 13l10 5 10-5M2 17l10 5 10-5',
  image: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M3 17l5-5 4 4 4-5 5 5M10 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  ai: 'M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM19 2v6m-3-3h6',
  copy: 'M8 8h13v13H8zM4 16H3V3h13v1',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  send: 'M3 10l18-7-7 18-3-8ZM11 13 21 3',
  check: 'M4 12l5 5L20 6',
  link: 'M9 15l6-6M7 11 5 13a4 4 0 0 0 6 6l2-2M11 7l2-2a4 4 0 0 1 6 6l-2 2',
  open: 'M7 17 18 6M7 6h11v11',
  clock: 'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2',
  undo: 'M4 10h11a6 6 0 0 1 6 6v2M9 5l-5 5 5 5',
  message: 'M4 4h16v13H9l-5 4Z',
  pulse: 'M2 13h5l3-9 4 16 3-7h5',
  flag: 'M5 21V4q4-3 8 0t7 0v10q-3 3-7 0t-8 0',
  folder: 'M2 5h8l3 3h9v12H2Z',
  cube: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10',
  tag: 'M3 3h9l10 10-9 9L3 12ZM8 8h.2',
  status: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 3v9l6 6',
  first: 'M4 3h11l5 5v13H4ZM14 3v6h6M9 14h6m-3-3v6',
  zoom: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6M7 10h6M10 7v6'
}
function icon(key, size = 17) {
  return `<svg aria-hidden="true" class="icon ${key}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`
}
function logo(name) {
  const shapes = {
    Sprigcart: '<path d="M5 15Q2 4 19 4Q19 21 7 17L5 20L4 19L14 9Z"/>',
    Daybeam: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2M6 6l1 1m10 10 1 1M6 18l1-1M17 7l1-1" fill="none" stroke="white" stroke-width="2" stroke-linecap="round"/>',
    Peakpad: '<path d="M2 18 10 5l3 5-5 8Zm9 0 5-9 6 9Z"/>'
  }
  return name ? `<svg aria-hidden="true" class="logo ${name}" viewBox="0 0 24 24" fill="white">${shapes[name]}</svg>` : ''
}
function statusIcon(status) {
  const n = states.indexOf(status)
  return `<span aria-hidden="true" class="state s${n}">${n >= 3 ? icon(n === 3 ? 'check' : 'x', 13) : ''}</span>`
}
const levels = ['', 'Low', 'Medium', 'High', 'Critical']
function severity(value) {
  return `<span class="level l${levels.indexOf(value)}">${value ? '<i></i><i></i><i></i>' : '–'}</span>${value || 'None'}`
}
function options(values, selected, empty = 'None') {
  return values.map(v => `<option value="${v}" ${v === selected ? 'selected' : ''}>${v || empty}</option>`).join('')
}

let current, starred = false, first = false, project = '', query = '', sequence = 130
let comparing = false
const newIssues = []
const collapsed = new Set(['Done', 'Canceled'])
const issues = () => first ? newIssues : samples
const nameOf = item => item.title.trim() || item.note.trim() || 'Untitled issue'
let noticeTimer
function toast(message) {
  clearTimeout(noticeTimer)
  $('#notice').textContent = message
  noticeTimer = setTimeout(() => $('#notice').textContent = '', 2400)
}
function nav(mobile = false) {
  function link(action, glyph, label, active, count = '') {
    return `<button data-go="${action}" ${active ? 'aria-current="page"' : ''}>${glyph}${label}<span>${count}</span></button>`
  }
  return `<div class="brand"><img src="../../assets/brand/bugpocket-mark-light.svg" alt="">Bug Pocket
    ${mobile ? '<button data-go="close" aria-label="Close navigation">' + icon('x') + '</button>' : ''}</div>
    <nav aria-label="Issues">
      ${link('all', icon('list',19), 'All issues', !project && !starred && !first && !comparing, issues().length)}
      ${link('starred', icon('star',18), 'Starred', starred, issues().filter(i => i.starred).length)}
      ${first ? '' : '<h2>Projects</h2>' + Object.keys(projects).map(p =>
        link(p, logo(p), p, p === project, samples.filter(i => i.project === p).length)).join('')}
    </nav>
    <nav class="examples" aria-label="Prototype">
      <h2>Prototype</h2>
      ${link('compare',icon('ai',19),'AI comparison',comparing)}
      ${link('first',icon('first',18),'First capture',first)}
    </nav>`
}
function updateNav() {
  $('#rail').innerHTML = nav()
  $('#drawer').innerHTML = nav(true)
}
function header(content, buttons) {
  return `<header><button class="square" data-go="menu" aria-label="Toggle navigation">${icon('panel',19)}</button>
    <div class="crumb">${content}</div><div class="actions">${buttons}</div></header>`
}
const createButton = `<button class="primary" data-go="new">${icon('plus',18)}New issue</button>`
function list(focusId) {
  current = null
  comparing = false
  updateNav()
  const title = starred ? 'Starred' : 'Issues'
  document.title = title + ' · Bug Pocket'
  $('#main').innerHTML = header(`<span class="workspace">Workspace <b>/</b></span>${title}`, first && !newIssues.length ? '' : createButton) +
    `<section class="listing"><div class="tools"><h1>${title} <span id="count" aria-live="polite"></span></h1>
      <label class="searchbox">${icon('search',18)}<input type="search" placeholder="Search issues" aria-label="Search issues" value="${esc(query)}"><kbd>/</kbd></label>
      <label class="filter">${icon('layers')}<select aria-label="Filter by project">${options(['',...Object.keys(projects)],project,'All projects')}</select>${icon('down',14)}</label>
    </div><div id="rows"></div></section>`
  $('.searchbox input').oninput = e => { query = e.target.value; rows() }
  $('.filter select').onchange = e => { project = e.target.value; updateNav(); rows() }
  rows()
  window.scrollTo(0,0)
  if (focusId) ($(`[data-id="${focusId}"]`) || $('#main')).focus()
}
function firstCapture() {
  return `<div class="guide">
    <h1>Capture your first issue</h1>
    <p>Press <span class="keys"><kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>P</kbd></span> in any app, <span>type one line, and press <strong>Save</strong>.</span></p>
    <ol>
      <li>${icon('camera',21)}<div><h2>Capture</h2>Open Quick Capture without leaving your app.</div></li>
      <li>${icon('message',21)}<div><h2>Type one line</h2>Try “The cart total didn’t change.”</div></li>
      <li>${icon('ai',21)}<div><h2>Let AI finish it</h2>Ask Claude or ChatGPT to write the steps and results.</div></li>
    </ol>
    <div class="manual">Starting without a capture?<button class="outline" data-go="new">${icon('plus',17)}New issue</button></div>
  </div>`
}
function searchText(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}
function rows() {
  const term = searchText(query.trim())
  const filtered = issues().filter(i => (!starred || i.starred) && (!project || project === i.project) &&
    searchText([i.id, i.title, i.note, i.tags, i.project, i.module].join(' ')).includes(term))
  $('#count').textContent = filtered.length
  if (!filtered.length) {
    const empty = first && !issues().length
    $('.tools').hidden = empty
    $('#rows').innerHTML = empty ? firstCapture() : `<div class="empty">${icon('search',36)}
      <h1>No matching issues</h1>
      <p>${starred && !query && !project ? 'Use the star on an issue to keep it here.' : 'Try another search or project.'}</p>
      <button class="outline" data-go="all">Show all issues</button></div>`
    return
  }
  $('.tools').hidden = false
  $('#rows').innerHTML = `<div class="grid labels"><span>ID</span><span>Title</span><span>Project</span><span>Severity</span><span>Shots</span><span>Updated</span></div>` +
    states.map(status => {
      const group = filtered.filter(i => i.status === status)
      if (!group.length) return ''
      const expanded = !collapsed.has(status) || Boolean(query.trim() || project || starred)
      return `<section class="group"><h2><button data-group="${status}" aria-expanded="${expanded}">
        ${icon('down',15)}${statusIcon(status)}${status}<span>${group.length}</span></button></h2>
        <div ${expanded ? '' : 'hidden'}>${group.map(i => `
          <button data-id="${i.id}" class="grid row" title="${esc(nameOf(i))}">
            <span class="id">${i.id}</span>
            <span class="subject"><strong>${esc(nameOf(i))}</strong>${i.starred ? icon('star',14) : ''}</span>
            <span class="project">${logo(i.project)}${i.project || 'No project'}</span>
            <span class="severity">${severity(i.severity)}</span>
            <span class="shots" aria-label="${i.shots.length} screenshots">${icon('image',16)}${i.shots.length}</span>
            <span class="time">${i.updated}</span>
          </button>`).join('')}</div></section>`
    }).join('')
}

function property(name, key, glyph, choices, display) {
  const value = current[key]
  const control = choices
    ? `<span class="choice">${display ?? value}<select data-field="${key}" aria-label="${name}">${options(choices,value)}</select>${icon('down',13)}</span>`
    : field(key, name, 'None')
  return `<label class="prop"><span>${icon(glyph,16)}${name}</span>${control}</label>`
}
function technicalDetails() {
  const fields = Object.entries(current.technical)
  if (!fields.length) return ''
  return `<section class="technical">
    <h3>Technical details</h3><p>Added automatically</p>
    ${fields.map(([key,value]) => `<div>
      <div><span>${technicalLabels[key]}</span>${esc(value)}</div>
      <button class="square" data-remove="${key}" aria-label="Remove ${technicalLabels[key]}">${icon('x',16)}</button>
    </div>`).join('')}
  </section>`
}
function removeDetail(key) {
  delete current.technical[key]
  const section = $('.technical')
  const row = section.querySelector(`[data-remove="${key}"]`).parentElement
  const next = row.nextElementSibling?.querySelector('button') || row.previousElementSibling?.querySelector('button')
  row.remove()
  if (!section.querySelector('button')) section.remove()
  const focusTarget = next || $('.more summary')
  focusTarget.focus()
  changed()
  toast(technicalLabels[key] + ' removed')
}
function properties() {
  const i = current
  return `<button class="compact" data-go="props" aria-label="Issue properties" aria-expanded="false">
      ${statusIcon(i.status)}${i.status}<span>${severity(i.severity)}</span><span>${logo(i.project)}${i.project || 'No project'}</span>${icon('down',15)}</button>
    <div class="properties"><h2>Properties</h2>
      ${property('Status','status','status',states,statusIcon(i.status)+i.status)}
      ${property('Severity','severity','flag',levels,severity(i.severity))}
      ${property('Project','project','folder',['',...Object.keys(projects)],logo(i.project)+(i.project || 'None'))}
      ${property('Module','module','cube',['',...projects[i.project] || []],i.module || 'None')}
      ${property('Tags','tags','tag')}
      <div class="prop"><span>${icon('link',16)}Ticket</span>${i.ticket ?
        `<a href="#ticket" data-go="ticket">${i.ticket}${icon('open',14)}</a>` : '<button data-go="ticket">Link ticket</button>'}</div>
      <details class="more"><summary>${icon('down',15)}More details</summary>
        ${technicalDetails()}
        ${property('Environment','environment','layers')}
        ${property('Device','device','panel')}
        ${property('Browser','browser','search')}
        ${property('User role','role','tag')}
        ${property('Capture','capture','camera',['Draft','Reported','Discarded'])}
        ${property('Entry type','type','list',['Bug','Scenario'])}
        <div class="prop"><span>${icon('clock',16)}Captured</span><span>${i.created || 'Yesterday'}</span></div>
      </details>
    </div>`
}
function field(key, label, hint = '', value = current[key]) {
  return `<textarea rows="1" aria-label="${label}" data-field="${key}" placeholder="${hint}">${esc(value)}</textarea>`
}
function comparisonBar() {
  if (!comparing) return ''
  return `<div class="compare">Prototype
    <div class="switch" role="group" aria-label="Prototype comparison">
      <button data-go="before" aria-pressed="${!current.ai}">Before AI</button>
      <button data-go="after" aria-pressed="${!!current.ai}">${icon('ai',15)}After AI</button>
    </div></div>`
}
function credit() {
  if (!current.ai) return ''
  const {app,time} = current.ai
  return `<div class="credit">
    <span>${icon('ai',16)}${app} wrote the title, steps and results · ${time}</span>
    <button data-go="changes" aria-expanded="false">See changes</button>
    <button data-go="undo">${icon('undo',14)}Undo</button>
  </div>`
}
function revision(key) {
  const ai = current.ai
  if (!ai || !(key in ai.before)) return ''
  const earlier = ai.before[key] || (key === 'title' && ai.originalNote) || 'No text'
  const edited = ai.edited?.has(key) ? '<em>Edited by you since</em>' : ''
  return `<div class="revision"><strong>Before</strong> ${esc(earlier)}${edited}</div>`
}
function toggleRevisions() {
  const visible = $('.document').classList.toggle('reviewing')
  const trigger = $('[data-go=changes]')
  trigger.setAttribute('aria-expanded', visible)
  trigger.textContent = visible ? 'Hide changes' : 'See changes'
}
function screenshot(index) {
  const [key, alt] = current.shots[index]
  if (['checkout','calendar'].includes(key)) return `<img src="${key}.svg" alt="${alt}">`
  const labels = {
    reminders:['10:00   Weekly check-in','10:00   Weekly check-in'],
    files:['Notes from the design review and the follow-up on…','Download →'],
    editor:['Weekend plans','Visit the garden • Pack a lunch'],
    undo:['Weekend plans',''], cart:['Boston fern × 1','Subtotal     $24.00'],
    login:['Welcome back','Sign in'], empty:['Your cart is empty','Browse plants'],
    account:['My account','Orders     ·     Cart (0)'], restored:['Boston fern × 1','Cart (1)'],
    product:['Boston fern','Clay pot     $24.00']
  }
  const [a,b] = labels[key]
  return `<svg class="mock" viewBox="0 0 800 300" role="img" aria-label="${alt}">
    <rect width="800" height="300" fill="#eceef9"/><rect x="51" y="24" width="698" height="252" rx="10" fill="white"/>
    <text x="90" y="72" font-weight="700" fill="#463e83">${current.project}　 /　 ${current.module}</text>
    <path d="M51 98h698" stroke="#e2e8f0"/>
    <text x="90" y="157">${a}</text><rect x="90" y="184" width="478" height="53" rx="8" fill="#eff6ff"/>
    <text x="105" y="218">${b}</text></svg>`
}
function description() {
  const i = current
  const raw = i.id === comparison && !i.ai && !i.title
  const sections = {steps:'Steps', expected:'Expected result', actual:'Actual result', other:'Other details'}
  const missing = Object.keys(sections).filter(k => !i[k])
  return `<section class="description">
      <div class="standing" ${i.summary.trim() ? '' : 'hidden'}><h2>${icon('pulse',18)}Where it stands</h2>
        ${field('summary','Where it stands','Add a short update')}</div>
      ${raw ? '' : `<h2>${i.ai && i.id === comparison ? 'Original note' : 'Description'}</h2>${field('note','Description','What went wrong?')}`}
      ${i.shots.length ? `<div class="gallery">${i.shots.map((shot,n) => `<button data-shot="${n}" aria-label="Enlarge screenshot ${n+1}"> ${screenshot(n)}${icon('zoom',18)}</button>`).join('')}</div>` : ''}
      ${Object.entries(sections).map(([k,label]) => i[k] ? `<div class="part"><h3>${label}</h3>${field(k,label)}${revision(k)}</div>` : '').join('')}
      <div class="extras"><button data-go="camera">${icon('camera')}Add screenshot</button>
      <button data-go="summary" ${i.summary.trim() ? 'hidden' : ''}>${icon('pulse')}Add where it stands</button>
      ${missing.length ? `<label class="choice">${icon('plus',16)}Add section<select id="add" aria-label="Add section">
        <option value="">Add section</option>${missing.map(k => `<option value="${k}">${sections[k]}</option>`).join('')}</select></label>` : ''}</div>
    </section>`
}
function discussion() {
  const i = current
  return `<section class="comments"><h2>Comments <span>${i.comments.length}</span></h2>
    ${i.comments.map(([who,time,note]) => `<div class="comment"><span class="avatar ${who}">${who[0]}</span>
      <div><strong>${who}</strong><small>${time}</small><p>${esc(note)}</p></div></div>`).join('')}
    <form><textarea aria-label="Comment" rows="1" placeholder="Add a comment…"></textarea>
      <button class="square primary" aria-label="Post comment" disabled>${icon('send')}</button></form></section>
    <details class="history"><summary>${icon('down',15)}History</summary>
      ${[...i.history,'You captured this issue · ' + (i.created || 'Yesterday')].map(event => `<p>${icon('clock',15)}${event}</p>`).join('')}</details>`
}
function detail(item, focus = '#main') {
  current = item
  updateNav()
  const i = item
  const noteAsTitle = i.id === comparison && !i.ai && !i.title
  document.title = i.id + ' · Bug Pocket'
  $('#main').innerHTML = header(
    `<button data-go="back">${icon('back')}Issues</button><b>/</b>${i.id}
      <span class="shared" ${i.shared ? '' : 'hidden'}>Shared</span>
      <button class="square favorite" data-go="star" aria-label="Star issue" aria-pressed="${!!i.starred}">${icon('star',18)}</button>`,
    issueActions(i)) +
    `<div class="document"><div class="heading">${comparisonBar()}
      <h1>${field(noteAsTitle ? 'note' : 'title','Issue title','Issue title')}</h1>
      ${credit()}${revision('title')}</div>
      <section id="props" aria-label="Properties">${properties()}</section>
      <article>${description()}${discussion()}</article></div>`
  window.scrollTo(0,0)
  $(focus)?.focus({preventScroll:true})
}
function changed() {
  const i = current
  i.updated = 'Just now'
  if (i.fresh && (['title','note','summary','steps','expected','actual','other'].some(k => i[k]?.trim()) || i.comments.length)) {
    i.fresh = false
    issues().unshift(i)
    updateNav()
  }
  $('#saved').innerHTML = i.fresh ? '' : icon('check',15) + 'Saved'
}
function showShot(index) {
  const box = $('#lightbox')
  box.innerHTML = `<div><strong>Screenshot ${index+1} of ${current.shots.length}</strong>
    <button class="square" aria-label="Close screenshot" data-go="close">${icon('x',21)}</button></div>
    ${screenshot(index)}<p>${current.shots[index][1]}</p>`
  box.showModal()
}
function switchAI(after, undo) {
  const i = current
  if (!!i.ai === after) return
  const draft = $('form textarea').value
  if (after) {
    const before = Object.fromEntries(Object.keys(changes).map(key => [key, i[key] || '']))
    i.ai = {app: 'Claude', time: '2 min ago', before, originalNote: i.note}
    Object.assign(i, changes)
    i.history.unshift('Claude wrote the title, steps and results · 2 min ago')
  } else {
    for (const [key,value] of Object.entries(i.ai.before)) {
      if (!i.ai.edited?.has(key)) i[key] = value
    }
    delete i.ai
    i.history.unshift(undo ? 'You undid the AI changes' : 'You returned to the original capture')
  }
  detail(i, comparing ? (after ? '[data-go=after]' : '[data-go=before]') : '#main')
  $('form textarea').value = draft
  $('form button').disabled = !draft.trim()
  if (undo) {
    changed()
    toast('AI changes undone')
  }
}

function navigate(action) {
  const i = current
  if (action === 'menu') {
    if (matchMedia('(max-width: 900px)').matches) $('#drawer').showModal()
    else document.body.classList.toggle('wide')
    return
  }
  if (action === 'copy-link') return previewLink()
  $('dialog[open]')?.close()
  switch(action) {
    case 'close': return
    case 'back':
      if (i.updated === 'Just now' && !i.fresh) collapsed.delete(i.status)
      return list(i.id)
    case 'new':
      if (first && newIssues.length === 0) project = ''
      starred = false
      query = ''
      return detail(issue('BP-' + ++sequence, '', project, states[0], '', 'Just now', '',
        {fresh:true, created:'Just now', environment:'',device:'',browser:'',role:''}), '[aria-label="Issue title"]')
    case 'compare':
      comparing = true
      first = false
      project = query = ''
      starred = false
      return detail(samples.find(item => item.id === comparison))
    case 'star':
      i.starred = !i.starred
      $('.favorite').setAttribute('aria-pressed', i.starred)
      updateNav()
      return
    case 'props':
      $('.compact').setAttribute('aria-expanded', $('#props').classList.toggle('open'))
      return
    case 'summary':
      $('.standing').hidden = false
      $('[data-go=summary]').hidden = true
      $('[data-field=summary]').focus()
      return
    case 'changes': return toggleRevisions()
    case 'before': case 'after': case 'undo':
      return switchAI(action === 'after', action === 'undo')
    case 'copy': return toast('Copy report · Preview only')
    case 'camera': return toast('Add screenshot · Preview only')
    case 'ticket': return toast((i.ticket || 'Link ticket') + ' · Preview only')
    case 'share': return openShare()
    case 'link': return toast('AI link preview · ' + issueLink())
    default:
      if (action === 'first' || action === 'all' || action in projects) first = action === 'first'
      starred = action === 'starred'
      query = ''
      project = action in projects ? action : ''
      list()
      $('#main').focus()
  }
}
document.addEventListener('click', e => {
  const target = e.target.closest('button, a[data-go]')
  if (target?.matches('[aria-haspopup=menu]')) return toggleMenu(target)
  hideMenu(!!target?.closest('.popup'))
  if (!target) return
  const {id, go, group, shot, send, remove} = target.dataset
  if (remove) return removeDetail(remove)
  if (go === 'request') return toast(target.textContent.trim() + ' · Preview only · ' + issueLink())
  if (id) detail(issues().find(i => i.id === id))
  if (go) { e.preventDefault(); navigate(go) }
  if (group) {
    const open = target.getAttribute('aria-expanded') === 'true'
    target.setAttribute('aria-expanded',!open)
    target.parentElement.nextElementSibling.hidden = open
    if (!query && !project && !starred) open ? collapsed.add(group) : collapsed.delete(group)
  }
  if (shot != null) showShot(Number(shot))
  if (send) toast('Send to ' + send + ' · Preview only')
})
document.addEventListener('input', ({target}) => {
  if (target.form) target.form.querySelector('button').disabled = !target.value.trim()
  const key = target.dataset.field
  if (!key) return
  if (current.ai && key in current.ai.before) {
    current.ai.edited ??= new Set()
    current.ai.edited.add(key)
    const marker = key === 'title' ? $('.heading .revision') : target.nextElementSibling
    if (marker && !marker.querySelector('em')) marker.insertAdjacentHTML('beforeend','<em>Edited by you since</em>')
  }
  current[key] = target.value
  changed()
})
document.addEventListener('change', ({target}) => {
  if (target.id === 'add' && target.value) {
    current[target.value] = ' '
    const key = target.value
    $('.description').outerHTML = description()
    $(`[data-field="${key}"]`).select()
    document.activeElement.scrollIntoView({block:'center'})
    return
  }
  const key = target.dataset.field
  if (!key) return
  if (target.tagName === 'SELECT') {
    if (key === 'project') current.module = ''
    const more = $('.more').open
    $('#props').innerHTML = properties()
    $('.more').open = more
    $('.compact').setAttribute('aria-expanded', $('#props').classList.contains('open'))
    $(`[data-field="${key}"]`).focus()
    updateNav()
  }
})
document.addEventListener('focusout', ({target}) => {
  if (target.matches('[data-field=summary]') && !target.value.trim()) {
    current.summary = ''
    $('.standing').hidden = true
    $('[data-go=summary]').hidden = false
  }
  if (target.matches('.part textarea') && !target.value.trim()) {
    current[target.dataset.field] = ''
    target.closest('.part').remove()
    $('.description').outerHTML = description()
  }
})
document.addEventListener('submit', e => {
  e.preventDefault()
  const message = e.target.querySelector('textarea').value.trim()
  if (!message) return
  current.comments.push(['You','Just now',message])
  current.history.unshift('You added a comment')
  changed()
  $('.history').remove()
  $('.comments').outerHTML = discussion()
  $('form textarea').focus()
})
document.addEventListener('keydown', e => {
  if ($('dialog[open]')) return
  if (e.altKey && e.key === 'ArrowLeft' && current) {
    e.preventDefault()
    navigate('back')
  }
  if (!current && e.key === '/' && !e.target.closest('input,select,textarea') && !$('.tools').hidden) {
    e.preventDefault()
    $('.searchbox input').focus()
  }
})
list()
