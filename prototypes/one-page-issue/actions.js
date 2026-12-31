// These links and actions are previews. Nothing goes to the clipboard or an external service.
const issueLink = () => 'https://app.bugpocket.app/i/' + current.id
const shareDialog = document.querySelector('#share')
const shareSwitch = shareDialog.querySelector('[role=switch]')
let shareTimer

function issueActions(i) {
  const share = `${icon('share')}Share`
  return `<span id="saved" role="status" title="Saved for this preview. Reloading resets changes.">${i.fresh ? '' : icon('check',15)+'Saved'}</span>
    <button class="outline desktop" data-go="share" aria-haspopup="dialog">${share}</button>
    <div class="action-menu">
      <button data-go="ai" class="primary" aria-controls="ai-menu" aria-haspopup="menu" aria-expanded="false">
        ${icon('ai',18)}Use with AI${icon('down',14)}
      </button>
      <div id="ai-menu" class="popup" role="menu" aria-label="Use with AI" hidden>
        <button role="menuitem" data-go="link">${icon('link')}Copy link for Claude or ChatGPT</button>
        <div role="group" aria-labelledby="requests">
          <h3 id="requests">Copy link and request</h3>
          <button role="menuitem" data-go="request">${icon('first')}Write this up</button>
          <button role="menuitem" data-go="request">${icon('search')}Find the likely cause</button>
          <button role="menuitem" data-go="request">${icon('code')}Fix this</button>
        </div>
      </div>
    </div>
    <div class="action-menu">
      <button class="outline" data-go="more" aria-label="More" aria-controls="more-menu" aria-haspopup="menu" aria-expanded="false">${icon('dots',19)}</button>
      <div id="more-menu" class="popup" role="menu" aria-label="More" hidden>
        <button role="menuitem" class="mobile" data-go="share" aria-haspopup="dialog">${share}</button>
        <button role="menuitem" data-go="copy">${icon('copy')}Copy report</button>
        <button role="menuitem" data-send="Linear">${icon('send')}Send to Linear</button>
        <button role="menuitem" data-send="Jira">${icon('send')}Send to Jira</button>
      </div>
    </div>`
}

function hideMenu(restoreFocus = true) {
  const menu = $('.popup:not([hidden])')
  if (!menu) return
  const trigger = menu.previousElementSibling
  menu.hidden = true
  trigger.setAttribute('aria-expanded', false)
  if (restoreFocus) trigger.focus()
}
function menuItems(menu) {
  return [...menu.querySelectorAll('[role=menuitem]')].filter(item => item.getClientRects().length)
}
function toggleMenu(trigger, index = 0) {
  const menu = trigger.nextElementSibling
  const opening = menu.hidden
  hideMenu()
  if (!opening) return
  trigger.setAttribute('aria-expanded', true)
  menu.hidden = false
  menuItems(menu).at(index).focus()
}
document.addEventListener('keydown', event => {
  const {key, target} = event
  if (target.matches('[aria-haspopup=menu]') && ['ArrowDown','ArrowUp'].includes(key)) {
    event.preventDefault()
    toggleMenu(target, key === 'ArrowUp' ? -1 : 0)
    return
  }
  const menu = target.closest('.popup')
  if (!menu) return
  if (key === 'Escape') {
    event.preventDefault()
    hideMenu()
    return
  }
  const items = menuItems(menu)
  const index = items.indexOf(target)
  if (key === 'Tab') {
    if (event.shiftKey ? index === 0 : index === items.length - 1) hideMenu()
    return
  }
  const next = {Home: 0, End: -1, ArrowDown: (index+1) % items.length, ArrowUp: index-1}
  if (Object.hasOwn(next,key)) {
    event.preventDefault()
    items.at(next[key]).focus()
  }
})
document.addEventListener('focusin', event => {
  if (!event.target.closest('.action-menu')) hideMenu(false)
})

function refreshShare() {
  shareSwitch.setAttribute('aria-checked', current.shared)
  $('.shared').hidden = !current.shared
  $('#access').innerHTML = current.shared
    ? icon('link',15) + 'Shared · View only'
    : icon('lock',15) + 'Private · Only you have access'
  $('#share-notice').textContent = ''
}
function openShare() {
  $('#share .square').innerHTML = icon('x',20)
  $('#share-heading').textContent = 'Share ' + current.id
  $('#address').textContent = issueLink()
  refreshShare()
  shareDialog.showModal()
}
shareSwitch.addEventListener('click', () => {
  current.shared = !current.shared
  refreshShare()
  changed()
})
function previewLink() {
  clearTimeout(shareTimer)
  $('#share-notice').textContent = 'Copy link · Preview only'
  shareTimer = setTimeout(() => $('#share-notice').textContent = '', 2400)
}
